import {
  type Editor,
  type EditorMode,
  useMarkdownEditor
} from '@traq-flavored-markdown/editor-vue'

import type { ReferenceInputAdapter } from '/@/lib/referenceInput/adapter'
import type { InputMode, Reference } from '/@/lib/references'

import type { PreparePaste } from '../messageComposer/usePaste'

export function useTraqInputAdapter(
  host: ReferenceInputAdapter,
  mode: InputMode,
  options: {
    source: string
    documentKey?: string | number | undefined
    readonly: boolean
    mode: EditorMode
    preparePaste: () => PreparePaste | undefined
    update(source: string): void
  }
) {
  const message = mode === 'message'
  let deferred: (() => void) | undefined
  const editor: Editor<Reference> = useMarkdownEditor<Reference>({
    source: options.source,
    documentKey: options.documentKey,
    singleLine: !message,
    readonly: options.readonly,
    mode: options.mode,
    config: {
      markdown: host.markdown,
      references: {
        label: host.label,
        editText: reference => reference.raw,
        codec: {
          *scan(source) {
            let offset = 0

            for (const part of host.references.parse(source, mode)) {
              const from = offset
              offset += host.references.serialize([part]).length

              if (part.type === 'reference') {
                yield { from, to: offset, reference: part.reference }
              }
            }
          },
          encode: reference =>
            host.references.serialize([{ type: 'reference', reference }])
        },
        ...(message ? { normalize: host.references.normalize } : {})
      },
      clipboard: {
        copy: ({ data, parts }) => host.clipboard.write(data, parts, mode),
        paste({ data, text, snapshot }) {
          const parts = host.clipboard.read(data, mode)
          if (parts) return parts

          const plan = options.preparePaste()?.({
            clipboardData: data as DataTransfer
          })
          if (plan?.type === 'handled') return ''

          const { document, selection } = snapshot
          const convert = (value: string) =>
            message && value
              ? (host.clipboard.fromText?.(
                  value,
                  document.text.slice(0, selection.from),
                  document.text.slice(selection.to)
                ) ?? value)
              : value
          const value = plan?.text ?? text
          return typeof value === 'string'
            ? convert(value)
            : value.then(convert)
        }
      },
      keymap: event => suggestions.onKeyDown(event)
    },
    // eslint-disable-next-line no-console
    onError: error => console.error('エディタの処理に失敗しました', error),
    onChange({ previous, current, origin }) {
      if (
        origin !== 'external' &&
        current.document.source !== previous.document.source
      ) {
        options.update(current.document.source)
      }

      suggestions.update()
    }
  })

  const suggestions = host.suggestions({
    editor: () => editor,
    mode: () => mode,
    analyze: host.markdown.analyze,
    isComposing: () => editor.composing,
    finishComposition: action => {
      deferred = action
      editor.element?.blur()
    }
  })

  function settle() {
    const action = deferred
    deferred = undefined
    suggestions.update()
    action?.()
  }

  return { editor, suggestions, settle }
}
