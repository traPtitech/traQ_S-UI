import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { schema } from '@traq-flavored-markdown/profile-traq/nodes'
import { createTraqRuntime } from '@traq-flavored-markdown/runtime-traq/processing'

export const createTestRuntime = async () =>
  createTraqRuntime(
    await readFile(
      fileURLToPath(
        import.meta.resolve('@traq-flavored-markdown/runtime-traq/parser.wasm')
      )
    ),
    schema
  )
