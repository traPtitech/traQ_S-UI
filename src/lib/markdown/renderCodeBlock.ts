import { mdiChevronDown, mdiContentCopy } from '@mdi/js'

const MAX_LINES = 5

const icon = (path: string) =>
  `<svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="${path}"/></svg>`

const copyButton = `<button type="button" class="code-copy" aria-label="コードをコピー" title="copy">${icon(mdiContentCopy)}</button>`
const foldButton = `<button type="button" class="code-toggle" aria-expanded="false">${icon(mdiChevronDown)}<span>さらに表示</span></button>`

// source は行数の判定にのみ使い、本文にはレンダラーがエスケープ済みの HTML を使う。
export const renderCodeBlock = (source: string, html: string) => {
  const lines = source.replace(/\n\n?$/, '').split('\n', MAX_LINES + 1)
  const foldable = lines.length > MAX_LINES

  return (
    `<div class="code-block"${foldable ? ' data-is-fold="true"' : ''}>` +
    html.trimEnd() +
    (foldable ? foldButton : '') +
    copyButton +
    '</div>\n'
  )
}
