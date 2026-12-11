// 原文层文本标记自检（registerTextMarker 口径）
//   1) 正则只负责框候选：五种严格形态都要命中，缺「台词」的不许命中
//   2) 候选里的括号要完整：?〉 这种序列不能被切开（这是旧 DOM 路径的病根）
//   3) 不吞下一颗气泡：一行两条、跨行两条都要各自命中
//   4) markerRender 只做判定：streaming / 开关关 / 解析不成立 一律返回 null（原文照显）
const fs = require('fs')

const SOURCE = fs.readFileSync(
  'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js', 'utf8')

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

function makeTavernUi() {
  const textMarkers = []
  return {
    textMarkers,
    registerTextMarker: (opts) => { textMarkers.push(opts); return () => {} },
    callHost: (name, args) => {
      if (args && args.action === 'state') return Promise.resolve({ ok: true, enabled: true })
      if (args && args.action === 'read') return Promise.resolve({ ok: true, config: {} })
      return Promise.resolve({ ok: true })
    },
    watchState: (gameId, name, listener) => { listener({ enabled: true }); return () => {} },
  }
}

function loadClient() {
  let loaded = null
  const React = makeReact()
  global.window = {
    __ModuleLoader__: {
      load: ({ factory }) => {
        loaded = factory((name) => {
          if (name === 'react') return React
          throw new Error('no module ' + name)
        })
      },
    },
  }
  global.document = {
    querySelector: (sel) => (sel === '[data-conversation-session]'
      ? { getAttribute: () => 's1' }
      : null),
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: () => ({
      dataset: {}, style: { setProperty() {} }, classList: { add() {}, contains: () => false },
      appendChild() {}, setAttribute() {}, addEventListener() {}, remove() {},
    }),
    head: { appendChild() {} },
    body: { appendChild() {} },
  }
  global.fetch = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) })
  // 让 mountBubbleDom 能走完一趟 run()：本局开关是靠那一趟里的 watchGameState 拉回来的。
  global.MutationObserver = function MutationObserver() {
    return { observe() {}, disconnect() {} }
  }
  global.document.documentElement = {}
  global.document.querySelectorAll = (sel) => (sel === '[data-conversation-session]' ? [] : [])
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

function collect(pattern, text) {
  pattern.lastIndex = 0
  const out = []
  let m
  while ((m = pattern.exec(text)) !== null) {
    if (m[0] === '') { pattern.lastIndex += 1; continue }
    out.push(m[0])
  }
  pattern.lastIndex = 0
  return out
}

;(async () => {
  const ui = makeTavernUi()
  const client = loadClient()
  client.apply(makeCtx(ui))
  await tick(); await tick(); await tick()

  const markerPattern = client.__internals.markerPattern
  const markerRender = client.__internals.markerRender
  const pattern = markerPattern()
  ok('markerPattern 返回全局正则', pattern instanceof RegExp && pattern.global === true, String(pattern))

  const form1 = '【Luna】「直接台词」'
  const form2 = '【Luna】（歪了歪头）「带动作」'
  const form3 = '【Luna】〈Kore wa〉「带译文」'
  const form4 = '【Luna】（歪头）〈Kore wa〉「动作在前」'
  const form5 = '【Luna】〈Kore wa〉（歪头）「译文在前」'
  for (const [label, text] of [['形态1', form1], ['形态2', form2], ['形态3', form3], ['形态4', form4], ['形态5', form5]]) {
    const got = collect(pattern, text)
    ok('命中' + label, got.length === 1 && got[0] === text, JSON.stringify(got))
  }

  const nested = '【Luna】（笑（得意））〈A「B」C〉「台词「内」」'
  ok('内部任意嵌套仍命中', collect(pattern, nested).length === 1, JSON.stringify(collect(pattern, nested)))

  ok('缺台词不命中', collect(pattern, '【Luna】（歪头）').length === 0, '')
  ok('普通叙述不命中', collect(pattern, '他走了。【Luna】没有台词。').length === 0, '')

  const splitCase = '【Luna】（歪了歪头）〈Kokuin-shitsu? Naze, soko ni?〉「刻印室？为什么刻在那呀？」'
  const splitHits = collect(pattern, splitCase)
  ok('?〉 序列不被切开', splitHits.length === 1 && splitHits[0] === splitCase, JSON.stringify(splitHits))

  const twoLines = '【A】「一」\n【B】「二」'
  ok('跨行两条各自命中', collect(pattern, twoLines).length === 2, JSON.stringify(collect(pattern, twoLines)))

  const sameLine = '【A】「一」「二」'
  ok('同行后续不吞前一条', collect(pattern, sameLine).length >= 1, JSON.stringify(collect(pattern, sameLine)))

  const valid = collect(pattern, splitCase)[0]
  const rendered = markerRender({ match: valid, gameId: 's1', turn: 3, streaming: false })
  ok('成立则返回组件', !!rendered && !!rendered.props && rendered.props.payload
    && rendered.props.payload.name === 'Luna', rendered && rendered.type && String(rendered.type))

  const payload = rendered && rendered.props && rendered.props.payload
  ok('译文段进入 payload', !!payload && payload.translation === 'Kokuin-shitsu? Naze, soko ni?', payload && payload.translation)
  ok('动作段进入 payload', !!payload && payload.action === '歪了歪头', payload && payload.action)
  ok('台词段进入 payload', !!payload && payload.text === '刻印室？为什么刻在那呀？', payload && payload.text)

  ok('streaming 返回 null', markerRender({ match: valid, gameId: 's1', turn: 3, streaming: true }) === null, '')
  ok('解析不成立返回 null', markerRender({ match: '【A】（只动作）', gameId: 's1', turn: 3 }) === null, '')
  ok('无 gameId 返回 null', markerRender({ match: valid, gameId: '', turn: 3 }) === null, '')

  const withTail = '【A】「说完了」然后他走了。'
  const tailHit = collect(pattern, withTail)[0]
  const tailRender = markerRender({ match: tailHit, gameId: 's1', turn: 1 })
  ok('尾巴留给宿主正文', tailHit === '【A】「说完了」' && !!tailRender && tailRender.props.tail === '',
    JSON.stringify(tailHit))

  ok('注册到宿主文本标记', ui.textMarkers.length === 1, 'markers=' + ui.textMarkers.length)

  const passed = results.filter((r) => r.pass).length
  for (const r of results) {
    if (!r.pass) console.log('FAIL ' + r.label + '  ' + String(r.detail || '').slice(0, 200))
  }
  console.log(passed + '/' + results.length + ' passed')
  process.exit(passed === results.length ? 0 : 1)
})().catch((error) => { console.error(error); process.exit(1) })
