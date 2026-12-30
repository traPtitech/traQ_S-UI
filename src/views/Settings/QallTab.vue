<template>
  <section>
    <p v-if="isRestoringSlow && state.restoring" :class="$style.warning">
      保存した設定を読み込めていません。ここで変えた内容は保存されないので、traQを開いているほかのタブを閉じて、このページを再読み込みしてから変えてください。
    </p>
    <section :class="$style.element">
      <div :class="$style.contents">
        <div :class="$style.enable">
          <section :class="$style.section">
            <h3 :class="$style.heading">メッセージの読み上げ</h3>
            <p>
              Qallしているチャンネルに投稿されたメッセージを、既定のスピーカーから読み上げます。
            </p>
          </section>
          <AToggle
            v-if="isTtsSupported"
            v-model="state.isTtsEnabled"
            :class="$style.toggle"
          />
        </div>
        <p v-if="!isTtsSupported">
          利用している端末は読み上げに対応していません。
        </p>
        <div v-else-if="state.isTtsEnabled" :class="$style.contents">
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
          <!-- マイクを許可しなくても既定に戻せるよう、一覧がなくても出す -->
          <FormSelector
            v-model="state.audioOutputDeviceId"
            :options="audioOutputDeviceOptions"
          />
          <p v-if="needsPermission">
            ほかのデバイスは、入力デバイスの欄からマイクの使用を許可すると表示されます。
          </p>
          <p v-else-if="fetchFailed">デバイスが取得できませんでした。</p>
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
      <template v-else>
        <p>利用している端末はノイズゲートに対応していません。</p>
        <FormButton
          v-if="state.noiseGateThreshold > -100"
          label="ノイズゲートを無効にする"
          type="secondary"
          @click="state.noiseGateThreshold = -100"
        />
      </template>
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

import { useEventListener, useTimeout } from '@vueuse/core'

import { useLiveKitSDK } from '/@/composables/qall/useLiveKitSDK'
import { checkAudioWorkletSupport } from '/@/lib/dom/browser'
import { isSpeakerSelectable, masterVolumeToGain } from '/@/lib/qall/audio'
import { withOpenMicrophone } from '/@/lib/qall/openMicrophone'
import { getSpeechSynthesis } from '/@/lib/tts/speechSynthesis'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

type Option = { key: string; value: string }

/** 選んだものが今は使えなくても、選び直さずに見せる */
const withSelected = (options: Option[], selected: string, label: string) =>
  selected === '' || options.some(o => o.value === selected)
    ? options
    : [...options, { key: label, value: selected }]

const deviceOptions = (
  name: 'マイク' | 'スピーカー',
  devices: MediaDeviceInfo[],
  selected: string,
  isListKnown = true
) =>
  withSelected(
    [
      { key: `既定の${name}`, value: '' },
      ...devices
        // ''と同じものなので、前に選んでいたときだけ見せる
        .filter(d => d.deviceId !== 'default' || selected === 'default')
        .map(d => ({ key: d.label, value: d.deviceId }))
    ],
    selected,
    `選択中の${name}${isListKnown ? '（接続されていません）' : ''}`
  )

