<template>
  <section>
    <section :class="$style.element">
      <div :class="$style.contents">
        <div :class="$style.enable">
          <section :class="$style.section">
            <h3 :class="$style.heading">メッセージの読み上げ</h3>
            <p>Qallしているチャンネルに投稿されたメッセージを読み上げます。</p>
          </section>
          <AToggle v-model="state.isTtsEnabled" :class="$style.toggle" />
        </div>
        <div v-if="state.isTtsEnabled" :class="$style.contents">
          <FormSelector
            v-if="voiceOptions.length > 0"
            v-model="state.voiceName"
            label="読み上げボイスの種類"
            :options="voiceOptions"
            :class="$style.option"
          />
          <p v-else>読み上げ音声の声の種類が取得できませんでした。</p>
          <FormInput
            v-model="state.voicePitch"
            label="ピッチ"
            type="number"
            step="0.1"
            :class="$style.option"
          />
          <FormInput
            v-model="state.voiceRate"
            label="速度"
            type="number"
            step="0.1"
            :class="$style.option"
          />
          <FormInput
            v-model="state.voiceVolume"
            label="音量"
            type="number"
            step="0.1"
            :class="$style.option"
          />
        </div>
      </div>
    </section>
    <section :class="$style.element">
      <h3 :class="$style.heading">入力デバイス</h3>
      <div>
        <FormButton
          v-if="needsPermission"
          label="マイクの使用を許可してデバイスを表示"
          type="secondary"
          @click="requestPermission"
        />
        <FormSelector
          v-else-if="!fetchFailed && audioInputDevices.length > 0"
          v-model="state.audioInputDeviceId"
          :options="audioInputDeviceOptions"
        />
        <p v-else>デバイスが取得できませんでした。</p>
      </div>
    </section>
    <section :class="$style.element">
      <h3 :class="$style.heading">出力デバイス</h3>
      <div>
        <template v-if="isOutputDeviceSelectable">
          <p v-if="needsPermission">
            入力デバイスの欄からマイクの使用を許可すると表示されます。
          </p>
          <FormSelector
            v-else-if="!fetchFailed && audioOutputDevices.length"
            v-model="state.audioOutputDeviceId"
            :options="audioOutputDeviceOptions"
          />
          <p v-else>デバイスが取得できませんでした。</p>
        </template>
        <p v-else>
          このブラウザでは出力デバイスを選べません。端末やブラウザの設定で選ばれているデバイスから再生されます。
        </p>
      </div>
    </section>
    <section :class="$style.element">
      <h3 :class="$style.heading">マスターボリューム</h3>
      <FormRangeWithValue
        v-model="state.masterVolume"
        max-text="200%"
        :min="0"
        :max="1"
        :interval="0.005"
        :format="formatMasterVolume"
      />
    </section>
    <section :class="$style.element">
      <h3 :class="$style.heading">ノイズゲート</h3>
      <p>
        マイクに入力された音が指定した音量以下だった場合にミュートします。
        -100dBにすると無効になります。
      </p>
      <FormRangeWithValue
        v-if="isAudioWorkletSupported"
        v-model="state.noiseGateThreshold"
        max-text="-100dB"
        :min="-100"
        :max="0"
        :interval="1"
        :format="formatNoiseGateThreshold"
        :class="$style.noiseGate"
      />
      <p v-else>利用している端末はノイズゲートに対応していません。</p>
    </section>
    <NoiseSuppression
      v-model="state.noiseSuppression"
      :class="$style.element"
    />
    <p :class="$style.note">
      入力デバイス・ノイズゲート・ノイズ抑制の変更は、次に通話に参加したときから反映されます。
    </p>
  </section>
</template>

<script lang="ts">
import { computed, onUnmounted, reactive, ref } from 'vue'

import { checkAudioWorkletSupport } from '/@/lib/dom/browser'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

