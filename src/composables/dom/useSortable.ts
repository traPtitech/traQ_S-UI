import { type Ref, watch } from 'vue'

import Sortable from 'sortablejs'

type Options = Omit<
  Sortable.Options,
  'dataIdAttr' | 'draggable' | 'group' | 'onUpdate' | 'store'
>

export const useSortable = (
  container: Readonly<Ref<HTMLElement | null>>,
  onReorder: (ids: string[]) => void,
  options: Options = {}
) => {
  watch(
    container,
    (element, _, onCleanup) => {
      if (!element) return

      const sortable = Sortable.create(element, {
        animation: 150,
        ...options,
        draggable: '>[data-id]',
        onUpdate: ({ item, oldIndex }) => {
          if (oldIndex === undefined) return

          const ids = sortable.toArray()

          // Vue が並べ替え前の DOM を基準に差分を適用できるようにする
          item.remove()
          element.insertBefore(item, element.children.item(oldIndex))
          onReorder(ids)
        }
      })

      onCleanup(() => sortable.destroy())
    },
    { immediate: true, flush: 'post' }
  )
}
