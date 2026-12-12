<template>
  <div>
    <div :class="$style.labelContainer">
      <label v-if="label" :for="id" :class="$style.label">
        {{ label }}
      </label>
      <span v-if="hasError" :class="$style.errorMessage">
        {{ errorMessage }}
      </span>
    </div>
    <div v-if="isEditing" :class="$style.inputWrapper">
      <FormInput
        ref="inputRef"
        v-model="localValue"
        :input-id="id"
        :class="$style.input"
        :max-length="maxLength"
        on-secondary
        :error-message="hasError ? '' : null"
        @input="emit('update:localValue', localValue)"
      />
      <button
        type="button"
        :class="$style.confirmButton"
        :aria-label="`${label}の編集を確定`"
        :disabled="hasError"
        @click="endEditing"
      >
        <AIcon name="check" mdi :size="20" aria-hidden="true" />
      </button>
    </div>
    <button
      v-else
      ref="editButton"
      type="button"
      :class="$style.valueWrapper"
      :aria-label="`${label}を編集`"
      :aria-describedby="valueId"
      @click="startEditing"
    >
      <span
        :id="valueId"
        :class="$style.value"
        :data-is-empty="localValue === ''"
        dir="auto"
      >
        {{ localValue || `${label}が設定されていません` }}
      </span>
      <AIcon
        name="pencil-outline"
        mdi
        :class="$style.editIcon"
        :size="20"
        aria-hidden="true"
      />
    </button>
  </div>
</template>

<script lang="ts" setup>
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import type { ComponentExposed } from 'vue-component-type-helpers'

import AIcon from '/@/components/UI/AIcon.vue'
import FormInput from '/@/components/UI/FormInput.vue'
import useLocalInput from '/@/composables/utils/useLocalInput'
import useToggle from '/@/composables/utils/useToggle'

const remoteValue = defineModel<string>({ required: true })
const id = useId()
const valueId = `${id}-value`

const props = withDefaults(
  defineProps<{
    label: string
    maxLength?: number
    errorMessage?: string | null
  }>(),
  {
    errorMessage: null
  }
)

const emit = defineEmits<{
  (e: 'update:localValue', value: string): void
}>()

const hasError = computed(() => props.errorMessage !== null)

const inputRef = ref<ComponentExposed<typeof FormInput> | null>(null)
const editButton = useTemplateRef('editButton')

const { localValue, isEditing } = useLocalInput(
  remoteValue,
  newValue => {
    remoteValue.value = newValue
    return true
  },
  true // キャンセルするUIがないため
)
const { open, close } = useToggle(isEditing)

const startEditing = async () => {
  open()
  await nextTick()
  if (isEditing.value) {
    inputRef.value?.focus()
  }
}

const endEditing = async () => {
  if (hasError.value) return

  close()
  await nextTick()
  editButton.value?.focus({ preventScroll: true })
}
</script>

<style lang="scss" module>
.labelContainer {
  display: flex;
  gap: 0px 8px;
  flex-wrap: wrap;
}
.label {
  @include color-ui-primary;
  font-weight: bold;
}
.errorMessage {
  color: $theme-accent-error-default;
}

.valueWrapper,
.confirmButton {
  cursor: pointer;

  &:focus-visible {
    outline: 2px solid $theme-accent-focus-default;
    outline-offset: -2px;
  }
}

.confirmButton {
  @include color-ui-primary-inactive;
  display: flex;
  flex-shrink: 0;
  margin-inline-start: 4px;

  &:not(:disabled):hover {
    @include color-ui-primary;
  }

  &:disabled {
    cursor: not-allowed;
  }
}

.editIcon {
  @include color-ui-primary-inactive;
  flex-shrink: 0;

  .valueWrapper:hover & {
    @include color-ui-primary;
  }
}

.inputWrapper {
  @include color-ui-primary;
  display: flex;
  align-items: center;
}
.input {
  flex: 1;
}

.valueWrapper {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
}
.value {
  @include color-ui-primary;
  flex: 1;
  height: 24px;
  // inputに合わせるため4pxの倍数でない
  margin: 3px 0;
  &[data-is-empty='true'] {
    @include color-ui-primary-inactive;
  }
  text-align: left;
}
</style>
