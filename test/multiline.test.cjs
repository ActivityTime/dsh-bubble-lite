// 离线自检：多行拆行 + 还原必须一字不差（此前这条路径没有任何测试覆盖）
// 契约：① 除气泡行本身，正文一个字节都不改 ② 不插入 <br> ③ 拆开再还原 = 原文
const fs = require('fs')
const path = require('path')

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
          useCallback: (fn) => fn,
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

const { decorateMultiline, dropBubble, parseBubbleLine } = loaded.__internals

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

function texts(p) {
  return [...p.childNodes].filter((n) => n.nodeType === 3).map((n) => n.nodeValue)
}

function restore(p) {
  for (const wrap of [...p.querySelectorAll('.bl-bubbles[data-bl-src]')]) dropBubble(wrap)
}

// 1. 旁白 + 气泡 + 旁白：文本片是精确切片，气泡是块级元素
{
  const src = '旁白第一行\n【露娜】（抬手）〈キミ〉「这是第一句」\n旁白第二行'
  const p = makeParagraph(src)
  const done = decorateMultiline(p.firstChild, 's1')
  ok('多行能拆出气泡', done === true && p.querySelectorAll('.bl-bubble').length === 1,
    JSON.stringify([...p.childNodes].map((n) => n.nodeName)))
  ok('不插入 <br>', p.querySelectorAll('br').length === 0, String(p.querySelectorAll('br').length))
  ok('文本片是原文切片', JSON.stringify(texts(p)) === JSON.stringify(['旁白第一行\n', '旁白第二行']), JSON.stringify(texts(p)))
  ok('气泡存的是那一行原文', p.querySelector('.bl-bubbles').getAttribute('data-bl-src') === '【露娜】（抬手）〈キミ〉「这是第一句」',
    p.querySelector('.bl-bubbles').getAttribute('data-bl-src'))
  restore(p)
  ok('还原后与原文一字不差', p.textContent === src, JSON.stringify(p.textContent))
}

// 2. 连着两条气泡 + 空行：空行必须原样留下
{
  const src = '旁白\n\n【A】（抬手）「一」\n【A】「二」\n尾行'
  const p = makeParagraph(src)
  decorateMultiline(p.firstChild, 's1')
  ok('两条气泡都换掉', p.querySelectorAll('.bl-bubble').length === 2, String(p.querySelectorAll('.bl-bubble').length))
  ok('空行保留为空文本片', texts(p).join('') === '旁白\n\n尾行', JSON.stringify(texts(p)))
  restore(p)
  ok('两气泡还原不粘行', p.textContent === src, JSON.stringify(p.textContent))
}

// 3. 缩进、行尾空格一律原样（解析器内部 trim 不影响切片还原）
{
  const src = '  缩进旁白\n   【A】（抬手）「台词」  \n末行'
  const p = makeParagraph(src)
  decorateMultiline(p.firstChild, 's1')
  ok('缩进行也能成气泡', p.querySelectorAll('.bl-bubble').length === 1, '')
  restore(p)
  ok('缩进与行尾空格原样还原', p.textContent === src, JSON.stringify(p.textContent))
}

// 4. 拆不出气泡就一字节都不动
{
  const src = '第一行\n第二行，没有任何气泡\n第三行「引号」'
  const p = makeParagraph(src)
  const before = p.innerHTML
  const done = decorateMultiline(p.firstChild, 's1')
  ok('无气泡行→返回 false', done === false, String(done))
  ok('无气泡行→DOM 不动', p.innerHTML === before, p.innerHTML.slice(0, 60))
}

// 5. 只有一行（无换行）不走多行路径
{
  const p = makeParagraph('【A】（抬手）「台词」')
  ok('单行节点不走多行', decorateMultiline(p.firstChild, 's1') === false, '')
}

// 6. 严格形态之外的行：原样留在文本里，不进气泡
{
  const src = '【A】(半角)「台词」\n【B】（抬手）〔方头〕「台词」\n【C】（抬手）「正经台词」'
  const p = makeParagraph(src)
  decorateMultiline(p.firstChild, 's1')
  ok('只换严格形态那一行', p.querySelectorAll('.bl-bubble').length === 1, String(p.querySelectorAll('.bl-bubble').length))
  ok('不合法行原样保留', texts(p).join('') === '【A】(半角)「台词」\n【B】（抬手）〔方头〕「台词」\n', JSON.stringify(texts(p)))
  restore(p)
  ok('混合块还原一字不差', p.textContent === src, JSON.stringify(p.textContent))
}

// 7. 解析器与切片一致：气泡行的行尾换行交给块级元素，靠 NL_ATTR 记着
{
  const src = '甲\n【A】「台词」\n乙'
  const p = makeParagraph(src)
  decorateMultiline(p.firstChild, 's1')
  const wrap = p.querySelector('.bl-bubbles')
  ok('行尾换行有标记', wrap.getAttribute('data-bl-nl') === '1', wrap.getAttribute('data-bl-nl'))
  restore(p)
  ok('补回换行后仍然是原文', p.textContent === src, JSON.stringify(p.textContent))
}

const passed = results.filter((r) => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)
