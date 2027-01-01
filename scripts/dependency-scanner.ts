const registry = 'https://registry.npmjs.org'

export const scanner: Bun.Security.Scanner = {
  version: '1',
  async scan({ packages }) {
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
