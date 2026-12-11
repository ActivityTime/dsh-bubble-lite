// 回归：promptRead 与 promptWrite 必须回同一形状的三层视图；写完之后「载入当前生效」与三层页签仍然可用。`r`n// 这条守的是曾经的真 bug——promptWrite 回扁平 {text,source,length}，面板存下来后 effective 丢失。`r`n// promptWrite 与 promptRead 回包形状必须一致，且写完立刻能驱动三层面板。
const SRC = 'file:///G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/index.js'
const mod = await import(SRC + '?t=' + Date.now())

function setup(stored) {
  const state = { handlers: null }
  const tavern = {
    promptSection: () => () => {},
    gameSettings: () => () => {},
    getGameSettings: async () => ({ enabled: false }),
    onGameSettingsChanged: () => () => {},
    publishState: async () => {},
    handle: (n, fn) => { state.handlers ||= new Map(); state.handlers.set(n, fn); return () => {} },
    readPluginData: async () => stored,
    savePluginData: async ({ data }) => { state.saved = data },
    getGameCardId: async () => '/cards/luna.png',
  }
  const child = { get: (n) => (n === 'tavern' ? tavern : null), effect: (fn) => { const d = fn(); return () => {} } }
  const ctx = { on: () => {}, inject: (d, fn) => fn(child), effect: (fn) => { const d = fn(); return () => {} }, get: () => null }
  mod.apply(ctx)
  return state.handlers.get('bubble-lite:config')
}

const rows = []
const ok = (l, p, d = '') => rows.push({ l, p, d })

const call = setup({ prompts: {}, cardDefaults: {}, sessions: {}, touched: {}, globalEnabled: null })
const id = 'session-test'

const before = await call({ action: 'promptRead', gameId: id, cardId: '/cards/luna.png' })
const KEY = ['global', 'card', 'session', 'builtin', 'effective', 'globalEnabled', 'cardEnabled']
ok('promptRead 有完整三层键', KEY.every(k => k in before), Object.keys(before).join(','))
ok('空存储时生效来源是内置', before.effective.source === 'builtin', before.effective.source)
ok('全局默认未设置 → null', before.globalEnabled === null, String(before.globalEnabled))

// 写全局
const wg = await call({ action: 'promptWrite', level: 'global', gameId: id, cardId: '/cards/luna.png', text: '全局文本A' })
ok('promptWrite(global) 回完整视图', KEY.every(k => k in wg), Object.keys(wg).join(','))
ok('写全局后 effective=global', wg.effective.source === 'global' && wg.effective.text === '全局文本A', wg.effective.source)
ok('写全局后可读到 global 本级文本', wg.global === '全局文本A', JSON.stringify(wg.global))
ok('写全局后「载入当前生效」可用（effective.text 非空）', typeof wg.effective.text === 'string' && wg.effective.text.length > 0, '')

// 写会话
const ws = await call({ action: 'promptWrite', level: 'session', gameId: id, cardId: '/cards/luna.png', text: '会话文本B' })
ok('promptWrite(session) 回完整视图', KEY.every(k => k in ws), Object.keys(ws).join(','))
ok('写会话后 effective=session', ws.effective.source === 'session' && ws.effective.text === '会话文本B', ws.effective.source)
ok('写会话后三层都能读（global 仍在）', ws.global === '全局文本A' && ws.session === '会话文本B', JSON.stringify([ws.global, ws.session]))
ok('写会话后切到全局页签不会变空', ws.global.length > 0, '')

// 清会话
const cs = await call({ action: 'promptWrite', level: 'session', gameId: id, cardId: '/cards/luna.png', text: '' })
ok('清会话后回落全局', cs.effective.source === 'global' && cs.session === '', cs.effective.source)

// state 是否带回三层原始值
const st = await call({ action: 'state', gameId: id })
ok('state 带回 globalEnabled', 'globalEnabled' in st, Object.keys(st).join(','))
ok('state 带回 sessionValue', 'sessionValue' in st, String(st.sessionValue))

// 全局开关写入后 state 反映真实存储值
await call({ action: 'globalDefault', gameId: id, value: true })
const st2 = await call({ action: 'state', gameId: id })
ok('全局默认开时 state.globalEnabled=true（不再靠 source 反推）', st2.globalEnabled === true, String(st2.globalEnabled))
const pv2 = await call({ action: 'promptRead', gameId: id, cardId: '/cards/luna.png' })
ok('promptRead.globalEnabled=true', pv2.globalEnabled === true, String(pv2.globalEnabled))

let fail = 0
for (const r of rows) { if (!r.p) fail++; console.log((r.p ? '✅ ' : '❌ ') + r.l + (r.d ? '   [' + r.d + ']' : '')) }
console.log('\n通过 ' + (rows.length - fail) + '/' + rows.length)
process.exit(fail ? 1 : 0)
