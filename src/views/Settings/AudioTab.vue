<template>
  <div :class="$style.container">
    <h2>音声ファイル管理</h2>

    <div :class="$style.content">
      <div :class="$style.fileSection">
        <input
          ref="fileInput"
          type="file"
          accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
          style="display: none"
          @change="handleFileSelect"
        />

        <FormButton
          label="音声ファイルを選択"
          type="secondary"
          icon="plus"
          mdi
          :disabled="isUploading"
          @click="openFileDialog"
        />
        <p>{{ supportedSounds }}</p>
      </div>
      <div v-if="selectedFile" :class="$style.fileInfo">
        <p>選択されたファイル: {{ selectedFile.name }}</p>
        <div :class="$style.nameInput">
          <label for="audioName">ファイル名: </label>
          <input
            id="audioName"
            v-model="audioName"
            type="text"
            placeholder="音声ファイルの名前を入力"
            required
          />
        </div>
        <div v-if="stampId" :class="$style.chosenStamp">
          <AStamp :stamp-id="stampId" :size="32" />
          <FormButton
            label="スタンプを外す"
            type="secondary"
            @click="stampId = ''"
          />
        </div>
        <div ref="stampPickerButton">
          <FormButton
            label="アイコンスタンプを選択 (任意)"
            type="secondary"
            icon="plus"
            mdi
            @click="toggleStampPicker"
          />
        </div>
        <FormButton
          label="アップロード"
          type="primary"
          :disabled="!audioName || isUploading"
          @click="handleUpload"
        />
      </div>
    </div>

    <!-- サウンド一覧の表示 -->
    <div v-if="soundboardList.length" :class="$style.listSection">
      <h3>登録されている音声一覧</h3>
      <ul>
        <li
          v-for="item in soundboardList"
          :key="item.soundId"
          :class="$style.soundItem"
        >
          <!-- 音声の名前表示 -->
          <span>{{ item.soundName }}</span>
          <!-- Stampアイコンなど表示したければ、stampIdとcreatorId等も表示 -->
          <AStamp v-if="item.stampId" :stamp-id="item.stampId" :size="20" />
        </li>
      </ul>
    </div>
  </div>
</template>

<script lang="ts" setup>
// Qall関連のcomposableを利用
import type { SoundboardItem } from '@traptitech/traq'

import { onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue'

import { isAxiosError } from 'axios'

import AStamp from '/@/components/UI/AStamp.vue'
import FormButton from '/@/components/UI/FormButton.vue'
import apis from '/@/lib/apis'
import { useStampHistory } from '/@/store/domain/stampHistory'
import { useStampRecommendations } from '/@/store/domain/stampRecommendations'
import { useStampPalettesStore } from '/@/store/entities/stampPalettes'
import { useStampsStore } from '/@/store/entities/stamps'
import { useStampPickerInvoker } from '/@/store/ui/stampPicker'
// UI imports
import { useToastStore } from '/@/store/ui/toast'

/** サーバーが受け付ける名前の長さ */
const soundNameMaxLength = 32
const supportedSounds = '30秒以内の mp3 / wav / ogg に対応しています'

// UI・状態
const fileInput = ref<HTMLInputElement | null>(null)
const selectedFile = ref<File | null>(null)
const audioName = ref('')
const isUploading = ref(false)

// StampPicker関連
// 設定画面を直接開くと、まだ読み込まれていない
useStampsStore().fetchStamps()
useStampPalettesStore().fetchStampPalettes()
useStampHistory().fetchStampHistory()
useStampRecommendations().fetchStampRecommendations()
const stampId = ref('')
const stampPickerButton = useTemplateRef<HTMLButtonElement>('stampPickerButton')
const {
  isThisOpen: isStampPickerOpen,
  toggleStampPicker,
  closeStampPicker
} = useStampPickerInvoker(
  async stampData => {
    stampId.value = stampData.id
  },
  stampPickerButton,
  false,
  'bottom-left'
)
onBeforeUnmount(() => {
  if (isStampPickerOpen.value) closeStampPicker()
})

const soundboardList = ref<SoundboardItem[]>([])

// エラーメッセージなどUI表示
const { addErrorToast, addSuccessToast } = useToastStore()

/**
 * ファイル選択ダイアログを開く
 */
const openFileDialog = () => {
  if (!fileInput.value) return
  // 直した同じ名前のファイルも選び直せるようにする
  fileInput.value.value = ''
  fileInput.value.click()
}

/**
 * 選択されたファイルをstateに保存
 */
const handleFileSelect = (event: Event) => {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return

  selectedFile.value = file
  audioName.value = Array.from(file.name.replace(/\.[^/.]+$/, ''))
    .slice(0, soundNameMaxLength)
    .join('')
}

/**
 * アップロードボタン押下時
 */
const handleUpload = async () => {
  if (isUploading.value) return
  if (!selectedFile.value) {
    addErrorToast('音声ファイルが指定されていません')
    return
  }
  const name = audioName.value.trim()
  if (!name) {
    addErrorToast('音声名が指定されていません')
    return
  }
  // サーバーと同じく、絵文字なども1文字と数える
  if (Array.from(name).length > soundNameMaxLength) {
    addErrorToast(`音声名は${soundNameMaxLength}文字以内にしてください`)
    return
  }
  isUploading.value = true
  try {
    await apis.postSoundboard(
      selectedFile.value,
      name,
      stampId.value || undefined
    )
    addSuccessToast('アップロードが完了しました')
    resetUploadForm()
    void loadSoundboardList()
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[Soundboard] failed to upload', e)
    addErrorToast(
      isAxiosError(e) && e.response?.status === 400
        ? `アップロードできない音声です (${supportedSounds})`
        : 'アップロードに失敗しました'
    )
  } finally {
    isUploading.value = false
  }
}

const resetUploadForm = () => {
  selectedFile.value = null
  audioName.value = ''
  stampId.value = ''
}

let lastLoad = 0
/** 今の一覧を取った回。それより前に始めた取得の結果は古い */
let shownLoad = 0

/**
 * サウンド一覧を読み込み
 */
const loadSoundboardList = async () => {
  const load = ++lastLoad
  try {
    const list = (await apis.getSoundboardList()).data
    if (load < shownLoad) return
    shownLoad = load
    soundboardList.value = list
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[Soundboard] failed to load the list', e)
    // 後から始めた取得が、結果を知らせる
    if (load < lastLoad) return
    addErrorToast('サウンド一覧の取得に失敗しました')
  }
}

onMounted(() => {
  loadSoundboardList()
})
</script>

<style lang="scss" module>
.container {
  padding: 16px;
}
.content {
  margin-top: 16px;
}
.fileSection {
  margin-bottom: 16px;
}
.fileInfo {
  margin-top: 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.nameInput,
.chosenStamp {
  display: flex;
  align-items: center;
  gap: 8px;

  input {
    padding: 4px 8px;
    border: 1px solid #ccc;
    border-radius: 4px;
    width: 300px;
  }
}

/* 音声一覧 */
.listSection {
  margin-top: 16px;
  margin-bottom: 24px;

  ul {
    list-style: none;
    padding: 0;
  }
}
.soundItem {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
}
</style>
