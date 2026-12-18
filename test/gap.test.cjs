// 气泡间距自检：取值解析、CSS 变量、内联兜底、面板档位。
// 教训：0.5.1 引入间距后一直没有任何断言，`.6em` / `.8em` 被判成无效值退回默认这件事，
// 直到用户报「完全不生效」才发现——面板里的档位必须逐个验。
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const SRC = fs.readFileSync(path.join(ROOT, 'lib/client.js'), 'utf8')

const results = []
const ok = (label, pass, detail) => results.push({ label, pass, detail })

// ── 从源码里取出 normalizeGap 求值 ────────────────────────────────────────────
const start = SRC.indexOf('function normalizeGap(raw)')
const end = SRC.indexOf('// 间距落地：变量 + 内联双写')
const fnSrc = SRC.slice(start, end).trim()
ok('源码里能找到 normalizeGap', start > 0 && end > start)

const GAP_DEFAULT = (/const GAP_DEFAULT = '([^']+)'/.exec(SRC) || [])[1]
ok('默认间距是 1.15em', GAP_DEFAULT === '1.15em', '实际 ' + GAP_DEFAULT)

let normalizeGap = null
try {
  normalizeGap = new Function('GAP_DEFAULT', fnSrc + '\nreturn normalizeGap')(GAP_DEFAULT)
} catch (error) {
  ok('normalizeGap 可独立求值', false, String(error && error.message))
}

if (typeof normalizeGap === 'function') {
  ok('normalizeGap 可独立求值', true)

  // 六个面板档位逐个验（这正是旧实现集体失效的地方）
  const levels = ['0.6em', '0.8em', '1em', '1.15em', '1.45em', '1.8em']
  for (const level of levels) {
    ok('档位 ' + level + ' 原样保留', normalizeGap(level) === level, '得到 ' + normalizeGap(level))
  }

  // 省略前导 0（面板曾经就是这种写法）
  ok('.6em 不再被判无效', normalizeGap('.6em') === '0.6em', '得到 ' + normalizeGap('.6em'))
  ok('.8em 不再被判无效', normalizeGap('.8em') === '0.8em', '得到 ' + normalizeGap('.8em'))

  // 省略单位当 em、px 直通、数字当 em
  ok('1.15 当 1.15em', normalizeGap('1.15') === '1.15em', '得到 ' + normalizeGap('1.15'))
  ok('18px 原样保留', normalizeGap('18px') === '18px', '得到 ' + normalizeGap('18px'))
  ok('数字 1.5 当 1.5em', normalizeGap(1.5) === '1.5em', '得到 ' + normalizeGap(1.5))

  // 越界与垃圾值退回默认
  ok('0.2em 低于下限退回默认', normalizeGap('0.2em') === GAP_DEFAULT, '得到 ' + normalizeGap('0.2em'))
  ok('4em 超过上限退回默认', normalizeGap('4em') === GAP_DEFAULT, '得到 ' + normalizeGap('4em'))
  ok('18（无单位）按 18em 超限退回默认', normalizeGap(18) === GAP_DEFAULT, '得到 ' + normalizeGap('18'))
  ok('垃圾值退回默认', normalizeGap('big') === GAP_DEFAULT, '得到 ' + normalizeGap('big'))
  ok('undefined 退回默认', normalizeGap(undefined) === GAP_DEFAULT)
  ok('空串退回默认', normalizeGap('') === GAP_DEFAULT)
}

// ── 落地方式：变量 + 内联双写，且按容器类型分流 ────────────────────────────────
ok('CSS 读变量', /gap:var\(--bl-gap,1\.15em\)/.test(SRC))
ok('容器规则特异性 0,1,1', /body \.bl-bubbles\{[^}]*gap:var\(--bl-gap/.test(SRC))
ok('存在 applyGapVar', SRC.includes('function applyGapVar(raw)'))
ok('applyGapVar 写 body 变量', /applyGapVar[\s\S]{0,600}?setProperty\('--bl-gap', gap\)/.test(SRC))
ok('applyGapVar 遍历现有容器', /querySelectorAll\('\.bl-bubbles'\)/.test(SRC))
ok('applyAvatarStyle 调 applyGapVar', /applyGapVar\(appearance\.gap\)/.test(SRC))

// 关键：单子元素的容器里 flex gap 分不出空隙，必须走 padding。
// 原文层每命中一句就是一个容器（BubbleMarkerView → buildBubble），全都属于这一类。
ok('CSS 给单颗容器配 padding-block', /body \.bl-bubbles\.bl-single\{[^}]*padding-block:calc\(var\(--bl-gap/.test(SRC))
ok('CSS 把单颗容器的 gap 归零', /body \.bl-bubbles\.bl-single\{gap:0/.test(SRC))
ok('buildBubble 的容器带 bl-single', SRC.includes("'fork-bubbles bl-bubbles bl-single'"))
ok('DOM 容器间距走 paddingTop', /wrap\.style\.paddingTop = 'calc\(' \+ activeGap \+ ' \/ 2\)'/.test(SRC))
ok('DOM 容器间距走 paddingBottom', /wrap\.style\.paddingBottom = 'calc\(' \+ activeGap \+ ' \/ 2\)'/.test(SRC))
ok('applyGapVar 对 bl-single 写 padding', /classList\.contains\('bl-single'\)[\s\S]{0,240}?paddingTop = half/.test(SRC))
ok('applyGapVar 对多颗容器仍用 gap', /else \{\s*el\.style\.gap = gap/.test(SRC))

// 整轮重渲染的 React 容器里可能真有多颗气泡，那条路径继续用 gap
ok('React 容器带内联 gap', /className: 'fork-bubbles bl-bubbles', 'data-bubble-lite': '1', style: \{ gap: activeGap \}/.test(SRC))

// 旧的相邻兄弟 margin 规则已删除：容器之间常夹着段尾 <span>，`+` 基本不匹配，
// 留着只会和 padding 叠加成双倍。
ok('不再保留 .bl-bubbles+.bl-bubbles 的 margin 规则', !/\.bl-bubbles\+\.bl-bubbles\{margin-top/.test(SRC))

// ── 面板档位与解析输出必须对得上，否则 select 显示空 ─────────────────────────
const optionValues = Array.from(SRC.matchAll(/h\('option', \{ value: '([^']+)' \}, '[^']*（/g)).map((m) => m[1])
const gapOptions = ['0.6em', '0.8em', '1em', '1.15em', '1.45em', '1.8em']
for (const value of gapOptions) {
  ok('面板含档位 ' + value, SRC.includes("value: '" + value + "'"))
}
ok('面板不再使用 .6em 写法', !SRC.includes("value: '.6em'"))
ok('面板不再使用 .8em 写法', !SRC.includes("value: '.8em'"))
if (typeof normalizeGap === 'function') {
  for (const value of gapOptions) {
    ok('档位 ' + value + ' 与 select 值一致', normalizeGap(value) === value)
  }
}

// ── 汇总 ─────────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.pass)
for (const r of results) if (!r.pass) console.log('✗ ' + r.label + (r.detail ? ' — ' + r.detail : ''))
console.log(results.length - failed.length + '/' + results.length + ' passed')
process.exit(failed.length ? 1 : 0)
