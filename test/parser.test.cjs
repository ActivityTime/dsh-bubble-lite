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

// 0. 新格式〔〕：解析层必须认；旧【】同时保留兼容
const new1 = parseBubbleLine('〔露娜〕（抬眼）〈キミ〉「你终于醒了。」')
ok('新格式〔〕四段', new1 && new1.action === '抬眼' && new1.translation === 'キミ' && new1.text === '你终于醒了。', JSON.stringify(new1))
const new2 = parseBubbleLine('〔露娜〕「你终于醒了。」')
ok('新格式〔〕纯台词', new2 && new2.text === '你终于醒了。', JSON.stringify(new2))
const oldCompat = parseBubbleLine('【露娜】「旧格式仍认」')
ok('旧格式【】仍兼容', oldCompat && oldCompat.text === '旧格式仍认', JSON.stringify(oldCompat))

// 1. 五种合法形态（严格形态：段与段紧挨着，只允许空格/制表符）
const form1 = parseBubbleLine('【露娜】（捋了下鬓发）〈ココハ…ドコナノ…？〉「这儿…是哪儿呀…」')
ok('形态1 动作+译文+台词', form1 && form1.action === '捋了下鬓发'
  && form1.translation === 'ココハ…ドコナノ…？' && form1.text === '这儿…是哪儿呀…', JSON.stringify(form1))

const form2 = parseBubbleLine('【露娜】〈ココハ…ドコナノ…？〉（捋了下鬓发）「这儿…是哪儿呀…」')
ok('形态2 译文+动作+台词', form2 && form2.action === '捋了下鬓发'
  && form2.translation === 'ココハ…ドコナノ…？' && form2.text === '这儿…是哪儿呀…', JSON.stringify(form2))

const form3 = parseBubbleLine('【露娜】〈ココハ…ドコナノ…？〉「这儿…是哪儿呀…」')
ok('形态3 译文+台词', form3 && form3.action === '' && form3.translation === 'ココハ…ドコナノ…？'
  && form3.text === '这儿…是哪儿呀…', JSON.stringify(form3))

const form4 = parseBubbleLine('【Luna】（看着时音本体，嘴角弯起一丝笑意）「那我就先看看你的独特之处吧。」')
ok('形态4 动作+台词', form4 && form4.action === '看着时音本体，嘴角弯起一丝笑意'
  && form4.translation === '' && form4.text === '那我就先看看你的独特之处吧。', JSON.stringify(form4))

const form5 = parseBubbleLine('【露娜】「醒了？」')
ok('形态5 纯台词', form5 && form5.action === '' && form5.translation === '' && form5.text === '醒了？', JSON.stringify(form5))

// 1b. 四段原始写法按原顺序保留，供原样回写
ok('raw 保留（形态1）', form1 && form1.raw.name === '【露娜】' && form1.raw.action === '（捋了下鬓发）'
  && form1.raw.translation === '〈ココハ…ドコナノ…？〉' && form1.raw.text === '「这儿…是哪儿呀…」', JSON.stringify(form1 && form1.raw))
ok('raw 保留（形态2 译文在前）', form2 && form2.raw.translation === '〈ココハ…ドコナノ…？〉'
  && form2.raw.action === '（捋了下鬓发）', JSON.stringify(form2 && form2.raw))

// 2. 段间只容忍空格 / 制表符，别的字符都不算气泡
ok('段间空格仍认', (parseBubbleLine('【露娜】（抬眼） 〈译〉「台词」') || {}).text === '台词', '')
ok('段间逗号→不是气泡', parseBubbleLine('【露娜】（抬眼），〈译〉「台词」') === null, '')

// 3. 括号族收窄：只认 （）〈〉「」
ok('半角圆括号→不是气泡', parseBubbleLine('【露娜】(抬手)「台词」') === null, '')
ok('方头括号当译文→不是气泡', parseBubbleLine('【露娜】（抬手）〔キコエル〕「台词」') === null, '')
ok('『』当台词→不是气泡', parseBubbleLine('【露娜】（抬手）『台词』') === null, '')
ok('两组「」当译文→不是气泡', parseBubbleLine('【凯尔】（递水）「ミズヲノンデ」「台词」') === null, '')

// 4. 段的数量与顺序
ok('两个动作段→不是气泡', parseBubbleLine('【露娜】（抬手）（又抬手）「台词」') === null, '')
ok('两个译文段→不是气泡', parseBubbleLine('【露娜】〈甲〉〈乙〉「台词」') === null, '')
ok('台词之后再来动作→不是气泡', parseBubbleLine('【露娜】「台词」（抬手）') === null, '')

