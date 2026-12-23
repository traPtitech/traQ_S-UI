import { planMessageReferenceReplacements } from '../message/content'
import { parseInput, serializeInput } from '../references'
import type { ReferenceCodec } from './adapter'

export const traqReferenceCodec: ReferenceCodec = {
  parse: parseInput,
  serialize: serializeInput,
  normalize: planMessageReferenceReplacements
}
