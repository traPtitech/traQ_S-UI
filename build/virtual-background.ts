import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import virtualBackground from '@shiguredo/virtual-background/package.json' with { type: 'json' }
import type { Plugin } from 'vite'

export const virtualBackgroundAssets = (): Plugin => ({
  name: 'traq:virtual-background-assets',
  apply: 'build',
  generateBundle() {
    const directory = dirname(
      fileURLToPath(import.meta.resolve('@shiguredo/virtual-background'))
    )

    // MediaPipe はモデルと WASM を固定のファイル名で読み込む。
    for (const file of readdirSync(directory)) {
      if (!file.startsWith('selfie_segmentation')) continue

      this.emitFile({
        type: 'asset',
        fileName: `assets/virtual-background/${virtualBackground.version}/${file}`,
        source: readFileSync(join(directory, file))
      })
    }
  }
})
