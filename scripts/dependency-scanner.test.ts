import { expect, test } from 'bun:test'

import { packageManager } from '../package.json'
import { assertBunVersion, scanner } from './dependency-scanner'

const registryPackage = {
  name: 'vue-select',
  version: '4.0.0-beta.6',
  requestedRange: '4.0.0-beta.6',
  tarball: 'https://registry.npmjs.org/vue-select/-/vue-select-4.0.0-beta.6.tgz'
}

test('rejects a Bun version different from packageManager', () => {
  expect(() => assertBunVersion('0.0.0')).toThrow(
    `Expected ${packageManager}, got bun@0.0.0`
  )
})

test('accepts registry prereleases and aliases', async () => {
  const packages = [
    registryPackage,
    {
      name: '@types/web',
      version: '0.0.369',
      requestedRange: 'npm:@types/web@0.0.369',
      tarball: 'https://registry.npmjs.org/@types/web/-/web-0.0.369.tgz'
    }
  ]

  expect(await scanner.scan({ packages })).toEqual([])
})

test.each([
  {
    ...registryPackage,
    version: 'git+https://example.org/test.git',
    tarball: ''
  },
  {
    ...registryPackage,
    version: 'github:example/test#abc',
    tarball: 'https://api.github.com/repos/example/test/tarball/abc'
  },
  { ...registryPackage, version: registryPackage.tarball },
  {
    ...registryPackage,
    tarball: 'https://registry.npmjs.org.example.org/test.tgz'
  },
  { ...registryPackage, tarball: 'http://registry.npmjs.org/test.tgz' },
  { ...registryPackage, version: 'file:build/deepmerge', tarball: '' },
  { ...registryPackage, version: 'link:other', tarball: '' }
])('rejects an unapproved source %j', async pkg => {
  const advisories = await scanner.scan({ packages: [registryPackage, pkg] })
  expect(advisories).toMatchObject([{ level: 'fatal', package: pkg.name }])
})
