// 宿主侧自检：一条线——本局开关（官方 gameSettings）同时决定「提示词注入」与「渲染接管」。
// 不挂钩子、不拦请求、不读写卡片与会话文件、不自建 HTTP 路由。
import { readFile } from 'node:fs/promises'

const SRC = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/index.js'
const mod = await import('file:///' + SRC)

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function makeCtx(tavern) {
  const calls = { on: [], handles: new Map(), saved: null, changed: null, published: [] }
  const child = {
    get: (name) => (name === 'tavern' ? tavern : null),
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  }
  const ctx = {
    on: (name) => { calls.on.push(name) },
    inject: (deps, fn) => { fn(child) },
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    get: () => null,
  }
  return { ctx, calls }
}

function makeTavern({ settings = {}, stored = null } = {}) {
  const state = { sections: [], settingDecl: null, saved: null, changed: null, published: [], reads: [] }
  const tavern = {
    promptSection: (input) => { state.sections.push(input); return () => {} },
    gameSettings: (input) => { state.settingDecl = input; return () => {} },
    getGameSettings: async ({ gameId } = {}) => {
      state.reads.push(gameId)
      return { enabled: settings[gameId] === true }
    },
    onGameSettingsChanged: (fn) => { state.changed = fn; return () => {} },
    publishState: async (payload) => { state.published.push(payload) },
    handle: (name, fn) => { state.handlers = state.handlers || new Map(); state.handlers.set(name, fn); return () => {} },
    readPluginData: async () => stored,
    savePluginData: async ({ data } = {}) => { state.saved = data },
  }
  return { tavern, state }
}

// ── 1. 正常路径 ────────────────────────────────────────────────────────────
const { tavern, state } = makeTavern({ settings: { 's-on': true } })
const { ctx, calls } = makeCtx(tavern)
mod.apply(ctx)

ok('没有注册任何事件钩子', calls.on.length === 0, calls.on.join(','))
ok('声明了一次本局设置', state.settingDecl !== null && state.settingDecl !== undefined, '')
const fields = (state.settingDecl && state.settingDecl.fields) || []
ok('本局设置只有一个布尔开关', fields.length === 1 && fields[0].key === 'enabled' && fields[0].type === 'boolean', JSON.stringify(fields))
ok('开关默认关', fields[0] && fields[0].default === false, String(fields[0] && fields[0].default))
ok('只声明了一次提示词段落', state.sections.length === 1, 'count=' + state.sections.length)
const section = state.sections[0] || {}
ok('段落名符合本体命名约束', /^[a-z0-9._-]+$/.test(String(section.name)), String(section.name))
ok('target 是 story', section.target === 'story', String(section.target))
ok('text 是函数形态', typeof section.text === 'function', typeof section.text)
ok('注册了一个浏览器侧通道', !!(state.handlers && state.handlers.has('bubble-lite:config')), [...(state.handlers || new Map()).keys()].join(','))

// ── 2. 开关关 → 提示词空串（渲染那边同样读这个值） ──────────────────────────
ok('关闭→空串', (await section.text({ gameId: 's-off' })) === '', '')
// ── 3. 开关开 → 格式段落 ───────────────────────────────────────────────────
const onText = await section.text({ gameId: 's-on' })
ok('开启→返回段落', typeof onText === 'string' && onText.length > 100, 'len=' + String(onText && onText.length))
ok('段落含四段格式', onText.includes('〔角色名〕（简短动作神态）〈日文假名配音〉「中文显示台词」'), '')
ok('段落含硬约束', onText.includes('符号必须严格使用全角') && onText.includes('每行只写一句台词'), '')
ok('段落含示例', onText.includes('〔露娜〕'), '')
ok('判定读的是本局设置（同一条线）', state.reads.includes('s-on'), state.reads.join(','))
ok('无 gameId→空串', (await section.text({})) === '', '')
ok('未知会话→空串', (await section.text({ gameId: 'nope' })) === '', '')

