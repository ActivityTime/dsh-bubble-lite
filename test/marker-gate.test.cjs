// 0.5.10 回归：启动竞态下「本局开关未知」不许把气泡永久回落成静态原文
//   1) 开关未裁决时 markerRender 必须返回可自愈的占位组件（不是 null —— 宿主拿到 null 会固化成静态 span，之后永不重跑 marker.render）
//   2) 占位组件在开关未知时渲染与宿主回落同形的原文 span
//   3) 开关解析为 true（refreshGameState / watchState 推送）后，同一颗组件原地变气泡
//   4) 开关解析为 false 时保持原文 span；之后推送 true 也能变气泡
const fs = require('fs')
const path = require('path')

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../lib/client.js'), 'utf8')

const results = []
const ok = (label, pass, detail) => results.push({ label, pass, detail })

function makeReact() {
  const createElement = (type, props, ...children) => ({
    type,
    props: { ...(props || {}), children: children.length === 1 ? children[0] : children },
  })
  return {
    createElement,
    Fragment: Symbol.for('react.fragment'),
    useRef: (v) => ({ current: v === undefined ? null : v }),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useReducer: (fn, init) => [init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  }
}

function makeDeferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function makeTavernUi(getStatePromise) {
  const textMarkers = []
  const watched = []
  const ui = {
    textMarkers,
    watched,
    registerTextMarker: (opts) => { textMarkers.push(opts); return () => {} },
    callHost: (name, args) => {
      if (args && args.action === 'state') return getStatePromise()
      if (args && args.action === 'read') return Promise.resolve({ ok: true, config: {} })
      return Promise.resolve({ ok: true })
    },
    watchState: (gameId, name, listener) => { watched.push({ gameId, name, listener }); return () => {} },
  }
  return ui
}

function loadClient() {
  let loaded = null
  global.window = {
    __ModuleLoader__: {
      load: ({ factory }) => {
        loaded = factory((name) => {
          if (name === 'react') return makeReact()
          throw new Error('no module ' + name)
        })
      },
    },
  }
  global.document = {
    querySelector: (sel) => (sel === '[data-conversation-session]' ? { getAttribute: () => 's1' } : null),
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: () => ({
      dataset: {}, style: { setProperty() {} }, classList: { add() {}, contains: () => false },
      appendChild() {}, setAttribute() {}, addEventListener() {}, remove() {},
    }),
    head: { appendChild() {} },
    body: { appendChild() {} },
    documentElement: {},
  }
  global.fetch = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) })
  global.MutationObserver = function MutationObserver() { return { observe() {}, disconnect() {} } }
  const realSetInterval = global.setInterval
  global.setInterval = () => 0
  global.clearInterval = () => {}
  // eslint-disable-next-line no-new-func
  new Function(SOURCE)()
  global.setInterval = realSetInterval
  if (!loaded || !loaded.apply) throw new Error('未拿到 apply')
  return loaded
}

function makeCtx(tavernUi) {
  const getter = (name) => (name === 'tavernUi' ? tavernUi : null)
  return {
    slots: {
      entries: () => [],
      inject: (name, fn) => { const r = fn(); return typeof r === 'function' ? r : () => {} },
      register: () => () => {},
    },
    get: getter,
    inject: (deps, fn) => fn({ get: getter }),
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
const settle = async () => { for (let i = 0; i < 6; i++) await tick() }

;(async () => {
  const state = makeDeferred()
  const ui = makeTavernUi(() => state.promise)
  const client = loadClient()
  client.apply(makeCtx(ui))

  const { markerRender, MarkerSwitchGate } = client.__internals
  const line = '〔露娜〕（歪头）〈Kore wa nani?〉「这是什么？」'

  // ── 竞态瞬间：本局开关还没裁决 ──────────────────────────────────────────
  const early = markerRender({ match: line, gameId: 's1', turn: 3, streaming: false })
  ok('开关未知时 markerRender 不返回 null', early != null, String(early))
  ok('未知时返回占位组件 MarkerSwitchGate', !!early && early.type === MarkerSwitchGate,
    early && (early.type && early.type.name || String(early.type)))
  ok('占位组件带着原文与会话标识', !!early && early.props.match === line && early.props.sessionId === 's1', '')

  // ── 未知态：占位组件渲染原文 span（与宿主回落同形）──────────────────────
  const rawView = early.type(early.props)
  ok('未知态渲染原文 span', !!rawView && rawView.type === 'span' && rawView.props.children === line,
    rawView && String(rawView.type))

  // ── 开关解析为 true：同一颗组件重算 → 气泡 ─────────────────────────────
  state.resolve({ ok: true, enabled: true })
  await settle()
  const bubView = early.type(early.props)
  ok('开关变 true 后占位组件变气泡', !!bubView && typeof bubView.type === 'function'
    && !!bubView.props && !!bubView.props.payload && bubView.props.payload.name === '露娜'
    && bubView.props.payload.translation === 'Kore wa nani?'
    && bubView.props.payload.text === '这是什么？',
    bubView && (bubView.type && bubView.type.name || String(bubView.type)))

  // 开关已为 true 之后，新命中的文本直接出气泡（不再经过占位组件）
  const later = markerRender({ match: line, gameId: 's1', turn: 4, streaming: false })
  ok('开关已开后直接出气泡', !!later && later.type !== MarkerSwitchGate && !!later.props && later.props.payload.name === '露娜', '')

  // ── 已裁决为关：返回占位组件（原文 span），推送 true 后自愈 ──────────────
  global.fetch = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) })
  let state2 = makeDeferred()
  const ui2 = makeTavernUi(() => state2.promise)
  const client2 = loadClient()
  client2.apply(makeCtx(ui2))
  client2.__internals.markerRender({ match: line, gameId: 's1', turn: 3, streaming: false }) // 触发一次（未知→查一次）
  state2.resolve({ ok: true, enabled: false })
  await settle()
  const off = client2.__internals.markerRender({ match: line, gameId: 's1', turn: 3, streaming: false })
  ok('开关为关时也返回占位组件', !!off && off.type === client2.__internals.MarkerSwitchGate, off && String(off.type))
  const offView = off.type(off.props)
  ok('开关为关时渲染原文 span', !!offView && offView.type === 'span' && offView.props.children === line, '')
  // 权威值已变 true，宿主推来 enabled:true（本局设置里开了）
  state2 = makeDeferred()
  state2.resolve({ ok: true, enabled: true })
  const watcher = ui2.watched[0]
  if (watcher) watcher.listener({ enabled: true })
  await settle()
  const onView = off.type(off.props)
  ok('推送 true 后原地自愈成气泡', !!onView && typeof onView.type === 'function'
    && !!onView.props && onView.props.payload && onView.props.payload.name === '露娜', '')

  const passed = results.filter((r) => r.pass).length
  for (const r of results) {
    if (!r.pass) console.log('FAIL ' + r.label + '  ' + String(r.detail || '').slice(0, 200))
  }
  console.log(passed + '/' + results.length + ' passed')
  process.exit(passed === results.length ? 0 : 1)
})().catch((error) => { console.error(error); process.exit(1) })