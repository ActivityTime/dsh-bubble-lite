// 实际渲染效果自检：markdown 语法（*斜体* / _斜体_ / **加粗** / `代码`）在气泡里到底变成什么。
// 结论口径：气泡行在宿主 markdown 之前被摘走，所以 md 语法不会被展示层渲染，星号/下划线原样留字。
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
new Function(SOURCE)()
global.setInterval = realSetInterval
if (!loaded || !loaded.__internals) throw new Error('未拿到内部导出')

const { decorateTextNode, inlineNodes } = loaded.__internals

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function mount(text) {
  const body = document.createElement('div')
  body.className = 'dsh-tavern-story-body'
  const p = document.createElement('p')
  p.textContent = text
  body.appendChild(p)
  document.body.appendChild(body)
  const done = decorateTextNode(p.firstChild, 's1')
  return { p, done }
}

// ── 1. 星号行：动作里 *心想*，台词里 *…* ────────────────────────────────
{
  const src = '【凯尔】（手碰到露娜，*心想*）〈彼女の病弱な様子は本当ニ可愛いな、抱きたいな…〉「*她病弱的样子真可爱啊，好想抱…*」'
  const { p, done } = mount(src)
  const row = p.querySelector('.bl-bubble')
  ok('星号行能出气泡', done === true && !!row)
  ok('动作原样保留星号', row.querySelector('.fork-bubble-mood').textContent === '手碰到露娜，*心想*',
    JSON.stringify(row.querySelector('.fork-bubble-mood').textContent))
  ok('台词原样保留星号与引号', row.querySelector('.bl-quote').textContent === '「*她病弱的样子真可爱啊，好想抱…*」',
    JSON.stringify(row.querySelector('.bl-quote').textContent))
  ok('台词里没有 <em>', row.querySelectorAll('em').length === 0, String(row.querySelectorAll('em').length))
  ok('气泡里没有任何 md 元素', row.querySelectorAll('em,strong,code').length === 0,
    String(row.querySelectorAll('em,strong,code').length))
  ok('整颗气泡的 textContent 仍带星号', row.textContent.includes('*心想*') && row.textContent.includes('*她病弱'))
}

// ── 2. 下划线行：_心想_ / _台词_ ─────────────────────────────────────────
{
  const src = '【凯尔】（手碰到露娜，_心想_）〈キモチ〉「_她病弱的样子真可爱啊_」'
  const { p } = mount(src)
  const row = p.querySelector('.bl-bubble')
  ok('下划线行能出气泡', !!row)
  ok('动作原样保留下划线', row.querySelector('.fork-bubble-mood').textContent === '手碰到露娜，_心想_',
    JSON.stringify(row.querySelector('.fork-bubble-mood').textContent))
  ok('台词原样保留下划线', row.querySelector('.bl-quote').textContent === '「_她病弱的样子真可爱啊_」',
    JSON.stringify(row.querySelector('.bl-quote').textContent))
  ok('下划线没有变成 <em>', row.querySelectorAll('em').length === 0)
}

// ── 3. 加粗与代码：同样原样 ────────────────────────────────────────────
{
  const src = '【露娜】（**重重**把杯子放下）〈オイタ〉「`测试` 一下 _下划_ 与 **加粗**」'
  const { p } = mount(src)
  const row = p.querySelector('.bl-bubble')
  ok('混合 md 记号仍出气泡', !!row)
  ok('星号双写不被吃', row.textContent.includes('**重重**') && row.textContent.includes('**加粗**'))
  ok('反引号不被吃', row.textContent.includes('`测试`'))
  ok('没有 strong/code 元素', row.querySelectorAll('strong,code').length === 0)
}

// ── 4. 对照：插件里那段 inlineNodes 确实会解析（但只挂在旧 React 路径） ──────
{
  const plain = inlineNodes('普通文字', 0)
  const italic = inlineNodes('*斜体*', 0)
  ok('inlineNodes：纯文字原样返回字符串', plain.length === 1 && plain[0] === '普通文字')
  ok('inlineNodes：*斜体* 会被解析成元素（这里 stub 成 null）', italic.length === 1 && italic[0] === null,
    JSON.stringify(italic))
  ok('inlineNodes 只服务旧 React 路径（原文层不调用）', !/buildBubble[\s\S]{0,400}inlineNodes/.test(SOURCE))
}

// ── 5. 一句话结论：气泡内容与原文逐字节一致（除了补回「」括号） ─────────────
{
  const src = '【凯尔】（手碰到露娜，*心想*）〈キモチ〉「*心声*」'
  const { p } = mount(src)
  const row = p.querySelector('.bl-bubble')
  const action = row.querySelector('.fork-bubble-mood').textContent
  const line = row.querySelector('.bl-quote').textContent
  ok('去掉补的「」后与原文同字节', action === '手碰到露娜，*心想*' && line === '「*心声*」')
}

let failed = 0
for (const item of results) {
  if (!item.pass) { failed += 1; console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : '')) }
}
console.log(String(results.length - failed) + '/' + results.length + ' passed')
process.exit(failed ? 1 : 0)