// ── 4. 浏览器侧通道：state / read / write ──────────────────────────────────
const handler = state.handlers.get('bubble-lite:config')
const stateOn = await handler({ action: 'state', gameId: 's-on' })
const stateOff = await handler({ action: 'state', gameId: 's-off' })
ok('state 跟随开关（开）', stateOn.ok === true && stateOn.enabled === true, JSON.stringify(stateOn))
ok('state 跟随开关（关）', stateOff.ok === true && stateOff.enabled === false, JSON.stringify(stateOff))

const read = await handler({ action: 'read' })
ok('read 返回默认配置', read.ok === true && read.config && Array.isArray(read.config.characters), '')
const written = await handler({ action: 'write', config: { characters: [{ name: '露娜' }], appearance: { radius: '1em' } } })
ok('write 落进插件数据', written.ok === true && state.saved && state.saved.characters.length === 1, JSON.stringify(state.saved && state.saved.characters))
ok('write 合并默认值', state.saved && state.saved.appearance.radius === '1em' && state.saved.appearance.avatarSize === '4.2em', '')
// 颜色表必须能存下来：write 走白名单，漏一个键就等于面板白填。
const colorWrite = await handler({
  action: 'write',
  config: { colors: [{ name: '露娜', color: '#8f3639' }, { name: '', color: '' }] },
})
ok('write 保留角色颜色表', colorWrite.ok === true && state.saved.colors && Array.isArray(state.saved.colors.global)
  && state.saved.colors.global.length === 1 && state.saved.colors.global[0].color === '#8f3639',
  JSON.stringify(state.saved && state.saved.colors))
// 三级颜色表也要能存：只写卡片层时，全局层不能被顺手清掉。
const levelWrite = await handler({
  action: 'write',
  config: {
    colors: {
      global: [{ name: '露娜', color: '#8f3639' }],
      cards: { cardA: [{ name: '阿诚', color: '#1da55f' }] },
      sessions: { gameA: [{ name: '露娜', color: '#e21880' }] },
    },
  },
})
ok('write 保留三级颜色表', levelWrite.ok === true
  && state.saved.colors.global.length === 1
  && state.saved.colors.cards.cardA[0].color === '#1da55f'
  && state.saved.colors.sessions.gameA[0].color === '#e21880',
  JSON.stringify(state.saved && state.saved.colors))
const paramWrite = await handler({ action: 'write', config: { appearance: { colorHue: 210, colorSpread: 0 } } })
ok('write 保留配色参数', paramWrite.ok === true
  && state.saved.appearance.colorHue === 210 && state.saved.appearance.colorSpread === 0,
  JSON.stringify(state.saved && state.saved.appearance))
ok('未知动作被拒绝', (await handler({ action: 'nope' })).ok === false, '')

// ── 5. 开关变化 → 推给浏览器侧 ─────────────────────────────────────────────
ok('订阅了开关变化', typeof state.changed === 'function', typeof state.changed)
await state.changed({ gameId: 's-on', values: { enabled: true } })
ok('变化后 publishState 带 enabled', state.published.length === 1 && state.published[0].data.enabled === true, JSON.stringify(state.published))

// ── 6. 降级：方法缺失不报错 ────────────────────────────────────────────────
for (const [label, stub] of [
  ['本体无 promptSection 时不报错', { gameSettings: () => () => {}, handle: () => () => {} }],
  ['本体无 gameSettings 时不报错', { promptSection: () => () => {}, handle: () => () => {} }],
  ['空服务不报错', {}],
]) {
  const { ctx: c } = makeCtx(stub)
  let threw = false
  try { mod.apply(c) } catch { threw = true }
  ok(label, threw === false, '')
}
{
  const { ctx: c } = makeCtx(null)
  let threw = false
  try { mod.apply(c) } catch { threw = true }
  ok('service 缺失时不报错', threw === false, '')
}

