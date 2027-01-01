import postcss from 'postcss'

import { parseFontCss } from '../../../build/font-css'

describe('parseFontCss', () => {
  it('keeps only font faces and replaces remote sources with local files', () => {
    const url = 'https://fonts.gstatic.com/s/mplus1p/v1/example.woff2'
    const { fonts, css } = parseFontCss(`
      @import url('https://example.org/other.css');
      @font-face {
        font-family: 'M PLUS 1p';
        font-weight: 400;
        src: url(${url}) format('woff2'), url(https://example.org/other.woff2);
        unicode-range: U+0000-00FF;
      }
      body { color: red }
      @media (min-width: 1px) { main { margin: 9px } }
    `)

    expect(fonts).toEqual([{ url, filename: 'MPLUS1p.400.example.woff2' }])
    expect(postcss.parse(css).nodes).toMatchObject([
      {
        type: 'atrule',
        name: 'font-face',
        nodes: [
          { prop: 'font-family', value: "'M PLUS 1p'" },
          { prop: 'font-weight', value: '400' },
          {
            prop: 'src',
            value: "url('/fonts/MPLUS1p.400.example.woff2') format('woff2')"
          },
          { prop: 'unicode-range', value: 'U+0000-00FF' }
        ]
      }
    ])
  })

  it('rejects a stylesheet without font faces', () => {
    expect(() => parseFontCss('body { color: red }')).toThrow(
      'No font faces found'
    )
  })
})
