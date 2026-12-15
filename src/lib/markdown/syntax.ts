import { v1 } from '@traq-flavored-markdown/profile-traq'
import { loadRuntime } from '@traq-flavored-markdown/runtime-traq/browser'

const runtime = await loadRuntime()
export const markdownParser = runtime.createParser(v1)
