const fs = require('fs')
const p = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js'
let s = fs.readFileSync(p, 'utf8')

const cut = (a, b) => {
  const i = s.indexOf(a), j = s.indexOf(b)
  if (i < 0 || j < 0) throw new Error('marker missing: ' + a.slice(0, 30))
  s = s.slice(0, i) + s.slice(j)
}

// 1) 去掉探针组件（含注释行）
cut('    // turn view 探针：只用来知道当前会话 id', '    // ── 样式（复刻 DSHT 气泡观感')

// 2) 去掉 turn view 注册 effect
cut('      // 整轮正文视图：对话页正文只认 turn view', "\n      // 侧边栏同款页面")

// 3) 不再需要 turn view 带回的会话 id
s = s.replace("    let activeSessionId = ''\n", '')
s = s.replace("    // 会话 id 由 turn view 探针带回（探针永远返回 null，显示仍归 Tavern）。\n",
  "    // 会话 id 直接从对话页容器读（data-conversation-session），不注册任何 turn view。\n")

// 4) 会话 id 改为读 DOM
s = s.replace("      const sessionId = activeSessionId\n", "      const sessionId = currentSessionId()\n")
s = s.replace('    function decorateBubbles(scope) {',
  `    function currentSessionId() {
      try {
        const holder = document.querySelector('[data-conversation-session]')
        const id = holder && holder.getAttribute('data-conversation-session')
        return id ? String(id) : ''
      } catch { return '' }
    }

    function decorateBubbles(scope) {`)

fs.writeFileSync(p, s, 'utf8')
console.log('rewired to DOM-only')