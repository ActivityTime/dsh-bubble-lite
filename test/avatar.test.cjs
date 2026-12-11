// 头像艺术字回归：字效 × 底板两个维度的契约
//   · 档位清单、旧值别名、两侧默认值必须一致
//   · 每个字效都要有「底板规则 + ::before 画字规则」，漏一条就是选了没反应
//   · 每个底板纹理都要有 ::after 规则
//   · 禁用 background-clip:text：本渲染层画不出色，字会变镂空（老 ink 档的坑）
const fs = require('fs')
const path = require('path')

const DIR = path.join(__dirname, '..')
const CLIENT = fs.readFileSync(path.join(DIR, 'lib', 'client.js'), 'utf8')
const HOST = fs.readFileSync(path.join(DIR, 'lib', 'index.js'), 'utf8')

const results = []
const ok = (label, pass, detail) => results.push({ label, pass, detail })

// 断言只针对规则本身：注释里会提到被封禁的画法，不能算命中
const CODE = CLIENT.replace(/\/\*[\s\S]*?\*\//g, '')

// 从源码抽档位清单，避免测试里再硬编码一份
const listOf = (name) => {
  const m = CLIENT.match(new RegExp('const ' + name + ' = \\[([^\\]]*)\\]'))
  return m ? m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean) : []
}
const STYLES = listOf('AVATAR_STYLES')
const BGS = listOf('AVATAR_BGS')

