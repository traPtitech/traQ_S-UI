import type { VirtualizerOptions } from '@tanstack/vue-virtual'

export const measureElementHeight = (
  element: Element,
  entry?: ResizeObserverEntry
) =>
  entry?.borderBoxSize?.[0]?.blockSize ??
  element.getBoundingClientRect().height / (element.currentCSSZoom ?? 1)

export const measureRow: NonNullable<
  VirtualizerOptions<HTMLElement, HTMLElement>['measureElement']
> = (element, entry, instance) => {
  // ref は親要素が DOM に接続される前にも呼ばれる。
  // 接続前の高さ 0 をキャッシュすると描画範囲がずれるため、
  // キャッシュ済みの高さか推定される高さを使う。
  const useCachedSize =
    instance.options.useCachedMeasurements || (!entry && !element.isConnected)

  if (!entry || useCachedSize) {
    const index = instance.indexFromElement(element)
    const cachedSize = instance.itemSizeCache.get(
      instance.options.getItemKey(index)
    )

    if (useCachedSize) {
      return cachedSize ?? instance.options.estimateSize(index)
    }

    if (cachedSize !== undefined) return cachedSize
  }

  // 通常の表示と開閉アニメーションで行の位置を揃えるために端数も保持
  return measureElementHeight(element, entry)
}
