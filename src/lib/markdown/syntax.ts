import { ast, v1 } from '@traq-flavored-markdown/traq'
import { createRuntime } from '@traq-flavored-markdown/traq/browser'

const runtime = await createRuntime()
export const markdownParser = runtime.compile(v1).withOutput(ast.withSyntax())
