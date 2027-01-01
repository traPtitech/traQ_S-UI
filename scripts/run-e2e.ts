/* eslint-disable no-console */
import path from 'node:path'
import { parseArgs } from 'node:util'

import { type PreviewServer, build, preview as startPreview } from 'vite'

import { frontendOrigin } from '../tests/e2e/config.ts'

const root = path.resolve(import.meta.dir, '..')
const playwrightCLI = path.join(root, 'node_modules/@playwright/test/cli.js')

interface RunOptions {
  capture?: boolean
  cleanup?: boolean
  env?: Record<string, string>
}

export function spawnCommand(
  command: string,
  args: string[],
  { capture, env }: RunOptions
) {
  return Bun.spawn([command, ...args], {
    cwd: root,
    env: { ...Bun.env, ...env },
    stdin: capture ? 'ignore' : 'inherit',
    stdout: capture ? 'pipe' : 'inherit',
    stderr: 'inherit'
  })
}

interface RunnerOptions {
  args?: string[]
  spawn?: typeof spawnCommand
  writeLog?: (path: string, content: string) => Promise<unknown>
  preview?: typeof startPreview
}

export async function runE2E({
  spawn = spawnCommand,
  writeLog = Bun.write,
  preview = startPreview,
  args = []
}: RunnerOptions = {}) {
  const { values } = parseArgs({
    args,
    options: {
      build: { type: 'boolean', default: false },
      ui: { type: 'boolean', default: false },
      spec: { type: 'string' }
    }
  })

  const project = `traq-ui-e2e-${process.pid}-${crypto.randomUUID().slice(0, 8)}`

  const composeArgs = [
    'compose',
    '--project-name',
    project,
    '--file',
    path.join(root, 'tests/e2e/compose.yaml')
  ]

  const abort = new AbortController()

  let activeChild: ReturnType<typeof spawnCommand> | undefined
  let server: PreviewServer | undefined
  let composeStarted = false
  let composeCleanup: Promise<void> | undefined
  let failed = true

  const interrupt = (signal: NodeJS.Signals) => {
    if (abort.signal.aborted) return

    process.exitCode = signal === 'SIGINT' ? 130 : 143
    abort.abort(new Error(`E2E interrupted by ${signal}`))

    if (!activeChild?.pid) return

    if (process.platform === 'win32') {
      Bun.spawnSync(['taskkill', '/pid', String(activeChild.pid), '/T', '/F'], {
        stdout: 'ignore',
        stderr: 'ignore'
      })
    } else {
      activeChild.kill('SIGTERM')
    }
  }

  process.once('SIGINT', interrupt)
  process.once('SIGTERM', interrupt)

  const run = async (
    command: string,
    args: string[],
    options: RunOptions = {}
  ) => {
    if (!options.cleanup) abort.signal.throwIfAborted()

    const child = spawn(command, args, options)
    if (!options.cleanup) activeChild = child

    try {
      const [code, output] = await Promise.all([
        child.exited,
        child.stdout ? Bun.readableStreamToText(child.stdout) : ''
      ])

      if (code !== 0) {
        throw new Error(`${command} ${args.join(' ')} exited with ${code}`)
      }

      return output.trim()
    } finally {
      if (activeChild === child) activeChild = undefined
    }
  }

  const compose = (args: string[], options?: RunOptions) =>
    run('docker', [...composeArgs, ...args], options)

  const cleanupCompose = () => {
    if (!composeStarted) return

    composeCleanup ??= (async () => {
      if (failed) {
        try {
          const logs = await compose(['logs', '--no-color', '--timestamps'], {
            capture: true,
            cleanup: true
          })

          const logFile = path.join(root, 'tests/e2e/logs', `${project}.log`)
          await writeLog(logFile, logs)

          console.error(`E2E backend logs: ${logFile}`)
        } catch (error) {
          console.error('Failed to collect E2E backend logs:', error)
        }
      }

      try {
        await compose(['down', '--volumes', '--remove-orphans'], {
          cleanup: true
        })
      } catch (error) {
        console.error('Failed to remove the E2E environment:', error)
        process.exitCode ||= 1
      }
    })()

    return composeCleanup
  }

  try {
    const dockerVersion = await run(
      'docker',
      ['info', '--format', '{{.ServerVersion}}'],
      {
        capture: true
      }
    )

    if (!dockerVersion) {
      throw new Error(
        'Docker Engine is unavailable; start Docker before running E2E tests'
      )
    }

    if (values.build) {
      await run(process.execPath, ['build/gen-mplus.ts'], {
        env: { MAY_SKIP_FONT_GEN: '1' }
      })

      await build({ root })
    }

    composeStarted = true
    await compose(['up', '--detach', '--wait', '--wait-timeout', '120'])
    const address = await compose(['port', 'backend', '3000'], {
      capture: true
    })
    Bun.env['E2E_BACKEND_URL'] = `http://${address}`
    abort.signal.throwIfAborted()

    server = await preview({
      root,
      mode: 'e2e',
      plugins: [
        {
          name: 'e2e-backend-cleanup',
          // Vite exits on SIGTERM, so its close hook must also await teardown.
          closePreviewServer: cleanupCompose
        }
      ],
      preview: {
        host: '127.0.0.1',
        port: Number(new URL(frontendOrigin).port),
        strictPort: true
      }
    })

    const playwrightArgs = [
      playwrightCLI,
      'test',
      ...(values.ui ? ['--ui'] : []),
      ...(values.spec ? [values.spec] : [])
    ]

    await run(process.execPath, playwrightArgs)

    failed = false
  } catch (error) {
    console.error(error)
    process.exitCode ||= 1
  } finally {
    if (server) {
      try {
        await server.close()
      } catch (error) {
        console.error('Failed to stop the E2E preview server:', error)
        process.exitCode ||= 1
      }
    }

    await cleanupCompose()

    process.removeListener('SIGINT', interrupt)
    process.removeListener('SIGTERM', interrupt)
  }
}

if (import.meta.main) {
  await runE2E({ args: Bun.argv.slice(2) })
}
