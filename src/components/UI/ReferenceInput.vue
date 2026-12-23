<template>
  <div
    class="markdown-editor"
    :class="$style.theme"
    @mousedown.left.self.prevent="focus()"
  >
    <EditorContent
      :editor="editor"
      :role="mode === 'search' ? 'combobox' : 'textbox'"
      :placeholder="placeholder"
      :dir="dir"
      :labelled-by="labelledBy"
      :test-id="testId"
      @keydown="emit('keydown', $event)"
      @keyup="emit('keyup', $event)"
      @before-input="emit('beforeInput', $event)"
      @focus="onFocus"
      @blur="onBlur"
      @layout-change="emit('layoutChange')"
    />
    <slot name="suggestions" :suggestions="suggestions" :popup-id="popupId">
      <DropdownSuggester
        v-if="suggestions"
        :popup-id="popupId"
        :is-shown="
          suggestions.shown.value && suggestions.candidates.value.length > 0
        "
        :width="380"
        :position="suggestions.position.value"
        :placement="mode === 'search' ? 'below' : 'above'"
        :teleport="mode !== 'search'"
        :candidates="suggestions.candidates.value"
        :shortcuts="suggestions.shortcuts.value"
        :show-keyboard-hints="keyboardRecentlyUsed"
        :selected-index="suggestions.selectedIndex.value"
        @select="suggestions.confirmCandidate"
        @continue-path="suggestions.continuePath"
        @append-effect="suggestions.appendEffect"
      />
    </slot>

    <span class="markdown-editor-announcement" aria-live="polite">{{
      announcement
    }}</span>
  </div>
</template>
<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  useId,
  watch,
  watchPostEffect
} from 'vue'

import { EditorContent, modes } from '@traq-flavored-markdown/editor-vue'
import '@traq-flavored-markdown/editor-vue/style.css'
import { useEventListener } from '@vueuse/core'

import DropdownSuggester from '/@/components/UI/DropdownSuggester/DropdownSuggester.vue'
import useRecentKeyboardInput from '/@/composables/dom/useRecentKeyboardInput'
import type { PreparePaste } from '/@/composables/messageComposer/usePaste'
import { useTraqInputAdapter } from '/@/composables/referenceInput/useTraqInputAdapter'
import useTraqReferenceInput from '/@/composables/referenceInput/useTraqReferenceInput'
import type { ReferenceInputAdapter } from '/@/lib/referenceInput/adapter'
import type { InputMode } from '/@/lib/references'
import {
  candidateLabel,
  candidateRowId
} from '/@/lib/suggestion/candidatePresentation'

const model = defineModel<string>({ default: '' })
const props = withDefaults(
  defineProps<{
    /** Fixed during this mount. */
    mode?: InputMode
    dir?: 'auto' | 'ltr' | 'rtl'
    adapter?: ReferenceInputAdapter
    placeholder?: string
    labelledBy?: string
    readonly?: boolean
    markdown?: boolean
    preparePaste?: PreparePaste
    documentKey?: string | number
    testId?: string
  }>(),
  { mode: 'message', placeholder: '', readonly: false, markdown: false }
)
const emit = defineEmits<{
  keydown: [event: KeyboardEvent]
  keyup: [event: KeyboardEvent]
  beforeInput: [event: InputEvent]
  focus: []
  blur: []
  layoutChange: []
}>()

const keyboardRecentlyUsed = useRecentKeyboardInput()
const popupId = useId()
const displayMode = () => (props.markdown ? modes.inline : modes.source)
const { editor, suggestions, settle } = useTraqInputAdapter(
  props.adapter ?? useTraqReferenceInput(),
  props.mode,
  {
    source: model.value,
    documentKey: props.documentKey,
    readonly: props.readonly,
    mode: displayMode(),
    update: source => {
      model.value = source
    },
    preparePaste: () => props.preparePaste
  }
)
const element = shallowRef<HTMLElement>()
onMounted(async () => {
  await nextTick()
  element.value = editor.element
})
watch([model, () => props.documentKey], ([source, key]) =>
  editor.setSource(source, key)
)
watch(displayMode, mode => editor.setMode(mode))
watch(
  () => props.readonly,
  value => editor.setReadonly(value)
)

let timer: ReturnType<typeof setTimeout> | undefined
useEventListener(element, 'compositionend', () => {
  timer = setTimeout(settle, 0)
})
onBeforeUnmount(() => clearTimeout(timer))

const active = computed(() =>
  suggestions.shown.value
    ? suggestions.candidates.value[suggestions.selectedIndex.value]
    : undefined
)
const announcement = computed(() => {
  const candidate = active.value
  return candidate
    ? candidateLabel(candidate.word, candidate.display) +
        '、' +
        (suggestions.selectedIndex.value + 1) +
        ' / ' +
        suggestions.candidates.value.length
    : ''
})

watchPostEffect(() => {
  const input = element.value
  if (!input) return

  const expanded =
    suggestions.shown.value && suggestions.candidates.value.length > 0
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-haspopup', 'grid')
  input.setAttribute('aria-expanded', String(expanded))
  if (expanded) input.setAttribute('aria-controls', popupId)
  else input.removeAttribute('aria-controls')
  if (active.value) {
    input.setAttribute(
      'aria-activedescendant',
      candidateRowId(popupId, active.value.word)
    )
  } else {
    input.removeAttribute('aria-activedescendant')
  }
})

const onFocus = () => {
  suggestions.update()
  emit('focus')
}

const onBlur = () => {
  suggestions.hide()
  emit('blur')
}

const focus = (position?: 'end') => {
  if (editor.element) editor.focus(position)
  else void nextTick(() => editor.focus(position))
}
defineExpose({
  focus,
  get element() {
    return editor.element
  },
  insertText(text: string, options?: { focus?: boolean }) {
    if (options?.focus !== false) focus()
    return editor.insert(text)
  },
  insertLineBreak: editor.insertLineBreak
})
</script>
<style lang="scss" module>
.theme {
  --tfm-editor-text: #{$theme-text-primary-default};
  --tfm-editor-accent: #{$theme-accent-primary-default};
  --tfm-editor-reference-bg: #{$theme-background-secondary-default};
  --tfm-editor-focus: #{$theme-accent-focus-default};
  --tfm-editor-muted: #{$theme-ui-secondary-default};
  --tfm-editor-border: #{$theme-background-secondary-border};
  --tfm-editor-spoiler-bg: color-mix(
    in srgb,
    #{$theme-text-primary-default} 10%,
    transparent
  );
}
</style>
