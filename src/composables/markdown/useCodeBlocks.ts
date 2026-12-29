import { type ObjectDirective, useId } from 'vue'

import useCopyText from '/@/composables/toast/useCopyText'

const setExpanded = (
  block: HTMLElement,
  button: HTMLElement,
  expanded: boolean
) => {
  block.dataset['isFold'] = String(!expanded)
  button.setAttribute('aria-expanded', String(expanded))

  const label = button.querySelector('span')
  if (label) label.textContent = expanded ? '折りたたむ' : 'さらに表示'
}

export const useCodeBlocks = (props: {
  getExpandedCodeBlocks?: () => Set<number> | undefined
}) => {
  const prefix = useId()
  const { copyText } = useCopyText()

  // 表示ごとの ID と開閉状態は共有する HTML に含めず、行の初回計測前に復元する。
  const restore = (root: HTMLElement) => {
    const blocks = root.querySelectorAll<HTMLElement>(
      '.code-block[data-is-fold]'
    )

    blocks.forEach((block, index) => {
      const pre = block.querySelector('pre')
      const button = block.querySelector<HTMLElement>('.code-toggle')
      if (!pre || !button) return

      block.dataset['codeIndex'] = String(index)
      pre.id = `${prefix}-code-${index}`
      button.setAttribute('aria-controls', pre.id)

      if (props.getExpandedCodeBlocks?.()?.has(index)) {
        setExpanded(block, button, true)
      }
    })
  }

  const vCodeBlocks: ObjectDirective<HTMLElement, string> = {
    beforeMount: restore,
    updated(el, { value, oldValue }) {
      if (value !== oldValue) restore(el)
    }
  }

  const handleCodeClick = (event: MouseEvent) => {
    const target = event.target
    if (!(target instanceof Element)) return false

    const block = target.closest<HTMLElement>('.code-block')
    if (!block) return false

    if (target.closest('.code-copy')) {
      const text = block.querySelector('pre')?.textContent?.replace(/\n$/, '')
      if (text) void copyText(text, 'コード')

      return true
    }

    const button = block.querySelector<HTMLElement>('.code-toggle')
    if (!button) return false

    const expand = block.dataset['isFold'] === 'true'
    if (!expand && !button.contains(target)) return false

    setExpanded(block, button, expand)

    const index = Number(block.dataset['codeIndex'])
    const expanded = props.getExpandedCodeBlocks?.()
    if (expand) expanded?.add(index)
    else expanded?.delete(index)

    return true
  }

  return { vCodeBlocks, handleCodeClick }
}
