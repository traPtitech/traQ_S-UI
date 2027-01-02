<script setup lang="ts">
import { computed, useCssModule } from 'vue'

import AIcon from '/@/components/UI/AIcon.vue'

const props = defineProps({
  icon: {
    type: String,
    default: ''
  },
  label: {
    type: String,
    required: true
  },
  onClick: {
    type: Function,
    default: null
  },
  isOn: {
    type: Boolean,
    required: true
  },
  isStarting: {
    type: Boolean,
    default: false
  },
  inverted: {
    type: Boolean,
    default: false
  },
  mdi: {
    type: Boolean,
    default: true
  },
  onBackgroundColor: {
    type: String,
    default: 'white'
  }
})

const style = useCssModule()

const buttonClass = computed(() => ({
  [style.callControlButton]: true,
  [style.off]: !props.isOn
}))

const iconClass = computed(() => ({
  [style.icon]: true,
  [style.starting]: props.isStarting,
  [style.inverted]: props.inverted
}))

const buttonStyle = computed(() => ({
  backgroundColor: props.isOn ? props.onBackgroundColor : ''
}))

function handleClick() {
  props.onClick?.()
}
</script>

<template>
  <button
    :class="buttonClass"
    :style="buttonStyle"
    :title="label"
    :aria-label="label"
    :aria-busy="isStarting"
    @click="handleClick"
  >
    <AIcon v-if="icon" :name="icon" :mdi="mdi" :size="32" :class="iconClass" />
  </button>
</template>

<style lang="scss" module>
.callControlButton {
  flex-shrink: 0;
  width: 64px;
  height: 64px;
  border-radius: 50%;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.3s;
  color: white;
}

.callControlButton.off {
  background-color: #49535b;
}

.callControlButton:hover {
  opacity: 0.85;
}

.icon {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.inverted {
  filter: invert(1);
}

.starting {
  animation: starting 1s ease-in-out infinite alternate;
}

@keyframes starting {
  to {
    opacity: 0.3;
  }
}
</style>
