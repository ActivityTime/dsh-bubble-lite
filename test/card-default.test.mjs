// 开关语义自检（唯一口径）：
//   会话开关 = 唯一的真开关，任何时候都能改，第 0 轮也一样；
//   卡片开关 = 只给这张卡「新建会话」一个初值，会话一旦有自己的值就永久退出；
//   渲染与提示词注入问同一句 gameEnabled()；全程不看轮次（源码里不该出现 getTurnState）。
import { readFile } from 'node:fs/promises'

const SRC = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/index.js'
const mod = await import('file:///' + SRC + '?t=' + Date.now())

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function harness({ settings = {}, cardPath = '/cards/luna.png', stored = null, withCardApi = true } = {}) {
  const state = { saved: null, published: [], changed: null, handlers: new Map(), declared: null, notified: 0 }
  let data = stored
  const tavern = {
    promptSection: () => () => {},
    gameSettings: (input) => { state.declared = input; return () => {} },
    getGameSettings: async ({ gameId } = {}) => ({ enabled: settings[gameId] === true }),
    onGameSettingsChanged: (fn) => { state.changed = fn; return () => {} },
    notifyGameSettings: async () => { state.notified += 1 },
    publishState: async (payload) => { state.published.push(payload) },
    handle: (name, fn) => { state.handlers.set(name, fn); return () => {} },
    readPluginData: async () => data,
    savePluginData: async ({ data: next } = {}) => { data = next; state.saved = next },
  }
  if (withCardApi) tavern.getGameCardId = async ({ gameId } = {}) => (gameId ? cardPath : null)
  const child = {
    get: (name) => (name === 'tavern' ? tavern : null),
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
  }
  const ctx = {
    on: () => {},
    inject: (deps, fn) => fn(child),
    effect: (fn) => { const d = fn(); return typeof d === 'function' ? d : () => {} },
    get: () => null,
  }
  mod.apply(ctx)
  return { state, handler: state.handlers.get('bubble-lite:config') }
}

// 1. 从没设过的会话 → 卡片初值
{
  const { handler } = harness({ stored: { cardDefaults: { '/cards/luna.png': true } } })
  const r = await handler({ action: 'state', gameId: 'g1' })
  ok('新会话用卡片初值', r.ok === true && r.enabled === true && r.source === 'card', JSON.stringify(r))
  ok('还算没设过', r.configured === false, String(r.configured))
  ok('state 带回卡片标识', r.cardId === '/cards/luna.png', String(r.cardId))
}

// 2. 会话已有自己的值（false）→ 卡片初值（true）不介入
{
  const { handler } = harness({
    stored: { cardDefaults: { '/cards/luna.png': true }, sessions: { g2: false } },
  })
  const r = await handler({ action: 'state', gameId: 'g2' })
  ok('会话值压过卡片初值', r.enabled === false && r.source === 'session', JSON.stringify(r))
  ok('算已设过', r.configured === true, String(r.configured))
}

// 3. 在本体「本局设置」里改过 → 落进会话表，成为这一局的会话值（两个入口同一层）
{
  const { state, handler } = harness({
    stored: { cardDefaults: { '/cards/luna.png': true } },
    settings: { g3: false },
  })
  await state.changed({ gameId: 'g3', values: { enabled: false } })
  const r = await handler({ action: 'state', gameId: 'g3' })
  ok('本局设置里的值优先', r.enabled === false && r.source === 'session', JSON.stringify(r))
  ok('本局设置会写进会话表', state.saved && state.saved.sessions && state.saved.sessions.g3 === false, JSON.stringify(state.saved && state.saved.sessions))
  ok('本局设置改过会记下 touched', !!(state.saved && state.saved.touched && state.saved.touched.g3), JSON.stringify(state.saved && state.saved.touched))
}

// 4. 面板写会话开关：value 布尔设定，null 清掉回到卡片初值
{
  const { state, handler } = harness({ stored: { cardDefaults: { '/cards/luna.png': true } } })
  const w = await handler({ action: 'session', gameId: 'g4', value: false })
  ok('面板能写会话开关', w.ok === true && w.enabled === false && w.source === 'session', JSON.stringify(w))
  ok('写完会刷新本体本局设置显示', state.notified === 1, String(state.notified))
  ok('写完会推状态给浏览器侧', state.published.length === 1 && state.published[0].data.enabled === false, JSON.stringify(state.published[0]))
  const c = await handler({ action: 'session', gameId: 'g4', value: null })
  ok('清掉会话值后回到卡片初值', c.ok === true && c.enabled === true && c.source === 'card', JSON.stringify(c))
  const bad = await handler({ action: 'session', gameId: 'g4', value: 'yes' })
  ok('非法值被拒绝', bad.ok === false, JSON.stringify(bad))
  const noId = await handler({ action: 'session', value: true })
  ok('缺会话标识被拒绝', noId.ok === false, JSON.stringify(noId))
}

// 5. 卡片初值读写，且不动已有会话
{
  const { handler } = harness({})
  const w = await handler({ action: 'cardDefault', gameId: 'g5', cardId: '/cards/luna.png', value: true })
  ok('写入卡片初值', w.ok === true && w.cardDefault === true, JSON.stringify(w))
  const s = await handler({ action: 'state', gameId: 'g5' })
  ok('卡片初值立刻给新会话用上', s.enabled === true && s.source === 'card', JSON.stringify(s))
  const c = await handler({ action: 'cardDefault', gameId: 'g5', cardId: '/cards/luna.png', value: null })
  ok('可清除卡片初值', c.ok === true && c.cardDefault === null, JSON.stringify(c))
  const bad = await handler({ action: 'cardDefault', cardId: '', value: true })
  ok('缺卡片标识被拒绝', bad.ok === false, JSON.stringify(bad))
}

