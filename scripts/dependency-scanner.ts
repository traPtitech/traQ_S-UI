import { packageManager } from '../package.json'

const registry = 'https://registry.npmjs.org'

export function assertBunVersion(version: string) {
  const actual = `bun@${version}`

  if (actual !== packageManager) {
    throw new Error(`Expected ${packageManager}, got ${actual}`)
  }
}

export const scanner: Bun.Security.Scanner = {
  version: '1',
  async scan({ packages }) {
    assertBunVersion(Bun.version)

    const advisories: Bun.Security.Advisory[] = []

    for (const pkg of packages) {
      if (
        /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(pkg.version) &&
        pkg.tarball.startsWith(registry + '/')
      ) {
        continue
      }

      advisories.push({
        level: 'fatal',
        package: pkg.name,
        description: 'Only packages from the npm registry are allowed',
        url: null
      })
    }

    return advisories
  }
}
