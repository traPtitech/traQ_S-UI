import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

import { parse } from 'vue/compiler-sfc'

import ts from 'typescript'

// SFCはscriptの中だけを読む
const readScript = (fullPath: string) => {
  const text = readFileSync(fullPath, 'utf8')
  if (!fullPath.endsWith('.vue')) return text
  const { script, scriptSetup } = parse(text, { filename: fullPath }).descriptor
  return [script, scriptSetup].map(block => block?.content ?? '').join('\n')
}

const root = resolve(__dirname, '../../../..')
const listSources = (path: string): string[] =>
  statSync(resolve(root, path)).isDirectory()
    ? readdirSync(resolve(root, path)).flatMap(name =>
        listSources(`${path}/${name}`)
      )
    : /\.(ts|vue)$/.test(path)
      ? [path]
      : []

// 非同期処理の後始末の誤りを、名前や順番によらない形で洗い出す
const files = [
  'src/composables/qall',
  'src/lib/qall',
  'src/lib/webrtc',
  'src/store/app/rtcSettings.ts',
  'src/store/domain/rooms.ts',
  'src/components/Main/MainView/QallView',
  'src/components/Settings/QallTab',
  'src/views/Settings/AudioTab.vue',
  'src/views/Settings/QallTab.vue'
]
  .flatMap(listSources)
  .map(path =>
    ts.createSourceFile(
      path,
      readScript(resolve(root, path)),
      ts.ScriptTarget.Latest,
      true
    )
  )

type FunctionNode =
  | ts.FunctionDeclaration
  | ts.ArrowFunction
  | ts.FunctionExpression
  | ts.MethodDeclaration
  | ts.GetAccessorDeclaration

const isFunction = (node: ts.Node): node is FunctionNode =>
  ts.isFunctionDeclaration(node) ||
  ts.isArrowFunction(node) ||
  ts.isFunctionExpression(node) ||
  ts.isMethodDeclaration(node) ||
  ts.isGetAccessorDeclaration(node)

const functionOf = (node: ts.Node) => {
  for (let p = node.parent; p; p = p.parent) if (isFunction(p)) return p
  return undefined
}

const nameOf = (fn: FunctionNode | undefined): string | undefined => {
  if (!fn) return undefined
  if (fn.name) return fn.name.getText()
  if (ts.isVariableDeclaration(fn.parent)) return fn.parent.name.getText()
  if (ts.isPropertyAssignment(fn.parent)) return fn.parent.name.getText()
  return undefined
}

/** 名前のない関数(コールバック)は、名前のある外側の関数で呼ぶ */
const labelOf = (node: ts.Node) => {
  let fn = isFunction(node) ? node : functionOf(node)
  const anonymous: string[] = []
  while (fn && !nameOf(fn)) {
    anonymous.push('callback')
    fn = functionOf(fn)
  }
  return [nameOf(fn) ?? '<top-level>', ...anonymous].join('/')
}

const visitAll = (visit: (node: ts.Node) => void) => {
  for (const file of files) {
    const walk = (node: ts.Node) => {
      visit(node)
      ts.forEachChild(node, walk)
    }
    walk(file)
  }
}

const calleeName = (call: ts.CallExpression) => {
  const callee = call.expression
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text
  if (ts.isIdentifier(callee)) return callee.text
  return callee.getText()
}

const isCatchCall = (node: ts.Expression): boolean => {
  const expression = ts.isParenthesizedExpression(node) ? node.expression : node
  return (
    ts.isCallExpression(expression) &&
    (calleeName(expression) === 'catch' ||
      expression.expression.getText() === 'Promise.allSettled')
  )
}

/** 本体がcatchで終わり、拒否されない関数 */
const neverRejecting = new Set<string>()
visitAll(node => {
  if (
    ts.isVariableDeclaration(node) &&
    node.initializer &&
    ts.isArrowFunction(node.initializer) &&
    !ts.isBlock(node.initializer.body) &&
    isCatchCall(node.initializer.body)
  ) {
    neverRejecting.add(node.name.getText())
  }
})

/** allSettledの結果など、拒否されないPromiseを入れた変数 */
const settledValues = new Set<string>()
visitAll(node => {
  if (
    ts.isVariableDeclaration(node) &&
    node.initializer &&
    isCatchCall(node.initializer)
  ) {
    settledValues.add(node.name.getText())
  }
})