ok('字效 12 档且首档 solid', STYLES.length === 12 && STYLES[0] === 'solid', STYLES.join(','))
// inkline 是后加的独立档（细线空心），排在 solid 之后；原有三档 solid/seal/ink 必须都还在
ok('原有三档 solid/seal/ink 齐全', ['solid', 'seal', 'ink'].every((s) => STYLES.includes(s)), '')
ok('inkline 是独立档（不并入 ink）', STYLES.includes('inkline'), '')
ok('seal 恢复为独立档（不再被别名吃掉）', STYLES.indexOf('seal') > 0 && !/seal:\s*'/.test(CLIENT), '')
ok('底板 5 档且首档 soft', BGS.length === 5 && BGS[0] === 'soft', BGS.join(','))

const has = (selector) => CLIENT.indexOf(selector) >= 0
ok('共用骨架：非 solid 底板基规则', has('body[data-bl-avatar]:not([data-bl-avatar="solid"]) .bl-avatar{'), '')
ok('共用骨架：::before 取 data-initial 画字', /content:attr\(data-initial\)/.test(CLIENT), '')
ok('共用骨架：::after 纹理层', has('body[data-bl-avatar]:not([data-bl-avatar="solid"]) .bl-avatar::after{'), '')

for (const style of STYLES.filter((s) => s !== 'solid')) {
  ok('字效 ' + style + ' 有底板与画字两条规则',
    has('body[data-bl-avatar="' + style + '"] .bl-avatar{') &&
    has('body[data-bl-avatar="' + style + '"] .bl-avatar::before{'), '')
}

for (const bg of BGS) {
  const sel = bg === 'soft'
    ? 'body[data-bl-avatar]:not([data-bl-avatar-bg]) .bl-avatar::after{'
    : 'body[data-bl-avatar-bg="' + bg + '"] .bl-avatar::after{'
  ok('底板 ' + bg + ' 有纹理规则', has(sel), '')
}

// 2026-12-11 最终定案：直接照抄参考插件 dsh-bubble-quote-ink 的 avatarCss().avatarGlyph。
// 关键翻案——ink 原版确实是 background-clip:text 的渐变填实，之前「原版是空心细线」的判断是错的。
// 它看着细而淡的真正原因是：颜色 linear-gradient(170deg, 角色色40%+CanvasText → 角色色)，
// 上半段深墨、下半段等于角色色本身，而底板是同色淡径向渐变，于是字形下半截融进底色只剩上半截。
// 因此除 inkline 外仍禁用 clip:text（其它档没有同色底，clip 会糊成色块）。
ok('background-clip:text 只允许出现在 inkline（其余档位仍禁用）', (() => {
  const seg = CLIENT.slice(
    CLIENT.indexOf('body[data-bl-avatar="inkline"] .bl-avatar::before{'),
    CLIENT.indexOf('pointer-events:none}', CLIENT.indexOf('body[data-bl-avatar="inkline"] .bl-avatar::before{'))
  )
  const all = (CODE.match(/background-clip:\s*text/g) || []).length
  const inInkline = (seg.match(/background-clip:\s*text/g) || []).length
  return all > 0 && all === inInkline
})(), '')
ok('inkline 定案：照抄 ink 原版渐变填色（700 / 1.09em / 170deg 角色色40%+CanvasText → 角色色）',
  /body\[data-bl-avatar="inkline"\] \.bl-avatar::before\{[\s\S]*?font:700 1\.09em\/1[\s\S]*?background:linear-gradient\(170deg,\s*color-mix\(in srgb,var\(--bubble-color,CanvasText\) 40%,CanvasText\) 0%,\s*var\(--bubble-color,CanvasText\) 100%\)!important[\s\S]*?background-clip:text!important[\s\S]*?-webkit-text-stroke:0!important[\s\S]*?text-shadow:0 1px 0 color-mix\(in srgb,var\(--bubble-color,Canvas\) 28%,Canvas\)/.test(CLIENT), '')
ok('inkline 底板还原原版：内环 1.5px/62% + 内阴影 55% + 落地 0 1px 3px/.15',
  /body\[data-bl-avatar="inkline"\] \.bl-avatar\{[\s\S]*?inset 0 0 0 1\.5px color-mix\(in srgb,var\(--bubble-color\) 62%,transparent\)[\s\S]*?inset 0 -8px 16px -10px color-mix\(in srgb,var\(--bubble-color\) 55%,transparent\)[\s\S]*?0 1px 3px rgb\(0 0 0 \/ \.15\)/.test(CLIENT), '')
ok('不再需要旧值别名（solid/seal/ink 都是真档）', /const AVATAR_ALIAS = \{\}/.test(CLIENT), '')
ok('客户端默认 avatarBg=soft', /avatarBg:\s*'soft'/.test(CLIENT), '')
ok('宿主默认 avatarBg=soft（两侧对齐）', /avatarBg:\s*'soft'/.test(HOST), '')
ok('React 占位头像带 data-initial', /'data-initial':\s*initial/.test(CLIENT), '')
ok('面板有「字效」「底板」两个下拉（同在「头像样式」分区）',
  /'头像样式'/.test(CLIENT) && /h\('span', null, '字效'\)/.test(CLIENT) && /h\('span', null, '底板'\)/.test(CLIENT), '')
ok('选 solid 时底板下拉禁用（底板对实心档不生效）',
  /disabled:\s*\(\(base\.appearance && base\.appearance\.avatarStyle\) \|\| 'solid'\) === 'solid'/.test(CLIENT), '')

// 截断感/阴影不协调的根因，锁死（气泡 DOM 全是我们自己搭的，按自己的规则来）：
//   1) 头像盒一律不裁切（overflow:visible）—— 裁切会削平右下角探出的朗读键和各档投影；
//      真实头像的圆角改由 <img> 自己继承 border-radius 负责（图片必须带 border-radius:inherit）
//   2) 纹理层 ::after 要继承圆角，否则星云/镭射会在圆角外露出直角
//   3) 各档自写外投影会让深浅忽轻忽重 → 外投影统一走 --bl-av-shadow（原有三档除外）
ok('头像盒不裁切（overflow:visible）', /position:relative;overflow:visible;isolation:isolate/.test(CLIENT), '')
ok('真实头像的圆角交给 img 自己（border-radius:inherit）',
  /\.fork-bubble-avatar>img\{border-radius:inherit\}/.test(CLIENT), '')
// 播放键不挪位置：宿主节点改成头像盒（挂 portrait 下会被削在头像底边，实测圆盘下半切平），
// 内置几何全绑在 portrait>button 上，所以要自己写一份等价几何（命中区/圆盘/偏移）。
ok('朗读键挂在头像盒内部（DOM）', /avatar\.appendChild\(voice\)/.test(CLIENT), '')
ok('朗读键几何自写（命中区 + 圆盘变量）',
  /\.fork-voice-button\{\s*\n?\s*--voice-disc:22px;--voice-hit:30px/.test(CLIENT), '')
ok('朗读键仍在角外原位（偏移跟命中区尺寸自适应）',
  /right:calc\(-3px - \(var\(--voice-hit\) - var\(--voice-disc\)\) \/ 2\)/.test(CLIENT), '')
ok('朗读键圆盘是磨砂玻璃（半透明渐变 + 背景模糊 + 不做整圈描边）',
  /\.fork-voice-button::before\{[^}]*border:0;border-radius:50%[^}]*linear-gradient\(168deg[^}]*backdrop-filter:blur\(9px\) saturate\(1\.55\)[^}]*inset 0 1px 0[^}]*inset 0 -1px 0/.test(CLIENT)
  && !/fork-voice-button::before\{[^}]*border:[1-9]/.test(CLIENT)
  && !/fork-voice-button::before\{[^}]*radial-gradient/.test(CLIENT), '')
ok('朗读键图标用深墨色（浅玻璃上的暗字）',
  /\.fork-voice-button\{[\s\S]*?color:color-mix\(in srgb,var\(--voice-chip-ink,CanvasText\) 88%/.test(CLIENT), '')
ok('气泡行关掉宿主的 content-visibility 隐式 paint 包含（否则头像投影与探出的按钮被行盒子削平）',
  /\.fork-bubbles>\.bl-bubble/.test(CLIENT)
  && /content-visibility:visible!important/.test(CLIENT)
  && /contain:none!important/.test(CLIENT)
  && !/\.bl-bubble\{padding:0 12px 12px 0\}/.test(CLIENT), '')
ok('朗读键盘面已做厚（96%→84%，不再靠低 alpha 换玻璃感）',
  /linear-gradient\(168deg,\s*\n?\s*color-mix\(in srgb,var\(--bl-glass\) 96%,transparent\) 0%/.test(CLIENT)
  && /color-mix\(in srgb,var\(--bl-glass\) 84%,transparent\) 100%/.test(CLIENT), '')
ok('朗读键落影三层且够重（0 1px 2px / 0 3px 8px / 0 6px 14px）',
  /0 1px 2px rgb\(0 0 0 \/ \.2\),\s*\n?\s*0 3px 8px -1px rgb\(0 0 0 \/ \.3\),\s*\n?\s*0 6px 14px -4px rgb\(0 0 0 \/ \.24\)/.test(CLIENT), '')
ok('纹理层继承圆角', /\.bl-avatar::after\{\s*\n?\s*content:"";[^}]*border-radius:inherit/.test(CLIENT), '')
ok('共用一层外投影变量 --bl-av-shadow',
  /--bl-av-shadow:/.test(CLIENT)
  && (CLIENT.match(/--bl-av-shadow:/g) || []).length === 1, '')
// seal / ink / inkline 沿用部署版与 ink 系的外投影（自带，不走统一变量），不纳入这条约束
const OWN_SHADOW = ['solid', 'seal', 'ink', 'inkline']
for (const style of STYLES.filter((s) => !OWN_SHADOW.includes(s))) {
  const m = CLIENT.match(new RegExp('body\\[data-bl-avatar="' + style + '"\\] \\.bl-avatar\\{([\\s\\S]*?)\\}'))
  ok('字效 ' + style + ' 的外投影走共用变量',
    !!m && /var\(--bl-av-shadow\)/.test(m[1]) && !/^[^;]*\b0 \d+px \d+px[^;]*rgb\(0 0 0 \/ \.(?:2|3|4)/.test(m[1]), '')
}

const passed = results.filter((r) => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log('\n' + passed + '/' + results.length + ' passed')
process.exit(passed === results.length ? 0 : 1)
