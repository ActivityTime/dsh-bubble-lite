// 素材取用链路：名字/别名匹配、头像 URL、面板合并规则。
// 素材库的 rule 在 dsh-asset-library/figure-names.js：figureNameKey = NFKC + 小写 + 空白折叠。
// 插件必须对齐它，否则「Ｌｕｎａ」「luna 」「Luna」会被当成三个人。
const fs = require("fs")
const path = require("path")

const src = fs.readFileSync(path.resolve(__dirname, "../lib/client.js"), "utf8")

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function between(from, to) {
  const a = src.indexOf(from)
  const b = src.indexOf(to, a)
  if (a < 0 || b < 0) throw new Error('截取失败：' + from)
  return src.slice(a, b)
}

// 把三个纯函数从源码里提出来跑，避免依赖 React/tavern 运行时。
const block = between('function nameKey(value) {', '// 素材库改了')
const factory = new Function('figureIndex', block + '\nreturn { nameKey, looseNameKey, pushFigureIndex, figureRowOf }')
const api = factory(new Map())

api.pushFigureIndex({ packId: 'p1', figureId: 'f1', name: '露娜', aliases: ['Luna', '露娜·阿尔缇娜'], color: '#8f3639' })
api.pushFigureIndex({ packId: 'p1', figureId: 'f2', name: '大肥鱼', aliases: ['dafeiyu'], color: '#8d9bcc' })

ok('名字归一：全角字母也能对上', api.figureRowOf('Ｌｕｎａ')?.figureId === 'f1', String(api.figureRowOf('Ｌｕｎａ')?.figureId))
ok('名字归一：多余空白不影响', api.figureRowOf('  luna  ')?.figureId === 'f1', String(api.figureRowOf('  luna  ')?.figureId))
ok('精确命中主名', api.figureRowOf('露娜')?.figureId === 'f1')
ok('别名命中（拉丁转写）', api.figureRowOf('dafeiyu')?.figureId === 'f2')
ok('括号注释不挡匹配', api.figureRowOf('露娜（Alter）')?.figureId === 'f1', String(api.figureRowOf('露娜（Alter）')?.figureId))
ok('中点长名退化到短名', api.figureRowOf('露娜·阿尔缇娜')?.figureId === 'f1')
ok('名字更长时也能认（包含匹配）', api.figureRowOf('露娜·阿尔缇娜的老师')?.figureId === 'f1', String(api.figureRowOf('露娜·阿尔缇娜的老师')?.figureId))
ok('不相干的名字不会误配', api.figureRowOf('阿诚') === null)
ok('单字不参与包含匹配', api.figureRowOf('露') === null)

// ── 未绑定时怎么找素材（figureForName 三态） ────────────────────────────────
// bound＝不找；boundAuto＝只在已绑定角色里双向匹配；auto＝整个素材库匹配（旧行为）。
const figBlock = between('function figureByKey(packId, figureId) {', 'function useFigureRow(')
const makeFig = new Function('findCharacterIn', 'config', 'figureRows', 'figureRowOf', 'looseNameKey',
  figBlock + '\nreturn { figureMatchMode, figureForBoundLoose, figureForName }')

const rows = [
  { packId: 'p1', figureId: 'f1', name: '露娜', aliases: ['Luna'], color: '#8f3639', avatar: 'a1' },
  { packId: 'p1', figureId: 'f2', name: '大肥鱼', aliases: ['dafeiyu'], color: '#8d9bcc', avatar: 'a2' },
]
const rowOf = api.figureRowOf
// 复刻源码 findCharacterIn 的精确匹配（cfg 缺省时回落到全局绑定表，这里直接用闭包的 bindings）
const nameMatch = (bindings) => (name, cfg) => {
  const needle = String(name).trim().toLowerCase()
  const list = Array.isArray((cfg || {}).characters) ? cfg.characters : bindings
  return list.find((c) => [c.name, c.alias, ...(c.aliases || [])].filter(Boolean)
    .some((w) => String(w).trim().toLowerCase() === needle)) || null
}
const mk = (bindings, mode) => makeFig(
  nameMatch(bindings),
  { appearance: mode === undefined ? {} : { figureMatch: mode }, characters: bindings },
  rows, rowOf, api.looseNameKey)

