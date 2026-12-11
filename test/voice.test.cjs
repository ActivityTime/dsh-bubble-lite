// 配音链路：分段切分、超长错误判定，以及三条口径的静态断言
//   ① 提示卡挂本局开关
//   ② 选服务按音色声明的 provider/serviceId，不认具体后端
//   ③ model 缺省不传（交给宿主默认模型），长句分段而不是直接拒
const fs = require("fs")
const path = require("path")

const src = fs.readFileSync(path.resolve(__dirname, "../lib/client.js"), "utf8")

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function between(from, to) {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error('截取失败：' + from)
  return src.slice(a, b)
}

// ── 纯函数：切分与超长判定 ────────────────────────────────────────────────
const block = between('const TTS_TEXT_LIMIT = 200', 'async function speakViaTts(plan, line, opts) {')
const api = new Function(block + '\nreturn { TTS_TEXT_LIMIT, splitSpeechText, isTooLongError }')()

const { splitSpeechText, isTooLongError, TTS_TEXT_LIMIT } = api

ok('上限＝控制面 voiceSynth 的 200', TTS_TEXT_LIMIT === 200, String(TTS_TEXT_LIMIT))

const short = '刻印室？为什么刻在那呀？'
ok('短句不切', splitSpeechText(short, TTS_TEXT_LIMIT).length === 1)

const long = '这是一段很长的台词。'.repeat(200)   // 2000 字
const parts = splitSpeechText(long, TTS_TEXT_LIMIT)
ok('长句切多段', parts.length > 1, String(parts.length))
ok('每段都不超上限', parts.every((p) => p.length <= TTS_TEXT_LIMIT))
ok('切分不丢字符', parts.join('') === long)
ok('优先切在标点后', /[。！？!?…；;，,、]$/.test(parts[0]), parts[0].slice(-2))

const noMark = 'x'.repeat(2500)
const raw = splitSpeechText(noMark, TTS_TEXT_LIMIT)
ok('无标点时硬切', raw.length === 13 && raw[0].length === TTS_TEXT_LIMIT && raw.join('') === noMark, String(raw.length))

const nest = '「台词里的「内层引用」还在。」'.repeat(40)
const nestParts = splitSpeechText(nest, 200)
ok('嵌套引号按长度切也不丢字', nestParts.join('') === nest)
ok('嵌套引号每段合规', nestParts.every((p) => p.length <= 200))

ok('识别 volcengine 超长码', isTooLongError('VOLCENGINE_TEXT_TOO_LONG'))
ok('识别通用 TOO_LONG', isTooLongError('FISH_TEXT_TOO_LONG'))
ok('不把普通错误当超长', !isTooLongError('NO_AUDIO') && !isTooLongError('SERVICE_OFFLINE'))
ok('长文本上的通用 400 当超长重试', isTooLongError('FISH_REQUEST_FAILED', 1200))
ok('短文本上的通用 400 不重试', !isTooLongError('FISH_REQUEST_FAILED', 80))

// ── 静态口径断言 ─────────────────────────────────────────────────────────
ok('不再按 200 字直接拒播', !/line\.length > 200[^\n]*TEXT_TOO_LONG/.test(src))

ok('model 有值才传（空串不再发出去）', src.includes('if (plan.model) args.model = plan.model'))

ok('选服务不再写死 fish-audio', !src.includes("item.kind === 'fish-audio'"))

ok('按音色声明的 provider 选服务', src.includes('kind: spec.provider || spec.kind'))
ok('音色可指定服务实例', src.includes('serviceId: spec.serviceId'))

ok('preset 音色取 voiceName', src.includes("source.kind === 'preset'"))
ok('音色 source 透传 provider', src.includes('provider: source.provider ||'))

ok('提示卡先看本局开关', /function detectBuiltinBubbles\(\) \{[\s\S]{0,400}gameEnabled\(currentSessionId\(\)\)/.test(src))
ok('开关关掉时撤掉提示卡', src.includes('if (!enabled) { removeConflictBanner(); return false }'))
ok('开关翻转后重新检测', src.includes('try { detectBuiltinBubbles() } catch {}'))

ok('长句走分段合成', src.includes('await speakViaTtsLong({ serviceId, voiceId: spec.voiceId, model: spec.model }, line)'))

// ── 输出 ────────────────────────────────────────────────────────────────
let failed = 0
for (const item of results) {
  if (!item.pass) failed += 1
  if (!item.pass) console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : ''))
}
console.log(String(results.length - failed) + '/' + results.length + ' passed')
process.exit(failed ? 1 : 0)
