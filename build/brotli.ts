import { createReadStream, createWriteStream } from 'node:fs'
import { glob } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createBrotliCompress } from 'node:zlib'

import type { Plugin } from 'vite'

const compressAssets = async (directory: string) => {
  // Docker 起動時に上書きする設定や画像を除く。index.html.br は Dockerfile で取り除く。
  const assets = glob(
    [
      'assets/**/*.{js,css,html,txt,xml,json,svg,ico,ttf,otf,eot}',
      'fonts/fonts.css',
      'index.html',
      'sw.js'
    ],
    { cwd: directory }
  )

  // 圧縮中のメモリ使用量を抑えるため、同時に処理するファイル数を制限する。
  const compress = async () => {
    for await (const file of assets) {
      const path = resolve(directory, file)

      await pipeline(
        createReadStream(path),
        createBrotliCompress(),
        createWriteStream(path + '.br')
      )
    }
  }

  await Promise.all(Array.from({ length: 4 }, compress))
}

export const brotli = (): Plugin => ({
  name: 'traq:brotli',
  apply: 'build',
  closeBundle: {
    // vite-plugin-pwa が生成する Service Worker も圧縮する。
    order: 'post',
    sequential: true,
    async handler(error) {
      const { root, build } = this.environment.config
      if (error || !build.write) return

      await compressAssets(resolve(root, build.outDir))
    }
  }
})
