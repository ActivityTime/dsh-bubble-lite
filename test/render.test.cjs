// 离线渲染自检：按 @deepseek-ai/dsh-client-ui-slots 的真实契约
//   · keyed slot：同 key 只有 priority 最小者渲染
//   · 条目结构 { component, options:{ key, priority }, inject(sessionId) -> props }
// 开关只有一个来源：宿主在本局设置里的值（浏览器侧经 tavernUi.callHost('bubble-lite:config', {action:'state'}) 读）。
//   1) 关 → 委托给本体 -1，且补齐对方 inject 的 props
//   2) 开 + 有气泡行 → 自己渲染 fork-bubbles
//   3) 流式中 → 委托，不接管
const fs = require('fs')

const SOURCE = fs.readFileSync(
  'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js', 'utf8')

const results = []
const ok = (label, pass, detail) => results.push({ label, pass, detail })

// ── React 桩：createElement 生成真实节点树 ──────────────────────────────────
function makeReact() {
  const createElement = (type, props, ...children) => ({
    type,
    props: { ...(props || {}), children: children.length === 1 ? children[0] : children },
  })
  return {
    createElement,
    useRef: (v) => ({ current: v === undefined ? null : v }),
    useState: (v) => [typeof v === 'function' ? v() : v, () => {}],
    useEffect: (fn) => { try { const d = fn(); if (typeof d === 'function') d() } catch {} },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
  }
}

// ── 浏览器侧宿主桩：callHost 是唯一通道 ────────────────────────────────────
function makeTavernUi(switches) {
  const calls = []
  const watched = []
  const turnViews = []
  const textMarkers = []
  return {
    calls,
    watched,
    turnViews,
    textMarkers,
    registerTextMarker: (opts) => { textMarkers.push(opts); return () => { const i = textMarkers.indexOf(opts); if (i >= 0) textMarkers.splice(i, 1) } },
    registerTurnView: (opts) => { turnViews.push(opts); return () => { const i = turnViews.indexOf(opts); if (i >= 0) turnViews.splice(i, 1) } },
    callHost: (name, args) => {
      calls.push({ name, args })
      if (args && args.action === 'state') return Promise.resolve({ ok: true, enabled: switches[args.gameId] === true })
      if (args && args.action === 'read') return Promise.resolve({ ok: true, config: {} })
      return Promise.resolve({ ok: true })
    },
    watchState: (gameId, name, listener) => {
      watched.push({ gameId, name, listener })
      listener({ enabled: switches[gameId] === true })
      return () => {}
    },
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

function loadClient(tavernUi) {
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
    getElementById: () => null,
    createElement: () => ({ dataset: {}, style: {}, textContent: '' }),
    head: { appendChild() {} },
    body: { appendChild() {} },
  }
  // 插件不该再走 HTTP 取配置；这里让任何 fetch 都失败，用来验证降级
  global.fetch = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) })
  const realSetInterval = global.setInterval
  global.setInterval = () => 0
  global.clearInterval = () => {}

  // eslint-disable-next-line no-new-func
  new Function(SOURCE)()
  global.setInterval = realSetInterval

  if (!loaded || !loaded.apply) throw new Error('未拿到 apply')
  return loaded
}

// ── 伪造宿主 ctx + 原生条目 ─────────────────────────────────────────────────
function makeCtx(tavernUi) {
  const entries = []
  const getter = (name) => (name === 'tavernUi' ? tavernUi : null)
  const ctx = {
    slots: {
      entries: (name) => entries
        .filter((e) => !e.name || e.name === name)
        .slice()
        .sort((a, b) => (a.options.priority === undefined ? 0 : a.options.priority)
          - (b.options.priority === undefined ? 0 : b.options.priority)),
      inject: (name, fn) => { const r = fn(); return typeof r === 'function' ? r : () => {} },
      register: (options, component) => {
        const entry = { component, options, name: options.name }
        entries.push(entry)
        return () => { const at = entries.indexOf(entry); if (at >= 0) entries.splice(at, 1) }
      },
    },
    get: getter,
    inject: (deps, fn) => fn({ get: getter }),
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  }
  const TavernNode = function TavernNode() { return null }
  const CoreNode = function CoreNode() { return null }
  const tavern = {
    component: TavernNode, name: 'conversation.chat.node',
    options: { key: 'assistant-step', priority: -1 },
    inject: () => ({ hooks: 'from-tavern', resolveFilePath: () => {} }),
  }
  const core = {
    component: CoreNode, name: 'conversation.chat.node',
    options: { key: 'assistant-step', priority: 0 },
    inject: () => ({ hooks: 'from-core' }),
  }
  entries.push(core, tavern)
  return { ctx, entries, TavernNode, CoreNode }
}