const useDevicesInfo = () => {
  const devices = ref<MediaDeviceInfo[]>([])
  const fetchFailed = ref(false)

  let lastList = 0
  let shownList = 0
  const showDeviceList = async () => {
    const list = ++lastList
    try {
      const listed = await navigator.mediaDevices.enumerateDevices()
      // 先に始めた取得が後から返ってきても、新しい一覧を戻さない
      if (list < shownList) return
      shownList = list
      devices.value = listed
    } catch {
      // 前の一覧があれば、見せ続ける
    }
    fetchFailed.value = devices.value.length === 0
  }
  let latestFetch: Promise<void> | undefined
  /**
   * 一覧を取り直す。待つ間に次の取得が始まったら、それも待つ。
   * 待たずにマイクを止めると、名前が分からないブラウザがある
   */
  const fetchDeviceList = () => {
    const fetching: Promise<void> = showDeviceList().then(() =>
      latestFetch === fetching ? undefined : latestFetch
    )
    latestFetch = fetching
    return fetching
  }

  const needsPermission = computed(() => {
    const inputs = devices.value.filter(d => d.kind === 'audioinput')
    return inputs.length > 0 && inputs.every(d => d.label === '')
  })

  const { addErrorToast } = useToastStore()
  let asking: AbortController | undefined
  /** 今の要求で、マイクを開けたか */
  let isMicrophoneOpened = false
  const stopAsking = () => asking?.abort()
  // 前面にないあいだ一覧を返さないブラウザがあるので、開いたマイクは待たずに止める。許可は戻ってからでも答えられる
  const stopIfHidden = () => {
    if (isMicrophoneOpened && document.visibilityState === 'hidden') {
      stopAsking()
    }
  }
  useEventListener(document, 'visibilitychange', stopIfHidden)
  onUnmounted(stopAsking)

  const requestPermission = async () => {
    stopAsking()
    isMicrophoneOpened = false
    const { signal } = (asking = new AbortController())
    const isOpened = await withOpenMicrophone(signal, async () => {
      isMicrophoneOpened = true
      stopIfHidden()
      await fetchDeviceList()
      if (!signal.aborted && needsPermission.value) await fetchDeviceList()
    })
    if (signal.aborted) return
    if (!isOpened) await fetchDeviceList()
    if (!signal.aborted && needsPermission.value) {
      addErrorToast(
        'マイクを使えませんでした。ブラウザの許可や、ほかのアプリが使っていないかを確認してください'
      )
    }
  }

  useEventListener(navigator.mediaDevices, 'devicechange', fetchDeviceList)
  void fetchDeviceList()

  const audioInputDevices = computed(() =>
    devices.value.filter(d => d.kind === 'audioinput')
  )
  // 許可する前はIDも名前も分からない
  const audioOutputDevices = computed(() =>
    devices.value.filter(d => d.kind === 'audiooutput' && d.deviceId !== '')
  )

  return {
    fetchFailed,
    needsPermission,
    isListKnown: computed(
      () => devices.value.length > 0 && !needsPermission.value
    ),
    requestPermission,
    audioInputDevices,
    audioOutputDevices
  }
}

const useVoices = () => {
  const { voiceName } = useRtcSettings()
  const speechSynthesis = getSpeechSynthesis()
  const getVoicesAndSetDefault = () => {
    // Androidではja_JPになる
    const voices =
      speechSynthesis?.getVoices().filter(v => /^ja([-_]|$)/i.test(v.lang)) ??
      []

    // 選んだ声がまだ読み込まれていないこともあるので、選んでいないときだけセットする
    if (voiceName.value === '') {
      const defaultVoice = voices.find(v => v.default) || voices[0]
      if (defaultVoice) {
        voiceName.value = defaultVoice.name
      }
    }

    return voices
  }

  const voices = ref(getVoicesAndSetDefault())
  const voiceOptions = computed(() =>
    withSelected(
      voices.value.map(v => ({
        key: `${v.name} (${v.lang})`,
        value: v.name
      })),
      voiceName.value,
      '選択中の声（利用できません）'
    )
  )

  // 設定画面を開くたびに増えないよう、閉じたら外す
  const updateVoices = () => {
    voices.value = getVoicesAndSetDefault()
  }
  speechSynthesis?.addEventListener?.('voiceschanged', updateVoices)
  onUnmounted(() => {
    speechSynthesis?.removeEventListener?.('voiceschanged', updateVoices)
  })

  return { isTtsSupported: speechSynthesis !== undefined, voiceOptions }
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
// ふつうはすぐに読み終わるので、開いた直後には出さない
const isRestoringSlow = useTimeout(1000)

const formatMasterVolume = (v: number) =>
  `${Math.round(masterVolumeToGain(v) * 100)}%`

const formatNoiseGateThreshold = (v: number) => `${v}dB`

const {
  fetchFailed,
  needsPermission,
  isListKnown,
  requestPermission,
  audioInputDevices,
  audioOutputDevices
} = useDevicesInfo()

const isAudioWorkletSupported = checkAudioWorkletSupport()

const audioInputDeviceOptions = computed(() =>
  deviceOptions('マイク', audioInputDevices.value, state.audioInputDeviceId)
)
const audioOutputDeviceOptions = computed(() =>
  deviceOptions(
    'スピーカー',
    audioOutputDevices.value,
    state.audioOutputDeviceId,
    isListKnown.value
  )
)
const { isTtsSupported, voiceOptions } = useVoices()

const { receivedAudio } = useLiveKitSDK()
const isOutputDeviceSelectable = computed(
  () => receivedAudio.value?.isSpeakerSelectable ?? isSpeakerSelectable()
)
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
.warning {
  color: $theme-accent-error-default;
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
