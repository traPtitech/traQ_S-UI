import { v1 } from '@traq-flavored-markdown/profile-traq'
import { schema } from '@traq-flavored-markdown/profile-traq/nodes'
import { loadRuntime } from '@traq-flavored-markdown/runtime-traq/browser'

const runtime = await loadRuntime(schema)
export const markdownParser = runtime.createParser(v1)
