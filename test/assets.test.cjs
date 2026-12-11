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
const block = between('function nameKey(value) {', '// 素材库改了（新增包/改名）要能重扫')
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

// ── 头像 URL：曾经把完整 URL 又当成 hash 拼了一次 ─────────────────────────
ok('buildBubble 不再把 URL 当 hash 二次拼装', !src.includes('thumbnailUrl(figure.packId, hash'))
ok('buildBubble 直接用现成地址', src.includes('img.src = portraitUrl'))
ok('头像地址有绑定兜底', src.includes('(bound && bound.avatar)'))
ok('describeFigure 同时给出 hash', src.includes('avatarHash: hash,'))

// ── 面板：合并与重扫 ──────────────────────────────────────────────────────
ok('upsert 会带上头像地址', /if \(entry\.avatar\) binding\.avatar = entry\.avatar/.test(src))
ok('upsert 别名取并集（最多 12 条）', src.includes('aliases.slice(0, 12)'))
ok('upsert 按归一后的名字判重', src.includes('const keys = new Set(words.map(nameKey))'))
ok('读包列表后会让名字索引重扫', src.includes('dropFigureIndex()'))
ok('重扫会清空并允许重建', src.includes('figureIndexPromise = null') && src.includes('figureLoose.clear()'))
ok('素材项缺名字时退到别名', src.includes('function personLabel(entry)') && src.includes('setNameInput(personLabel(entry))'))

let pass = 0
for (const row of results) {
  if (row.pass) pass += 1
  else console.log('FAIL ' + row.label + (row.detail ? ' :: ' + row.detail : ''))
}
console.log(pass + '/' + results.length + ' passed')
if (pass !== results.length) process.exitCode = 1