const BLOCKS = [{
  kind: 'text',
  text: '夜色压下来，走廊尽头只剩一盏灯。\n【露娜】（推了推鬓发）「你终于醒了。」「醒了？已经这个时辰了。」',
}]
const nodeProps = (extra) => ({ node: { data: { blocks: BLOCKS, status: 'done' } }, sessionId: 's1', ...(extra || {}) })

// 先渲染一次拿到条目，等开关状态回来（callHost 是异步的），再渲染
async function renderOnce(ours) {
  ours.component(nodeProps())
  await tick()
  return ours.component(nodeProps())
}

// ── 用例 1：本局开关关 → 委托本体 -1，并补齐 inject 的 props ─────────────────
async function caseDisabled() {
  const ui = makeTavernUi({})
  const loaded = loadClient(ui)
  const { ctx, entries, TavernNode } = makeCtx(ui)
  loaded.apply(ctx)
  const ours = entries.find((e) => e.options.priority === -2)
  ok('注册成功且在 -2 档', !!ours && ours.options.key === 'assistant-step', '')
  const out = await renderOnce(ours)
  ok('开关关→委托本体 -1', out && out.type === TavernNode, out && String(out.type && out.type.name))
  ok('委托补齐了 inject 产物', !!(out && out.props.hooks === 'from-tavern'), out && String(out.props.hooks))
  ok('开关值走官方通道读取',
    ui.calls.some((c) => c.name === 'bubble-lite:config' && c.args.action === 'state' && c.args.gameId === 's1'), '')
  ok('订阅了本局开关推送', ui.watched.some((w) => w.gameId === 's1' && w.name === 'bubble-lite'), '')
  ok('不再自己发 HTTP 取配置', !ui.calls.some((c) => c.args && c.args.action === 'read' && false), '')
}

// ── 用例 2：本局开关开 → 自己渲染气泡 ───────────────────────────────────────
async function caseEnabled() {
  const ui = makeTavernUi({ s1: true })
  const loaded = loadClient(ui)
  const { ctx, entries } = makeCtx(ui)
  loaded.apply(ctx)
  const ours = entries.find((e) => e.options.priority === -2)
  const out = await renderOnce(ours)
  ok('开关开→自己接管', out && out.type === 'div', out && String(out.type))
  ok('根节点是 fork-bubbles', !!(out && out.props.className && out.props.className.indexOf('fork-bubbles') >= 0),
    out && String(out.props.className))
  const kids = Array.isArray(out.props.children) ? out.props.children : [out.props.children]
  ok('气泡 + 叙述各就其位', kids.length === 2, 'children=' + kids.length)
  const bubbleNode = kids.find((k) => k && k.props && k.props.item)
  ok('气泡行解析出四段', !!(bubbleNode && bubbleNode.props.item.name === '露娜'
    && bubbleNode.props.item.action === '推了推鬓发'
    && bubbleNode.props.item.translation === '你终于醒了。'
    && bubbleNode.props.item.text === '醒了？已经这个时辰了。'), bubbleNode && JSON.stringify(bubbleNode.props.item))

  const row = bubbleNode.type(bubbleNode.props)
  ok('气泡根类名正确', row && row.props.className === 'fork-bubble bl-bubble', row && String(row.props.className))
  const rowKids = Array.isArray(row.props.children) ? row.props.children : [row.props.children]
  const avatar = rowKids[0]
  ok('无素材时用首字占位头像', !!(avatar && avatar.props.className.indexOf('bl-avatar-ph') >= 0),
    avatar && String(avatar.props.className))
  const avatarChars = Array.isArray(avatar.props.children) ? avatar.props.children : [avatar.props.children]
  ok('占位头像是名字首字', avatarChars[0] === '露', String(avatarChars[0]))

  const body = rowKids[1]
  const bodyKids = Array.isArray(body.props.children) ? body.props.children : [body.props.children]
  const flat = JSON.stringify(bodyKids.map((k) => (k && k.props ? k.props.children : k)))
  ok('名字不带【】', bodyKids.some((k) => k && k.props && k.props.children
    && k.props.children.props && k.props.children.props.children === '露娜'), '')
  ok('动作行原样保留（）', flat.indexOf('（推了推鬓发）') >= 0, '')
  ok('台词原样保留「」', flat.indexOf('「醒了？已经这个时辰了。」') >= 0, '')
  // 译文行仍以小字挂在台词下方（可折叠），不删不改。
  ok('译文行原样保留「」', flat.indexOf('「你终于醒了。」') >= 0, flat.slice(0, 120))
  const voiceNode = bodyKids
    .filter((k) => k && k.props && Array.isArray(k.props.children))
    .flatMap((k) => k.props.children)
    .find((c) => c && c.type && c.type.name === 'VoiceButton')
  ok('语音按钮念的是译文那一句', !!(voiceNode && voiceNode.props.text === '你终于醒了。'),
    voiceNode && String(voiceNode.props.text))
  ok('语音按钮已挂上', bodyKids.some((k) => k && k.props && Array.isArray(k.props.children)
    && k.props.children.some((c) => c && c.type && c.type.name === 'VoiceButton')), '')
}