const useDevicesInfo = () => {
  const { ensureDeviceIds, selectAvailableAudioInput } = useRtcSettings()
  const devices = ref<MediaDeviceInfo[]>([])
  const fetchFailed = ref(false)

  const fetchDeviceList = async () => {
    try {
      devices.value = await navigator.mediaDevices.enumerateDevices()
    } catch (_) {
      fetchFailed.value = true
      return
    }
    fetchFailed.value = devices.value.length === 0
  }

  const needsPermission = computed(() => {
    const inputs = devices.value.filter(d => d.kind === 'audioinput')
    return inputs.length > 0 && inputs.every(d => d.label === '')
  })

  const { addErrorToast } = useToastStore()
  const requestPermission = async () => {
    // 使っている間しか名前を返さないブラウザがあるので、マイクを開いている間の一覧を使う
    const listed = await ensureDeviceIds()
    if (listed) {
      devices.value = listed
      fetchFailed.value = listed.length === 0
    } else {
      await fetchDeviceList()
    }
    if (needsPermission.value) {
      addErrorToast(
        'マイクを使えませんでした。ブラウザの許可や、ほかのアプリが使っていないかを確認してください'
      )
    }
  }

  fetchDeviceList().then(() => {
    if (!fetchFailed.value && !needsPermission.value) {
      selectAvailableAudioInput(devices.value)
    }
  })

  const audioInputDevices = computed(() =>
    devices.value.filter(d => d.kind === 'audioinput')
  )
  const audioOutputDevices = computed(() =>
    devices.value.filter(d => d.kind === 'audiooutput')
  )
  const videoInputDevices = computed(() =>
    devices.value.filter(d => d.kind === 'videoinput')
  )

  return {
    devices,
    fetchFailed,
    needsPermission,
    requestPermission,
    audioInputDevices,
    audioOutputDevices,
    videoInputDevices
  }
}

const useVoices = () => {
  const { voiceName } = useRtcSettings()
  const getVoicesAndSetDefault = () => {
    const voices = speechSynthesis.getVoices().filter(v => v.lang === 'ja-JP')

    const isAlreadySet = voices.some(v => v.name === voiceName.value)
    if (!isAlreadySet) {
      // デフォルトをセットする
      const defaultVoice = voices.find(v => v.default) || voices[0]
      if (defaultVoice) {
        voiceName.value = defaultVoice.name
      }
    }

    return voices
  }

  const voices = ref(getVoicesAndSetDefault())
  const voiceOptions = computed(() =>
    voices.value.map(v => ({
      key: `${v.name} (${v.lang})`,
      value: v.name
    }))
  )

  // 設定画面を開くたびに増えないよう、閉じたら外す
  const updateVoices = () => {
    voices.value = getVoicesAndSetDefault()
  }
  speechSynthesis.addEventListener?.('voiceschanged', updateVoices)
  onUnmounted(() => {
    speechSynthesis.removeEventListener?.('voiceschanged', updateVoices)
  })

  return voiceOptions
}
</script>

<script lang="ts" setup>
import NoiseSuppression from '/@/components/Settings/QallTab/NoiseSuppression.vue'
import AToggle from '/@/components/UI/AToggle.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import FormInput from '/@/components/UI/FormInput.vue'
import FormRangeWithValue from '/@/components/UI/FormRangeWithValue.vue'
import FormSelector from '/@/components/UI/FormSelector.vue'

const state = reactive(useRtcSettings())

const formatMasterVolume = (v: number) =>
  `${Math.round(state.masterVolume * 200)}%`

const formatNoiseGateThreshold = (v: number) => `${v}dB`

const {
  fetchFailed,
  needsPermission,
  requestPermission,
  audioInputDevices,
  audioOutputDevices
} = useDevicesInfo()

const isAudioWorkletSupported = checkAudioWorkletSupport()

const audioInputDeviceOptions = computed(() => {
  const options = audioInputDevices.value.map(d => ({
    key: d.label,
    value: d.deviceId
  }))
  const selected = state.audioInputDeviceId
  if (selected !== '' && options.every(o => o.value !== selected)) {
    options.push({
      key: '選択中のマイク（接続されていません）',
      value: selected
    })
  }
  return options
})

const audioOutputDeviceOptions = computed(() =>
  audioOutputDevices.value.map(d => ({
    key: d.label,
    value: d.deviceId
  }))
)

const voiceOptions = useVoices()

const isOutputDeviceSelectable =
  typeof AudioContext !== 'undefined' &&
  typeof (AudioContext.prototype as { setSinkId?: unknown }).setSinkId ===
    'function'
</script>

<style lang="scss" module>
.heading {
  margin-bottom: 4px;
}
.element {
  margin: 24px 0;
}
.enable {
  display: flex;
  align-items: center;
  .section {
    flex: 1;
  }
  .toggle {
    margin-left: 24px;
  }
}
.option {
  font-size: 12px;
}
.noiseGate {
  margin-top: 4px;
}
.note {
  @include color-ui-secondary;
  @include size-caption;
}
.contents {
  display: flex;
  flex-direction: column;
  row-gap: 16px;
}
</style>
