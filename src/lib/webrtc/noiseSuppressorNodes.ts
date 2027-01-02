import {
  NoiseGateWorkletNode,
  RnnoiseWorkletNode,
  SpeexWorkletNode,
  loadRnnoise,
  loadSpeex
} from '@sapphi-red/web-noise-suppressor'
import noiseGateWorkletPath from '@sapphi-red/web-noise-suppressor/noiseGateWorklet.js?url'
import rnnoiseWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'
import rnnoiseWorkletPath from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'
import rnnoiseSimdWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'
import speexWasmPath from '@sapphi-red/web-noise-suppressor/speex.wasm?url'
import speexWorkletPath from '@sapphi-red/web-noise-suppressor/speexWorklet.js?url'

import { RNNOISE_SAMPLE_RATE } from './noiseSuppression'

/** 取得に失敗してエラーページが返っても投げられず、そのまま使うと無音になる */
const checkWasm = (binary: ArrayBuffer) => {
  if (!WebAssembly.validate(binary)) {
    throw new Error('The noise suppressor could not be downloaded')
  }
  return binary
}

/**
 * 途中で止まった取得を待ち続けると、次に使うときも取得し直せない。
 * マイクは先に使い始めているので、遅い回線でも終わるように長く待つ
 */
const DOWNLOAD_TIMEOUT_MS = 60000
const withTimeout = () => ({ signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })

let rnnoiseWasmBinary: Promise<ArrayBuffer> | undefined
const loadRnnoiseWasmBinary = () => {
  rnnoiseWasmBinary ??= loadRnnoise(
    { url: rnnoiseWasmPath, simdUrl: rnnoiseSimdWasmPath },
    withTimeout()
  )
    .then(checkWasm)
    .catch(e => {
      rnnoiseWasmBinary = undefined
      throw e
    })
  return rnnoiseWasmBinary
}

let speexWasmBinary: Promise<ArrayBuffer> | undefined
const loadSpeexWasmBinary = () => {
  speexWasmBinary ??= loadSpeex({ url: speexWasmPath }, withTimeout())
    .then(checkWasm)
    .catch(e => {
      speexWasmBinary = undefined
      throw e
    })
  return speexWasmBinary
}

export const createRnnoiseNode = async (context: AudioContext) => {
  if (context.sampleRate !== RNNOISE_SAMPLE_RATE) {
    throw new Error(`RNNoise cannot be used at ${context.sampleRate} Hz`)
  }
  const [wasmBinary] = await Promise.all([
    loadRnnoiseWasmBinary(),
    context.audioWorklet.addModule(rnnoiseWorkletPath)
  ])
  return new RnnoiseWorkletNode(context, { wasmBinary, maxChannels: 2 })
}

export const createSpeexNode = async (context: AudioContext) => {
  const [wasmBinary] = await Promise.all([
    loadSpeexWasmBinary(),
    context.audioWorklet.addModule(speexWorkletPath)
  ])
  return new SpeexWorkletNode(context, { wasmBinary, maxChannels: 2 })
}

export const createNoiseGateNode = async (
  context: AudioContext,
  openThreshold: number
) => {
  await context.audioWorklet.addModule(noiseGateWorkletPath)
  const node = new NoiseGateWorkletNode(context, {
    openThreshold,
    holdMs: 90,
    maxChannels: 2
  })
  // 入力が一度でも途切れると二度と動かなくなるので、マイクがない間も無音を入れておく
  const silence = new ConstantSourceNode(context, { offset: 0 })
  silence.connect(node)
  silence.start()
  return node
}