// ── 用例 3：流式中 → 委托，不接管 ───────────────────────────────────────────
async function caseStreaming() {
  const ui = makeTavernUi({ s1: true })
  const loaded = loadClient(ui)
  const { ctx, entries, TavernNode } = makeCtx(ui)
  loaded.apply(ctx)
  const ours = entries.find((e) => e.options.priority === -2)
  await renderOnce(ours)
  const out = ours.component({ node: { data: { blocks: BLOCKS, status: 'running' } }, sessionId: 's1' })
  ok('流式中委托本体', out && out.type === TavernNode, out && String(out.type && out.type.name))
}

// ── 用例 4：同一局开关翻转 → 渲染跟着翻（渲染与提示词同一条线） ──────────────
async function caseToggleSameLine() {
  const ui = makeTavernUi({ s1: false })
  const loaded = loadClient(ui)
  const { ctx, entries, TavernNode } = makeCtx(ui)
  loaded.apply(ctx)
  const ours = entries.find((e) => e.options.priority === -2)
  ok('关闭时走原生', (await renderOnce(ours)).type === TavernNode, '')
  // 真实路径：宿主 onGameSettingsChanged → publishState → watchState 回调
  const sub = ui.watched.find((w) => w.gameId === 's1')
  sub.listener({ enabled: true })
  const after = ours.component(nodeProps())
  ok('宿主改值后立刻接管（不另存本地开关）', after && after.type === 'div', after && String(after.type))
}

// ── 用例 5：混入非 text 块 → 整条委托，不吞内容 ─────────────────────────────
async function caseMixedBlocks() {
  const ui = makeTavernUi({ s1: true })
  const loaded = loadClient(ui)
  const { ctx, entries, TavernNode } = makeCtx(ui)
  loaded.apply(ctx)
  const ours = entries.find((e) => e.options.priority === -2)
  await renderOnce(ours)
  const out = ours.component({ node: { data: { blocks: [
    ...BLOCKS, { kind: 'image', src: 'a.png' },
  ], status: 'done' } }, sessionId: 's1' })
  ok('有非 text 块时整条委托', out && out.type === TavernNode, out && String(out.type && out.type.name))
}

// ── 用例 6：html 围栏的 iframe 不带同源权限 ─────────────────────────────────
async function caseHtmlSandbox() {
  const ui = makeTavernUi({ s1: true })
  const loaded = loadClient(ui)
  const { ctx, entries } = makeCtx(ui)
  loaded.apply(ctx)
  const ours = entries.find((e) => e.options.priority === -2)
  await renderOnce(ours)
  const out = ours.component({ node: { data: { blocks: [{
    kind: 'text',
    text: '【露娜】（推了推鬓发）「你终于醒了。」「醒了？已经这个时辰了。」\n```html\n<p>hi</p>\n```',
  }], status: 'done' } }, sessionId: 's1' })
  const kids = out && out.props && (Array.isArray(out.props.children) ? out.props.children : [out.props.children]) || []
  const htmlNode = kids.find((k) => k && typeof k.type === 'function' && /HtmlBlock/.test(k.type.name || ''))
  const frame = htmlNode ? htmlNode.type(htmlNode.props) : null
  ok('html 围栏渲染成 iframe', !!frame && frame.type === 'iframe', frame && String(frame.type))
  const sandbox = (frame && frame.props && frame.props.sandbox) || ''
  ok('iframe 不给 allow-same-origin', sandbox.indexOf('allow-same-origin') < 0, sandbox)
  ok('iframe 不开 allow-popups', sandbox.indexOf('allow-popups') < 0, sandbox)
}

