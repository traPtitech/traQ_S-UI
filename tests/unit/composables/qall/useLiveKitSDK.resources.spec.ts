import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import ts from 'typescript'

// 通話の資源をCallSessionの外に持たないことを、ソースの形で確かめる
const sourcePath = resolve(
  __dirname,
  '../../../../src/composables/qall/useLiveKitSDK.ts'
)
const source = ts.createSourceFile(
  sourcePath,
  readFileSync(sourcePath, 'utf8'),
  ts.ScriptTarget.Latest,
  true
)

const isFunctionInitializer = (node: ts.Expression | undefined) =>
  !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))

const topLevelState = () =>
  source.statements.flatMap(statement =>
    ts.isVariableStatement(statement)
      ? statement.declarationList.declarations
          .filter(d => !isFunctionInitializer(d.initializer))
          .map(d => d.name.getText())
      : []
  )

const enclosingFunctionName = (node: ts.Node) => {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text
    if (
      (ts.isArrowFunction(p) || ts.isFunctionExpression(p)) &&
      ts.isVariableDeclaration(p.parent)
    ) {
      return p.parent.name.getText()
    }
  }
  return '<top-level>'
}

const findFunction = (name: string) => {
  let found: ts.Node | undefined
  const visit = (node: ts.Node) => {
    if (
      (ts.isFunctionDeclaration(node) && node.name?.text === name) ||
      (ts.isVariableDeclaration(node) &&
        node.name.getText() === name &&
        isFunctionInitializer(node.initializer))
    ) {
      found = node
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  if (!found) throw new Error(`${name} is not found`)
  return found
}

const collect = (match: (node: ts.Node) => string | undefined) => {
  const result: string[] = []
  const visit = (node: ts.Node) => {
    const label = match(node)
    if (label) result.push(`${label} in ${enclosingFunctionName(node)}`)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return result
}

const acquiringCall =
  /^(navigator\.mediaDevices\.(getUserMedia|getDisplayMedia)|createLocalScreenTracks|getMicrophoneStream|createImageBitmap|URL\.createObjectURL|requestAnimationFrame|setTimeout|setInterval|document\.createElement|window\.addEventListener|.*\.publishTrack|.*\.connect|.*\.startProcessing)$/
const acquiringConstructor =
  /^(AudioContext|ExtendedAudioContext|AudioStreamMixer|Room|VirtualBackgroundProcessor|LocalAudioTrack|LocalVideoTrack|CameraTrack|OffscreenCanvas|CallSession)$/

describe('useLiveKitSDK resources', () => {
  it('keeps no call resource in module state', () => {
    // 通話の資源はsessionの中にだけ置き、ほかは表示用の状態と派生値、定数に限る
    expect(topLevelState().sort()).toEqual(
      [
        '{ addErrorToast, addInfoToast }',
        'canPublish',
        'isWebinar',
        'decoder',
        'isCameraOn',
        'isCameraStarting',
        'isMicOn',
        'isScreenShareStarting',
        'isScreenSharing',
        'localVideoPublications',
        'participantIdentities',
        'qallMitt',
        'room',
        'rtcSettings',
        'screenShareTrackSidMap',
        'screenShareTracks',
        'session',
        'sinkOperations',
        'speakerIdentities',
        'tracksMap',
        'virtualBackgroundAssetsPath',
        'microphonePublishOptions',
        'WITHDRAWAL_WAIT_MS'
      ].sort()
    )
  })

  it('resets every view state of a call when the session changes', () => {
    const viewStates = source.statements.flatMap(statement =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations
            .filter(
              d =>
                d.initializer &&
                ts.isCallExpression(d.initializer) &&
                ['ref', 'shallowRef'].includes(
                  d.initializer.expression.getText()
                ) &&
                d.name.getText() !== 'session'
            )
            .map(d => d.name.getText())
        : []
    )
    const reset = findFunction('resetCallView').getText()
    expect(viewStates.length).toBeGreaterThan(0)
    for (const state of viewStates) {
      expect(reset, state).toMatch(new RegExp(`\\b${state}\\.value\\b`))
    }
  })

  it('replaces the session only in replaceSession', () => {
    const assignments = collect(node =>
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      node.left.getText() === 'session.value'
        ? 'session.value ='
        : undefined
    )
    expect(assignments).toEqual(['session.value = in replaceSession'])
  })

  it('acquires resources only where their release has been checked', () => {
    // 増やすときは、停止・失敗・退出のそれぞれで解放されることを確かめてから足す
    const acquisitions = collect(node => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression.getText().replace(/\s+/g, '')
        return acquiringCall.test(callee) ? `call ${callee}` : undefined
      }
      if (ts.isNewExpression(node)) {
        const callee = node.expression.getText()
        return acquiringConstructor.test(callee) ? `new ${callee}` : undefined
      }
      return undefined
    })
    expect(acquisitions).toEqual([
      // session.close()で切断。接続中に閉じられたらjoinRoomが切断する
      'new CallSession in joinRoom',
      'new Room in joinRoom',
      'call newRoom.connect in joinRoom',
      // newSessionに持たせ、close()で閉じる
      'new ExtendedAudioContext in joinRoom',
      'new AudioStreamMixer in joinRoom',
      // replaceSessionで外す
      'call window.addEventListener in joinRoom',
      'call navigator.mediaDevices.getUserMedia in getMicrophoneStream',
      'call navigator.mediaDevices.getUserMedia in getMicrophoneStream',
      // 使われなくなっていれば止め、使うならreplaceMicrophoneSourceでsessionが引き取る。失敗したら止める
      'call getMicrophoneStream in reconnectMicrophone',
      'call source.connect in reconnectMicrophone',
      // すでにsessionが持つマイクを公開し直すだけ。退出時の切断で取り下がる
      'call target.room.localParticipant.publishTrack in republishMicrophone',
      // 公開できるまではaddMicTrackがholdしてdiscardで止め、公開したらadoptMicrophoneでsessionが引き取る
      'new AudioContext in addMicTrack',
      'call getMicrophoneStream in addMicTrack',
      // 音声グラフの接続はcontextを閉じれば止まる
      'call lastNode.connect in addMicTrack',
      // 公開後に閉じられていたら取り下げる
      'new LocalAudioTrack in addMicTrack',
      'call target.room.localParticipant.publishTrack in addMicTrack',
      // 待ち終えたらclearTimeoutで止める
      'call setTimeout in withdrawTracks',
      // 取得したらすぐpendingに入れ、addCameraTrackのholdとstopCameraMediaで止める
      'call navigator.mediaDevices.getDisplayMedia in acquireCamera',
      'call navigator.mediaDevices.getUserMedia in acquireCamera',
      'new VirtualBackgroundProcessor in acquireCamera',
      'call createImageBitmap in acquireCamera',
      'call URL.createObjectURL in acquireCamera',
      'call document.createElement in acquireCamera',
      'call document.createElement in acquireCamera',
      'call processor.startProcessing in acquireCamera',
      'new CameraTrack in acquireCamera',
      // 公開後はsession.cameraProcessorsが持ち、失敗・取り消しでは取り下げて止める
      'call localParticipant.publishTrack in publishCamera',
      // disposeBackgroundで止める
      'new OffscreenCanvas in drawVideoToCanvas',
      'call requestAnimationFrame in updateCanvas',
      // abortで取り下げて止める。公開後は退出時の切断で止まる
      'call localParticipant.publishTrack in publishScreenShare',
      'call localParticipant.publishTrack in publishScreenShare',
      // 公開まではaddScreenShareTrackのholdで止める
      'call createLocalScreenTracks in addScreenShareTrack'
    ])
  })
})

const loopKinds = [
  ts.SyntaxKind.ForStatement,
  ts.SyntaxKind.ForOfStatement,
  ts.SyntaxKind.ForInStatement,
  ts.SyntaxKind.WhileStatement,
  ts.SyntaxKind.DoStatement
]

/**
 * 全体の状態(と、それを触る関数)をawaitの後で使う箇所を挙げる。
 * 待つ間に通話が替わりうるので、どれも開始時の通話かを確かめてから使う必要がある
 */
const sharedStateAfterAwait = (path: string, constants: string[]) => {
  const file = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  // ほかのQallのcomposableから読み込んだものも通話の状態を持つので同じに扱う
  const imported = file.statements.flatMap(statement =>
    ts.isImportDeclaration(statement) &&
    statement.moduleSpecifier.getText().includes('composables/qall/') &&
    statement.importClause?.namedBindings &&
    ts.isNamedImports(statement.importClause.namedBindings) &&
    !statement.importClause.isTypeOnly
      ? statement.importClause.namedBindings.elements
          .filter(e => !e.isTypeOnly)
          .map(e => e.name.text)
      : []
  )
  const shared = new Set([
    ...imported,
    ...file.statements.flatMap(statement =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations
            .filter(d => !isFunctionInitializer(d.initializer))
            .flatMap(d =>
              ts.isIdentifier(d.name)
                ? [d.name.text]
                : d.name.elements.flatMap(e =>
                    ts.isBindingElement(e) ? [e.name.getText()] : []
                  )
            )
            .filter(name => !constants.includes(name))
        : []
    )
  ])
  type FunctionNode =
    ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression
  const isFunction = (node: ts.Node): node is FunctionNode =>
    ts.isFunctionDeclaration(node) ||
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node)
  const functionOf = (node: ts.Node) => {
    for (let p = node.parent; p; p = p.parent) if (isFunction(p)) return p
    return undefined
  }
  const nameOf = (fn: FunctionNode | undefined): string | undefined => {
    if (!fn) return undefined
    if (fn.name) return fn.name.getText()
    if (ts.isVariableDeclaration(fn.parent)) return fn.parent.name.getText()
    return undefined
  }
  const namedOf = (node: ts.Node) => {
    let fn = functionOf(node)
    while (fn && !nameOf(fn)) fn = functionOf(fn)
    return nameOf(fn) ?? '<top-level>'
  }

  const functions = new Set<string>()
  const awaits = new Map<ts.Node | undefined, number[]>()
  const references: ts.Identifier[] = []
  const visit = (node: ts.Node) => {
    if (isFunction(node)) {
      const name = nameOf(node)
      if (name) functions.add(name)
    }
    if (ts.isAwaitExpression(node)) {
      const fn = functionOf(node)
      awaits.set(fn, [...(awaits.get(fn) ?? []), node.getEnd()])
    }
    const parent = node.parent
    if (
      ts.isIdentifier(node) &&
      parent &&
      !(ts.isPropertyAccessExpression(parent) && parent.name === node) &&
      !(ts.isPropertyAssignment(parent) && parent.name === node) &&
      !(
        (ts.isVariableDeclaration(parent) ||
          ts.isParameter(parent) ||
          ts.isFunctionDeclaration(parent) ||
          ts.isBindingElement(parent)) &&
        parent.name === node
      )
    ) {
      references.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)

  const direct = new Map<string, Set<string>>()
  const calls = new Map<string, Set<string>>()
  for (const ref of references) {
    const owner = namedOf(ref)
    const target = shared.has(ref.text)
      ? direct
      : functions.has(ref.text)
        ? calls
        : undefined
    if (!target) continue
    target.set(owner, new Set([...(target.get(owner) ?? []), ref.text]))
  }
  const touches = (name: string, seen = new Set<string>()): boolean => {
    if (seen.has(name)) return false
    seen.add(name)
    return (
      (direct.get(name)?.size ?? 0) > 0 ||
      [...(calls.get(name) ?? [])].some(callee => touches(callee, seen))
    )
  }

  const awaitedBefore = (node: ts.Node, fn: ts.Node | undefined) => {
    const ends = awaits.get(fn) ?? []
    if (ends.some(end => end <= node.getStart())) return true
    // ループの中なら、次の周回では前の周回のawaitの後になる
    for (let p = node.parent; p && p !== fn; p = p.parent) {
      if (
        loopKinds.includes(p.kind) &&
        ends.some(end => end > p.getStart() && end <= p.getEnd())
      ) {
        return true
      }
    }
    return false
  }

  return references
    .filter(ref => shared.has(ref.text) || touches(ref.text))
    .filter(ref => {
      for (let node: ts.Node = ref, fn = functionOf(ref); fn;) {
        if (awaitedBefore(node, fn)) return true
        node = fn
        fn = functionOf(fn)
      }
      return false
    })
    .map(ref => `${ref.text} in ${namedOf(ref)}`)
}

describe('shared state after await', () => {
  it('is used in useLiveKitSDK only after checking the call is current', () => {
    expect(
      sharedStateAfterAwait(sourcePath, [
        'virtualBackgroundAssetsPath',
        'addErrorToast',
        'addInfoToast',
        'qallMitt',
        'rtcSettings',
        'sinkOperations',
        'decoder',
        'microphonePublishOptions',
        'WITHDRAWAL_WAIT_MS'
      ])
    ).toEqual([
      // 退出していないこと、同じマイクのままかを確かめた直後(同期)に使う
      'turnOffMicrophone in handleReconnected',
      // isCurrentで確かめた直後(同期)に使う
      'isCurrent in joinRoom',
      // 登録するだけ。呼ばれるときはwhileCurrentで確かめる
      'whileCurrent in joinRoom',
      'handleTrackSubscribed in joinRoom',
      'whileCurrent in joinRoom',
      'handleTrackUnsubscribed in joinRoom',
      'whileCurrent in joinRoom',
      'handleActiveSpeakerChange in joinRoom',
      'whileCurrent in joinRoom',
      'handleDisconnect in joinRoom',
      'whileCurrent in joinRoom',
      'handleReconnected in joinRoom',
      'whileCurrent in joinRoom',
      'handleLocalTrackUnpublished in joinRoom',
      'whileCurrent in joinRoom',
      'handleLocalTrackPublished in joinRoom',
      'whileCurrent in joinRoom',
      'whileCurrent in joinRoom',
      'handleParticipantAttributesChanged in joinRoom',
      'whileCurrent in joinRoom',
      'handleParticipantConnected in joinRoom',
      'whileCurrent in joinRoom',
      'handleParticipantDisconnected in joinRoom',
      'whileCurrent in joinRoom',
      'handleParticipantPermissionsChanged in joinRoom',
      'whileCurrent in joinRoom',
      'handleRoomMetadataChanged in joinRoom',
      'isCurrent in joinRoom',
      'isCurrent in joinRoom',
      'canPublish in joinRoom',
      'canPublish in joinRoom',
      'isWebinar in joinRoom',
      'updateParticipantIdentities in joinRoom',
      'canPublish in joinRoom',
      'addMicTrack in joinRoom',
      'failOnDisconnect in joinRoom',
      'isCurrent in joinRoom',
      'setScreenShareAudio in joinRoom',
      'applyAudioOutputDevice in joinRoom',
      'isCurrent in joinRoom',
      'isCurrent in joinRoom',
      'leaveRoom in joinRoom',
      'isCurrent in joinRoom',
      // 参加の途中で切断されていたら、isCurrentを確かめた直後(同期)に退出する
      'leaveRoom in joinRoom',
      'handleBeforeUnload in joinRoom',
      // 同じマイクを使い続けていることを確かめた直後(同期)に使う
      'watchMicrophone in reconnectMicrophone',
      'turnOffMicrophone in switchMicrophone',
      // canStillPublish・isCurrentで確かめた直後(同期)に使う
      'canStillPublish in addMicTrack',
      // 既定のマイクを取り直す前に、まだ要るかを確かめるために渡す
      'canStillPublish in addMicTrack',
      'canStillPublish in addMicTrack',
      'canStillPublish in addMicTrack',
      'isCurrent in addMicTrack',
      'isMicOn in addMicTrack',
      'watchMicrophone in addMicTrack',
      'isCurrent in addMicTrack',
      // マイクを用意し直す分岐は待った後に戻るので、この呼び出しの前には待たない
      'reconnectMicrophone in toggleMicTrack',
      // 退出していないこと、同じマイクのままかを確かめた直後(同期)に使う
      'isMicOn in toggleMicTrack',
      // isClosedと画面共有が続いているかを確かめた直後(同期)に使う
      'screenShareTrackSidMap in resendScreenShareAttribute',
      // shouldAbortで確かめた直後(同期)に使う
      'screenShareTrackSidMap in publishScreenShare',
      'publishScreenShare in addScreenShareTrack'
    ])
  })

  it('is used in useQall only after checking the call is current', () => {
    expect(
      sharedStateAfterAwait(
        resolve(__dirname, '../../../../src/composables/qall/useQall.ts'),
        [
          'myId',
          'addErrorToast',
          'usersMap',
          'addQueue',
          'meStore',
          'rtcSettings'
        ]
      )
    ).toEqual([
      // leaveQallを待つ枝はそこで返るので、実際には待った後ではない
      'joinRoom in attemptJoin',
      // joinRoomは通話が替わっていないときだけtrueを返す
      'callingChannel in attemptJoin'
    ])
  })
})