// ── 7. 提示词三级：会话 > 卡片 > 全局 > 内置；全局默认＝卡片的默认值 ────────
{
  const make = (stored, cardOf, storedValue = true) => {
    const st = { sections: [], handlers: new Map(), saved: null, published: [] }
    const tv = {
      promptSection: (input) => { st.sections.push(input); return () => {} },
      gameSettings: () => () => {},
      // storedValue 模拟「本局设置里的存储值」：true 表示这局被改过，resolve 会停在这一步；
      // 默认关（= 声明默认）才是真正「从没设过」的新会话。
      getGameSettings: async () => ({ enabled: storedValue }),
      getGameCardId: async ({ gameId } = {}) => (typeof cardOf === 'function' ? cardOf(gameId) : cardOf) || '',
      onGameSettingsChanged: () => () => {},
      publishState: async (p) => { st.published.push(p) },
      handle: (name, fn) => { st.handlers.set(name, fn); return () => {} },
      readPluginData: async () => stored,
      savePluginData: async ({ data } = {}) => { st.saved = data },
    }
    mod.apply(makeCtx(tv).ctx)
    return { st, call: (args) => st.handlers.get('bubble-lite:config')(args), text: (id) => st.sections[0].text({ gameId: id }) }
  }

  const stored = {
    // 分级覆盖：会话 > 卡片 > 全局；三层存的是「这一级的覆盖」，不是默认值的副本。
    prompts: { global: 'GLOBAL 文本', cards: { '/cards/luna.png': 'CARD 文本' }, sessions: { 's-own': 'SESSION 文本' } },
    cardDefaults: {}, sessions: {}, touched: {},
  }
  const a = make(stored, '/cards/luna.png')
  ok('会话有覆盖 → 用会话级', (await a.text('s-own')) === 'SESSION 文本', '')
  ok('会话没覆盖 → 用卡片级', (await a.text('s-plain')) === 'CARD 文本', '')

  const b = make(stored, '')
  ok('没有卡片 → 用全局级', (await b.text('s-plain')) === 'GLOBAL 文本', '')

  const c = make({ prompts: { global: '', cards: {}, sessions: {} } }, '')
  ok('三级都空 → 内置文本', (await c.text('s-x')) === mod.defaultPrompt(), '')

  // 唯一源：某一层存着与默认一字不差的副本，视为没覆盖，继续往下一级走
  const echo = make({
    prompts: { global: '', cards: {}, sessions: { 's-echo': mod.defaultPrompt() } },
    cardDefaults: {}, sessions: {}, touched: {},
  })
  const echoView = await echo.call({ action: 'promptRead', gameId: 's-echo' })
  ok('存着默认副本的层不算覆盖', echoView.effective.source === 'builtin', echoView.effective.source)
  ok('默认副本不会盖住卡片级', (await echo.text('s-echo')) === mod.defaultPrompt(), '')

  // promptRead：三级文本 + 生效来源
  const read = await a.call({ action: 'promptRead', gameId: 's-own', cardId: '/cards/luna.png' })
  ok('promptRead 返回三级文本',
    read.ok === true && read.session === 'SESSION 文本' && read.card === 'CARD 文本' && read.global === 'GLOBAL 文本', '')
  ok('promptRead 带出生效来源', read.effective && read.effective.source === 'session', JSON.stringify(read.effective && read.effective.source))

  // promptWrite：会话级写入后立刻改变注入文本，写空串回落
  const w = await a.call({ action: 'promptWrite', level: 'session', gameId: 's-new', text: '新写的会话提示词' })
  ok('promptWrite 会话级落盘', w.ok === true && a.st.saved.prompts.sessions['s-new'] === '新写的会话提示词', '')
  ok('写入后注入文本随之改变', (await a.text('s-new')) === '新写的会话提示词', '')
  await a.call({ action: 'promptWrite', level: 'session', gameId: 's-new', text: '' })
  ok('写空串＝清掉覆盖，回落到卡片级', (await a.text('s-new')) === 'CARD 文本', '')

  // 唯一源：把默认原文原样存进某一层，等于没改，记录必须被删掉
  await a.call({ action: 'promptWrite', level: 'global', text: 'GLOBAL 文本' })
  await a.call({ action: 'promptWrite', level: 'global', text: mod.defaultPrompt() })
  ok('存回默认原文不留副本', a.st.saved.prompts.global === '', JSON.stringify(a.st.saved.prompts.global))
  const clearedGlobal = make({ prompts: { global: '', cards: {}, sessions: {} } }, '')
  ok('清掉全局层后回落到内置', (await clearedGlobal.text('s-none')) === mod.defaultPrompt(), '')
  ok('未知 level 被拒绝', (await a.call({ action: 'promptWrite', level: 'nope', text: 'x' })).ok === false, '')

  // 全局默认开关：卡片没设初值时用它
  const d = make({ prompts: {}, cardDefaults: {}, sessions: {}, touched: {}, globalEnabled: true }, '', false)
  const dState = await d.call({ action: 'state', gameId: 's-none' })
  ok('全局默认开 → 新会话按全局生效', dState.enabled === true && dState.source === 'global', JSON.stringify(dState))
  await d.call({ action: 'globalDefault', value: null })
  const dState2 = await d.call({ action: 'state', gameId: 's-none' })
  ok('清掉全局默认 → 回到声明默认关', dState2.enabled === false && dState2.source === 'default', JSON.stringify(dState2))
  ok('全局默认被拒绝非法值', (await d.call({ action: 'globalDefault', value: 'yes' })).ok === false, '')
}

