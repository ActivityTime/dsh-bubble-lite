// 面板结构自检：设置页/侧边栏共用同一个 SettingsPanel。
// 口径：面板上没有任何"全局保存"按钮，能改的地方一律改完立刻落盘；
// 开关三级平铺成三行（这一局 / 这张卡 / 全局），提示词三层共用一套页签。
const fs = require('fs')

const SOURCE = fs.readFileSync(
  'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js', 'utf8')

const results = []
const ok = (label, pass, detail) => results.push({ label, pass, detail })

// ── 最小 React：状态真能变，setState 后同步重渲染 ────────────────────────────
let hooks = []
let hookIndex = 0
let rendering = false
let pending = false
let renderTree = null
let Component = null
let currentProps = null
let renders = 0

function schedule() {
  if (rendering) { pending = true; return }
  doRender()
}

function doRender() {
  rendering = true
  let guard = 0
  do {
    pending = false
    hookIndex = 0
    renders += 1
    renderTree = Component(currentProps)
  } while (pending && (guard += 1) < 30)
  rendering = false
}

const createElement = (type, props, ...children) => ({
  type,
  props: { ...(props || {}), children: children.length === 1 ? children[0] : children },
})

const React = {
  createElement,
  useState(initial) {
    const i = hookIndex++
    if (!(i in hooks)) hooks[i] = { v: typeof initial === 'function' ? initial() : initial }
    const slot = hooks[i]
    const set = (next) => {
      const value = typeof next === 'function' ? next(slot.v) : next
      if (Object.is(value, slot.v)) return
      slot.v = value
      schedule()
    }
    return [slot.v, set]
  },
  useEffect(fn) {
    const i = hookIndex++
    const slot = hooks[i] || (hooks[i] = {})
    if (slot.ran) return
    slot.ran = true
    try { const dispose = fn(); if (typeof dispose === 'function') slot.dispose = dispose } catch {}
  },
  useRef(v) {
    const i = hookIndex++
    if (!(i in hooks)) hooks[i] = { current: v === undefined ? null : v }
    return hooks[i]
  },
  useMemo(fn) { return fn() },
  useCallback(fn) { return fn },
}

const BUILDIN = '〔名字〕（动作表情）〈配音译文〉「台词」'
const calls = []
const saves = []
const tavernUi = {
  callHost: (name, args) => {
    calls.push({ name, args })
    const action = args && args.action
    if (action === 'state') {
      return Promise.resolve({ ok: true, enabled: true, cardId: '/cards/luna.png', cardDefault: true, source: 'card', configured: false })
    }
    if (action === 'read') return Promise.resolve({ ok: true, config: {} })
    if (action === 'promptRead') {
      return Promise.resolve({
        ok: true, cardId: '/cards/luna.png', global: '', card: '', session: '',
        builtin: BUILDIN, effective: { source: 'builtin', text: BUILDIN, length: BUILDIN.length },
        globalEnabled: null, cardEnabled: true, sessionEnabled: null,
      })
    }
    if (action === 'promptWrite') {
      return Promise.resolve({
        ok: true, cardId: '/cards/luna.png', global: '', card: '', session: '',
        builtin: BUILDIN, effective: { source: 'builtin', text: BUILDIN, length: BUILDIN.length },
        globalEnabled: null, cardEnabled: true, sessionEnabled: null,
      })
    }
    return Promise.resolve({ ok: true, enabled: true, cardId: '/cards/luna.png', cardDefault: true, source: 'session', configured: true })
  },
  watchState: () => () => {},
}

let loaded = null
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
// 即时保存走 configFetch（POST 配置），这里只记录"有没有发出去"。
global.fetch = (url, opts) => {
  saves.push({ url: String(url), method: (opts && opts.method) || 'GET' })
  return Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) })
}
global.setInterval = () => 0
global.clearInterval = () => {}
new Function(SOURCE)()

