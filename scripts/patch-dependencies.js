import { readFile, writeFile } from 'node:fs/promises'
import { URL } from 'node:url'

const patchDependency = async (path, original, patched) => {
  const file = new URL(`../node_modules/${path}`, import.meta.url)
  const source = (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')
  if (source.includes(patched)) return

  if (!source.includes(original)) {
    throw new Error(`${path} changed; update scripts/patch-dependencies.js`)
  }

  await writeFile(file, source.replace(original, patched))
}

// Remove the global any overrides and the reference to the unpublished .vue file.
const originalHeader = `/// <reference path="./global.d.ts" />

import VueSlider from '../vue-slider.vue'
`
const patchedHeader = `import type { DefineComponent } from 'vue'

declare const VueSlider: DefineComponent
`

await patchDependency(
  'vue-slider-component/lib/typings/index.d.ts',
  originalHeader,
  patchedHeader
)
