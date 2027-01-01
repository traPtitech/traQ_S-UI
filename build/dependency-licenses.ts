import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { normalizePath } from 'vite'
import type { Plugin } from 'vite'

import { generateEmbeddedNotices } from './gen-embedded-licenses.ts'

const packageDirectory = /^.*\/node_modules\/(?:@[^/]+\/)?[^/?]+/
const noticeFileName = /^(notice|copyright|patents)(?:[._-]|$)/i
const utf8Bom = '\uFEFF'

// charset が指定されない配信先でも UTF-8 として解釈できるようにする。
const withUtf8Bom = (text: string) =>
  text.startsWith(utf8Bom) ? text : utf8Bom + text

export const licenseDirectory = (version: string) =>
  `assets/licenses/${version}`

export function dependencyLicenses(
  version: string,
  target: 'application' | 'service-worker'
): Plugin {
  const directory = licenseDirectory(version)
  const fileName = `${directory}/${target}.txt`

  return {
    name: `traq:licenses:${target}`,
    apply: 'build',
    config: () => ({
      build: {
        license: { fileName },
        rollupOptions: {
          output: {
            postBanner: `/*! Third-party licenses: /${directory}/index.html */`
          }
        }
      }
    }),
    generateBundle: {
      order: 'post',
      async handler(_, bundle) {
        const report = bundle[fileName]
        if (report?.type !== 'asset' || typeof report.source !== 'string') {
          this.error(`Vite did not emit the license report at ${fileName}`)
        }

        report.source = withUtf8Bom(
          `${report.source}\nSee NOTICE.txt for additional licenses and attributions.\n`
        )

        const packages = new Set<string>()

        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk') continue

          for (const id of chunk.moduleIds) {
            if (id.startsWith('\0')) continue

            const directory = normalizePath(id).match(packageDirectory)?.[0]
            if (directory) packages.add(directory)
          }
        }

        for (const directory of [...packages].sort()) {
          const notices = readdirSync(directory, { withFileTypes: true })
            .filter(file => file.isFile() && noticeFileName.test(file.name))
            .map(file => file.name)
            .sort()

          if (!notices.length) continue

          const pkg = JSON.parse(
            readFileSync(join(directory, 'package.json'), 'utf8')
          ) as {
            name: string
            version: string
          }

          for (const name of notices) {
            const notice = readFileSync(join(directory, name), 'utf8')
            report.source += `\n## ${pkg.name} - ${pkg.version} (${name})\n\n${notice}\n`
          }
        }

        if (target === 'application') {
          const page = readFileSync(
            new URL('./licenses/index.html', import.meta.url),
            'utf8'
          ).replace('{{version}}', () => version)

          this.emitFile({
            type: 'asset',
            fileName: `${directory}/index.html`,
            source: page
          })

          const supplementalNotices = readFileSync(
            new URL('./licenses/NOTICE.txt', import.meta.url),
            'utf8'
          ).trimEnd()

          const notices = [supplementalNotices, await generateEmbeddedNotices()]
            .filter(Boolean)
            .join('\n\n')

          const documents = [
            ['NOTICE.txt', `${notices}\n`],
            [
              'LICENSE.txt',
              readFileSync(new URL('../LICENSE', import.meta.url), 'utf8')
            ]
          ] as const

          for (const [name, source] of documents) {
            this.emitFile({
              type: 'asset',
              fileName: `${directory}/${name}`,
              source: withUtf8Bom(source)
            })
          }
        }
      }
    },
    transformIndexHtml() {
      if (target === 'application') {
        return [
          {
            tag: 'link',
            attrs: { rel: 'license', href: `/${directory}/index.html` }
          }
        ]
      }
    }
  }
}
