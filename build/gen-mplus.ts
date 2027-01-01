/* eslint-disable no-console */
import { rm } from 'node:fs/promises'

import browserslist from 'browserslist'
import { createFont, woff2 } from 'fonteditor-core'
import { browserslistToTargets, transform } from 'lightningcss'

import { parseFontCss } from './font-css.ts'

const fontCssUrl =
  'https://fonts.googleapis.com/css2?family=M+PLUS+1p:wght@400;700&display=swap'
const output = './public/fonts'
const maxRequests = 8

async function fetchFontResource(url: string) {
  const response = await fetch(url, {
    redirect: 'error',
    headers: {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/84.0.4134.0 Safari/537.36'
    }
  })

  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status}`)
  }

  return response
}

// Windows でのジャギーを抑えるためヒンティングを取り除く。traPtitech/traQ_S-UI#311
async function downloadFont(url: string, filename: string) {
  const response = await fetchFontResource(url).catch(() =>
    fetchFontResource(url)
  )
  const original = await response.arrayBuffer()
  let data: ArrayBuffer | Buffer = original

  try {
    const font = createFont(original, { type: 'woff2' })
    data = font.write({ type: 'woff2', hinting: false, toBuffer: true })
  } catch {
    console.warn(
      `Failed to remove font hinting. Outputted original. ${filename}`
    )
  }

  await Bun.write(`${output}/${filename}`, data)
}

async function generateFonts() {
  if (
    Bun.env['MAY_SKIP_FONT_GEN'] &&
    (await Bun.file(`${output}/fonts.css`).exists())
  ) {
    console.log('Font cache found. Skipping...')

    return
  }

  const response = await fetchFontResource(fontCssUrl)
  const { fonts, css } = parseFontCss(await response.text())

  await woff2.init()
  await rm(output, { recursive: true, force: true })

  const pending = fonts.values()
  await Promise.all(
    Array.from({ length: maxRequests }, async () => {
      for (const { url, filename } of pending) {
        await downloadFont(url, filename)
      }
    })
  )

  const { code } = transform({
    filename: 'fonts.css',
    code: Buffer.from(css),
    minify: true,
    targets: browserslistToTargets(browserslist('baseline widely available'))
  })

  await Bun.write(`${output}/fonts.css`, code)
  console.log('Outputted font files')
}

await generateFonts()
