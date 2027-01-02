import postcss from 'postcss'

const descriptors = [
  'font-family',
  'font-style',
  'font-weight',
  'font-display',
  'src',
  'unicode-range'
]

export function parseFontCss(source: string) {
  const fonts: { url: string; filename: string }[] = []
  const css = postcss.root()

  // アプリ全体で読み込むため、配布元の CSS から必要なフォント定義だけを組み立てる。
  postcss.parse(source).each(rule => {
    if (rule.type !== 'atrule' || rule.name !== 'font-face') return

    const properties = new Map<string, string>()

    rule.each(node => {
      if (node.type === 'decl') properties.set(node.prop, node.value)
    })

    const family = properties.get('font-family')?.replace(/['" ]/g, '')
    const weight = properties.get('font-weight')
    const match = properties
      .get('src')
      ?.match(
        /url\((https:\/\/fonts\.gstatic\.com\/[^)]+\/v\d+\/([\w.-]+)\.woff2)\)/
      )

    if (
      !family ||
      !/^[\w-]+$/.test(family) ||
      !weight ||
      !/^\d+$/.test(weight) ||
      !match?.[1] ||
      !match[2]
    ) {
      throw new Error(`Unexpected font face: ${rule}`)
    }

    const filename = `${family}.${weight}.${match[2]}.woff2`
    fonts.push({ url: match[1], filename })
    properties.set('src', `url('/fonts/${filename}') format('woff2')`)

    const face = postcss.atRule({ name: 'font-face' })

    for (const prop of descriptors) {
      const value = properties.get(prop)
      if (value) face.append({ prop, value })
    }

    css.append(face)
  })

  if (fonts.length === 0) throw new Error('No font faces found')

  return { fonts, css: css.toString() }
}
