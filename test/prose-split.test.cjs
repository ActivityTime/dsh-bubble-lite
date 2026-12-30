// 自动分段 × 气泡：宿主「正文排版 → 自动分段」把一行气泡按句切碎成多个 <p> 后，
// mergeSplitBubbleBlocks 应把残句按兄弟块拼回完整一颗气泡（0.5.11 修）。
const fs = require('fs')
const path = require('path')

const { JSDOM } = require('E:/MyWorkSpace/.dsh/apps/dsh-tavern/node_modules/jsdom')

const SOURCE = fs.readFileSync(path.resolve(__dirname, '../lib/client.js'), 'utf8')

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

const { mergeSplitBubbleBlocks, dropBubble } = loaded.__internals

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

// 宿主机自动分段（layoutTavernProseText）实测切出来的样子：
// 一段长气泡行被按 。！？… 切成 3 句，前 2 句拼成一块、第 3 句单独一块（\n\n → 两个 <p>）
const FAIL_A1 = '〔佐仓美冬〕（把口香糖在嘴里翻了个面，趴在桌沿上眯眼打量）〈え、あの耳ほんもの？コスプレかなんか？'
const FAIL_A2 = '〉「诶，那耳朵是真的吗？还是什么cosplay？」'
const FAIL_B1 = '〔丸山〕（在后排倒抽一口气）〈保健室って…あの保健医の先生、手加減しないって噂の…'
const FAIL_B2 = '〉「保健室……那个保健老师，听说下手可不会留情……」'
const NARRATION = '黑板上那行粉笔字忽然抖了一下，笔画散开又聚拢，短暂地变成另外一行。'
const OK_BUBBLE = '〔七濑雏乃〕（合上手册，转身朝门口走了两步）〈まあいいや、私も一緒に行くよ〉「算了不管了，我也一起去！」'

function mount(paragraphs) {
  document.body.innerHTML = ''
  const body = document.createElement('div')
  body.className = 'dsh-tavern-story-body'
  const md = document.createElement('div')
  md.className = 'md'
  for (const text of paragraphs) {
    const p = document.createElement('p')
    p.textContent = text
    md.appendChild(p)
  }
  body.appendChild(md)
  document.body.appendChild(body)
  return { body, md, ps: Array.from(md.children) }
}

// ── 1. 两处被切碎的气泡行都拼回来 ─────────────────────────────────────────
{
  const { body, ps } = mount([FAIL_A1, FAIL_A2, NARRATION, FAIL_B1, FAIL_B2, OK_BUBBLE])
  const merged = mergeSplitBubbleBlocks(body, 's1')
  ok('拼回 2 条气泡', merged === 2, String(merged))
  ok('第一处：首块变气泡', !!ps[0].querySelector('.fork-bubbles') && ps[0].querySelectorAll('.bl-bubble').length === 1,
    ps[0].innerHTML.slice(0, 120))
  ok('第一处：后续块被隐藏', ps[1].style.display === 'none' && ps[1].getAttribute('data-bl-merged') === '1',
    ps[1].style.display + ' / ' + ps[1].getAttribute('data-bl-merged'))
  const quoteA = ps[0].querySelector('.bl-quote')
  ok('第一处：台词并入同一条气泡', !!quoteA && quoteA.textContent.includes('那耳朵是真的吗') && quoteA.textContent.includes('cosplay'),
    quoteA ? quoteA.textContent : 'no quote')
  ok('第二处：首块变气泡', !!ps[3].querySelector('.fork-bubbles') && ps[3].querySelectorAll('.bl-bubble').length === 1,
    ps[3].innerHTML.slice(0, 120))
  ok('第二处：后续块被隐藏', ps[4].style.display === 'none' && ps[4].getAttribute('data-bl-merged') === '1')
  const quoteB = ps[3].querySelector('.bl-quote')
  ok('第二处：台词并入同一条气泡', !!quoteB && quoteB.textContent.includes('保健老师'),
    quoteB ? quoteB.textContent : 'no quote')
  ok('普通旁白不受影响', ps[2].textContent === NARRATION && !ps[2].querySelector('.fork-bubbles'))
  ok('本就完整的气泡行不被 merge 动', ps[5].textContent === OK_BUBBLE && !ps[5].querySelector('.fork-bubbles'))
  ok('重复跑幂等：再跑返回 0', mergeSplitBubbleBlocks(body, 's1') === 0)
}

// ── 2. dropBubble 还原：原文与后续块都要还回去 ─────────────────────────────
{
  const { body, ps } = mount([FAIL_A1, FAIL_A2])
  mergeSplitBubbleBlocks(body, 's1')
  const wrap = ps[0].querySelector('.fork-bubbles')
  ok('有气泡可还原', !!wrap)
  dropBubble(wrap)
  ok('首块还原为原文切片', ps[0].textContent === FAIL_A1, JSON.stringify(ps[0].textContent))
  ok('后续块取消隐藏', ps[1].style.display !== 'none' && ps[1].getAttribute('data-bl-merged') === null,
    ps[1].style.display + ' / ' + ps[1].getAttribute('data-bl-merged'))
  ok('两条切片文本都在', ps[1].textContent === FAIL_A2)
}

// ── 3. 不误伤：下一块是新的格式行头，不许吃 ─────────────────────────────────
{
  const half = '〔早见老师〕（把体温计放回盒子里，摇了摇头'
  const { body, ps } = mount([half, OK_BUBBLE])
  const merged = mergeSplitBubbleBlocks(body, 's1')
  ok('新格式行不拼进上一条', merged === 0 && ps[0].textContent === half && ps[1].textContent === OK_BUBBLE,
    merged + ' / ' + ps[0].textContent.slice(0, 20))
}

// ── 4. 不误伤：拼出来也不成气泡的，保持原样 ────────────────────────────────
{
  const a = '〔公告〕放学后请到礼堂集合。'
  const b = '迟到者按校规处理。'
  const { body, ps } = mount([a, b])
  const merged = mergeSplitBubbleBlocks(body, 's1')
  ok('拼不成气泡→不动', merged === 0 && ps[0].textContent === a && ps[1].textContent === b && ps[1].style.display !== 'none',
    String(merged))
}

let failed = 0
for (const item of results) {
  if (!item.pass) { failed += 1; console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : '')) }
}
console.log(String(results.length - failed) + '/' + results.length + ' passed')
process.exit(failed ? 1 : 0)
