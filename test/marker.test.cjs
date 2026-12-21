// 原文层文本标记自检（registerTextMarker 口径）
//   1) 正则只负责框候选：五种严格形态都要命中，缺「台词」的不许命中
//   2) 候选里的括号要完整：?〉 这种序列不能被切开（这是旧 DOM 路径的病根）
//   3) 不吞下一颗气泡：一行两条、跨行两条都要各自命中
//   4) markerRender 只做判定：streaming / 解析不成立 / 无会话 一律返回 null（原文照显）；
//      0.5.10 起「本局开关未知 / 为关」不再返回 null，而是返回可自愈的占位组件（见 marker-gate.test.cjs）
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
  const nestedHits = collect(pattern, nested)
  ok('内部任意嵌套仍命中（且整段完整）', nestedHits.length === 1 && nestedHits[0] === nested, JSON.stringify(nestedHits))

  // 0.4.6：括号里出现「」时，正则不许把引号当成台词开头（否则提前收尾 → 整条不渲染）
  const quoteInTranslation = '【灰布衫人】（扯出皮绳上的半块铜牌，托在掌心）〈ある。これだ。いどにおりるまえ、'
    + 'おじさんがわしのくびにかけていった。「もうはんぶんは、こまんがもってる。ふたつそろわなきゃ、'
    + 'しんぞうにはふれられない」ってな。〉「有。就这个。下井之前，叔叔挂我脖子上的。他说，另一半在小满手里。'
    + '两块凑不齐，就碰到那颗心脏。」'
  const quoteHits = collect(pattern, quoteInTranslation)
  ok('译文内含「」仍整段命中', quoteHits.length === 1 && quoteHits[0] === quoteInTranslation, JSON.stringify(quoteHits))
  const quoteRender = markerRender({ match: quoteHits[0], gameId: 's1', turn: 1 })
  ok('译文内含「」能出气泡', !!quoteRender && quoteRender.props.payload.translation.includes('ふれられない')
    && quoteRender.props.payload.text === '有。就这个。下井之前，叔叔挂我脖子上的。他说，另一半在小满手里。两块凑不齐，就碰到那颗心脏。',
    quoteRender && JSON.stringify(quoteRender.props.payload))

  const quoteInAction = '【阿诚】（低声说「别动」）〈しんぞう。〉「别动。」'
  const actionHits = collect(pattern, quoteInAction)
  ok('动作内含「」仍整段命中', actionHits.length === 1 && actionHits[0] === quoteInAction, JSON.stringify(actionHits))
  ok('动作内含「」能出气泡', !!markerRender({ match: actionHits[0], gameId: 's1', turn: 1 }), '')

  const continued = '【灰布衫人】（托在掌心）〈ある。「もうはんぶん」ってな。\\\nってな。〉「有。」'
  const continuedHits = collect(pattern, continued)
  ok('译文含反斜杠续行仍整段命中', continuedHits.length === 1 && continuedHits[0] === continued, JSON.stringify(continuedHits))
  ok('译文含反斜杠续行能出气泡', !!markerRender({ match: continuedHits[0], gameId: 's1', turn: 1 }), '')

  const bothQuoted = '【阿诚】〈「ふたつ」ってな。〉「「两块」啊。」'
  const bothHits = collect(pattern, bothQuoted)
  ok('译文与台词各含「」仍命中', bothHits.length === 1 && bothHits[0] === bothQuoted, JSON.stringify(bothHits))

  // 长译文：旧正则 600 字上限会截断，这里放到 900 字仍要命中
  const longTranslation = 'あ'.repeat(900)
  const longCase = '【Luna】（歪头）〈' + longTranslation + '〉「长译文。」'
  const longHits = collect(pattern, longCase)
  ok('长译文（900字）仍整段命中', longHits.length === 1 && longHits[0] === longCase, 'len=' + (longHits[0] || '').length)

  ok('缺台词不命中', collect(pattern, '【Luna】（歪头）').length === 0, '')
  ok('普通叙述不命中', collect(pattern, '他走了。【Luna】没有台词。').length === 0, '')

  // 0.4.7：选项/叙述里的【编号】…「引用」不是气泡，候选正则不许框中。
  // 宿主 renderHtmlMarkers 也拿这条正则扫 HTML part；误框后 bubbleAt 判否，
  // 命中段仍会被从 HTML 挖走、fallback 成 iframe 外的裸 span。
  const optionLike1 = '【1】让老先生研究吊坠时，意外触发了星纹凝饰的一丝微光，惊得他退了半步——他该认出这是「术的造物」，却不知它认主的是谁，犹豫着要不要真把她唤醒。'
  const optionHits1 = collect(pattern, optionLike1)
  ok('选项【1】…「…」不误命中', optionHits1.length === 0, JSON.stringify(optionHits1))

  const optionLike3 = '【3】外面村里议论越来越大，有人提议「要是没人认领，就把她卖了」——中年女人趁机煽风点火，想赶在老先生之前把饰品弄到手。'
  const optionHits3 = collect(pattern, optionLike3)
  ok('选项【3】…「…」不误命中', optionHits3.length === 0, JSON.stringify(optionHits3))

  const narrationLike = '【骡车颠簸】让车身猛地震一下，沉睡的少女在草堆里轻轻蜷了蜷，指节无意识地攥紧——外界有谁注意到这个「活」的迹象？'
  const narrationHits = collect(pattern, narrationLike)
  ok('叙述【骡车颠簸】…「…」不误命中', narrationHits.length === 0, JSON.stringify(narrationHits))

  const mixedLine = '【1】让老先生试「术的造物」\n【Luna】（歪头）「真的吗？」'
  const mixedHits = collect(pattern, mixedLine)
  ok('误句旁的合法气泡仍命中', mixedHits.length === 1 && mixedHits[0] === '【Luna】（歪头）「真的吗？」', JSON.stringify(mixedHits))

  const spaced = '【Luna】 （歪头） 〈Kore wa〉 「段间空白也合法」'
  const spacedHits = collect(pattern, spaced)
  ok('段间空白仍命中', spacedHits.length === 1 && spacedHits[0] === spaced, JSON.stringify(spacedHits))

  // 0.5.8：名字带破折号（身份前缀「新来的灰斗篷——阿离」）也要走通候选正则 + markerRender
  const dashLine = '〔新来的灰斗篷——阿离〕（从栅顶跳下来，斗篷下摆扫过湿泥）〈……親方が心配してた。〉「……亲方担心。」'
  const dashHits = collect(pattern, dashLine)
  ok('名字带破折号候选命中', dashHits.length === 1 && dashHits[0] === dashLine, JSON.stringify(dashHits))
  const dashRendered = dashHits.length === 1 ? markerRender({ match: dashHits[0], gameId: 's1', turn: 3, streaming: false }) : null
  ok('名字带破折号 markerRender 出组件', !!dashRendered && !!dashRendered.props && !!dashRendered.props.payload
    && dashRendered.props.payload.name === '新来的灰斗篷——阿离',
    dashRendered && dashRendered.props && dashRendered.props.payload && dashRendered.props.payload.name)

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
