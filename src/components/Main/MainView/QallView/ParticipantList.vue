<script setup lang="ts">
import type { User } from '@traptitech/traq'

import { computed } from 'vue'

import UserIcon from '/@/components/UI/UserIcon.vue'
import type { ParticipantDevice } from '/@/composables/qall/useQall'
import { useQallVolume } from '/@/composables/qall/useQallVolume'

const { participant, device } = defineProps<{
  participant: User
  device: ParticipantDevice
}>()

const { getVolume, isVolumeSaved, setVolume } = useQallVolume()

const deviceLabel = computed(() => {
  if (device.isLocal) return 'この端末'
  const { number, count } = device.position
  return count > 1 ? `端末${number}` : undefined
})
// 自分の音は鳴らさないので、音量は変えられない
const hasVolume = computed(() => !device.isLocal && !!device.microphone)
const volumeLabel = computed(() =>
  isVolumeSaved(device)
    ? `${participant.displayName} の音量`
    : `${participant.displayName} (${deviceLabel.value}) の音量 (通話中のみ)`
)

const minValue = 0
const maxValue = 2
const volume = computed(() => getVolume(device))

const sliderStyle = computed(() => {
  const percent = ((volume.value - minValue) / (maxValue - minValue)) * 100
  // TODO ここもSCSS変数でかける？
  return {
    background: `
      linear-gradient(to right,
        #005BAC 0%,
        #005BAC ${percent}%,
        #ced6db ${percent}%,
        #ced6db 100%)
    `
  }
})
const onInput = (e: Event) => {
  if (!(e.target instanceof HTMLInputElement)) return
  setVolume(device, Number(e.target.value))
}
</script>

<template>
  <div :class="$style.container">
    <div :class="$style.leftSide">
      <UserIcon :size="40" :user-id="participant.id" />
      <bdi :class="$style.userName" :title="participant.displayName">
        {{ participant.displayName }}
      </bdi>
      <span v-if="deviceLabel" :class="$style.deviceLabel">
        {{ deviceLabel }}
      </span>
      <!-- TODO: Qall: ミュートを実装する -->
    </div>
    <div :class="$style.rightSide">
      <input
        v-if="hasVolume"
        :value="volume"
        type="range"
        :min="minValue"
        :max="maxValue"
        step="0.01"
        :style="sliderStyle"
        :class="$style.volumeSlider"
        :title="volumeLabel"
        :aria-label="volumeLabel"
        @input="onInput"
        @touchstart.stop
      />
    </div>
  </div>
</template>

<style lang="scss" module>
.container {
  gap: 8px;
  padding: 8px;
  border-bottom: 1px solid rgba(206, 214, 219, 0.2);
  display: flex;
  justify-content: space-between;
  align-items: center;
  &:last-child {
    border-bottom: none;
  }
  @include background-primary;
}

.leftSide {
  min-width: 0;
  display: flex;
  align-items: center;
}

// 長い名前で、音量をはみ出させない
.userName {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 24px;
  margin-left: 12px;
}

.deviceLabel {
  flex-shrink: 0;
  margin-left: 8px;
  @include color-ui-secondary;
  @include size-caption;
}

.rightSide {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
}

.volumeSlider {
  width: 100px;
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
  background: transparent;
  border-radius: 8px;

  &::-webkit-slider-runnable-track {
    -webkit-appearance: none;
    width: 100%;
    height: 8px;
    border-radius: 8px;
  }
  &::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 16px;
    height: 16px;
    background: $theme-ui-primary-default;
    border-radius: 8px;
    cursor: pointer;
    margin-top: -4px;
  }
  &::-moz-range-track {
    -moz-appearance: none;
    width: 100%;
    height: 8px;
    border-radius: 8px;
  }
  &::-moz-range-thumb {
    -moz-appearance: none;
    width: 16px;
    height: 16px;
    background: $theme-ui-primary-default;
    border-radius: 8px;
    cursor: pointer;
  }
  &::-ms-track {
    width: 100%;
    height: 8px;
    background: transparent;
    border-color: transparent;
    color: transparent;
  }
  &::-ms-fill-lower {
    border-radius: 8px;
  }
  &::-ms-fill-upper {
    border-radius: 8px;
  }
  &::-ms-thumb {
    width: 16px;
    height: 16px;
    background: $theme-ui-primary-default;
    border-radius: 8px;
    cursor: pointer;
  }
}
</style>