const entries = []
const getter = (name) => (name === 'tavernUi' ? tavernUi : null)
const ctx = {
  slots: {
    entries: (name) => entries.filter((e) => !e.name || e.name === name),
    inject: (name, fn) => { const r = fn(); return typeof r === 'function' ? r : () => {} },
    register: (options, component) => { entries.push({ component, options, name: options.name }); return () => {} },
  },
  get: getter,
  inject: (deps, fn) => fn({ get: getter }),
  effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
}
loaded.apply(ctx)

const tick = (ms) => new Promise((r) => setTimeout(r, ms || 10))
const textOf = (node) => {
  if (node === null || node === undefined || node === false || node === true) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (!node.props) return ''
  return textOf(node.props.children)
}
const walk = (node, hit, out = []) => {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const n of node) walk(n, hit, out); return out }
  if (hit(node)) out.push(node)
  walk(node.props && node.props.children, hit, out)
  return out
}
const byClass = (node, cls) => walk(node, (n) => n.props && typeof n.props.className === 'string'
  && n.props.className.split(/\s+/).includes(cls))
const buttonByText = (node, want) => walk(node, (n) => n.type === 'button' && textOf(n).trim() === want)[0]
const textarea = (node) => walk(node, (n) => n.type === 'textarea')[0]
const posts = () => calls.filter((c) => c.args && c.args.action === 'write')

