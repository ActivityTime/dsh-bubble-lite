// 0.5.12 回归：
// 1) 宿主 EJS 模板层（.dsh-tavern-script-layer）是用户真正看到的层，不能跳过——
//    自动分段切碎的气泡行在这里也要能拼回；
// 2) 模型偶尔把台词闭引号写成弯引号 ”（开符还是「或“），解析要容错（只在当前行内收尾）。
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

const { mergeSplitBubbleBlocks, bubblePayload, decorateTextNode, dropBubble } = loaded.__internals

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

// ── 1. script-layer 内被自动分段切碎的行要拼回 ─────────────────────────────
const SPLIT_1 = '〔Ninedc〕（把舞台分镜摊开）〈人助けの場面は、ヒーロー登場の爽快な劇にしてしまいがちで一番危ない。'
const SPLIT_2 = '奈緒は自ら望んであの場にいるわけではない。'
const SPLIT_3 = '〉「救人这场戏最怕写成英雄登场的爽剧。奈绪不是自愿的。」'
const NARRATION = '黑板上那行粉笔字忽然抖了一下，笔画散开又聚拢。'

function mountScriptLayer(paragraphs, layerHidden) {
  document.body.innerHTML = ''
  const body = document.createElement('div')
  body.className = 'dsh-tavern-story-body'
  const part = document.createElement('div')
  part.className = 'dsh-tavern-script-part'
  const native = document.createElement('div')
  native.hidden = true
  const layer = document.createElement('div')
  layer.className = 'mes_text dsh-tavern-script-layer'
  if (layerHidden) layer.hidden = true
  const md = document.createElement('div')
  for (const text of paragraphs) {
    const p = document.createElement('p')
    p.textContent = text
    md.appendChild(p)
  }
  layer.appendChild(md)
  part.appendChild(native)
  part.appendChild(layer)
  body.appendChild(part)
  document.body.appendChild(body)
  return { body, layer, md, ps: Array.from(md.children) }
}

{
  const { body, layer, ps } = mountScriptLayer([SPLIT_1, SPLIT_2, SPLIT_3, NARRATION])
  const merged = mergeSplitBubbleBlocks(body, 's1')
  ok('script-layer 内拼回 1 条气泡', merged === 1, String(merged))
  ok('script-layer 首块变气泡', !!ps[0].querySelector('.fork-bubbles') && ps[0].querySelectorAll('.bl-bubble').length === 1,
    ps[0].innerHTML.slice(0, 120))
  ok('script-layer 后续残块被隐藏', ps[1].style.display === 'none' && ps[2].style.display === 'none'
    && ps[1].getAttribute('data-bl-merged') === '1' && ps[2].getAttribute('data-bl-merged') === '1')
  const quote = ps[0].querySelector('.bl-quote')
  ok('script-layer 台词贯通', !!quote && quote.textContent.includes('救人这场戏'), quote ? quote.textContent : 'no quote')
  ok('script-layer 旁白不动', ps[3].textContent === NARRATION && !ps[3].querySelector('.fork-bubbles'))
  ok('script-layer 重复跑幂等', mergeSplitBubbleBlocks(body, 's1') === 0)
  const wrap = ps[0].querySelector('.fork-bubbles')
  dropBubble(wrap)
  ok('script-layer 还原：首块原文回来', ps[0].textContent === SPLIT_1, JSON.stringify(ps[0].textContent))
  ok('script-layer 还原：后续块恢复显示', ps[1].style.display !== 'none' && ps[2].style.display !== 'none')
  ok('layer 仍在原位', !!document.querySelector('.dsh-tavern-script-layer'))
}

// ── 2. script-layer 单行完整气泡：decorateTextNode 正常出气泡 ────────────────
{
  const single = '〔露娜〕（扶住她的腰）〈それならわらわが連れて行く。〉「那我带你走。」'
  const { body, md } = mountScriptLayer([single])
  const textNode = md.firstChild.firstChild
  const done = decorateTextNode(textNode, 's1')
  ok('script-layer 文本节点正常装饰', done === true && !!md.querySelector('.bl-bubbles .bl-bubble'),
    String(done))
  ok('script-layer 装饰后 body 里能看到气泡', body.querySelectorAll('.bl-bubbles').length === 1)
}

// ── 3. 弯引号收尾容错：开符「或“，闭符写成 ” ───────────────────────────────
{
  const loose1 = '〔奈绪〕（慢慢说）〈ほんやく〉「她们说……别给错人。”'
  const p1 = bubblePayload(loose1)
  ok('「…弯引号收尾」能解析', !!p1 && p1.name === '奈绪' && p1.text === '她们说……别给错人。',
    p1 ? JSON.stringify(p1.text) : 'null')

  const loose2 = '〔露娜〕（追问）〈ほんやく〉“那扇门里锁的是什么人，你见过吗？”'
  const p2 = bubblePayload(loose2)
  ok('“…”弯引号整对能解析', !!p2 && p2.name === '露娜' && p2.text === '那扇门里锁的是什么人，你见过吗？',
    p2 ? JSON.stringify(p2.text) : 'null')

  const normal = '〔露娜〕（扶住她的腰）〈それならわらわが連れて行く。〉「那我带你走。」'
  const p3 = bubblePayload(normal)
  ok('正常「…」不受影响', !!p3 && p3.text === '那我带你走。', p3 ? p3.text : 'null')

  const broken = '〔露娜〕（追问）〈ほんやく〉「这句没写收尾也没有弯引号'
  ok('既无」也无 ”：仍不解析', bubblePayload(broken) === null)

  const prose = '她说：“那扇门里锁的是什么人？”'
  ok('普通正文里的弯引号不误认', bubblePayload(prose) === null)

  // 多行文本节点：弯引号收尾不跨行，只吃自己这一行
  const multi = loose1 + '\n' + '〔露娜〕（追问）〈ほんやく〉「下一句。」'
  document.body.innerHTML = ''
  const div = document.createElement('div')
  div.textContent = multi
  document.body.appendChild(div)
  const okDeco = decorateTextNode(div.firstChild, 's1')
  const bubbles = div.querySelectorAll('.bl-bubbles')
  ok('多行文本节点：弯引号行成气泡且不吞下一行', okDeco === true && bubbles.length === 2
    && bubbles[0].querySelector('.bl-quote').textContent.includes('别给错人')
    && bubbles[1].querySelector('.bl-quote').textContent.includes('下一句'), String(okDeco) + ' / ' + div.textContent.slice(0, 60))
}

let failed = 0
for (const item of results) {
  if (!item.pass) { failed += 1; console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : '')) }
}
console.log(String(results.length - failed) + '/' + results.length + ' passed')
process.exit(failed ? 1 : 0)
