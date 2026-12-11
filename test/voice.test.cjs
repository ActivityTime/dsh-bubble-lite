// 朗读链路：只走宿主 speak（和内置气泡同一条语音服务）
//   ① 不碰内部接口：不 fetch /api/dsh-tts、不取 ttsClient、不调 openAssetPackVoice
//   ② 传 gameId/speaker/emotion，按 900 字切，返回 false 有可识别错误码
//   ③ 配置里不再留 mode/serviceId 这类控制面字段
const fs = require("fs")
const path = require("path")

const src = fs.readFileSync(path.resolve(__dirname, "../lib/client.js"), "utf8")
const hostSrc = fs.readFileSync(path.resolve(__dirname, "../lib/index.js"), "utf8")

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function between(from, to) {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error('截取失败：' + from)
  return src.slice(a, b)
}

// ── 切分（宿主 speechText 截 1000，这里留 900） ────────────────────────────
const block = between('function splitSpeechText(', 'function speakable(')
const { splitSpeechText } = new Function(block + '\nreturn { splitSpeechText }')()

const short = '刻印室？为什么刻在那呀？'
ok('短句不切', splitSpeechText(short, 900).length === 1)

const long = '这是一段很长的台词。'.repeat(200)   // 2000 字
const parts = splitSpeechText(long, 900)
ok('长句切多段', parts.length > 1, String(parts.length))
ok('每段都不超上限', parts.every((p) => p.length <= 900))
ok('切分不丢字符', parts.join('') === long)
ok('优先切在标点后', /[。！？!?…；;，,、]$/.test(parts[0]), parts[0].slice(-2))

const noMark = 'x'.repeat(2500)
const raw = splitSpeechText(noMark, 900)
ok('无标点时硬切', raw.length === 3 && raw[0].length === 900 && raw.join('') === noMark, String(raw.length))

// ── 宿主朗读实现 ────────────────────────────────────────────────────────
const speak = between('async function speakViaHost(', '// 朗读一颗气泡')
ok('传 gameId 与 speaker', speak.includes('gameId: sessionId') && speak.includes('speaker: name ||'))
ok('传 emotion', speak.includes('emotion }'))
ok('按 900 切后再逐段念', speak.includes('splitSpeechText(line, HOST_SPEECH_LIMIT)'))
ok('上限常量是 900（低于 speechText 的 1000）', src.includes('const HOST_SPEECH_LIMIT = 900'))
ok('false 分「一句没出声」与「念到一半断了」', speak.includes("'HOST_SPEAK_SILENT'") && speak.includes("'HOST_SPEAK_CUT'"))
ok('没有 gameId 直接报错不瞎念', speak.includes("throw fail('NO_GAME')"))

