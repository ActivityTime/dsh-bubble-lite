// 离线自检：用桩 React / window 加载真实 client.js，直接跑解析器用例。
const fs = require('fs')

const file = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js'
const source = fs.readFileSync(file, 'utf8')

let loaded = null
global.window = {
  __ModuleLoader__: {
    load: ({ id, factory }) => {
      loaded = factory((name) => {
        if (name === 'react') {
          const React = {
            createElement: () => null,
            useRef: () => ({ current: null }),
            useState: (v) => [v, () => {}],
            useEffect: () => {},
          }
          return React
        }
        throw new Error('no module ' + name)
      })
    },
  },
}
global.document = { getElementById: () => null, createElement: () => ({ dataset: {}, style: {} }), head: { appendChild() {} } }

// eslint-disable-next-line no-new-func
new Function(source)()
if (!loaded || !loaded.__internals) throw new Error('未拿到内部导出')

const { parseBubbleLine, splitBlock, hasMarker, mergeConfig, colorFor } = loaded.__internals

const results = []
const ok = (label, pass, detail) => results.push({ label, pass, detail })

// 1. 四段全必填：译文在前，台词在后
const full = parseBubbleLine('【露娜】（捋了下鬓发）「你终于醒了。」「醒了？已经这个时辰了。」')
ok('四段齐全（译文在前）', full && full.name === '露娜' && full.action === '捋了下鬓发'
  && full.translation === '你终于醒了。' && full.text === '醒了？已经这个时辰了。', JSON.stringify(full))

// 1b. 四段原始写法全部保留（供原样展示）
ok('四段 raw 保留', full && full.raw
  && full.raw.name === '【露娜】'
  && full.raw.action === '（捋了下鬓发）'
  && full.raw.translation === '「你终于醒了。」'
  && full.raw.text === '「醒了？已经这个时辰了。」', full && JSON.stringify(full.raw))

// 2. 缺动作 → 不是气泡
ok('缺动作→不是气泡', parseBubbleLine('【露娜】「你终于醒了。」「醒了。」') === null, '')

// 3. 没有〈〉的两段式（动作 + 台词）也是气泡：翻译可省，译文留空
const plain = parseBubbleLine('【Luna】（看着时音本体，嘴角弯起一丝笑意）「那我就先看看你的特别之处吧。」')
ok('两段式→气泡且译文为空', plain && plain.action === '看着时音本体，嘴角弯起一丝笑意'
  && plain.translation === '' && plain.text === '那我就先看看你的特别之处吧。', JSON.stringify(plain))

// 4. 缺动作 → 不是气泡（动作是唯一不可省的段落）
ok('缺动作→不是气泡', parseBubbleLine('【露娜】「醒了。」') === null, '')

// 5. 空括号 / 空引号 → 不是气泡
ok('空动作值→不是气泡', parseBubbleLine('【露娜】（）「你终于醒了。」「醒了。」') === null, '')
ok('空台词值→不是气泡', parseBubbleLine('【露娜】（动作）「译文」「」') === null, '')
ok('空译文值→不是气泡', parseBubbleLine('【露娜】（动作）「」「台词」') === null, '')
ok('三段式但台词空→不是气泡', parseBubbleLine('【露娜】（动作）〈译文〉「」') === null, '')

// 6. 四段之后还有字 → 不是气泡（不吞正文）
ok('尾随正文→不是气泡', parseBubbleLine('【露娜】（动作）「译文」「台词」然后再说话') === null, '')

// 7. 名字含句读 / 名字里再出现【 / 过长 → 不是气泡
ok('括号内带句读→不是气泡', parseBubbleLine('【注意，这里有问题】（动作）「译文」「台词」') === null, '')
ok('名字里再出现【→不是气泡', parseBubbleLine('【露娜【】（动作）「译文」「台词」') === null, '')
ok('超长名字→不是气泡', parseBubbleLine('【' + '很'.repeat(20) + '】（动作）「译文」「台词」') === null, '')

// 8. 半角括号与『』也认
const half = parseBubbleLine('【露娜】(轻轻捻起裙角)『她一直在等您。』『……她一直在等您。』')
ok('半角括号+『』', half && half.action === '轻轻捻起裙角' && half.translation === '她一直在等您。' && half.text === '……她一直在等您。', JSON.stringify(half))

// 9. 动作原样保留，不清洗任何装饰字符
const raw = parseBubbleLine('【露娜】（*捋了下鬓发*）「你终于醒了。」「醒了。」')
ok('动作原样保留', raw && raw.action === '*捋了下鬓发*', JSON.stringify(raw))

// 10. 混合块拆分
const blocks = splitBlock('天色沉下去。\n【露娜】（抬眼）「醒了吗？」「醒了？」\n她转过身。\n【樱】（低头）「嗯。」「嗯。」')
ok('混合块=2气泡2段', blocks.filter(x => x.kind === 'bubble').length === 2, JSON.stringify(blocks.map(x => x.kind)))

// 11. html 围栏
const withFence = splitBlock('前文\n```html\n<div>x</div>\n```\n【露娜】（动作）「好。」「好。」')
ok('html围栏单独成块', withFence.some(x => x.kind === 'html') && withFence.some(x => x.kind === 'bubble'), JSON.stringify(withFence.map(x => x.kind)))

