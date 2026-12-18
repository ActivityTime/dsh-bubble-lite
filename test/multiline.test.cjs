// 离线自检：只做括号匹配
// 契约：① 气泡可以嵌在旁白中间，不要求行首行尾 ② 段与段之间被换行拆开也认
//       ③ 除气泡那一段，正文一个字节都不改 ④ 不插 <br> ⑤ 拆开再还原 = 原文
const fs = require('fs')

const { JSDOM } = require('E:/MyWorkSpace/.dsh/apps/dsh-tavern/node_modules/jsdom')

const SOURCE = fs.readFileSync(
  'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js', 'utf8')

const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>')
global.window = dom.window
global.document = dom.window.document
global.NodeFilter = dom.window.NodeFilter
global.MutationObserver = dom.window.MutationObserver
global.fetch = () => Promise.resolve({ ok: false, status: 404, json: () => Promise.resolve(null) })

let loaded = null
global.window.__ModuleLoader__ = {
  load: ({ factory }) => {
    loaded = factory((name) => {
      if (name === 'react') {
        return {
          createElement: () => null,
          useRef: () => ({ current: null }),
          useState: (v) => [v, () => {}],
          useEffect: () => {},
          useMemo: (fn) => fn(),
          useCallback: (fn) => fn(),
        }
      }
      throw new Error('no module ' + name)
    })
  },
}
const realSetInterval = global.setInterval
global.setInterval = () => 0
global.clearInterval = () => {}
// eslint-disable-next-line no-new-func
new Function(SOURCE)()
global.setInterval = realSetInterval
if (!loaded || !loaded.__internals) throw new Error('未拿到内部导出')

const { decorateTextNode, dropBubble, scanPieces } = loaded.__internals

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function makeParagraph(text) {
  const body = document.createElement('div')
  body.className = 'dsh-tavern-story-body'
  const p = document.createElement('p')
  p.textContent = text
  body.appendChild(p)
  document.body.appendChild(body)
  return p
}
const texts = (p) => [...p.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue)
const restore = (p) => {
  for (const wrap of [...p.querySelectorAll('.bl-bubbles[data-bl-src]')]) dropBubble(wrap)
}
function run(text, label) {
  const p = makeParagraph(text)
  const done = decorateTextNode(p.firstChild, 's1')
  return { p, done, label }
}

// 1. 行首行尾的气泡行（最普通的一种）
{
  const src = '旁白第一行\n【露娜】（抬手）〈キミ〉「这是第一句」\n旁白第二行'
  const { p, done } = run(src)
  ok('普通气泡行能拆', done === true && p.querySelectorAll('.bl-bubble').length === 1, '')
  ok('不插 <br>', p.querySelectorAll('br').length === 0, String(p.querySelectorAll('br').length))
  ok('文本片是原文切片', JSON.stringify(texts(p)) === JSON.stringify(['旁白第一行\n', '旁白第二行']), JSON.stringify(texts(p)))
  const wrap = p.querySelector('.bl-bubbles')
  ok('气泡存原文片段（含行尾换行）', wrap.getAttribute('data-bl-src') === '【露娜】（抬手）〈キミ〉「这是第一句」\n',
    JSON.stringify(wrap.getAttribute('data-bl-src')))
  restore(p)
  ok('还原一字不差', p.textContent === src, JSON.stringify(p.textContent))
}

// 2. 气泡嵌在一行中间：前后都有字
{
  const src = '他说：【A】（抬手）「台词」然后走了。'
  const { p, done } = run(src)
  ok('行中间的括号结构也认', done === true && p.querySelectorAll('.bl-bubble').length === 1, '')
  ok('前后的字原样留下', JSON.stringify(texts(p)) === JSON.stringify(['他说：', '然后走了。']), JSON.stringify(texts(p)))
  restore(p)
  ok('嵌行还原一字不差', p.textContent === src, JSON.stringify(p.textContent))
}