// ① 默认 bound：没绑定就不碰素材库
{
  const f = mk([], undefined)
  ok('默认未绑定时不取素材', f.figureForName('露娜') === null, JSON.stringify(f.figureForName('露娜')))
  ok('默认模式是 bound', f.figureMatchMode({ appearance: {} }) === 'bound', f.figureMatchMode({ appearance: {} }))
  ok('未知取值也落回 bound', f.figureMatchMode({ appearance: { figureMatch: '乱写' } }) === 'bound')
}
// ② auto：整个素材库按同名匹配（旧行为）
{
  const f = mk([], 'auto')
  ok('auto 时全库按同名匹配', f.figureForName('露娜')?.figureId === 'f1', String(f.figureForName('露娜')?.figureId))
  ok('auto 时全库按别名也能匹配', f.figureForName('dafeiyu')?.figureId === 'f2', String(f.figureForName('dafeiyu')?.figureId))
}
// ③ boundAuto：只在已绑定角色里双向匹配
{
  const binding = { name: '露娜', figure: { packId: 'p1', figureId: 'f1' }, aliases: ['Luna'] }
  const f = mk([binding], 'boundAuto')
  ok('boundAuto：带注释的名字命中已绑定角色', f.figureForName('露娜·阿尔缇娜')?.figureId === 'f1', String(f.figureForName('露娜·阿尔缇娜')?.figureId))
  ok('boundAuto：绑定的别名也能命中', f.figureForName('Luna（本体）')?.figureId === 'f1', String(f.figureForName('Luna（本体）')?.figureId))
  ok('boundAuto：不碰没绑定的人（全库有也不给）', f.figureForName('大肥鱼') === null, String(f.figureForName('大肥鱼')?.figureId))
  ok('boundAuto：完全陌生的名字给 null', f.figureForName('阿诚') === null)
}
// ④ 精确绑定永远优先于两种自动匹配
{
  const binding = { name: '露娜', color: '#123456', figure: { packId: 'p1', figureId: 'f2' } }
  for (const mode of [undefined, 'boundAuto', 'auto']) {
    const f = mk([binding], mode)
    ok('绑定压过自动匹配（' + (mode || 'bound') + '）', f.figureForName('露娜')?.figureId === 'f2', String(f.figureForName('露娜')?.figureId))
  }
}
// ⑤ 绑定的素材不在索引里（还没扫完/包被删）→ 用绑定项自带信息兜底
{
  const binding = { name: '露娜', color: '#123456', avatar: 'bound.png', figure: { packId: 'p9', figureId: 'f9' } }
  const hit = mk([binding], undefined).figureForName('露娜')
  ok('绑定项不在索引里也能兜底', !!hit && hit.packId === 'p9' && hit.avatar === 'bound.png', JSON.stringify(hit))
}
ok('buildBubble 走统一入口 figureForName', src.includes('const figure = figureForName(payload.name, live)'))
// 朗读回查同样只走 figureForName，并且带这一颗气泡所属会话的配置（别用模块级 config）。
// 0.3.0：朗读不再回查素材包人物（音色由宿主按 speaker 解析），只要求朗读仍按「气泡所属会话」的配置走。
ok('朗读按气泡所属会话取配置', src.includes("const sessionId = data.blSid || currentSessionId()")
  && src.includes('cfg: effectiveConfig(sessionId)'))
ok('朗读不再为音色回查素材库', !src.includes('const row2 = figureForName(name, live)'))
ok('面板给出三态「未绑定时」开关', src.includes('不用素材（只认绑定）') && src.includes('绑定素材库自动匹配') && src.includes('全素材库自动匹配'))

// ── 空头像判定（avatarHashOf） ─────────────────────────────────────────────
// 与宿主同口径：只看启用的造型（figureAutoSource 用的是 outfits.find(o => o.enabled)），
// 情绪先 defaultEmotion，再取第一个；全禁用就算没有头像。
const avatarBlock = between('function avatarHashOf(figure) {', 'function thumbnailUrl(')
const { avatarHashOf } = new Function(avatarBlock + '\nreturn { avatarHashOf }')()
const outfit = (patch) => ({ key: 'o', enabled: true, defaultEmotion: 'calm', avatars: { calm: 'h-calm', joy: 'h-joy' }, ...patch })
ok('启用造型按 defaultEmotion 取', avatarHashOf({ outfits: [outfit()] }) === 'h-calm')
ok('defaultEmotion 没配就取第一个情绪', avatarHashOf({ outfits: [outfit({ defaultEmotion: '' })] }) === 'h-calm')
ok('defaultEmotion 指向不存在的情绪时退到第一个', avatarHashOf({ outfits: [outfit({ defaultEmotion: 'nope' })] }) === 'h-calm')
ok('多套启用时取数组里第一套（与宿主 find 顺序一致）',
  avatarHashOf({ outfits: [outfit({ avatars: { calm: 'h1' } }), outfit({ avatars: { calm: 'h2' } })] }) === 'h1')
