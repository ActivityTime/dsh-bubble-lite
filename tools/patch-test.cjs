const fs = require('fs')
const p = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/test/render.test.cjs'
let s = fs.readFileSync(p, 'utf8')
const start = s.indexOf("const MARKER_LINE =")
const end = s.indexOf(';(async () => {', start)
if (start < 0 || end < 0) throw new Error('block not found')

const block = `const NEW_LINE = '【露娜】（转过头，语气认真）〈キミ、ダイジョウブ？〉「你没事吧？」'
const OLD_LINE = '【阿诚】（皱眉）「キミ、ダイジョウブ？」「你没事吧？」'

async function caseDomLayer() {
  const ui = makeTavernUi({ s1: true })
  const loaded = loadClient(ui, { document: true })
  const { ctx } = makeCtx(ui)
  loaded.apply(ctx)
  await new Promise((r) => setTimeout(r, 700))

  ok('turn view 只做会话探针', ui.turnViews.length === 1, String(ui.turnViews.length))
  const probe = ui.turnViews[0]
  ok('探针不接管显示', probe.render({ gameId: 's1', settled: true, text: NEW_LINE }) === null && probe.id === 'bubble-lite' && probe.label === '气泡', JSON.stringify(probe && probe.label))

  const { bubblePayload } = loaded.__internals
  const now = bubblePayload(NEW_LINE)
  ok('〈〉新写法解析', !!now && now.translation === 'キミ、ダイジョウブ？' && now.text === '你没事吧？' && now.name === '露娜', JSON.stringify(now || null))
  const old = bubblePayload(OLD_LINE)
  ok('旧的两组「」仍兼容', !!old && old.translation === 'キミ、ダイジョウブ？' && old.text === '你没事吧？', JSON.stringify(old || null))
  ok('旁白不算气泡', bubblePayload('热浪从窗洞扑下来，把空气烤得发皱。') === null, '')
  ok('缺一段不算气泡', bubblePayload('【阿诚】（皱眉）「你没事吧？」') === null, '')
  ok('四段之后多字不算气泡', bubblePayload(NEW_LINE + '（旁白）') === null, '')
}
`
s = s.slice(0, start) + block + s.slice(end)
s = s.replace('await caseMarker()', 'await caseDomLayer()')
fs.writeFileSync(p, s, 'utf8')
console.log('render test updated')