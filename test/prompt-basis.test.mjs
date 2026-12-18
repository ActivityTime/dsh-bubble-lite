// 默认提示词唯一性 + 内容锁。
// 规则：默认提示词在整个插件里只允许存在一份，就是 lib/format-prompt.md 这个文件。
//   - lib/index.js 里不得再出现提示词正文（不得有字面量），只负责读文件；
//   - lib/client.js 只做展示，同样不得自带副本（历史上抄过一份，从未被引用，纯属隐患）。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..')

const results = []
const ok = (label, pass, detail = '') => results.push({ label, pass, detail })

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n')
}

// 默认提示词 = 文件内容本身，不在源码里抽取。
function readDefault() {
  const raw = read('lib/format-prompt.md')
  return raw.trim()
}

const host = read('lib/index.js')
const client = read('lib/client.js')

// ── 唯一性 ────────────────────────────────────────────────────────────────
ok('默认提示词文件存在且非空', fs.existsSync(path.join(ROOT, 'lib/format-prompt.md')))

const hostPrompt = readDefault()
ok('默认提示词文件有内容', hostPrompt.length > 0, hostPrompt.length + ' 字')

const clientDefs = (client.match(/const FORMAT_PROMPT\s*=/g) || []).length
ok('客户端不再自带默认提示词副本', clientDefs === 0, '出现 ' + clientDefs + ' 处')

const clientDialogue = (client.match(/<dialogue_bubble>/g) || []).length
ok('客户端里没有任何 dialogue_bubble 文本块', clientDialogue === 0, '出现 ' + clientDialogue + ' 处')

const hostDefs = (host.match(/const FORMAT_PROMPT\s*=/g) || []).length
ok('宿主侧不再有提示词常量', hostDefs === 0, '出现 ' + hostDefs + ' 处')

const hostDialogue = (host.match(/<dialogue_bubble>/g) || []).length
ok('宿主侧不含提示词正文', hostDialogue === 0, '出现 ' + hostDialogue + ' 处')

ok('宿主侧从 lib/format-prompt.md 读取', host.includes("'./format-prompt.md'"))

// 运行期判变：不能只在启动时读一次
ok('宿主侧按文件 mtime 判断变更', host.includes('statSync') && host.includes('mtimeMs'))
ok('宿主侧每次解析都现取默认值', /defaultPrompt\(\)/.test(host) && !/text: FORMAT_PROMPT/.test(host))

// 提示词只教新格式〔〕，不许再出现旧【】
ok('提示词用〔〕且不含【】', /〔/.test(hostPrompt) && !/【/.test(hostPrompt))

// ── 内容锁：四段格式 ──────────────────────────────────────────────────────
const P = hostPrompt || ''
ok('外层是 dialogue_bubble 标签', P.trimStart().startsWith('<dialogue_bubble>') && P.trimEnd().endsWith('</dialogue_bubble>'))

const row = '〔角色名〕（简短动作神态）〈日文假名配音〉「中文显示台词」'
ok('四段模板一字不差', P.includes(row), row)

const numbered = P.split('\n').filter((line) => /^\d+\. /.test(line))
ok('规则 6 条', numbered.length === 6, '实际 ' + numbered.length + ' 条')
ok('声明是硬性格式且优先于前文排版', /硬性格式，优先于前文\/开场白的排版风格/.test(P))
ok('覆盖所有角色发言（含独白、广播、通讯）', /含内心独白、广播、通讯/.test(P) && /否则前端引擎无法渲染/.test(P))
ok('要求全角符号且禁止裸「」', /符号必须严格使用全角/.test(P) && /禁止裸「」/.test(P))
ok('每行一句、同角色连说多句换行拆分', /每行只写一句台词/.test(P) && /同一角色连说多句请换行拆分/.test(P))
ok('配音只写日文供 TTS，以平假名为主并禁用简体中文', /只写日文供 TTS 朗读/.test(P) && /平假名为主/.test(P) && /禁用简体中文/.test(P))
ok('台词写中文、专有名词可用英文', /屏幕显示的中文台词/.test(P) && /专有名词可用英文/.test(P))
ok('内心独白注明心想/暗想并用斜体', /内心独白同样使用此格式/.test(P) && /心想\/暗想/.test(P) && /\*斜体\*/.test(P) && !/_斜体_/.test(P))
ok('要求不破坏选项栏/状态栏', /勿破坏选项栏\/状态栏/.test(P))
ok('含正反示例标记', P.includes('❌') && P.includes('✅'), '')

// ── 示例三行 ──────────────────────────────────────────────────────────────
const examples = P.split('\n')
  .map((line) => line.trim())
  .filter((line) => /^〔.+〕（.+）〈.+〉「.+」$/.test(line) && !/^〔(名字|角色名)〕/.test(line))
ok('示例有 3 行完整气泡', examples.length === 3, '实际 ' + examples.length + ' 行')
ok('示例含旁白混排', /雨声没有停/.test(P))
ok('示例含凯尔的两句', (P.match(/〔凯尔〕/g) || []).length === 2)

// 示例本身必须自洽：每行的名字括号闭合、四段齐全
let badExample = ''
for (const line of examples) {
  if (!/^〔[^〕]+〕（[^）]+）〈[^〉]+〉「[^」]+」$/.test(line.trim())) { badExample = line; break }
}
ok('示例每行括号都闭合', badExample === '', badExample)

const passed = results.filter((r) => r.pass).length
for (const r of results) console.log((r.pass ? 'PASS' : 'FAIL') + '  ' + r.label + (r.detail ? '  ::  ' + r.detail : ''))
console.log('\n' + passed + '/' + results.length + ' passed')
process.exit(passed === results.length ? 0 : 1)
