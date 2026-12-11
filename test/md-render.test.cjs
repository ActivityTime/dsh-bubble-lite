// 实际渲染效果自检：markdown 语法在气泡里到底变成什么。
// 口径（2026-12-12 定）：只认成对的单个 ASCII 星号 *…* → <em> 斜体，写在动作与台词里；
//   其余 md 记号（_斜体_ / **加粗** / `代码`）、算式里的星号、转义星号，一律原样留字。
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

const { decorateTextNode } = loaded.__internals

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

// ── 1. 标准样张：动作 *心想*，台词 *…* ──────────────────────────────────
{
  const src = '【凯尔】（手碰到露娜，*心想*）〈彼女の病弱な様子は本当ニ可愛いな、抱きたいな…〉「*她病弱的样子真可爱啊，好想抱…*」'
  const { p, done } = mount(src)
  const row = p.querySelector('.bl-bubble')
  const mood = row.querySelector('.fork-bubble-mood')
  const quote = row.querySelector('.bl-quote')
  ok('星号行能出气泡', done === true && !!row)
  ok('动作：星号消失、内容变 <em>', mood.querySelectorAll('em').length === 1 && mood.querySelector('em').textContent === '心想',
    mood.innerHTML)
  ok('动作：文字没被改（前缀照旧）', mood.textContent === '手碰到露娜，心想', JSON.stringify(mood.textContent))
  ok('台词：引号保留、里面是 <em>', quote.textContent === '「她病弱的样子真可爱啊，好想抱…」' && quote.querySelector('em').textContent === '她病弱的样子真可爱啊，好想抱…',
    quote.innerHTML)
  ok('台词里的星号不残留', !quote.textContent.includes('*'))
  ok('只出 em，不越界', row.querySelectorAll('strong,code').length === 0)
}

// ── 2. 一段里多对星号 ─────────────────────────────────────────────────
{
  const { p } = mount('【露娜】（*叹气*，然后*抬眼*）〈イキ〉「*先这样*，再说」')
  const row = p.querySelector('.bl-bubble')
  ok('动作里两对星号各出一颗 em', row.querySelectorAll('.fork-bubble-mood em').length === 2,
    row.querySelector('.fork-bubble-mood').innerHTML)
  ok('台词里一对星号出一颗 em', row.querySelectorAll('.bl-quote em').length === 1,
    row.querySelector('.bl-quote').innerHTML)
  ok('多对星号文字仍连续', row.querySelector('.bl-quote').textContent === '「先这样，再说」',
    JSON.stringify(row.querySelector('.bl-quote').textContent))
}

// ── 3. 不该动的四类：_下划线_ / **加粗** / 算式 / 转义 ────────────────────
{
  const { p } = mount('【凯尔】（_心想_）〈キモチ〉「_她病弱的样子真可爱啊_」')
  const row = p.querySelector('.bl-bubble')
  ok('下划线原样（不出 em）', row.querySelectorAll('em').length === 0
    && row.querySelector('.bl-quote').textContent === '「_她病弱的样子真可爱啊_」',
    row.querySelector('.bl-quote').innerHTML)
}
{
  const { p } = mount('【露娜】（**重重**放下杯子）〈オイタ〉「**加粗**不动」')
  const row = p.querySelector('.bl-bubble')
  ok('双星不变成斜体', row.querySelectorAll('em').length === 0, row.innerHTML.slice(0, 120))
  ok('双星原样显示', row.querySelector('.fork-bubble-mood').textContent === '**重重**放下杯子')
}
{
  const { p } = mount('【露娜】（算了算 2*3*4 的结果）〈ケイサン〉「等于 24」')
  const row = p.querySelector('.bl-bubble')
  ok('算式里的星号不变成斜体', row.querySelectorAll('em').length === 0,
    row.querySelector('.fork-bubble-mood').innerHTML)
  ok('算式原样显示', row.querySelector('.fork-bubble-mood').textContent === '算了算 2*3*4 的结果')
}
{
  const { p } = mount('【露娜】（他说 \\*这样\\* 是强调）〈イミ〉「照写」')
  const row = p.querySelector('.bl-bubble')
  ok('反斜杠转义的星号不出斜体', row.querySelectorAll('em').length === 0,
    row.querySelector('.fork-bubble-mood').innerHTML)
}

// ── 4. 星号没配成对：整段原样 ─────────────────────────────────────────
{
  const { p } = mount('【露娜】（只开不闭 *心想）〈イミ〉「照写」')
  const row = p.querySelector('.bl-bubble')
  ok('落单星号原样保留', row.querySelectorAll('em').length === 0
    && row.querySelector('.fork-bubble-mood').textContent === '只开不闭 *心想',
    row.querySelector('.fork-bubble-mood').textContent)
}

// ── 5. 译文不动：〈〉里不解析星号 ───────────────────────────────────────
{
  const row = (() => {
    const { p } = mount('【凯尔】（动作）〈*キモチ*〉「台词」')
    return p.querySelector('.bl-bubble')
  })()
  const tr = row.querySelector('.bl-tr-text')
  ok('译文里的星号原样', tr && tr.textContent === '*キモチ*', tr ? JSON.stringify(tr.textContent) : 'no panel')
  ok('译文里没有 em', row.querySelectorAll('.bl-tr-panel em').length === 0)
}

// ── 6. 朗读数据不被斜体影响 ─────────────────────────────────────────────
{
  const { p } = mount('【凯尔】（*心想*）〈キモチ〉「*心声*」')
  const row = p.querySelector('.bl-bubble')
  ok('dataset 里仍是原文（带星号）', row.dataset.blText === '*心声*', JSON.stringify(row.dataset.blText))
  ok('朗读句仍是原文', row.dataset.blSay === '*心声*' || row.dataset.blSay === 'キモチ', JSON.stringify(row.dataset.blSay))
}

let failed = 0
for (const item of results) {
  if (!item.pass) { failed += 1; console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : '')) }
}
console.log(String(results.length - failed) + '/' + results.length + ' passed')
process.exit(failed ? 1 : 0)
