// 气泡 UI 态（展开译文 / ♪ 原译）在重建后要保留：这是「刚展开又自己收回去」的根因。
const fs = require('fs')
const path = require('path')

const src = fs.readFileSync(path.resolve(__dirname, '../lib/client.js'), 'utf8')

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function between(from, to) {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error('截取失败：' + from)
  return src.slice(a, b)
}

const block = between('const bubbleUiState = new Map()', '// 气泡 DOM 是「构建时固化」')
const api = new Function(block + '\nreturn { bubbleUiState, BUBBLE_UI_MAX, bubbleUiKeyOf, readBubbleUi, writeBubbleUi }')()
const { bubbleUiKeyOf, readBubbleUi, writeBubbleUi, bubbleUiState, BUBBLE_UI_MAX } = api

const p1 = { name: '时音本体', action: '（歪了歪头）', translation: 'ココハ…', text: '这里是…' }

ok('同内容同会话 → 同一个键', bubbleUiKeyOf('s1', p1) === bubbleUiKeyOf('s1', { ...p1 }))
ok('不同会话 → 不同键', bubbleUiKeyOf('s1', p1) !== bubbleUiKeyOf('s2', p1))
ok('不同台词 → 不同键', bubbleUiKeyOf('s1', p1) !== bubbleUiKeyOf('s1', { ...p1, text: '别的话' }))
ok('不同译文 → 不同键', bubbleUiKeyOf('s1', p1) !== bubbleUiKeyOf('s1', { ...p1, translation: '别译' }))
ok('空 payload 不崩', typeof bubbleUiKeyOf('s1', null) === 'string')

const k = bubbleUiKeyOf('s1', p1)
ok('没记过时读不到', readBubbleUi(k) === null)
writeBubbleUi(k, { open: true })
ok('展开态写得进读得出', readBubbleUi(k).open === true)
writeBubbleUi(k, { read: 'text' })
ok('后写的字段不冲掉前面的', readBubbleUi(k).open === true && readBubbleUi(k).read === 'text')
writeBubbleUi(k, { open: false })
ok('收起也记得住', readBubbleUi(k).open === false)

// 上限：满了先丢最久没碰的，不会无限涨。
for (let i = 0; i < BUBBLE_UI_MAX + 50; i += 1) writeBubbleUi('k' + i, { open: true })
ok('条目数不超上限', bubbleUiState.size <= BUBBLE_UI_MAX, String(bubbleUiState.size))
ok('最近写的还在', readBubbleUi('k' + (BUBBLE_UI_MAX + 49)) !== null)

// ── 静态口径 ────────────────────────────────────────────────────────────
ok('buildBubble 读回展开态', src.includes('const uiState = readBubbleUi(uiKey)'))
ok('面板初值按记录展开', src.includes('trPanel.hidden = !openState'))
ok('♪ 模式也按记录恢复', src.includes('const readMode = uiState && uiState.read ? uiState.read : defaultRead'))
ok('点「译」写回展开态', src.includes('writeBubbleUi(uiKey, { open: openState })'))
ok('点♪写回朗读模式', src.includes('writeBubbleUi(uiKey, { read: row.dataset.blRead })'))
ok('marker 依赖用内容键而不是 payload 对象', src.includes('}, [contentKey, sessionId, version])'))

let failed = 0
for (const item of results) {
  if (!item.pass) { failed += 1; console.log('FAIL ' + item.label + (item.detail ? '  [' + item.detail + ']' : '')) }
}
console.log(String(results.length - failed) + '/' + results.length + ' passed')
process.exit(failed ? 1 : 0)
