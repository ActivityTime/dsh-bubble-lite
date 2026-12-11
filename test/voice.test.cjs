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
function harness(readingReply = { general: { figure: { packId: 'p0', figureId: 'f0' } } }, failOn = null) {
  const calls = []
  const fakeFetch = async (url, init) => {
    const req = JSON.parse(init.body)
    calls.push({ url, method: req.method, args: req.args })
    if (failOn && req.method === failOn) return { ok: false, status: 500, json: async () => ({}) }
    if (req.method === 'reading') return { ok: true, json: async () => readingReply }
    return { ok: true, json: async () => ({ ok: true }) }
  }
  const ss = fakeSession()
  const api = new Function('fetch', 'fail', 'voiceLog', 'setTimeout', 'sessionStorage', voiceBlock +
    '\nreturn { ttsControl, figureKey, pointGeneralVoice, restoreGeneralVoice, serialVoice, afterVoiceIdle, scheduleRestoreFallback, healPinnedVoice, voiceState }')(
    fakeFetch, mkFail, () => {}, setTimeout, ss,
  )
  return { api, calls, sessionStorage: ss }
}

const figure = { packId: 'p1', figureId: 'f1' }
const other = { packId: 'p2', figureId: 'f2' }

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
  ok('还原成原来的人物', a.calls[3].args.general.figure.figureId === 'f0', JSON.stringify(a.calls[3].args))
  ok('还原后不再重复还原', (await a.api.restoreGeneralVoice(), a.calls.length === 4), String(a.calls.length))

  // 串行：两句并发也必须先切后念、互不穿插
  const b = harness()
  const order = []
  const step = (tag) => b.api.serialVoice(async () => { order.push('start:' + tag); await new Promise((r) => setTimeout(r, 20)); order.push('end:' + tag) })
  await Promise.all([step('A'), step('B')])
  ok('切换与朗读严格串行', order.join(',') === 'start:A,end:A,start:B,end:B', order.join(','))

  // 原值是 null（必填字段为空）时也要能还原
  const c = harness({ general: { figure: null } })
  await c.api.pointGeneralVoice(figure)
  await c.api.restoreGeneralVoice()
  ok('原值是 null 也能还原', c.calls[2].args.general.figure === null, JSON.stringify(c.calls[2].args))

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
  const f = harness({ general: { figure: { packId: 'pX', figureId: 'fX' } } })
  f.sessionStorage.setItem('dsh-bubble-lite.voice.original', JSON.stringify({ figure: { packId: 'p0', figureId: 'f0' } }))
  await f.api.pointGeneralVoice(figure)
  ok('不把污染值当原值（不重记）', !f.calls.some((c) => c.method === 'reading'), f.calls.map((c) => c.method).join('>'))
  await f.api.restoreGeneralVoice()
  ok('还原成记忆里的真原值', f.calls[f.calls.length - 1].args.general.figure.figureId === 'f0', JSON.stringify(f.calls[f.calls.length - 1].args))

  // 上次页面被关掉、没还原：开机补齐
  const g = harness({ general: { figure: { packId: 'pX', figureId: 'fX' } } })
  g.sessionStorage.setItem('dsh-bubble-lite.voice.original', JSON.stringify({ figure: { packId: 'p0', figureId: 'f0' } }))
  g.sessionStorage.setItem('dsh-bubble-lite.voice.pinned', '1')
  await g.api.healPinnedVoice()
  ok('开机把残留的切换补回去', g.calls.length === 1 && g.calls[0].method === 'setReading' && g.calls[0].args.general.figure.figureId === 'f0', JSON.stringify(g.calls))
  ok('补齐后清标记', g.sessionStorage.getItem('dsh-bubble-lite.voice.pinned') === null)
  const h = harness()
  await h.api.healPinnedVoice()
  ok('没标记就不动设置', h.calls.length === 0, String(h.calls.length))

  // ── 输出 ──────────────────────────────────────────────────────────────
  let failed = 0
  for (const item of results) {
    if (!item.pass) failed += 1
    if (!item.pass) console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : ''))
  }
  console.log(String(results.length - failed) + '/' + results.length + ' passed')
  process.exit(failed ? 1 : 0)
})().catch((e) => { console.log('THROW ' + (e && e.stack || e)); process.exit(1) })




