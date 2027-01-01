import process from 'node:process'

import { preview } from 'vite'

import { runE2E, spawnCommand } from '../../../../scripts/run-e2e.ts'

const spawnFixture: typeof spawnCommand = (command, args, options) => {
  if (command === 'docker') {
    const action = args[0] === 'info' ? 'info' : args[5]
    if (!action) throw new Error('Missing compose action')

    const output =
      new Map([
        ['info', 'test-docker'],
        ['port', '127.0.0.1:49152'],
        ['logs', 'backend logs']
      ]).get(action) ?? ''

    const child = spawnCommand(
      process.execPath,
      [
        '-e',
        'setTimeout(() => process.stdout.write(process.env.FIXTURE_OUTPUT), 100)'
      ],
      { ...options, env: { ...options.env, FIXTURE_OUTPUT: output } }
    )

    void child.exited.then(code =>
      process.send?.({
        type: 'docker-close',
        action,
        code,
        args: args.slice(5)
      })
    )

    if (action === 'down' && process.env['SIGNAL_PHASE'] === 'cleanup') {
      process.send?.({ type: 'ready' })
    }

    return child
  }

  if (args[0]?.replaceAll('\\', '/').endsWith('@playwright/test/cli.js')) {
    const child = spawnCommand(
      process.execPath,
      [
        '-e',
        process.env['SIGNAL_PHASE'] === 'cleanup'
          ? 'void 0'
          : 'setInterval(() => {}, 1000)'
      ],
      options
    )

    if (process.env['SIGNAL_PHASE'] !== 'cleanup') {
      process.send?.({ type: 'ready' })
    }

    return child
  }

  return spawnCommand(command, args, options)
}

process.on('message', signal => {
  if (signal !== 'SIGTERM' && signal !== 'SIGINT') return

  // Use POSIX signals on Unix and the equivalent Node event on Windows.
  if (process.platform === 'win32') process.emit(signal, signal)
  else process.kill(process.pid, signal)
})

try {
  await runE2E({
    spawn: spawnFixture,
    writeLog: async (_, content) => {
      process.send?.({ type: 'logs-written', content })
    },
    preview: (options = {}) =>
      preview({
        ...options,
        configFile: false,
        preview: { ...options.preview, port: 0 }
      })
  })
} finally {
  process.disconnect?.()
}
