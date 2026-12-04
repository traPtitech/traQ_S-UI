import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { URL } from 'node:url'

// Remove the global any overrides and the reference to the unpublished .vue file.
const typings = new URL(
  '../node_modules/vue-slider-component/lib/typings/index.d.ts',
  import.meta.url
)
const originalHeader = `/// <reference path="./global.d.ts" />

import VueSlider from '../vue-slider.vue'
`
const patchedHeader = `import type { DefineComponent } from 'vue'

declare const VueSlider: DefineComponent
`

const source = (await readFile(typings, 'utf8')).replaceAll('\r\n', '\n')

if (!source.startsWith(patchedHeader)) {
  if (!source.startsWith(originalHeader)) {
    throw new Error(
      'vue-slider-component typings changed; update scripts/patch-dependencies.js'
    )
  }

  await writeFile(typings, patchedHeader + source.slice(originalHeader.length))
}

async function patchVueLanguageCore() {
  const require = createRequire(import.meta.url)
  const requireFromVueTsc = createRequire(
    require.resolve('vue-tsc/package.json')
  )
  const packagePath = requireFromVueTsc.resolve(
    '@vue/language-core/package.json'
  )
  const { version } = requireFromVueTsc(packagePath)
  const patchedVersion = '3.3.14'

  if (version !== patchedVersion) {
    throw new Error(
      `The @vue/language-core backport targets ${patchedVersion}, but vue-tsc resolves ${version}. ` +
        'Temporarily remove the backport in scripts/patch-dependencies.js and run "npm run type-check" to see if the patch can be removed.'
    )
  }

  // CSS module types are independent of the template's inferred return type.
  // Backport https://github.com/vuejs/language-tools/pull/6340 for vue-tsc 3.3.14.
  const styleCodegen = [
    '    const codeGenerator = generateWorker(options, ctx);',
    '    const codes = [];',
    '    for (const code of codeGenerator) {',
    "        if (typeof code === 'object') {",
    '            code[3] = ctx.resolveCodeFeatures(code[3]);',
    '        }',
    '        codes.push(code);',
    '    }',
    '    return { ...ctx, codes };'
  ].join('\n')

  const splitStyleCodegen = [
    '    const resolve = (codeGenerator) => {',
    '        const codes = [];',
    '        for (const code of codeGenerator) {',
    "            if (typeof code === 'object') {",
    '                code[3] = ctx.resolveCodeFeatures(code[3]);',
    '            }',
    '            codes.push(code);',
    '        }',
    '        return codes;',
    '    };',
    '    const styleModulesCodes = resolve((0, modules_1.generateStyleModules)(options, ctx));',
    '    const codes = resolve(generateWorker(options, ctx));',
    '    return { ...ctx, codes, styleModulesCodes };'
  ].join('\n')

  const patches = {
    'codegen/style/index.js': [
      [styleCodegen, splitStyleCodegen],
      [
        '    yield* (0, scopedClasses_1.generateStyleScopedClasses)(options, ctx);\n    yield* (0, modules_1.generateStyleModules)(options, ctx);\n    yield* generateCssVars(options, ctx);',
        '    yield* (0, scopedClasses_1.generateStyleScopedClasses)(options, ctx);\n    yield* generateCssVars(options, ctx);'
      ]
    ],
    'codegen/script/template.js': [
      [
        '    yield* generateTemplateCtx(options, selfType);',
        '    yield* options.styleModulesCodes;\n    yield* generateTemplateCtx(options, selfType);'
      ],
      [
        'names_1.names.RootEl, names_1.names.StyleModules]',
        'names_1.names.RootEl]'
      ]
    ],
    'plugins/vue-tsx.js': [
      [
        '            templateAndStyleCodes: [',
        '            styleModulesCodes: getGeneratedStyle()?.styleModulesCodes ?? [],\n            templateAndStyleCodes: ['
      ]
    ]
  }

  const directory = join(dirname(packagePath), 'lib')
  const files = await Promise.all(
    Object.entries(patches).map(async ([file, replacements]) => {
      const path = join(directory, file)
      const source = (await readFile(path, 'utf8')).replaceAll('\r\n', '\n')
      let patched = source

      for (const [before, after] of replacements) {
        if (patched.includes(after)) continue

        if (patched.split(before).length !== 2) {
          throw new Error(
            'Unexpected Vue language-core code generation in ' + file
          )
        }

        patched = patched.replace(before, after)
      }

      return { path, source, patched }
    })
  )

  await Promise.all(
    files
      .filter(({ source, patched }) => source !== patched)
      .map(({ path, patched }) => writeFile(path, patched))
  )
}

await patchVueLanguageCore()