// ── 8. 源码层面：合规底线 ──────────────────────────────────────────────────
const src = await readFile(SRC, 'utf8')
ok('源码不含 ctx.on(', !src.includes('ctx.on('), '')
ok('源码不含 system-prompt 字样', !src.includes('system-prompt'), '')
ok("源码不注册 connection 路由", !src.includes("inject(['connection']") && !src.includes('/api/bubble-lite'), '')
ok('源码不自拼数据目录', !src.includes('profile-data') && !src.includes('DSH_HOME'), '')
ok('源码不写文件、只读默认提示词文件', !src.includes('writeFile') && src.includes("'./format-prompt.md'"), '')
ok('默认提示词在运行期按 mtime 判变、改文件即生效', src.includes('statSync') && src.includes('mtimeMs'), '')

// ── 9. 配置清洗：角色颜色表与配色参数 ─────────────────────────────────────
{
  const merged = mod.mergeConfig({
    appearance: { colorHue: 200, colorSat: 70 },
    colors: [{ name: ' 露娜 ', color: ' #8f3639 ' }, { name: '', color: '' }, { name: '阿诚' }],
  })
  ok('配色参数会被保留，缺的用默认',
    merged.appearance.colorHue === 200 && merged.appearance.colorSat === 70
      && merged.appearance.colorLight === 45 && merged.appearance.colorSpread === 9,
    JSON.stringify(merged.appearance))
  ok('颜色表只丢掉全空行', merged.colors.global.length === 2, JSON.stringify(merged.colors))
  ok('颜色表两端去空白', merged.colors.global[0].name === '露娜' && merged.colors.global[0].color === '#8f3639',
    JSON.stringify(merged.colors.global[0]))
  ok('只填名字的草稿行保留', merged.colors.global[1].name === '阿诚' && merged.colors.global[1].color === '',
    JSON.stringify(merged.colors.global[1]))
  ok('旧版扁平数组当全局层（不丢已有配色）',
    Array.isArray(merged.colors.global) && merged.colors.cards && merged.colors.sessions,
    JSON.stringify(Object.keys(merged.colors)))
  const bare = mod.mergeConfig({})
  ok('没给 colors 时三层都是空',
    Array.isArray(bare.colors.global) && bare.colors.global.length === 0
      && Object.keys(bare.colors.cards).length === 0 && Object.keys(bare.colors.sessions).length === 0,
    JSON.stringify(bare.colors))
  ok('colors 类型不对时不炸', Array.isArray(mod.mergeConfig({ colors: 'x' }).colors.global), '')
  const leveled = mod.mergeConfig({
    colors: {
      global: [{ name: ' 露娜 ', color: ' #8f3639 ' }],
      cards: { cardA: [{ name: '阿诚', color: '#1da55f' }], cardB: [] },
      sessions: { gameA: [{ name: '露娜', color: '#e21880' }] },
    },
  })
  ok('三级颜色表逐层清洗，空层丢掉',
    leveled.colors.global.length === 1 && leveled.colors.cards.cardA.length === 1
      && !leveled.colors.cards.cardB && leveled.colors.sessions.gameA[0].color === '#e21880',
    JSON.stringify(leveled.colors))
  ok('配色顺序默认素材后', mod.mergeConfig({}).appearance.colorOrder === 'after', '')
}

const passed = results.filter((r) => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
