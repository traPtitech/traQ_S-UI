import { execFileSync } from 'node:child_process'
import { env as processEnv } from 'node:process'

const SHORT_HASH_LENGTH = 7
const HEX_HASH_PATTERN = /^[0-9a-f]+$/i

export interface BuildVersionInfo {
  version: string
  commitHash: string | null
  buildTime: string | null
}

export interface BuildVersionEnv {
  COMMIT_HASH?: string
  IS_RELEASE?: string
}

export interface ResolveBuildVersionOptions {
  packageVersion: string
  mode: string
  command: 'build' | 'serve'
  env?: BuildVersionEnv
  now?: () => Date
  runGit?: (args: readonly string[]) => string | null
}

const defaultRunGit = (args: readonly string[]): string | null => {
  try {
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).trim()
  } catch {
    return null
  }
}

const normalizeCommitHash = (
  value: string | null | undefined
): string | null => {
  const trimmed = value?.trim()
  if (!trimmed || !HEX_HASH_PATTERN.test(trimmed)) {
    return null
  }

  return trimmed.slice(0, SHORT_HASH_LENGTH).toLowerCase()
}

const resolveCommitHash = (
  env: BuildVersionEnv,
  runGit: (args: readonly string[]) => string | null
): string | null => {
  const fromEnv = normalizeCommitHash(env.COMMIT_HASH)
  if (fromEnv) {
    return fromEnv
  }

  return normalizeCommitHash(
    runGit(['rev-parse', `--short=${SHORT_HASH_LENGTH}`, 'HEAD'])
  )
}

const resolveIsRelease = (
  packageVersion: string,
  env: BuildVersionEnv,
  runGit: (args: readonly string[]) => string | null
): boolean => {
  if (env.IS_RELEASE === 'true') {
    return true
  }

  if (env.IS_RELEASE === 'false') {
    return false
  }

  const exactTag = runGit(['describe', '--tags', '--exact-match', 'HEAD'])
  return exactTag === `v${packageVersion}`
}

export const resolveBuildVersion = ({
  packageVersion,
  mode,
  command,
  env = {
    COMMIT_HASH: processEnv['COMMIT_HASH'],
    IS_RELEASE: processEnv['IS_RELEASE']
  },
  now = () => new Date(),
  runGit = defaultRunGit
}: ResolveBuildVersionOptions): BuildVersionInfo => {
  if (mode === 'test') {
    return {
      version: 'test',
      commitHash: null,
      buildTime: null
    }
  }

  const commitHash = resolveCommitHash(env, runGit)
  const isRelease = resolveIsRelease(packageVersion, env, runGit)
  const version =
    isRelease || !commitHash
      ? packageVersion
      : `${packageVersion}+${commitHash}`
  const buildTime = command === 'build' ? now().toISOString() : null

  return {
    version,
    commitHash,
    buildTime
  }
}
