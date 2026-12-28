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

// A fallback drag ending outside the list may produce no click. Only suppress
// the click belonging to that gesture, never the next pointer or keyboard action.
const clickGuard = `if (documentExists && !ChromeForAndroid) {
  document.addEventListener('click', function (evt) {
    if (ignoreNextClick) {`
const patchedClickGuard = `if (documentExists && !ChromeForAndroid) {
  const resetClickSuppression = () => {
    ignoreNextClick = false;
  };

  document.addEventListener('pointerdown', resetClickSuppression, true);
  document.addEventListener('keydown', resetClickSuppression, true);
  document.addEventListener('click', function (evt) {
    if (ignoreNextClick) {`

await patchDependency(
  'sortablejs/modular/sortable.esm.js',
  clickGuard,
  patchedClickGuard
)
