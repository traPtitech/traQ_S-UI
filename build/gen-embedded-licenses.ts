import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

type Bundle = {
  name: string
  inline?: string[]
}

type PackageManifest = {
  version: string
  module?: string
  main?: string
  dependencies?: Record<string, string>
}

type PackedPackage = {
  name: string
  version: string
  filename: string
  files: { path: string }[]
}

const bundles: Bundle[] = [
  { name: 'browser-image-compression' },
  { name: 'livekit-client', inline: ['tslib'] },
  { name: '@sapphi-red/web-noise-suppressor' },
  { name: 'vue-slider-component' }
]

// npm 配布物にライセンス本文がなく、NOTICE.txt に掲載している版。
const manual = new Set(['@bufbuild/protobuf@1.10.1'])
const exactVersion = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?(?:\+[a-z0-9.-]+)?$/i
const packageName = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*(?=\/|$)/i
const licenseFile = /^(?:licen[cs]e|copying|unlicense)(?:[._-][^/\\]*)?$/i
const noticeFile = /^(?:notice|copyright|patents)(?:[._-][^/\\]*)?$/i

const root = fileURLToPath(new URL('../', import.meta.url))
const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(path, 'utf8')) as T
const cleanText = (source: string) =>
  source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/[\t ]+$/gm, '')
    .trimEnd()

function readBundle({ name, inline = [] }: Bundle) {
  const directory = join(root, 'node_modules', name)
  const manifest = readJson<PackageManifest>(join(directory, 'package.json'))
  const entry = manifest.module ?? manifest.main
  if (!entry) {
    throw new Error(`Cannot determine the bundled entry point of ${name}`)
  }

  const { sources } = readJson<{ sources: (string | null)[] }>(
    join(directory, `${entry}.map`)
  )

  const dependencies = new Set<string>()

  function add(dependency: string, version: string | undefined) {
    if (!version || !exactVersion.test(version)) {
      throw new Error(
        `Cannot determine the bundled version of ${dependency} in ${name}`
      )
    }

    const specifier = `${dependency}@${version}`
    if (!manual.has(specifier)) dependencies.add(specifier)
  }

  for (const source of sources) {
    if (typeof source !== 'string') continue

    const paths = source.replaceAll('\\', '/').split('/node_modules/')
    if (paths.length < 2) continue

    const dependency = paths.at(-1)?.match(packageName)?.[0]
    if (!dependency || dependency === name) continue

    const pnpmPath = paths.at(-2)?.match(/\.pnpm\/([^/]+)$/)?.[1]
    const prefix = `${dependency.replace('/', '+')}@`
    const mappedVersion = pnpmPath?.startsWith(prefix)
      ? pnpmPath.slice(prefix.length).split(/[_()]/)[0]
      : undefined

    add(dependency, mappedVersion ?? manifest.dependencies?.[dependency])
  }

  for (const dependency of inline) {
    // バンドル時に展開された tslib のヘルパーには個別のソースパスがない。
    add(dependency, manifest.dependencies?.[dependency])
  }

  return {
    heading: `${name} ${manifest.version}`,
    dependencies: [...dependencies].sort()
  }
}

function fetchNotices(specifiers: string[]) {
  const npmCli =
    process.env['npm_execpath'] ??
    (process.platform === 'win32'
      ? join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
      : undefined)

  const tempRoot = realpathSync(tmpdir())
  const temporary = mkdtempSync(join(tempRoot, 'traq-embedded-licenses-'))

  try {
    const packed = JSON.parse(
      execFileSync(
        npmCli ? process.execPath : 'npm',
        [
          ...(npmCli ? [npmCli] : []),
          'pack',
          '--ignore-scripts',
          '--prefer-offline',
          '--json',
          '--pack-destination',
          temporary,
          ...specifiers
        ],
        { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }
      )
    ) as PackedPackage[]

    const notices = new Map<string, string>()

    for (const { name, version, filename, files } of packed) {
      const texts = files
        .map(file => file.path)
        .filter(path => licenseFile.test(path) || noticeFile.test(path))
        .sort()

      if (!texts.some(path => licenseFile.test(path))) {
        throw new Error(
          `No license file in ${name}@${version}; add its license to NOTICE.txt.`
        )
      }

      const archive = join(temporary, basename(filename))
      const content = texts
        .map(path =>
          cleanText(
            execFileSync('tar', ['-xOf', archive, `package/${path}`], {
              encoding: 'utf8'
            })
          )
        )
        .join('\n\n')

      const title = `${name} ${version}`
      const url = `https://www.npmjs.com/package/${name}/v/${version}`

      notices.set(
        `${name}@${version}`,
        [title, '-'.repeat(title.length), url, '', content].join('\n')
      )
    }

    return notices
  } finally {
    if (
      dirname(temporary) === tempRoot &&
      basename(temporary).startsWith('traq-embedded-licenses-')
    ) {
      rmSync(temporary, { recursive: true, force: true })
    }
  }
}

export function generateEmbeddedNotices(): string {
  const discovered = bundles.map(readBundle)
  const specifiers = [
    ...new Set(discovered.flatMap(bundle => bundle.dependencies))
  ].sort()

  const notices = specifiers.length
    ? fetchNotices(specifiers)
    : new Map<string, string>()

  const missing = specifiers.filter(specifier => !notices.has(specifier))
  if (missing.length) {
    throw new Error(`Missing npm license archives: ${missing.join(', ')}`)
  }

  return discovered
    .filter(bundle => bundle.dependencies.length)
    .map(({ heading, dependencies }) =>
      [
        heading,
        '-'.repeat(heading.length),
        '',
        dependencies.map(specifier => notices.get(specifier)).join('\n\n')
      ].join('\n')
    )
    .join('\n\n')
}

if (import.meta.main) {
  process.stdout.write(`${generateEmbeddedNotices()}\n`)
}