// 5. 空段 / 未闭合 / 尾随
ok('空动作→不是气泡', parseBubbleLine('【露娜】（）「台词」') === null, '')
ok('空译文→不是气泡', parseBubbleLine('【露娜】〈〉「台词」') === null, '')
ok('空台词→不是气泡', parseBubbleLine('【露娜】（抬手）「」') === null, '')
ok('台词未闭合→不是气泡', parseBubbleLine('【露娜】（抬手）「台词') === null, '')
ok('动作未闭合→不是气泡（不再猜最后一个闭符）', parseBubbleLine('【露娜】（抬手「台词」') === null, '')
ok('台词后还有字→不是气泡', parseBubbleLine('【露娜】（抬手）「台词」然后再说话') === null, '')

// 6. 名字规则
ok('名字带句读→不是气泡', parseBubbleLine('【注意，这里有问题】（抬手）「台词」') === null, '')
ok('名字里再出现【→不是气泡', parseBubbleLine('【露娜【】（抬手）「台词」') === null, '')
ok('超长名字→不是气泡', parseBubbleLine('【' + '很'.repeat(20) + '】（抬手）「台词」') === null, '')
// 6b. 名字可含破折号（身份前缀）：「新来的灰斗篷——阿离」：0.5.8
const dashName = parseBubbleLine('〔新来的灰斗篷——阿离〕（从栅顶跳下来，斗篷下摆扫过湿泥）〈……親方が心配してた。〉「……亲方担心。」')
ok('名字带破折号——能解析', !!dashName && dashName.name === '新来的灰斗篷——阿离'
  && dashName.action === '从栅顶跳下来，斗篷下摆扫过湿泥', JSON.stringify(dashName && { name: dashName.name, action: dashName.action }))

// 7. 括号内任意嵌套、任意字符都不影响结构判定
const nestAction = parseBubbleLine('【露娜】（他笑了（歪了歪头），又把手收回去）「好了。」')
ok('动作内嵌套括号', nestAction && nestAction.action === '他笑了（歪了歪头），又把手收回去', JSON.stringify(nestAction))
const nestQuote = parseBubbleLine('【露娜】（偏头）「他刚才说「别碰那个」，你听见了吗？」')
ok('台词内嵌套「」', nestQuote && nestQuote.text === '他刚才说「别碰那个」，你听见了吗？', JSON.stringify(nestQuote))
const allMarks = parseBubbleLine('【露娜】（敲了敲屏幕）「把『那个』放进〈这个〉（括号）里，再说『SOS』」')
ok('台词内混用括号与引号', allMarks && allMarks.text === '把『那个』放进〈这个〉（括号）里，再说『SOS』', JSON.stringify(allMarks))
const withStar = parseBubbleLine('【露娜】（*捋了下鬓发*）〈キミ〉「你终于醒了。」')
ok('动作里的星号原样保留', withStar && withStar.action === '*捋了下鬓发*', JSON.stringify(withStar))
const dubQuote = parseBubbleLine('【时音本体】（声音轻轻的）〈Datte, kimi no koe ga "kikoeru" yō na〉「因为呀…」')
ok('译文里的英文引号不影响', dubQuote && dubQuote.translation.includes('"kikoeru"'), dubQuote && dubQuote.translation)
const actionTab = parseBubbleLine('【露娜】（抬手）〈キミ〉「台词」   ')
ok('行尾空白不影响', actionTab && actionTab.text === '台词', '')

// 8. 混合块拆分：旁白与气泡混排，气泡行按行识别
const blocks = splitBlock('天色沉下去。\n【露娜】（抬眼）〈キミ〉「醒了吗？」\n她转过身。\n【樱】（低头）「嗯。」')
ok('混合块=2气泡2段', blocks.filter(x => x.kind === 'bubble').length === 2 && blocks.filter(x => x.kind === 'text').length === 2, JSON.stringify(blocks.map(x => x.kind)))

// 9. html 围栏
const withFence = splitBlock('前文\n```html\n<div>x</div>\n```\n【露娜】（动作）「好。」')
ok('html围栏单独成块', withFence.some(x => x.kind === 'html') && withFence.some(x => x.kind === 'bubble'), JSON.stringify(withFence.map(x => x.kind)))

// 10. 围栏里的【】不该变气泡
const fenceOnly = splitBlock('```html\n【露娜】（动作）「台词」\n```')
ok('围栏内不解析气泡', fenceOnly.length === 1 && fenceOnly[0].kind === 'html', JSON.stringify(fenceOnly))

// 11. hasMarker
ok('hasMarker 正例（带译文段）', hasMarker([{ kind: 'text', text: '旁白\n【露娜】（动作）〈キミ〉「台词」' }]) === true, '')
ok('hasMarker 反例', hasMarker([{ kind: 'text', text: '普通叙述，没有标记。' }]) === false, '')

