// 角色颜色：取色优先级与四个基准参数。
// 规则：颜色表里手填的色号优先级最高（否则那一栏永远改不动）；
// 没填到的角色才依次吃素材 autoColor、绑定色，最后用 ink 的按名字哈希稳定色。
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

const names = between('function nameKey(value) {', 'const figureRows = []')
const hash = between('function hashName(name) {', '// 四个参数的范围')
const colors = between('function colorParams() {', '// 照抄内置 figureInitial')

const api = new Function('config', [
  names, hash, colors,
  'return { colorParams, speakerColor, colorFromTable, resolveColor, colorFor }',
].join('\n'))

function make(config) {
  return api(JSON.parse(JSON.stringify(config)))
}

// ── 默认参数与 ink 一致 ─────────────────────────────────────────────────────
{
  const m = make({})
  const p = m.colorParams()
  ok('无配置时四个参数与 ink 同默认',
    p.hue === 0 && p.sat === 58 && p.light === 45 && p.spread === 9,
    JSON.stringify(p))
  ok('默认色是 hsl 形式', /^hsl\(/.test(m.speakerColor('露娜')), m.speakerColor('露娜'))
  ok('同名同色（跨调用稳定）', m.speakerColor('露娜') === m.speakerColor('露娜'))
  ok('不同名字不同色', m.speakerColor('露娜') !== m.speakerColor('阿诚'))
}

// ── 参数会真的改变结果，且越界被夹住 ───────────────────────────────────────
{
  const m = make({ appearance: { colorHue: 180 } })
  ok('改基准色相会改色', m.speakerColor('露娜') !== make({}).speakerColor('露娜'))
  const clamp = make({ appearance: { colorHue: 999, colorSat: 5, colorLight: 99, colorSpread: 99 } }).colorParams()
  ok('色相夹在 0–359', clamp.hue === 359, String(clamp.hue))
  ok('饱和度夹在 20–90', clamp.sat === 20, String(clamp.sat))
  ok('亮度夹在 25–65', clamp.light === 65, String(clamp.light))
  ok('抖动夹在 0–20', clamp.spread === 20, String(clamp.spread))
  const bad = make({ appearance: { colorSat: 'abc' } }).colorParams()
  ok('非数字回落默认', bad.sat === 58, String(bad.sat))
  const zero = make({ appearance: { colorSpread: 0 } }).colorParams()
  ok('抖动可以是 0', zero.spread === 0, String(zero.spread))
}

// ── 颜色表 ─────────────────────────────────────────────────────────────────
{
  const m = make({ colors: [{ name: '露娜', color: '#8f3639' }, { name: '大肥鱼', color: '#8d9bcc' }] })
  ok('颜色表精确命中', m.colorFromTable('露娜') === '#8f3639')
  const latin = make({ colors: [{ name: 'luna', color: '#abcdef' }] })
  ok('颜色表按素材库归一对齐（全角大写也命中）', latin.colorFromTable('ＬＵＮＡ') === '#abcdef', latin.colorFromTable('ＬＵＮＡ'))
  ok('颜色表未命中返回空', m.colorFromTable('路人甲') === '')
  const loose = make({ colors: [{ name: '露娜·阿尔缇娜', color: '#123456' }] })
  ok('颜色表宽松匹配（长名包含）', loose.colorFromTable('露娜') === '#123456', loose.colorFromTable('露娜'))
  const empty = make({ colors: [{ name: '', color: '#000000' }, { name: '阿诚' }] })
  ok('空名字不参与匹配', empty.colorFromTable('') === '' && empty.colorFromTable('阿诚') === '')
}

// ── 优先级：默认「素材后」＝素材 > 绑定 > 颜色表 > 哈希 ─────────────────────
{
  const m = make({ colors: [{ name: '露娜', color: '#111111' }] })
  ok('默认素材优先：素材色压过颜色表与绑定色',
    m.resolveColor('露娜', { color: '#222222' }, { color: '#333333' }) === '#333333')
  ok('素材没颜色时用绑定色',
    m.resolveColor('露娜', { color: '#222222' }, { color: '' }) === '#222222')
  ok('素材绑定都没颜色时用颜色表',
    m.resolveColor('露娜', null, null) === '#111111')
  ok('没命中颜色表时用绑定颜色',
    m.resolveColor('路人乙', { color: '#222222' }, { color: '' }) === '#222222')
  ok('没命中颜色表时用素材色',
    m.resolveColor('路人丙', null, { color: '#333333' }) === '#333333')
  ok('三样都没有时回落哈希色',
    m.resolveColor('路人甲', null, null) === m.speakerColor('路人甲'))
  ok('面板用的 colorFor 不带素材上下文', m.colorFor('露娜', null) === '#111111')
}

// ── 「在素材前生效」＝颜色表压过素材与绑定 ─────────────────────────────────
{
  const m = make({ appearance: { colorOrder: 'before' }, colors: [{ name: '露娜', color: '#111111' }] })
  ok('素材前生效：颜色表压过素材色与绑定色',
    m.resolveColor('露娜', { color: '#222222' }, { color: '#333333' }) === '#111111')
  ok('素材前生效但没命中 → 仍然素材优先',
    m.resolveColor('路人丙', { color: '#222222' }, { color: '#333333' }) === '#333333')
  ok('乱七八糟的 colorOrder 一律当 after',
    make({ appearance: { colorOrder: 'nope' }, colors: [{ name: '露娜', color: '#111111' }] })
      .resolveColor('露娜', null, { color: '#333333' }) === '#333333')
}

// ── 颜色表三级：会话 > 卡片 > 全局，就近的层赢 ─────────────────────────────
{
  const levels = {
    global: [{ name: '露娜', color: '#cccccc' }, { name: '阿诚', color: '#cccccc' }],
    cards: { cardA: [{ name: '露娜', color: '#bbbbbb' }] },
    sessions: { gameA: [{ name: '露娜', color: '#aaaaaa' }] },
  }
  const m = make({ colors: levels })
  ok('会话层压过卡片层与全局层', m.colorFromTable('露娜', 'gameA', 'cardA') === '#aaaaaa', m.colorFromTable('露娜', 'gameA', 'cardA'))
  ok('没有会话行时卡片层生效', m.colorFromTable('露娜', 'gameB', 'cardA') === '#bbbbbb')
  ok('会话卡片都没有时全局层生效', m.colorFromTable('露娜', 'gameB', 'cardB') === '#cccccc')
  ok('全局层对任意会话都可用', m.colorFromTable('阿诚', 'gameZ', 'cardZ') === '#cccccc')
  ok('三层都没有返回空', m.colorFromTable('陌生人', 'gameA', 'cardA') === '')
  // 叠加而不是替换：全局写 A、卡里写 D、本局写 E，进这局 ABCDE 全都能查到。
  {
    const layered = make({
      colors: {
        global: [{ name: 'A', color: '#111111' }, { name: 'B', color: '#111111' }],
        cards: { cardA: [{ name: 'D', color: '#222222' }] },
        sessions: { gameA: [{ name: 'E', color: '#333333' }] },
      },
    })
    const hit = (name) => layered.colorFromTable(name, 'gameA', 'cardA')
    ok('三层叠加：全局的行也生效', hit('A') === '#111111' && hit('B') === '#111111', hit('A') + '/' + hit('B'))
    ok('三层叠加：卡片的行也生效', hit('D') === '#222222', hit('D'))
    ok('三层叠加：会话的行也生效', hit('E') === '#333333', hit('E'))
  }

  const legacy = make({ colors: [{ name: '露娜', color: '#111111' }] })
  ok('旧版扁平数组当全局层，不丢配置', legacy.colorFromTable('露娜', 'gameA', 'cardA') === '#111111')
  ok('读盘时按三级结构归一（normalizeColors 存在且被 mergeConfig 调用）',
    src.includes('function normalizeColors(raw)') && src.includes('colors: normalizeColors(next.colors)'))
}

// 颜色表以前是数组，签名里用 Array.isArray 判断；改成三级对象后那行恒为 []，
// 改颜色表签名字符串不变，气泡一次都不重画（用户实测：改色号页面没反应）。
ok('渲染签名带上三级颜色表（否则改了不重画）',
  src.includes('c.colors || null') && !src.includes('Array.isArray(c.colors) ? c.colors : []'))

// ── 面板与气泡用的是同一条链 ───────────────────────────────────────────────
ok('buildBubble 把 figure 与会话一起传进取色', src.includes('resolveColor(payload.name, bound, figure, sessionId)'))
ok('面板预览用 colorFor（无素材上下文）', src.includes('colorFor(SAMPLE.name, characters[0] || null)'))
ok('颜色表按名字而非整份配置匹配', src.includes('function colorFromTable(name, sessionId, cardId)'))

let pass = 0
for (const row of results) {
  if (row.pass) pass += 1
  else console.log('FAIL  ' + row.label + (row.detail ? '  ::  ' + row.detail : ''))
}
console.log(pass + '/' + results.length + ' passed')
if (pass !== results.length) process.exitCode = 1