// 6. 本体没有卡片接口 → 退回声明默认，不报错
{
  const { handler } = harness({ withCardApi: false, stored: { cardDefaults: { '/cards/luna.png': true } } })
  const r = await handler({ action: 'state', gameId: 'g6' })
  ok('无卡片接口时退回默认', r.ok === true && r.enabled === false && r.source === 'default', JSON.stringify(r))
}

// 7. 写外观配置不冲掉开关记录
{
  const { handler } = harness({ stored: { cardDefaults: { '/cards/luna.png': true }, sessions: { g7: true } } })
  const w = await handler({ action: 'write', config: { characters: [{ name: '露娜' }] } })
  ok('写配置成功', w.ok === true && w.config.characters.length === 1, '')
  const s = await handler({ action: 'state', gameId: 'g7' })
  ok('写配置后会话开关与卡片初值都在', s.enabled === true && s.cardDefault === true && s.source === 'session', JSON.stringify(s))
}

// 8. 声明里带 present（让「本局设置」显示真实值），且不出现轮次判定
{
  const { state } = harness({})
  ok('gameSettings 声明了 present', !!state.declared && typeof state.declared.present === 'function', '')
  ok('只有一个开关字段', state.declared.fields.length === 1 && state.declared.fields[0].key === 'enabled', '')
  const src = await readFile(SRC, 'utf8')
  ok('源码不再用 getTurnState 判断新会话', !src.includes('getTurnState'), '')
  ok('源码不碰 ctx.on(', !src.includes('ctx.on('), '')
  ok('默认提示词来自 lib/format-prompt.md，源码不留正文本', src.includes("'./format-prompt.md'") && !src.includes('<dialogue_bubble>'), '')
  ok('运行期按 mtime 判变，改文件即生效', src.includes('statSync') && src.includes('mtimeMs'), '')
  ok('源码不写文件', !src.includes('writeFile'), '')
  ok('源码不注册 connection 路由', !src.includes('connection'), '')
}

// 9. 「本局设置」里改别的插件项，不该把卡片初值判成本体的 false
{
  const { state, handler } = harness({ stored: { cardDefaults: { '/cards/luna.png': true } } })
  await state.changed({ gameId: 'g8', values: { someOtherPlugin: true } })
  const r = await handler({ action: 'state', gameId: 'g8' })
  ok('无关设置变化不动卡片初值', r.enabled === true && r.source === 'card', JSON.stringify(r))
  await state.changed({ gameId: 'g8', values: { enabled: false } })
  const r2 = await handler({ action: 'state', gameId: 'g8' })
  ok('本插件开关变化照常生效', r2.enabled === false && r2.source === 'session', JSON.stringify(r2))
}

// 9b. 两个入口不再互相打架：面板设过值之后，本体设置里再改必须能改得动
{
  const { state, handler } = harness({ stored: { cardDefaults: { '/cards/luna.png': true } } })
  await handler({ action: 'session', gameId: 'g9b', value: true })
  const a = await handler({ action: 'state', gameId: 'g9b' })
  ok('面板设开后生效', a.enabled === true && a.source === 'session', JSON.stringify(a))
  // 玩家转去本体「本局设置」把这一局关掉——旧版这里会被面板的旧值一直压住。
  await state.changed({ gameId: 'g9b', values: { enabled: false } })
  const b = await handler({ action: 'state', gameId: 'g9b' })
  ok('本体设置能覆盖面板设过的值', b.enabled === false && b.source === 'session', JSON.stringify(b))
  const c = await handler({ action: 'session', gameId: 'g9b', value: null })
  ok('清掉会话值后回到卡片初值', c.enabled === true && c.source === 'card', JSON.stringify(c))
}

// 10. 记录超上限时按时间淘汰最旧，而不是按布尔值（关闭记录不该先被清）
{
  const { handler } = harness({ stored: { cardDefaults: { '/cards/luna.png': true } } })
  for (let i = 0; i < 405; i++) await handler({ action: 'session', gameId: 'k' + i, value: i % 2 === 0 })
  const read = await handler({ action: 'read' })
  const keys = Object.keys(read.config.sessions)
  ok('记录数被压到上限内', keys.length <= 400, String(keys.length))
  ok('最旧的记录先被淘汰', !keys.includes('k0') && keys.includes('k404'), keys.slice(0, 3).join(','))
  ok('较新的关闭记录不会被优先清掉', keys.includes('k403'), '')
}

// 11. 面板回写整份配置（含旧快照的状态表）不覆盖服务端状态
{
  const { handler } = harness({
    stored: { cardDefaults: { '/cards/luna.png': true }, sessions: { g9: true }, touched: {} },
  })
  await handler({ action: 'write', config: { characters: [{ name: '露娜' }], sessions: { stale: false }, touched: {} } })
  const r = await handler({ action: 'state', gameId: 'g9' })
  ok('回写配置不会清掉会话开关', r.enabled === true && r.source === 'session', JSON.stringify(r))
  const r2 = await handler({ action: 'state', gameId: 'stale' })
  ok('客户端塞进来的状态表被忽略', r2.source !== 'session', JSON.stringify(r2))
}

const passed = results.filter((r) => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
