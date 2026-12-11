const fs = require('fs')
const p = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js'
let s = fs.readFileSync(p, 'utf8')

// 1) 加 ctxRef 声明
s = s.replace("    let activeSessionId = ''", "    let activeSessionId = ''\n    let ctxRef = null")

// 2) apply 开头记录 ctx
s = s.replace('    exports.apply = function apply(ctx) {\n      hostCtx = ctx', '    exports.apply = function apply(ctx) {\n      hostCtx = ctx\n      ctxRef = ctx')

// 3) turn view 注册：改成探针（render 永远 null）
s = s.replace("                render: (props) => h(TurnView, props),", "                render: (props) => h(TurnProbe, props),")
s = s.replace("            try { console.info('[dsh-bubble-lite] turn view registered') } catch {}", "            try { console.info('[dsh-bubble-lite] turn probe registered') } catch {}")

// 4) 删掉正文标记注册 effect（从注释行到 effect 结束标签）
const markerStart = s.indexOf('// 正文标记：只替换四段台词行（就地）')
const markerEndTag = "}, 'dsh-bubble-lite: text marker')"
const markerEnd = s.indexOf(markerEndTag, markerStart)
if (markerStart < 0 || markerEnd < 0) throw new Error('marker effect not found')
s = s.slice(0, markerStart) + s.slice(markerEnd + markerEndTag.length)

// 5) 在 sidebar effect 之前挂 DOM 观察器
const anchor = '      // 侧边栏同款页面：复用同一个面板组件，配置读写与设置页完全一致。'
if (!s.includes(anchor)) throw new Error('sidebar anchor missing')
s = s.replace(anchor, "      // 正文气泡：MutationObserver 只改写台词段落本身。\n      ctx.effect(() => mountBubbleDom(ctx), 'dsh-bubble-lite: bubble dom')\n\n" + anchor)

fs.writeFileSync(p, s, 'utf8')
console.log('apply rewired')