// 12. 围栏里的【】不该变气泡
const fenceOnly = splitBlock('```html\n【露娜】（动作）「译文」「台词」\n```')
ok('围栏内不解析气泡', fenceOnly.length === 1 && fenceOnly[0].kind === 'html', JSON.stringify(fenceOnly))

// 13. hasMarker
ok('hasMarker 正例', hasMarker([{ kind: 'text', text: '【露娜】（动作）「译文」「台词」' }]) === true, '')
ok('hasMarker 反例', hasMarker([{ kind: 'text', text: '普通叙述，没有标记。' }]) === false, '')

// 14. 颜色稳定（照抄 ink 的 FNV-1a + speakerColor）
ok('同名同色', colorFor('露娜', null) === colorFor('露娜', null), colorFor('露娜', null))
ok('异名异色', colorFor('露娜', null) !== colorFor('樱', null), colorFor('樱', null))
ok('颜色是 hsl 且跨调用稳定', /^hsl\(\d+ \d+% \d+%\)$/.test(colorFor('远坂时臣', null)), colorFor('远坂时臣', null))

// 15. 配置合并
const merged = mergeConfig({ speech: { serviceId: 'fish-1' }, display: { translation: false } })
ok('配置合并', merged.speech.serviceId === 'fish-1' && merged.display.translation === false && merged.speech.mode === 'library', JSON.stringify(merged.speech))

// 16. 委托选举：只认 options.key，且必须排在 -2 之后
const { pickDelegateEntry, figureRowOf, pushFigureIndex, DELEGATE_PRIORITY } = loaded.__internals
const mkEntry = (key, priority, component) => ({ component, options: { key, priority }, inject: () => ({ injected: true }) })
const selfEntry = mkEntry('assistant-step', DELEGATE_PRIORITY, () => null)
const fakeCtx = (entries) => ({ slots: { entries: () => entries } })

// 顶层的 key（旧写法 entry.key）不参与选举，必须用 options.key
const wrongShape = { component: () => null, key: 'assistant-step', options: {} }
ok('顶层 key 不被误认', pickDelegateEntry(fakeCtx([wrongShape]), 's1') === null, '')

// 同 key、priority 更大 → 命中（本体 tavern -1 优先于内置 0）
const tavernEntry = mkEntry('assistant-step', -1, () => null)
const coreEntry = mkEntry('assistant-step', 0, () => null)
const chosen = pickDelegateEntry(fakeCtx([selfEntry, tavernEntry, coreEntry]), 's1')
ok('委托选中 -1 而非 0', chosen === tavernEntry, '')

// 没有 -1 时退回 0
ok('无 -1 时退回 0', pickDelegateEntry(fakeCtx([selfEntry, coreEntry]), 's1') === coreEntry, '')

// 排在自己同一档或更低档的不参与委托
ok('同档位不参与委托', pickDelegateEntry(fakeCtx([selfEntry]), 's1') === null, '')

// 其它 key 一律忽略
ok('其它 key 被忽略', pickDelegateEntry(fakeCtx([mkEntry('user', 0, () => null)]), 's1') === null, '')

// 17. 素材库索引：按名字与别名都能命中
pushFigureIndex({ packId: 'p1', figureId: 'f1', name: '露娜', aliases: ['Luna'], avatar: 'a1', color: '#abcdef' })
ok('索引按名字命中', (figureRowOf('露娜') || {}).figureId === 'f1', '')
ok('索引按别名命中（大小写无关）', (figureRowOf('luna') || {}).figureId === 'f1', '')
ok('索引未命中返回 null', figureRowOf('不存在的人') === null, '')

// 18. 读音换成〔〕：新写法能解析，旧的成对「」仍兼容，单独一对话不算气泡
parsed = parseBubbleLine('【露娜】（抬眼）〔ココハ…ドコナノ…？〕「这儿…是哪儿呀…」')
ok('〔〕读音能解析', !!parsed && parsed.translation === 'ココハ…ドコナノ…？' && parsed.text === '这儿…是哪儿呀…', JSON.stringify(parsed || null).slice(0, 80))
ok('〔〕原文保留', !!parsed && parsed.raw.translation === '〔ココハ…ドコナノ…？〕', parsed && parsed.raw.translation)
ok('旧的两组「」仍可解析', (parseBubbleLine('【凯尔】（递水）「ミズヲノンデ」「先喝口水吧」') || {}).translation === 'ミズヲノンデ', '')
// 只有一组「」是合法的两段式（台词本身），念的就是它
ok('只有一组「」＝两段式台词', (parseBubbleLine('【凯尔】（递水）「先喝口水吧」') || {}).text === '先喝口水吧', '')
ok('只有一组〔〕也不算气泡', parseBubbleLine('【凯尔】（递水）〔ミズヲノンデ〕') === null, '')
ok('〔〕与「」混用能解析', (parseBubbleLine('【露娜】（偏头）〔キコエル？〕「听得见吗？」') || {}).text === '听得见吗？', '')

const passed = results.filter(r => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)