// 14. 颜色稳定（照抄 ink 的 FNV-1a + speakerColor）
ok('同名同色', colorFor('露娜', null) === colorFor('露娜', null), colorFor('露娜', null))
ok('异名异色', colorFor('露娜', null) !== colorFor('樱', null), colorFor('樱', null))
ok('颜色是 hsl 且跨调用稳定', /^hsl\(\d+ \d+% \d+%\)$/.test(colorFor('远坂时臣', null)), colorFor('远坂时臣', null))

// 15. 配置合并（0.3.0：speech 只剩朗读行为，音色不再由插件配置）
const merged = mergeConfig({ speech: { mood: 'happy', readText: 'text' }, display: { translation: false } })
ok('配置合并', merged.speech.mood === 'happy' && merged.speech.readText === 'text' && merged.display.translation === false, JSON.stringify(merged.speech))
ok('配置合并不会凭空造出控制面字段', merged.speech.serviceId === undefined && merged.speech.mode === undefined)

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

// 19. 段内出现任何引号/括号都算内容，不影响结构判定（旧版会把整行判死）
const nestedBracket = parseBubbleLine('【时音本体】（声音轻轻的）〈Datte, kimi no koe ga "kikoeru" yō na...〉「因为呀…人家也想有个能『听见你』的东西嘛。」')
ok('台词内『』不影响解析', !!nestedBracket && nestedBracket.text === '因为呀…人家也想有个能『听见你』的东西嘛。', JSON.stringify(nestedBracket || null).slice(0, 120))
ok('配音内含英文引号不影响解析', !!nestedBracket && nestedBracket.translation.includes('"kikoeru"'), nestedBracket && nestedBracket.translation)

const nestedQuote = parseBubbleLine('【露娜】（偏头）「他刚才说「别碰那个」，你听见了吗？」')
ok('台词内嵌套「」完整保留', !!nestedQuote && nestedQuote.text === '他刚才说「别碰那个」，你听见了吗？', JSON.stringify(nestedQuote || null).slice(0, 120))

const mixedMarks = parseBubbleLine('【露娜】（敲了敲屏幕）「把『那个』放进〈这个〉（括号）里，再说『SOS』，看懂了吗？」')
ok('台词内混用多种括号', !!mixedMarks && mixedMarks.text === '把『那个』放进〈这个〉（括号）里，再说『SOS』，看懂了吗？', JSON.stringify(mixedMarks || null).slice(0, 120))

const nestedParen = parseBubbleLine('【露娜】（他笑了（歪了歪头），又把手收回去）「好了。」')
ok('动作内嵌套括号', !!nestedParen && nestedParen.action === '他笑了（歪了歪头），又把手收回去', JSON.stringify(nestedParen || null).slice(0, 120))

// 20. 长度不再设上限：动作 80 字、配音 200 字、台词 200 字的旧限制全部取消
const longAction = parseBubbleLine('【露娜】（' + '缓缓抬起手，'.repeat(20) + '）「嗯。」')
ok('超长动作（>80字）能解析', !!longAction && longAction.action.length > 100, longAction ? String(longAction.action.length) : 'null')

const longText = parseBubbleLine('【露娜】（叹气）「' + '这是一段很长的台词，用来确认没有长度上限。'.repeat(20) + '」')
ok('超长台词（>200字）能解析', !!longText && longText.text.length > 400, longText ? String(longText.text.length) : 'null')

const longDub = parseBubbleLine('【露娜】（点头）〈' + 'kore wa totemo nagai serifu desu. '.repeat(10) + '〉「嗯。」')
ok('超长配音（>200字）能解析', !!longDub && longDub.translation.length > 250, longDub ? String(longDub.translation.length) : 'null')

// 21. 结构真的不完整时仍然不误判（不能因为放宽就把正文吞成气泡）
ok('台词未闭合→不是气泡', parseBubbleLine('【露娜】（动作）「没有闭合') === null, '')
ok('动作未闭合→不是气泡', parseBubbleLine('【露娜】（没有闭合「台词」') === null, '')

// 22. 连续两次取同一行结果稳定（解析器无状态残留）
ok('同输入两次结果一致', JSON.stringify(parseBubbleLine('【露娜】（抬手）〈キミ〉「台词」')) === JSON.stringify(parseBubbleLine('【露娜】（抬手）〈キミ〉「台词」')), '')

const passed = results.filter(r => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log(`\n${passed}/${results.length} passed`)
process.exit(passed === results.length ? 0 : 1)