// ── 不碰内部接口 ─────────────────────────────────────────────────────────
ok('不碰配音的合成/导出控制方法', !src.includes('voiceSynth') && !src.includes('voiceSynthExport'))
ok('控制面只用于 reading / setReading', (() => {
  const used = [...src.matchAll(/ttsControl\('([a-zA-Z]+)'/g)].map((m) => m[1])
  return used.length > 0 && used.every((m) => m === 'reading' || m === 'setReading')
})(), [...src.matchAll(/ttsControl\('([a-zA-Z]+)'/g)].map((m) => m[1]).join(','))
ok('不再取 ttsClient', !src.includes("get('ttsClient')"))
ok('不再调 openAssetPackVoice', !src.includes("rpc('openAssetPackVoice'"))
ok('不再用内部 rpc() 端点', !/\brpc\(/.test(src.replace(/\/\/[^\n]*/g, '')))
ok('不再直连 /api/dsh-tavern RPC', !src.includes("fetch('/api/dsh-tavern/"))
ok('不再自带音频缓存/播放器', !src.includes('data:audio/wav;base64,') && !src.includes('function playUrl('))

// ── 配置不再留控制面字段 ─────────────────────────────────────────────────
const defaults = between('const DEFAULT_CONFIG = {', 'display: { translation')
ok('客户端默认配置无 mode', !/speech: \{[^}]*mode:/.test(defaults), defaults.slice(0, 120))
ok('客户端默认配置无 serviceId', !/speech: \{[^}]*serviceId/.test(defaults))
ok('宿主侧默认配置同样干净', !/speech: \{[\s\S]{0,200}serviceId/.test(hostSrc))

// ── 界面口径 ────────────────────────────────────────────────────────────
ok('设置页不再有朗读通道假开关', !src.includes('朗读通道'))
ok('设置页说明人物音色的做法', src.includes('通用声音临时指向那个人物'))
ok('设置页有人物音色开关', src.includes("value: 'on' }, '按人物（默认）'") && src.includes('figureVoice: e.target.value'))

ok('播放中再点＝stopSpeech', src.includes("typeof ui.stopSpeech === 'function'"))
ok('两条通道都能停（speak / stopReading）', src.includes("typeof ui.stopReading === 'function'"))
ok('playBubble 只经宿主 speak 出声', (() => {
  const body = between('async function playBubble(', 'function bubbleVoiceInput(')
  return body.includes('speakViaHost(') && !body.includes('speakViaTts') && !body.includes('new Audio')
})())

// ── 错误码载体（0.3.0 曾把 fail() 删掉，错误码全变 ReferenceError）───────────
ok('fail() 有定义且带 code', /function fail\(code, message\) \{[\s\S]{0,200}error\.code = code/.test(src))

// ── 人物音色：借「通用声音」逐句指向说话人 ─────────────────────────────────
const voiceBlock = between('const TTS_CONTROL =', '// 朗读一颗气泡')
const mkFail = (code) => Object.assign(new Error(code), { code })
function fakeSession() { const map = new Map(); return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k), _map: map } }
// 有状态的假控制面：setReading 真的会改变「当前通用声音」，这样"只还原自己动过的那一次"
// （读一次比对再写）才能被真实验证，而不是靠固定回包骗过断言。
function harness(initialFigure = { packId: 'p0', figureId: 'f0' }, failOn = null, cfg = { speech: {} }) {
  const calls = []
  const box = { current: initialFigure }
  const fakeFetch = async (url, init) => {
    const req = JSON.parse(init.body)
    calls.push({ url, method: req.method, args: req.args })
    if (failOn && req.method === failOn) return { ok: false, status: 500, json: async () => ({}) }
    if (req.method === 'reading') return { ok: true, json: async () => ({ general: { figure: box.current }, narrator: { enabled: true, figure: null } }) }
    if (req.method === 'setReading') box.current = (req.args && req.args.general && req.args.general.figure) || null
    return { ok: true, json: async () => ({ ok: true }) }
  }
  const ss = fakeSession()
  const api = new Function('fetch', 'fail', 'voiceLog', 'setTimeout', 'sessionStorage', 'config', voiceBlock +
    '\nreturn { ttsControl, figureKey, pointGeneralVoice, pointSystemVoice, restoreGeneralVoice, setBaseVoice, baseFigureOf, serialVoice, afterVoiceIdle, scheduleRestoreFallback, healPinnedVoice, voiceState }')(
    fakeFetch, mkFail, () => {}, setTimeout, ss, cfg,
  )
  return { api, calls, sessionStorage: ss, box, get current() { return box.current }, setCurrent: (f) => { box.current = f } }
}

const figure = { packId: 'p1', figureId: 'f1' }
const other = { packId: 'p2', figureId: 'f2' }

// 通用声音：设置页能直接改（不开舞台也能进），并且只还原自己动过的那一次
const lastSet = (calls) => [...calls].reverse().find((c) => c.method === 'setReading')

;(async () => {
  const a = harness()
  ok('figureKey 只认 packId+figureId', a.api.figureKey(figure) === 'p1/f1' && a.api.figureKey({ packId: 'x' }) === '')

  await a.api.pointGeneralVoice(figure)
  ok('先读原值再写', a.calls[0].method === 'reading' && a.calls[1].method === 'setReading', a.calls.map((c) => c.method).join('>'))
  ok('写的是通用声音那个人物', a.calls[1].args.general.figure.packId === 'p1' && a.calls[1].args.general.figure.figureId === 'f1')

  await a.api.pointGeneralVoice(figure)
  ok('同一个人不重复写设置', a.calls.length === 2, String(a.calls.length))

  await a.api.pointGeneralVoice(other)
  ok('换人只写一次、不重记原值', a.calls.length === 3 && a.calls[2].args.general.figure.figureId === 'f2', String(a.calls.length))

  await a.api.restoreGeneralVoice()
  const lastWrite = () => [...a.calls].reverse().find((c) => c.method === 'setReading')
  ok('还原成原来的人物', lastWrite().args.general.figure.figureId === 'f0', JSON.stringify(lastWrite().args))
  const afterRestore = a.calls.length
  await a.api.restoreGeneralVoice()
  ok('还原后不再重复还原', a.calls.length === afterRestore, String(a.calls.length))

  // 串行：两句并发也必须先切后念、互不穿插
  const b = harness()
  const order = []
  const step = (tag) => b.api.serialVoice(async () => { order.push('start:' + tag); await new Promise((r) => setTimeout(r, 20)); order.push('end:' + tag) })
  await Promise.all([step('A'), step('B')])
  ok('切换与朗读严格串行', order.join(',') === 'start:A,end:A,start:B,end:B', order.join(','))

  // 原值是 null（必填字段为空）时也要能还原
  const c = harness(null)
  await c.api.pointGeneralVoice(figure)
  await c.api.restoreGeneralVoice()
  ok('原值是 null 也能还原', lastSet(c.calls).args.general.figure === null, JSON.stringify(lastSet(c.calls).args))

  // 控制接口不通 → 带码抛出，playBubble 才有机会回落
  const d = harness(undefined, 'setReading')
  let err = null
  try { await d.api.pointGeneralVoice(figure) } catch (e) { err = e }
  ok('控制接口报错带 TTS_CONTROL_ 码', err && err.code === 'TTS_CONTROL_500', err && err.code)

  // playBubble：人物音色失败要回落通用声音，而不是点了没声
  const playSrc = between('async function playBubble(', 'function bubbleVoiceInput(')
  ok('人物音色失败回落 speak', playSrc.includes('回落通用声音') && playSrc.includes('usedFigure = false'))
  ok('人物音色可在设置里关掉', playSrc.includes("speech.figureVoice !== false"))
  ok('关掉时不动全局设置', playSrc.includes('} else {') && playSrc.includes('await speakViaHost(sessionId, name, line, cfg)'))
  ok('念完才还原通用声音', playSrc.includes('finally') && playSrc.includes('afterVoiceIdle()'))
  ok('兜底计时挂在等待之前（speak 永不 resolve 也能还原）', /scheduleRestoreFallback\(\)[\s\S]{0,120}speakViaHost\(/.test(playSrc))

  // 只碰 tts 自己的控制面，不碰 Tavern 内部路由与作业接口
  ok('不调 /synthesis 作业接口（需要宿主 grant）', !src.includes('/v1/synthesis'))
  ok('只用一个控制方法集', src.includes("const TTS_CONTROL = '/api/dsh-tts/v1/control'"))
  ok('不写 Tavern 内部 RPC', !/rpc\('openAssetPackVoice'/.test(src))

  // ── 原值跨刷新记住 / 上次没还原就开机补齐 ────────────────────────────────
  const e = harness()
  await e.api.pointGeneralVoice(figure)
  const stored = JSON.parse(e.sessionStorage.getItem('dsh-bubble-lite.voice.original') || 'null')
  ok('原值写进 sessionStorage', !!stored && stored.figure.figureId === 'f0', JSON.stringify(stored))
  ok('切换时打「已占用」标记', e.sessionStorage.getItem('dsh-bubble-lite.voice.pinned') === '1')
  await e.api.restoreGeneralVoice()
  ok('还原后清掉标记', e.sessionStorage.getItem('dsh-bubble-lite.voice.pinned') === null)

  // 第二次页面：当前值已经被污染（指在某个人物上），仍要还原成第一次记下的真原值
  const f = harness({ packId: 'pX', figureId: 'fX' })
  f.sessionStorage.setItem('dsh-bubble-lite.voice.original', JSON.stringify({ figure: { packId: 'p0', figureId: 'f0' } }))
  await f.api.pointGeneralVoice(figure)
  ok('不把污染值当原值（不重记）', !f.calls.some((c) => c.method === 'reading'), f.calls.map((c) => c.method).join('>'))
  await f.api.restoreGeneralVoice()
  ok('还原成记忆里的真原值', lastSet(f.calls).args.general.figure.figureId === 'f0', JSON.stringify(lastSet(f.calls).args))

  // 上次页面被关掉、没还原：开机补齐
  const g = harness({ packId: 'pX', figureId: 'fX' })
  g.sessionStorage.setItem('dsh-bubble-lite.voice.original', JSON.stringify({ figure: { packId: 'p0', figureId: 'f0' } }))
  g.sessionStorage.setItem('dsh-bubble-lite.voice.pinned', '1')
  await g.api.healPinnedVoice()
  ok('开机把残留的切换补回去', g.calls.length === 1 && g.calls[0].method === 'setReading' && g.calls[0].args.general.figure.figureId === 'f0', JSON.stringify(g.calls))
  ok('补齐后清标记', g.sessionStorage.getItem('dsh-bubble-lite.voice.pinned') === null)
  const h = harness()
  await h.api.healPinnedVoice()
  ok('没标记就不动设置', h.calls.length === 0, String(h.calls.length))

  // ── 只还原自己动过的那一次（比较后再写） ──────────────────────────────────
  const i = harness()
  await i.api.pointGeneralVoice(figure)
  // 播放期间别人（舞台 / 另一个窗口 / 用户手动）把通用声音改成了 third
  i.setCurrent({ packId: 'p3', figureId: 'f3' })
  const writesBefore = i.calls.filter((c) => c.method === 'setReading').length
  await i.api.restoreGeneralVoice()
  ok('别人动过就不覆盖（不写回原值）', i.calls.filter((c) => c.method === 'setReading').length === writesBefore, i.calls.map((c) => c.method).join('>'))
  ok('现值仍是别人设的那个', i.current && i.current.figureId === 'f3', JSON.stringify(i.current))
  ok('这种情况也清标记', i.sessionStorage.getItem('dsh-bubble-lite.voice.pinned') === null)

  // 没人插手时照常还原
  const j = harness()
  await j.api.pointGeneralVoice(figure)
  await j.api.restoreGeneralVoice()
  ok('没人插手就正常还原', j.current && j.current.figureId === 'f0', JSON.stringify(j.current))

  // ── 设置页里改「通用声音」────────────────────────────────────────────────
  const k = harness(null)
  await k.api.setBaseVoice(other)
  ok('改通用声音立刻写进配音设置', lastSet(k.calls).args.general.figure.figureId === 'f2', JSON.stringify(lastSet(k.calls).args))
  ok('新的基准记住（后面还原到这里）', k.sessionStorage.getItem('dsh-bubble-lite.voice.original').includes('f2'))
  await k.api.pointGeneralVoice(figure)
  await k.api.restoreGeneralVoice()
  ok('念完还原到新基准，不是旧原值', k.current && k.current.figureId === 'f2', JSON.stringify(k.current))

  // 正念着某个人物时改基准：不打断这一句，念完直接落到新基准
  const l = harness()
  await l.api.pointGeneralVoice(figure)
  await l.api.setBaseVoice(other)
  ok('播放中改基准不打断（这一句还是 f1）', l.current && l.current.figureId === 'f1', JSON.stringify(l.current))
  await l.api.restoreGeneralVoice()
  ok('念完落到新基准', l.current && l.current.figureId === 'f2', JSON.stringify(l.current))

  // 配置里存了基准就优先用它（不必先读一次宿主现值）
  const m = harness({ packId: 'pX', figureId: 'fX' }, null, { speech: { baseFigure: { packId: 'p7', figureId: 'f7' } } })
  await m.api.pointGeneralVoice(figure)
  ok('有基准就不读宿主现值', !m.calls.some((c) => c.method === 'reading'), m.calls.map((c) => c.method).join('>'))
  await m.api.restoreGeneralVoice()
  ok('还原到配置里的基准', m.current && m.current.figureId === 'f7', JSON.stringify(m.current))

  // 「跟着宿主当前设置」= baseFigure null，还原回 null 也合法
  const n = harness({ packId: 'p0', figureId: 'f0' }, null, { speech: { baseFigure: null } })
  await n.api.setBaseVoice(null)
  ok('清空基准＝跟随宿主', n.api.baseFigureOf({ speech: { baseFigure: null } }) === null)

  // 并发：朗读切换与设置页改基准同时发生，写操作仍严格排队（不交错）
  const o = harness()
  const seq = []
  await Promise.all([
    o.api.serialVoice(async () => { seq.push('line'); await new Promise((r) => setTimeout(r, 20)) }),
    o.api.setBaseVoice(other),
    o.api.serialVoice(async () => { seq.push('line2') }),
  ])
  ok('设置页写入与朗读切换同队列不交错', seq.join(',') === 'line,line2' && o.current && o.current.figureId === 'f2', seq.join(','))

  // ── 三档兜底：人物 → 通用声音 → 系统默认语音 ──────────────────────────────
  const playBlock = between('async function playBubble(', 'function bubbleVoiceInput(')
  function playHarness(plan) {
    const calls = []
    const states = []
    const skip = { serialVoice: 0, pointGeneralVoice: 0, restoreGeneralVoice: 0, pointSystemVoice: 0, afterVoiceIdle: 0 }
    const api = new Function(
      'serialVoice', 'pointGeneralVoice', 'restoreGeneralVoice', 'pointSystemVoice', 'speakViaHost',
      'speakable', 'figureKey', 'voiceLog', 'config', 'isMuteCode', 'afterVoiceIdle', 'browserVoiceHint', 'scheduleRestoreFallback', 'snapshotGeneral',
      playBlock + '\nreturn { playBubble }',
    )(
      async (fn) => fn(),
      async () => { skip.pointGeneralVoice++; calls.push('point:figure') },
      async () => { skip.restoreGeneralVoice++; calls.push('restore') },
      async () => { skip.pointSystemVoice++; calls.push('point:system') },
      async () => {
        const next = plan.shift()
        calls.push('speak')
        if (next === 'silent') throw Object.assign(new Error('HOST_SPEAK_SILENT'), { code: 'HOST_SPEAK_SILENT' })
        if (next && next.code) throw Object.assign(new Error(next.code), { code: next.code })
        return true
      },
      (t) => t,
      (f) => (f && f.packId ? 'k' : ''),
      () => {},
      { speech: { enabled: true, figureVoice: true } },
      (code) => code === 'HOST_SPEAK_SILENT' || code.startsWith('TTS_CONTROL_') || code === 'SERVICE_REQUIRED' || code === 'VOICE_NOT_FOUND',
      () => { skip.afterVoiceIdle++ },
      () => '；没有系统语音',
      () => {},
      async () => { calls.push('snapshot') },
    )
    return { api, calls, states, skip }
  }
  const figureArg = { figure: { packId: 'p1', figureId: 'f1' } }

  {
    const h = playHarness(['silent', 'ok'])
    await h.api.playBubble('s', 'A', '文字', (s, c) => h.states.push([s, c]), null, figureArg)
    ok('人物没声→第二档通用声音出声', h.calls.join(',') === 'point:figure,speak,restore,speak', h.calls.join(','))
    ok('第二档成功就不再退到系统语音', h.skip.pointSystemVoice === 0)
    ok('最终算 done', h.states[h.states.length - 1][0] === 'done', JSON.stringify(h.states))
  }
  {
    const h = playHarness(['silent', 'silent', 'ok'])
    await h.api.playBubble('s', 'A', '文字', (s, c) => h.states.push([s, c]), null, figureArg)
    ok('两档都哑→第三档系统默认语音', h.calls.join(',') === 'point:figure,speak,restore,speak,point:system,speak,restore', h.calls.join(','))
    ok('第三档也还原回基准', h.skip.restoreGeneralVoice === 2)
    ok('第三档出声算 done', h.states[h.states.length - 1][0] === 'done')
  }
  {
    const h = playHarness(['silent', 'silent', 'silent'])
    await h.api.playBubble('s', 'A', '文字', (s, c) => h.states.push([s, c]), null, figureArg)
    const last = h.states[h.states.length - 1]
    ok('三档全哑才是 novoice', last[0] === 'novoice', JSON.stringify(last))
    ok('novoice 带可读原因（含系统语音提示）', String(last[1]).includes('HOST_SPEAK_SILENT'), String(last[1]))
  }
  {
    const h = playHarness([{ code: 'SERVICE_REQUIRED' }, 'ok'])
    await h.api.playBubble('s', 'A', '文字', (s, c) => h.states.push([s, c]), null, figureArg)
    ok('后端没配好（SERVICE_REQUIRED）也往下退', h.calls.join(',') === 'point:figure,speak,restore,speak', h.calls.join(','))
  }
  {
    const h = playHarness([{ code: 'BOOM' }])
    await h.api.playBubble('s', 'A', '文字', (s, c) => h.states.push([s, c]), null, figureArg)
    ok('接口类错误不重试', h.calls.join(',') === 'point:figure,speak', h.calls.join(','))
    ok('接口类错误报 error 且带码', h.states[h.states.length - 1][1] === 'BOOM', JSON.stringify(h.states))
  }
  ok('系统默认语音＝把通用声音指到 null', src.includes('ttsControl(\'setReading\', { general: { figure: null } })'))

  {
    // 没有人物绑定：通用声音本身哑（比如基准选了个坏掉的人物）→ 退系统默认语音
    const h = playHarness(['silent', 'ok'])
    await h.api.playBubble('s', 'A', '文字', (s, c) => h.states.push([s, c]), null, null)
    ok('通用声音哑了也能退到系统语音', h.calls.join(',') === 'speak,snapshot,point:system,speak,restore', h.calls.join(','))
    ok('退档后算 done', h.states[h.states.length - 1][0] === 'done')
  }
  {
    // 指到 null 之后还能还原：currentKey='system' 与读回的空串要能对上
    const e = harness()
    await e.api.pointGeneralVoice(figure)
    await e.api.pointSystemVoice()
    await e.api.restoreGeneralVoice()
    ok('系统语音档位也能还原回基准', lastSet(e.calls).args.general.figure.figureId === 'f0', JSON.stringify(lastSet(e.calls).args))
  }

  ok('设置页有「通用声音」下拉', src.includes("bl-lib-select bl-base-voice") && src.includes("h('span', null, '通用声音')"))
  ok('选完立刻调用 setBaseVoice', src.includes('setBaseVoice(figure)'))
  ok('声音列表走公开口 readingVoices', src.includes('ui.readingVoices'))
  ok('列表读不到也不炸（退回只有「跟随宿主」）', /readingVoices[\s\S]{0,240}catch\(\(\) => setVoiceOptions\(\[\]\)\)/.test(src))

  // 下拉选中值必须用宿主给的 option.key 匹配（拼 figureKey 会永远匹配不上）
  const keyBlock = between('function baseVoiceOptionKey(', 'async function setBaseVoice(')
  const { baseVoiceOptionKey } = new Function('figureKey', keyBlock + '\nreturn { baseVoiceOptionKey }')((f) => (f && f.packId && f.figureId ? f.packId + '/' + f.figureId : ''))
  const opts = [
    { key: '["p0","f0"]', name: '默认人物', value: { figure: { packId: 'p0', figureId: 'f0' } } },
    { key: '["p1","f1"]', name: '露娜', value: { figure: { packId: 'p1', figureId: 'f1' } } },
  ]
  ok('按宿主 key 找到选中项', baseVoiceOptionKey({ packId: 'p1', figureId: 'f1' }, opts) === '["p1","f1"]')
  ok('没设基准＝空（显示「跟着宿主」）', baseVoiceOptionKey(null, opts) === '')
  ok('列表里没有也算空，不瞎选第一项', baseVoiceOptionKey({ packId: 'pX', figureId: 'fX' }, opts) === '')
  ok('下拉真的用了这个函数', src.includes('value: baseVoiceOptionKey('))

  // 浏览器朗读类素材（非 fish）哑掉时至少要说人话
  ok('有系统语音检测', src.includes('function browserVoiceCount(') && src.includes('speechSynthesis.getVoices()'))
  ok('没出声时带上系统语音提示', /HOST_SPEAK_SILENT'\) \{ onState\('novoice', code \+ browserVoiceHint\(\)\)/.test(src))
  ok('设置页显示系统语音数量', src.includes('系统语音：'))
  ok('浏览器朗读类素材点名解释了原因', src.includes('浏览器朗读') && src.includes('不经过配音后端'))

  // ── 输出 ──────────────────────────────────────────────────────────────
  let failed = 0
  for (const item of results) {
    if (!item.pass) failed += 1
    if (!item.pass) console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : ''))
  }
  console.log(String(results.length - failed) + '/' + results.length + ' passed')
  process.exit(failed ? 1 : 0)
})().catch((e) => { console.log('THROW ' + (e && e.stack || e)); process.exit(1) })




