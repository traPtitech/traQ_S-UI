import { join } from 'node:path'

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

const cleanText = (source: string) =>
  source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/[\t ]+$/gm, '')
    .trimEnd()

async function readBundle({ name, inline = [] }: Bundle) {
  const directory = join(import.meta.dirname, '../node_modules', name)
  const manifest: PackageManifest = await Bun.file(
    join(directory, 'package.json')
  ).json()
  const entry = manifest.module ?? manifest.main
  if (!entry) {
    throw new Error(`Cannot determine the bundled entry point of ${name}`)
  }

  const { sources }: { sources: (string | null)[] } = await Bun.file(
    join(directory, `${entry}.map`)
  ).json()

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

async function fetchPackage(url: string) {
  if (new URL(url).origin !== 'https://registry.npmjs.org') {
    throw new Error(`Unexpected package source: ${url}`)
  }

  const response = await fetch(url, { redirect: 'error' })
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`)
  }

  return response
}

async function fetchNotice(specifier: string) {
  const separator = specifier.lastIndexOf('@')
  const name = specifier.slice(0, separator)
  const version = specifier.slice(separator + 1)
  const manifest = await fetchPackage(
    `https://registry.npmjs.org/${name}/${version}`
  )
  const { dist } = (await manifest.json()) as {
    dist: { tarball: string; integrity: string }
  }

  const archive = await fetchPackage(dist.tarball)
  const data = await archive.bytes()
  const hash = new Bun.CryptoHasher('sha512').update(data).digest('base64')
  if (dist.integrity !== `sha512-${hash}`) {
    throw new Error(`Integrity check failed for ${specifier}`)
  }

  const files = await new Bun.Archive(data).files()
  const texts = [...files.keys()]
    .filter(path => path.startsWith('package/'))
    .map(path => path.slice('package/'.length))
    .filter(path => licenseFile.test(path) || noticeFile.test(path))
    .sort()

  if (!texts.some(path => licenseFile.test(path))) {
    throw new Error(
      `No license file in ${specifier}; add its license to NOTICE.txt.`
    )
  }

  const content = await Promise.all(
    texts.map(async path => {
      const file = files.get(`package/${path}`)
      if (!file) throw new Error(`Missing ${path} in ${specifier}`)

      return cleanText(await file.text())
    })
  )

  const title = `${name} ${version}`
  const url = `https://www.npmjs.com/package/${name}/v/${version}`

  return [title, '-'.repeat(title.length), url, '', content.join('\n\n')].join(
    '\n'
  )
}

export async function generateEmbeddedNotices(): Promise<string> {
  const discovered = await Promise.all(bundles.map(readBundle))
  const specifiers = new Set(discovered.flatMap(bundle => bundle.dependencies))
  const notices = new Map(
    await Promise.all(
      [...specifiers].map(
        async specifier => [specifier, await fetchNotice(specifier)] as const
      )
    )
  )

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
  process.stdout.write(`${await generateEmbeddedNotices()}\n`)
}
