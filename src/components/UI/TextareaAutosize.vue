<template>
  <textarea
    ref="textareaEle"
    :value="modelValue"
    :class="$style.textarea"
    :readonly="readonly"
    :placeholder="placeholder"
    :rows="rows"
    :name="name"
    dir="auto"
    @input="onInput"
    @beforeinput="e => emit('beforeInput', e)"
    @keydown="e => emit('keydown', e)"
    @keyup="e => emit('keyup', e)"
    @focus="emit('focus')"
    @blur="emit('blur')"
    @paste="e => emit('paste', e)"
  />
</template>

<script lang="ts" setup>
import { ref } from 'vue'

import useTextareaAutosizeFallback from '/@/composables/dom/useTextareaAutosizeFallback'
import useOnInput from '/@/composables/useOnInput'

const modelValue = defineModel<string>({
  required: true
})

defineProps<{
  readonly?: boolean
  placeholder?: string
  rows?: string
  name?: string
}>()

const emit = defineEmits<{
  (e: 'beforeInput', _val: Event): void
  (e: 'keydown', _val: KeyboardEvent): void
  (e: 'keyup', _val: KeyboardEvent): void
  (e: 'focus'): void
  (e: 'blur'): void
  (e: 'paste', _val: ClipboardEvent): void
}>()

const onInput = useOnInput(modelValue)

const textareaEle = ref<HTMLTextAreaElement | null>(null)

useTextareaAutosizeFallback(textareaEle, modelValue)

const focus = () => {
  textareaEle.value?.focus()
}

defineExpose({ focus, textareaEle })
</script>

<style lang="scss" module>
.textarea {
  field-sizing: content;
  resize: none;
  min-height: calc(v-bind('rows ?? 2') * 1lh);
}
</style>
