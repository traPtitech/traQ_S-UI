import { resolveBuildVersion } from '../../../build/version'

describe('resolveBuildVersion', () => {
  const fixedNow = () => new Date('2026-12-25T07:40:00.000Z')

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns fixed test values in test mode', () => {
    const runGit = vi.fn()

    expect(
      resolveBuildVersion({
        packageVersion: '3.35.3',
        mode: 'test',
        command: 'build',
        env: { COMMIT_HASH: '18535d90e', IS_RELEASE: 'true' },
        now: fixedNow,
        runGit
      })
    ).toEqual({
      version: 'test',
      commitHash: null,
      buildTime: null
    })

    expect(runGit).not.toHaveBeenCalled()
  })

  it('reads the commit hash and release flag from the process when env is omitted', () => {
    vi.stubEnv('COMMIT_HASH', 'abcdef1234')
    vi.stubEnv('IS_RELEASE', 'true')
    const runGit = vi.fn()

    const result = resolveBuildVersion({
      packageVersion: '3.35.3',
      mode: 'production',
      command: 'build',
      runGit
    })

    expect(result.version).toBe('3.35.3')
    expect(result.commitHash).toBe('abcdef1')
    expect(runGit).not.toHaveBeenCalled()
  })

  it('appends short commit hash for non-release builds from env', () => {
    const runGit = vi.fn()

    expect(
      resolveBuildVersion({
        packageVersion: '3.35.3',
        mode: 'production',
        command: 'build',
        env: {
          COMMIT_HASH: '18535D90E1234567890ABCDEF',
          IS_RELEASE: 'false'
        },
        now: fixedNow,
        runGit
      })
    ).toEqual({
      version: '3.35.3+18535d9',
      commitHash: '18535d9',
      buildTime: '2026-12-25T07:40:00.000Z'
    })

    expect(runGit).not.toHaveBeenCalled()
  })

  it('omits commit hash from version string for release builds from env', () => {
    const runGit = vi.fn()

    expect(
      resolveBuildVersion({
        packageVersion: '3.35.3',
        mode: 'production',
        command: 'build',
        env: {
          COMMIT_HASH: '18535d90e1234567890abcdef',
          IS_RELEASE: 'true'
        },
        now: fixedNow,
        runGit
      })
    ).toEqual({
      version: '3.35.3',
      commitHash: '18535d9',
      buildTime: '2026-12-25T07:40:00.000Z'
    })

    expect(runGit).not.toHaveBeenCalled()
  })

  it('falls back to git for commit hash and release tag detection', () => {
    const runGit = vi.fn((args: readonly string[]) => {
      if (args[0] === 'rev-parse') return 'abcdef1234'
      if (args[0] === 'describe') return 'v3.35.3'
      return null
    })

    expect(
      resolveBuildVersion({
        packageVersion: '3.35.3',
        mode: 'production',
        command: 'build',
        env: {},
        now: fixedNow,
        runGit
      })
    ).toEqual({
      version: '3.35.3',
      commitHash: 'abcdef1',
      buildTime: '2026-12-25T07:40:00.000Z'
    })
  })

  it('treats mismatched or missing git tag as non-release', () => {
    const runGit = vi.fn((args: readonly string[]) => {
      if (args[0] === 'rev-parse') return 'abcdef1'
      if (args[0] === 'describe') return null
      return null
    })

    expect(
      resolveBuildVersion({
        packageVersion: '3.35.3',
        mode: 'development',
        command: 'serve',
        env: {},
        now: fixedNow,
        runGit
      })
    ).toEqual({
      version: '3.35.3+abcdef1',
      commitHash: 'abcdef1',
      buildTime: null
    })
  })

  it('falls back to package version when commit hash is unavailable or invalid', () => {
    const runGit = vi.fn(() => null)

    expect(
      resolveBuildVersion({
        packageVersion: '3.35.3',
        mode: 'production',
        command: 'build',
        env: { COMMIT_HASH: 'not-a-hash!' },
        now: fixedNow,
        runGit
      })
    ).toEqual({
      version: '3.35.3',
      commitHash: null,
      buildTime: '2026-12-25T07:40:00.000Z'
    })
  })
})