// 3. 段与段之间被换行拆开
{
  const src = '【A】（抬手）\n〈キミ〉\n「台词」'
  const { p, done } = run(src)
  ok('段间换行照样成气泡', done === true && p.querySelectorAll('.bl-bubble').length === 1, '')
  restore(p)
  ok('跨行还原一字不差', p.textContent === src, JSON.stringify(p.textContent))
}

// 4. 一行里连着两条气泡
{
  const src = '【A】（抬手）「一」「不，是这句」'
  const pieces = scanPieces(src)
  ok('第二条从头再匹配（不吃第一条的引号）', pieces.filter((x) => x.kind === 'bubble').length >= 1,
    JSON.stringify(pieces.map((x) => x.kind)))
  const src2 = '【A】（抬手）「一」\n【A】「二」'
  const { p } = run(src2)
  ok('两行两条气泡', p.querySelectorAll('.bl-bubble').length === 2, String(p.querySelectorAll('.bl-bubble').length))
  restore(p)
  ok('两条还原一字不差', p.textContent === src2, JSON.stringify(p.textContent))
}

// 5. 连接处的空行、缩进、行尾空格全部原样
{
  const src = '  缩进旁白\n\n   【A】（抬手）「台词」  \n末行'
  const { p } = run(src)
  ok('缩进行也能成气泡', p.querySelectorAll('.bl-bubble').length === 1, '')
  restore(p)
  ok('缩进与空行原样还原', p.textContent === src, JSON.stringify(p.textContent))
}

// 6. 匹配不到就一个字节都不动
{
  const src = '第一行\n第二行，没有任何气泡\n第三行「引号」'
  const p = makeParagraph(src)
  const before = p.innerHTML
  ok('无气泡→返回 false', decorateTextNode(p.firstChild, 's1') === false, '')
  ok('无气泡→DOM 不动', p.innerHTML === before, p.innerHTML.slice(0, 60))
}

// 7. 围栏里的内容不碰
{
  const src = '```\n【A】（抬手）「台词」\n```'
  const p = makeParagraph(src)
  const before = p.innerHTML
  ok('围栏内不拆', decorateTextNode(p.firstChild, 's1') === false && p.innerHTML === before, '')
}

// 8. 台词之后还有字：气泡只吃到台词为止
{
  const src = '【A】「台词」然后再说话'
  const { p } = run(src)
  ok('台词后的字不算气泡内容', p.querySelector('.bl-bubble') !== null && JSON.stringify(texts(p)) === JSON.stringify(['然后再说话']),
    JSON.stringify(texts(p)))
  restore(p)
  ok('尾随文字还原一字不差', p.textContent === src, JSON.stringify(p.textContent))
}

// 9. 严格形态之外不认：半角 / ［］全角方括号 / 『』（〔〕自 0.5.0 起是合法名字符，不再属于"非法"）
{
  const src = '【A】(抬手)「台词」\n【B】（抬手）［キミ］「台词」\n【C】（抬手）『台词』'
  const p = makeParagraph(src)
  const before = p.innerHTML
  ok('非严格括号不拆', decorateTextNode(p.firstChild, 's1') === false && p.innerHTML === before, '')
}

// 10. scanPieces 的切法：文本片精确、气泡片带 start/end
{
  const src = '甲【A】「台词」乙'
  const pieces = scanPieces(src)
  ok('三片：文本/气泡/文本', pieces.length === 3 && pieces[0].kind === 'text' && pieces[1].kind === 'bubble' && pieces[2].kind === 'text',
    JSON.stringify(pieces.map((x) => x.kind)))
  ok('切片首尾相接', pieces[0].to === pieces[1].start && pieces[1].end === pieces[2].from,
    JSON.stringify(pieces.map((x) => [x.from, x.to, x.start, x.end])))
  ok('拼回去等于原文', pieces.map((x) => (x.kind === 'bubble' ? src.slice(x.start, x.end) : x.text)).join('') === src, '')
}

const passed = results.filter((r) => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
