import svgLoader from 'vite-svg-loader'

export const createSvgLoader = () =>
  svgLoader({
    defaultImport: 'component',
    svgoConfig: {
      plugins: [
        {
          name: 'preset-default',
          params: {
            overrides: {
              removeViewBox: false,
              convertColors: {
                currentColor: true
              }
            }
          }
        },
        'removeDimensions'
      ]
    }
  })