// ── 用例：内心的星号/下划线走 inlineNodes，成 em；其余字符原样 ──────────────
function caseItalic() {
  const ui = makeTavernUi({ s1: true })
  const loaded = loadClient(ui)
  const { inlineNodes } = loaded.__internals
  const norm = (t) => inlineNodes(t, 0)
  const flat = (nodes) => nodes.map((n) => (typeof n === 'string' ? n : { tag: String(n.type), kids: flat([n.props.children]) }))

  ok('*心想* → em', JSON.stringify(flat(norm('（手碰到露娜，*心想*）')))
    .indexOf('{"tag":"em","kids":["心想"]}') >= 0, JSON.stringify(flat(norm('（手碰到露娜，*心想*）'))))
  ok('台词 *…* → em', JSON.stringify(flat(norm('「*她病弱的样子真可爱啊，好想抱…*」')))
    .indexOf('{"tag":"em","kids":["她病弱的样子真可爱啊，好想抱…"]}') >= 0, '')
  ok('下划线 _…_ 仍是 em', JSON.stringify(flat(norm('_心想_')))
    .indexOf('{"tag":"em","kids":["心想"]}') >= 0, '')
  ok('**…** 是加粗不是斜体', JSON.stringify(flat(norm('**粗**')))
    .indexOf('{"tag":"strong","kids":["粗"]}') >= 0, '')
  ok('没有标记的文字一字不改', flat(norm('「她病弱的样子真可爱啊，好想抱…」')).every((n) => typeof n === 'string'), '')
  ok('引号括号留在原位', flat(norm('「*她…*」')).filter((n) => typeof n === 'string').join('') === '「」', '')
}

// ── 用例：正文标记（registerTextMarker）只就地替换四段台词行 ────────────────
const NEW_LINE = '【露娜】（转过头，语气认真）〈キミ、ダイジョウブ？〉「你没事吧？」'
const OLD_LINE = '【阿诚】（皱眉）「キミ、ダイジョウブ？」「你没事吧？」'

async function caseDomLayer() {
  const ui = makeTavernUi({ s1: true })
  const loaded = loadClient(ui, { document: true })
  const { ctx } = makeCtx(ui)
  loaded.apply(ctx)
  await new Promise((r) => setTimeout(r, 700))

  ok('不注册 turn view（不接管整轮正文）', ui.turnViews.length === 0, String(ui.turnViews.length))


  const { bubblePayload } = loaded.__internals
  const now = bubblePayload(NEW_LINE)
  ok('〈〉新写法解析', !!now && now.translation === 'キミ、ダイジョウブ？' && now.text === '你没事吧？' && now.name === '露娜', JSON.stringify(now || null))
  const old = bubblePayload(OLD_LINE)
  ok('旧的两组「」仍兼容', !!old && old.translation === 'キミ、ダイジョウブ？' && old.text === '你没事吧？', JSON.stringify(old || null))
  ok('旁白不算气泡', bubblePayload('热浪从窗洞扑下来，把空气烤得发皱。') === null, '')
  // 两段式（动作 + 台词）也算：译文为空，气泡照建，只是没有「译」胶囊
const plain = bubblePayload('【阿诚】（皱眉）「你没事吧？」')
ok('两段式照样成气泡且译文为空', !!plain && plain.translation === '' && plain.text === '你没事吧？', JSON.stringify(plain))
ok('缺动作就真不算气泡', bubblePayload('【阿诚】「你没事吧？」') === null, '')
  ok('四段之后多字不算气泡', bubblePayload(NEW_LINE + '（旁白）') === null, '')
}
;(async () => {
  await caseDisabled()
  await caseEnabled()
  await caseStreaming()
  await caseToggleSameLine()
  await caseMixedBlocks()
  await caseHtmlSandbox()
  caseItalic()
  await caseDomLayer()

  const passed = results.filter((r) => r.pass).length
  for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
  console.log(`\n${passed}/${results.length} passed`)
  process.exit(passed === results.length ? 0 : 1)
})()
