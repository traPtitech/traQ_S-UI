import { createGenerator } from 'ts-json-schema-generator'

const config = {
  path: 'config.d.ts',
  type: 'Config',
  tsconfig: 'tsconfig.app.json',
  topRef: false
}

const schema = createGenerator(config).createSchema(config.type)

if (schema.properties) {
  schema.properties['$schema'] = { type: 'string' }
}

await Bun.write('config.schema.json', JSON.stringify(schema) + '\n')