;(async () => {
  const section = entries.find((e) => e.name === 'settings.section')
  ok('注册了 settings.section', !!section, section ? section.options.id : '')

  Component = section.component
  currentProps = { sessionId: 's1' }
  doRender()
  await tick()
  doRender()

  const tree = renderTree
  ok('根节点是 bl-settings', tree.type === 'div' && tree.props.className === 'bl-settings', tree.props.className)

  const kids = Array.isArray(tree.props.children) ? tree.props.children : [tree.props.children]
  ok('直接子元素 11 个（标题 + 说明 + 9 个分区）', kids.length === 11, String(kids.length))

  const blocks = byClass(tree, 'bl-lib')
  ok('九个分区（排版、随机颜色、朗读各单开一栏）', blocks.length === 9, String(blocks.length))

  // ── 核心：没有全局保存按钮 ────────────────────────────────────────────────
  const head = kids[0]
  ok('顶栏没有保存按钮', byClass(head, 'bl-settings-save').length === 0 && !/保存/.test(textOf(head)),
    textOf(head))
  ok('顶栏有保存状态位', byClass(head, 'bl-save-state').length === 1, textOf(byClass(head, 'bl-save-state')[0] || ''))
  ok('顶栏印出客户端脚本版本（用来判断页面跑的是哪版脚本）',
    byClass(head, 'bl-version').length === 1 && /^v\d+\.\d+\.\d+$/.test(textOf(byClass(head, 'bl-version')[0] || '')),
    textOf(byClass(head, 'bl-version')[0] || 'missing'))
  ok('整页只剩提示词一处 bl-settings-save（保存本层 / 应用并保存仍复用该类）',
    byClass(tree, 'bl-settings-save').length === 1, String(byClass(tree, 'bl-settings-save').length))

  // ── 开关三级平铺 ──────────────────────────────────────────────────────────
  const switchBlock = blocks[0]
  const switches = walk(switchBlock, (n) => n.type === 'input' && n.props && n.props.type === 'checkbox')
  ok('开关区三行（这一局 / 这张卡 / 全局）', switches.length === 3, String(switches.length))
  ok('开关区写明从上往下优先', /从上往下优先/.test(textOf(switchBlock)), '')
  ok('三行标了 ①②③', /①/.test(textOf(switchBlock)) && /②/.test(textOf(switchBlock)) && /③/.test(textOf(switchBlock)), '')
  ok('开关不在页签里（页签只管提示词）', byClass(switchBlock, 'bl-tab').length === 0, '')
  {
    const before = calls.length
    switches[0].props.onChange({ target: { checked: true } })
    const hit = calls.slice(before).find((c) => c.args && c.args.action === 'session')
    ok('这一局开关写 action:session', !!hit && hit.args.gameId === 's1' && hit.args.value === true, JSON.stringify(hit && hit.args))
    await tick(5)
  }

  // ── 提示词三层 ────────────────────────────────────────────────────────────
  const promptBlock = blocks[1]
  ok('提示词分区有页签', byClass(promptBlock, 'bl-tab').length === 3, String(byClass(promptBlock, 'bl-tab').length))
  const tabs = byClass(promptBlock, 'bl-tab').map((b) => textOf(b).trim())
  ok('页签是这一局 / 这张卡 / 全局', JSON.stringify(tabs) === JSON.stringify(['这一局', '这张卡', '全局']), JSON.stringify(tabs))
  ok('默认落在这一局', /这一局/.test(textOf(byClass(promptBlock, 'bl-tab').filter((b) => /is-on/.test(b.props.className))[0] || '')), '')
  ok('有「现在真正注入的」预览块', /现在真正注入的/.test(textOf(promptBlock)), '')
  ok('预览块默认收起', !byClass(promptBlock, 'bl-inject-body').length, '')
  {
    const openBtn = buttonByText(promptBlock, '看全文')
    ok('预览块有「看全文」', !!openBtn, '')
    if (openBtn) {
      openBtn.props.onClick()
      await tick(5)
      const body = byClass(renderTree, 'bl-inject-body')[0]
      ok('展开后显示真正注入的全文', !!body && /〔名字〕/.test(textOf(body)), body ? textOf(body).slice(0, 16) : '')
      buttonByText(renderTree, '收起').props.onClick()
      await tick(5)
      ok('可以收起', !byClass(renderTree, 'bl-inject-body').length, '')
    }
  }

  const ta = textarea(byClass(renderTree, 'bl-lib')[1])
  ok('提示词有编辑器', !!ta && ta.props.readOnly !== true && typeof ta.props.onChange === 'function', '')
  ok('操作条只有一个', byClass(blocks[1], 'bl-actions').length === 1, '')
  {
    ta.props.onChange({ target: { value: '自定义会话提示词' } })
    const before = calls.length
    buttonByText(renderTree, '保存本层').props.onClick()
    await tick()
    const hit = calls.slice(before).find((c) => c.args && c.args.action === 'promptWrite')
    ok('保存本层写 level=session', !!hit && hit.args.level === 'session' && hit.args.gameId === 's1'
      && hit.args.text === '自定义会话提示词', JSON.stringify(hit && hit.args))
  }

  buttonByText(renderTree, '这张卡').props.onClick()
  ok('切到这张卡', /本卡片初值/.test(textOf(byClass(renderTree, 'bl-lib')[1])), '')
  {
    const cardTa = textarea(byClass(renderTree, 'bl-lib')[1])
    cardTa.props.onChange({ target: { value: '卡片默认提示词' } })
    const before = calls.length
    buttonByText(renderTree, '保存本层').props.onClick()
    await tick()
    const hit = calls.slice(before).find((c) => c.args && c.args.action === 'promptWrite')
    ok('保存写 level=card 且带卡片标识', !!hit && hit.args.level === 'card'
      && hit.args.cardId === '/cards/luna.png', JSON.stringify(hit && hit.args))
  }

  buttonByText(renderTree, '全局').props.onClick()
  ok('切到全局', /全局默认文本/.test(textOf(byClass(renderTree, 'bl-lib')[1])), '')
  {
    const gTa = textarea(byClass(renderTree, 'bl-lib')[1])
    gTa.props.onChange({ target: { value: '全局默认提示词' } })
    const before = calls.length
    buttonByText(renderTree, '保存本层').props.onClick()
    await tick()
    const hit = calls.slice(before).find((c) => c.args && c.args.action === 'promptWrite')
    ok('保存写 level=global', !!hit && hit.args.level === 'global' && hit.args.text === '全局默认提示词',
      JSON.stringify(hit && hit.args))
  }
  {
    buttonByText(renderTree, '填入当前生效').props.onClick()
    const gTa = textarea(byClass(renderTree, 'bl-lib')[1])
    ok('「填入当前生效」把生效文本填进编辑框', String(gTa.props.value).includes('〔名字〕'), String(gTa.props.value).slice(0, 12))
  }
  {
    const before = calls.length
    buttonByText(renderTree, '清空本层').props.onClick()
    await tick()
    const hit = calls.slice(before).find((c) => c.args && c.args.action === 'promptWrite' && c.args.level === 'global')
    ok('「清空本层」写空串', !!hit && hit.args.text === '', JSON.stringify(hit && hit.args))
  }
  buttonByText(renderTree, '这一局').props.onClick()

  // ── 排版：气泡间距（按标题找，别用序号）────────────────────────────────────
  {
    const layoutBlock = byClass(renderTree, 'bl-lib').find((b) => /排版/.test(textOf(b)))
    const sels = layoutBlock ? walk(layoutBlock, (n) => n.type === 'select') : []
    ok('排版分区有一个间距下拉', sels.length === 1, String(sels.length))
    const opts = layoutBlock ? walk(layoutBlock, (n) => n.type === 'option').map((o) => o.props.value) : []
    ok('间距档位含默认档 1.15em 与 0.4.x 旧值 0.8em（规范写法，带前导 0）',
      opts.indexOf('1.15em') >= 0 && opts.indexOf('0.8em') >= 0, opts.join(','))
    ok('间距档位一律带前导 0（.8em 这类写法曾被 normalizeGap 判成无效）',
      opts.every((v) => !/^\./.test(v)), opts.join(','))
    if (sels.length === 1) {
      const before = posts().length
      sels[0].props.onChange({ target: { value: '1.45em' } })
      await tick(5)
      ok('换间距立刻发出保存请求', posts().length === before + 1, String(posts().length - before))
      // 复位，后面的断言仍按默认档走
      sels[0].props.onChange({ target: { value: '1.15em' } })
      await tick(5)
    }
  }

  // ── 头像样式：选完立刻保存 ────────────────────────────────────────────────
  const lookBlock = byClass(renderTree, 'bl-lib').find((b) => /头像样式/.test(textOf(b)))
  ok('头像样式分区有两个下拉', !!lookBlock && walk(lookBlock, (n) => n.type === 'select').length === 2,
    lookBlock ? String(walk(lookBlock, (n) => n.type === 'select').length) : 'missing')
  ok('头像样式写明即时生效', /立刻生效/.test(textOf(lookBlock)), '')
  {
    const styleSel = walk(lookBlock, (n) => n.type === 'select')[0]
    const before = posts().length
    styleSel.props.onChange({ target: { value: 'gold' } })
    await tick(5)
    ok('换字效立刻发出保存请求（不用再点按钮）', posts().length === before + 1, String(posts().length - before))
  }

  // ── 角色颜色：素材没给颜色时的兜底配色 ────────────────────────────────────
  // 按标题找分区，别用序号：随机颜色单开一栏后，后面所有下标都会漂。
  const panelSection = (re) => byClass(renderTree, 'bl-lib').find((block) => re.test(textOf(block))) || {}
  const colorBlock = panelSection(/角色颜色/)
  ok('角色颜色分区在', /角色颜色/.test(textOf(colorBlock)), '')
  ok('分区写明就近的层赢', /会话、再看这张卡、最后看全局/.test(textOf(colorBlock)), '')
  ok('分区写明三层是叠加而不是替换', /三层是叠加/.test(textOf(colorBlock)), '')
  ok('配色参数搬出了角色颜色分区', walk(colorBlock, (n) => n.type === 'input' && n.props.type === 'number').length === 0, '')
  ok('颜色表有三级页签', /这一局/.test(textOf(colorBlock)) && /这张卡/.test(textOf(colorBlock)) && /全局/.test(textOf(colorBlock)), '')
  ok('颜色表有生效位置开关', /在素材后生效/.test(textOf(colorBlock)) && /在素材前生效/.test(textOf(colorBlock)), '')
  // ── 朗读：默认念原文还是译文（气泡上 ♪ 按钮的初始值） ─────────────────────
  {
    const readBlock = byClass(renderTree, 'bl-lib').find((b) => /默认朗读/.test(textOf(b))) || {}
    const readSel = walk(readBlock, (n) => n.type === 'select')[0]
    ok('朗读分区有「默认朗读」下拉', !!readSel, '')
    ok('默认值是译文（translation）', !!readSel && readSel.props.value === 'translation', readSel && String(readSel.props.value))
    ok('两个选项：译文〈〉／原文「」', !!readSel && readSel.props.children.length === 2
      && /译文/.test(textOf(readSel)) && /原文/.test(textOf(readSel)), '')
    const before = posts().length
    readSel.props.onChange({ target: { value: 'text' } })
    await tick(5)
    const hit = posts().slice(before).find((c) => c.args && c.args.action === 'write')
    const speech = hit && hit.args.config && hit.args.config.speech
    ok('选原文立刻保存到 speech.readText', !!speech && speech.readText === 'text', JSON.stringify(speech || null))
    // 恢复成默认（译文），后面的用例仍按原始配置跑
    readSel.props.onChange({ target: { value: 'translation' } })
    await tick(5)
    // ── 人物音色：按人物切换通用声音 / 统一用通用声音 ──────────────────────
    const figureSel = walk(readBlock, (n) => n.type === 'select')[1]
    ok('朗读分区有「人物音色」下拉', !!figureSel, '')
    ok('人物音色默认按人物', !!figureSel && figureSel.props.value === 'on', figureSel && String(figureSel.props.value))
    ok('人物音色两个选项', !!figureSel && /按人物/.test(textOf(figureSel)) && /统一用通用声音/.test(textOf(figureSel)), '')
    const beforeFigure = posts().length
    figureSel.props.onChange({ target: { value: 'off' } })
    await tick(5)
    const fhit = posts().slice(beforeFigure).find((c) => c.args && c.args.action === 'write')
    const fspeech = fhit && fhit.args.config && fhit.args.config.speech
    ok('关掉立刻保存 figureVoice=false', !!fspeech && fspeech.figureVoice === false, JSON.stringify(fspeech || null))
    figureSel.props.onChange({ target: { value: 'on' } })
    await tick(5)
  }

  // 点「这张卡」曾经整块面板崩掉：colorLevelKey 用了下面才声明的 cardId，撞 TDZ。
  {
    const tab = buttonByText(colorBlock, '这张卡')
    let threw = null
    try { if (tab) tab.props.onClick() } catch (error) { threw = error }
    await tick(5)
    ok('点「这张卡」不崩（cardId 不能撞 TDZ）', !!tab && !threw, threw ? String(threw.message || threw) : '')
    const back = buttonByText(panelSection(/角色颜色/), '这一局')
    if (back) back.props.onClick()
    await tick(5)
  }
  // ── 随机颜色：单开一栏，和颜色表分开 ──────────────────────────────────────
  const randBlock = panelSection(/随机颜色/)
  ok('随机颜色分区在', /随机颜色/.test(textOf(randBlock)), '')
  ok('随机颜色写明是哈希兜底色', /哈希/.test(textOf(randBlock)), '')
  ok('四个配色参数在随机颜色分区',
    walk(randBlock, (n) => n.type === 'input' && n.props.type === 'number').length === 4,
    String(walk(randBlock, (n) => n.type === 'input' && n.props.type === 'number').length))
  ok('随机颜色分区有恢复默认', !!buttonByText(randBlock, '恢复默认'), '')
  ok('随机颜色分区有算法问号', walk(randBlock, (n) => n.props && n.props.className === 'bl-help').length === 1, '')
  // 浮层挂到 body 后抄面板背景，遇到半透明皮肤就整块透明，字叠在正文上没法看。
  ok('问号浮层底色写死成实色',
    /\.bl-help-pop\{[^}]*background:#1d1f25/.test(SOURCE)
      && !/node\.style\.background = cs\.backgroundColor/.test(SOURCE), '')
  {
    const nums = walk(randBlock, (n) => n.type === 'input' && n.props.type === 'number')
    const before = posts().length
    nums[0].props.onBlur({ target: { value: '180' } })
    await tick(5)
    ok('改基准色相立刻保存', posts().length === before + 1, String(posts().length - before))
    const before2 = posts().length
    nums[0].props.onBlur({ target: { value: '' } })
    await tick(5)
    ok('填空不发保存', posts().length === before2, String(posts().length - before2))
  }
  {
    const add = buttonByText(colorBlock, '加一条')
    ok('有「加一条」', !!add, '')
    if (add) {
      const before = posts().length
      add.props.onClick()
      await tick(5)
      ok('加一条立刻保存', posts().length === before + 1, String(posts().length - before))
      const pickers = walk(panelSection(/角色颜色/), (n) => n.type === 'input' && n.props.type === 'color')
      ok('新行带颜色选择器', pickers.length === 1, String(pickers.length))
      ok('新行有移除按钮', !!buttonByText(panelSection(/角色颜色/), '移除'), '')
      // 删行后如果按 index 复用 DOM，剩下的输入框会显示被删那行的旧字（看起来像吃掉文字）。
      const removeBtn = buttonByText(panelSection(/角色颜色/), '移除')
      const beforeRemove = posts().length
      removeBtn.props.onClick()
      await tick(5)
      ok('移除一行立刻保存', posts().length === beforeRemove + 1, String(posts().length - beforeRemove))
    }
  }

  // ── 刷新气泡：兜底入口 ────────────────────────────────────────────────────
  {
    const btn = buttonByText(renderTree, '刷新气泡')
    ok('面板头有刷新气泡按钮', !!btn, '')
    if (btn) {
      let threw = null
      try { btn.props.onClick() } catch (error) { threw = error }
      await tick(5)
      ok('点刷新气泡不崩', !threw, threw ? String(threw.message || threw) : '')
    }
  }

  // ── 角色与素材：并入同一块，改完立刻生效 ──────────────────────────────────
  const libBlock = panelSection(/角色与素材/)
  ok('角色与素材分区在', /角色与素材/.test(textOf(libBlock)), '')
  ok('分区里有刷新包列表', !!buttonByText(libBlock, '刷新包列表'), '')
  ok('分区里有整包加入', !!buttonByText(libBlock, '整包加入'), '')
  ok('分区里有加入角色', !!buttonByText(libBlock, '加入这个角色'), '')
  ok('角色列表也在这个分区里（不再单独悬空）',
    byClass(libBlock, 'bl-chars').length === 1 || /还没有角色/.test(textOf(libBlock)), '')

  // ── 高级 JSON 默认收起 ────────────────────────────────────────────────────
  const advBlock = panelSection(/高级/)
  ok('高级分区存在', /高级/.test(textOf(advBlock)), '')
  ok('JSON 默认收起（不渲染文本框）', walk(advBlock, (n) => n.type === 'textarea').length === 0, '')
  {
    const openBtn = buttonByText(advBlock, '展开 JSON')
    ok('有展开按钮', !!openBtn, '')
    if (openBtn) {
      openBtn.props.onClick()
      await tick(5)
      const adv2 = panelSection(/高级/)
      ok('展开后出现 JSON 文本框', walk(adv2, (n) => n.type === 'textarea').length === 1, '')
      ok('有「应用并保存」', !!buttonByText(adv2, '应用并保存'), '')
      const jsonTa = walk(adv2, (n) => n.type === 'textarea')[0]
      jsonTa.props.onChange({ target: { value: '{"characters":[]}' } })
      const before = posts().length
      buttonByText(panelSection(/高级/), '应用并保存').props.onClick()
      await tick(5)
      ok('应用 JSON 立刻保存', posts().length === before + 1, String(posts().length - before))
    }
  }

  ok('颜色列表容器带版本 key（删行不串字）',
    SOURCE.includes("key: 'colors-' + colorLevel")
      && (SOURCE.match(/setColorListVersion\(\(v\) => v \+ 1\)/g) || []).length >= 3, '')

  const passed = results.filter((r) => r.pass).length
  for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
  console.log(`\n${passed}/${results.length} passed`)
  process.exit(passed === results.length ? 0 : 1)
})()
