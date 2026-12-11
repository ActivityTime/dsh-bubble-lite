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
ok('不再 fetch 配音控制面', !src.includes('/api/dsh-tts/v1/control'))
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
ok('设置页说明音色由宿主解析', src.includes('人物用谁的音色也由宿主按说话人解析'))

ok('播放中再点＝stopSpeech', src.includes("typeof ui.stopSpeech === 'function'"))
ok('playBubble 只走宿主一条路', (() => {
  const body = between('async function playBubble(', 'function bubbleVoiceInput(')
  return body.includes('speakViaHost(') && !body.includes('speakViaTts')
})())

// ── 输出 ────────────────────────────────────────────────────────────────
let failed = 0
for (const item of results) {
  if (!item.pass) failed += 1
  if (!item.pass) console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : ''))
}
console.log(String(results.length - failed) + '/' + results.length + ' passed')
process.exit(failed ? 1 : 0)