ok('全部造型被禁用 = 没有头像（不借用被禁用的）',
  avatarHashOf({ outfits: [outfit({ enabled: false })] }) === '')
ok('缺 enabled 字段按启用算（历史/自动数据）',
  avatarHashOf({ outfits: [{ defaultEmotion: 'calm', avatars: { calm: 'h9' } }] }) === 'h9')
ok('avatars 是空对象也不算有头像', avatarHashOf({ outfits: [outfit({ avatars: {} })] }) === '')
ok('头像值不是非空字符串也不算有头像',
  avatarHashOf({ outfits: [outfit({ avatars: { calm: '' } })] }) === ''
  && avatarHashOf({ outfits: [outfit({ avatars: { calm: null } })] }) === '')
ok('没有任何造型 = 没有头像', avatarHashOf({ outfits: [] }) === '' && avatarHashOf({}) === '')
// 空壳 figure（宿主新建的「新人物」）就属于这一类：有造型、没有 avatars。
ok('手动新建的空壳（只有造型没有头像图）判为空头像',
  avatarHashOf({ outfits: [{ defaultEmotion: 'calm', enabled: true, key: 'default', label: '默认' }] }) === '')
// 有 hash 但缩略图 404 时，两个渲染路径都要就地降级成占位首字（不再留空框）。
ok('DOM 路径给 img 挂了 error 兜底', /img\.addEventListener\('error', \(\) => \{\s*\n\s*img\.remove\(\)\s*\n\s*markPlaceholderAvatar\(avatar, initial, color\)/.test(src))
ok('React 路径也走同一个占位降级', src.includes('markPlaceholderAvatar(box, initial, color)')
  && !src.includes("onError: (e) => { e.currentTarget.style.display = 'none' }"))


const upsertBlock = between('const upsert = (state, entry, label) => {', 'const bind = () => {')
const makeUpsert = new Function('nameKey', upsertBlock + '\nreturn upsert')
const upsert = makeUpsert((v) => String(v == null ? '' : v).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim())

const start = { characters: [] }
const luna = { packId: 'pA', figureId: 'fL', aliases: ['Luna', 'dafeiyu'] }
const verd = { packId: 'pB', figureId: 'fV', aliases: ['Verdoria', 'dafeiyu'] }
const pig = { packId: 'pC', figureId: 'fP', aliases: ['dafeiyu'] }
let st = upsert(start, luna, '露娜')
st = upsert(st, verd, '翠寰')
st = upsert(st, pig, '大肥猪')
ok('三个人共用别名也能各自成条', st.characters.length === 3, 'n=' + st.characters.length + ' → ' + st.characters.map((c) => c.name).join(','))
ok('三条各自的 figure 没被覆盖', st.characters.map((c) => c.figure.figureId).join(',') === 'fL,fV,fP')
ok('先占的别名不会被后来者重复挂上', st.characters.filter((c) => (c.aliases || []).includes('dafeiyu')).length === 1,
  JSON.stringify(st.characters.map((c) => [c.name, c.aliases])))
ok('撞车别名不影响自己的主名', st.characters.map((c) => c.name).join(',') === '露娜,翠寰,大肥猪')

// 同一个 figure 换叫法：合并、名字不被改掉、新叫法进别名
let st2 = upsert(start, luna, '露娜')
st2 = upsert(st2, luna, 'Luna')
ok('同一个素材换叫法只留一条', st2.characters.length === 1, 'n=' + st2.characters.length)
ok('同一个素材合并时保留原气泡名', st2.characters[0].name === '露娜', st2.characters[0].name)
ok('新叫法落进别名', (st2.characters[0].aliases || []).includes('Luna'))

// 同一个气泡名换素材：改名 + 换 figure，不新增
let st3 = upsert(start, luna, '露娜')
st3 = upsert(st3, verd, '露娜')
ok('同名换素材是替换不是新增', st3.characters.length === 1 && st3.characters[0].figure.figureId === 'fV', JSON.stringify(st3.characters.map((c) => [c.name, c.figure.figureId])))

// ── 头像 URL：曾经把完整 URL 又当成 hash 拼了一次 ─────────────────────────
ok('buildBubble 不再把 URL 当 hash 二次拼装', !src.includes('thumbnailUrl(figure.packId, hash'))
ok('buildBubble 直接用现成地址', src.includes('img.src = portraitUrl'))
ok('头像地址有绑定兜底', src.includes('(bound && bound.avatar)'))
ok('describeFigure 同时给出 hash', src.includes('avatarHash: hash,'))

// ── 面板：合并与重扫 ──────────────────────────────────────────────────────
ok('upsert 会带上头像地址', /if \(entry\.avatar\) binding\.avatar = entry\.avatar/.test(src))
ok('upsert 别名取并集（最多 12 条）', src.includes('aliases.slice(0, 12)'))
ok('upsert 按归一后的名字判重', src.includes('const labelKey = nameKey(label)') && src.includes('const keyOf = (c) =>'))
ok('读包列表后会让名字索引重扫', src.includes('dropFigureIndex()'))
ok('重扫会清空并允许重建', src.includes('figureIndexPromise = null') && src.includes('figureLoose.clear()'))
ok('素材项缺名字时退到别名', src.includes('function personLabel(entry)') && src.includes('setNameInput(personLabel(entry))'))

// ── 包快照缓存必须有丢弃口 ────────────────────────────────────────────────
// 症状：改完素材库，点「刷新包列表」列表换了、包内人物/头像/音色一动不动，只能重启宿主。
// 原因：snapshots 按 packId 缓存 promise 且永不过期；figureMetas 同理。
const cacheBlock = between('function packSnapshot(packId) {', '// figures 可能是对象表')
let libCalls = 0
let libRevision = 0
let clearedVoices = 0
let clearedServices = 0
const cacheApi = new Function('snapshots', 'figureMetas', 'libControl', 'clearVoiceSpecs', 'clearVoiceServices',
  cacheBlock + '\nreturn { packSnapshot, dropPackCache }')(
  new Map(), new Map(),
  async () => { libCalls += 1; libRevision += 1; return { revision: libRevision } },
  () => { clearedVoices += 1 },
  () => { clearedServices += 1 })

const p1 = cacheApi.packSnapshot('p1')
const p2 = cacheApi.packSnapshot('p1')
ok('同一个包只请求一次（渲染不打满接口）', libCalls === 1 && p1 === p2, `calls=${libCalls}`)
cacheApi.dropPackCache()
const p3 = cacheApi.packSnapshot('p1')
ok('丢缓存后再取会重新请求', libCalls === 2, `calls=${libCalls}`)
ok('重新请求是新的快照 promise，不是旧缓存', p3 !== p1)
// 0.3.0：音色改由宿主按 speaker 解析，插件不再缓存 voiceSpecs / 服务清单，这两条断言随之作废
ok('丢缓存不再牵动音色缓存（已无此层）', clearedVoices === 0 && clearedServices === 0, `specs=${clearedVoices} services=${clearedServices}`)

const dropBlock = between('function dropFigureIndex() {', 'function figureByKey(packId, figureId) {')
ok('名字索引重扫时连包快照一起丢', /dropPackCache\(\)/.test(dropBlock))
ok('丢缓存同时清空人物元数据', /function dropPackCache\(\) \{[\s\S]*?snapshots\.clear\(\)[\s\S]*?figureMetas\.clear\(\)/.test(src))
ok('刷新包列表会重读当前正在看的包', /loadFigures\(keepPack, selected && selected\.figureId\)/.test(src))
ok('重读时保留原来选中的角色', /list\.find\(\(row\) => row\.figureId === keepFigureId\)/.test(src))

let pass = 0
for (const row of results) {
  if (row.pass) pass += 1
  else console.log('FAIL ' + row.label + (row.detail ? ' :: ' + row.detail : ''))
}
console.log(pass + '/' + results.length + ' passed')
if (pass !== results.length) process.exitCode = 1