/** 拒否されても投げないawaitか */
const isProtected = (awaited: ts.AwaitExpression) => {
  const expression = awaited.expression
  if (isCatchCall(expression)) return true
  if (
    ts.isCallExpression(expression) &&
    neverRejecting.has(calleeName(expression))
  ) {
    return true
  }
  if (
    ts.isCallExpression(expression) &&
    expression.expression.getText() === 'Promise.race'
  ) {
    const [items] = expression.arguments
    if (
      items &&
      ts.isArrayLiteralExpression(items) &&
      items.elements.every(
        item =>
          isCatchCall(item) ||
          ts.isNewExpression(item) ||
          (ts.isIdentifier(item) && settledValues.has(item.text))
      )
    ) {
      return true
    }
  }
  // returnするawaitが投げても、そのあとの文は元から実行されない
  if (ts.isReturnStatement(awaited.parent)) return true
  const fn = functionOf(awaited)
  for (let p = awaited.parent; p && p !== fn; p = p.parent) {
    if (
      ts.isTryStatement(p.parent) &&
      p.parent.tryBlock === p &&
      p.parent.catchClause
    ) {
      return true
    }
  }
  return false
}

const isInFinallyOf = (node: ts.Node, awaited: ts.Node) => {
  const fn = functionOf(awaited)
  for (let p = node.parent; p && p !== fn; p = p.parent) {
    if (
      ts.isTryStatement(p.parent) &&
      p.parent.finallyBlock === p &&
      p.parent.tryBlock.getStart() <= awaited.getStart() &&
      awaited.getEnd() <= p.parent.tryBlock.getEnd()
    ) {
      return true
    }
  }
  return false
}

const releaseName =
  /^(stop|close|dispose|release|withdraw|discard|unpublish|forget|revoke|abort|cancel|clear|removeEventListener|setAttributes|disconnect|suspend)/

const shorten = (text: string) =>
  text.replace(/\s+/g, ' ').replace(/\(.*$/, '(…)').slice(0, 60)

describe('async cleanup in Qall', () => {
  it('releases nothing only after an await that can throw', () => {
    // awaitが投げると、その後の解放は飛ばされる。並べる解放はcatchやallSettled、finallyで守る
    const awaitsByFunction = new Map<ts.Node, ts.AwaitExpression[]>()
    const callsByFunction = new Map<ts.Node, ts.CallExpression[]>()
    visitAll(node => {
      const fn = functionOf(node)
      if (!fn) return
      if (ts.isAwaitExpression(node)) {
        awaitsByFunction.set(fn, [...(awaitsByFunction.get(fn) ?? []), node])
      }
      if (ts.isCallExpression(node) && releaseName.test(calleeName(node))) {
        callsByFunction.set(fn, [...(callsByFunction.get(fn) ?? []), node])
      }
    })
    const findings = new Set<string>()
    for (const [fn, awaits] of awaitsByFunction) {
      for (const awaited of awaits.filter(a => !isProtected(a))) {
        for (const call of callsByFunction.get(fn) ?? []) {
          if (call.getStart() < awaited.getEnd()) continue
          if (isInFinallyOf(call, awaited)) continue
          findings.add(
            `${labelOf(fn)}: ${shorten(awaited.expression.getText())} -> ${calleeName(call)}`
          )
        }
      }
    }
    expect([...findings]).toEqual([])
  })

  it('creates promises that always settle', () => {
    // 手で作るPromiseは、失敗の経路(reject)か時間切れがないと、待つ側が止まる
    const findings: string[] = []
    visitAll(node => {
      if (
        !ts.isNewExpression(node) ||
        node.expression.getText() !== 'Promise'
      ) {
        return
      }
      const executor = node.arguments?.[0]
      const text = executor?.getText() ?? ''
      // 決める関数を外に渡すなら、外で時間切れにつないでいればよい
      const exported = Array.from(text.matchAll(/(\w+) = \(\)/g), m => m[1])
      const outer = functionOf(node)?.getText() ?? ''
      const timedOut = exported.some(name =>
        outer.includes(`setTimeout(${name},`)
      )
      if (!/\breject\b|setTimeout/.test(text) && !timedOut) {
        findings.push(`${labelOf(node)}: ${shorten(text)}`)
      }
    })
    expect(findings).toEqual([])
  })

  it('waits for DOM events only together with a way out', () => {
    // イベントだけで決まるPromiseは、要素を片付けるとどちらのイベントも来ずに止まる
    const eventDriven = new Set<string>()
    visitAll(node => {
      if (
        !ts.isNewExpression(node) ||
        node.expression.getText() !== 'Promise'
      ) {
        return
      }
      const text = node.arguments?.[0]?.getText() ?? ''
      const name = nameOf(functionOf(node))
      if (
        name &&
        text.includes('addEventListener') &&
        !/setTimeout/.test(text)
      ) {
        eventDriven.add(name)
      }
    })
    const findings: string[] = []
    visitAll(node => {
      if (!ts.isCallExpression(node) || !eventDriven.has(calleeName(node))) {
        return
      }
      const { parent } = node
      const raced =
        ts.isArrayLiteralExpression(parent) &&
        ts.isCallExpression(parent.parent) &&
        parent.parent.expression.getText() === 'Promise.race'
      if (!raced) findings.push(`${labelOf(node)}: ${calleeName(node)}`)
    })
    expect(findings).toEqual([])
  })
})
