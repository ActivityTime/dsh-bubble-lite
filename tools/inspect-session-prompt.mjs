// 从会话存档里确认「气泡格式提示词」到底有没有进模型上下文、进了几次、内容是什么。
// 存档是 zstd 压缩的 jsonl（每行一条记录），这里只做只读统计，不改任何数据。
import fs from 'node:fs'
import zlib from 'node:zlib'

const file = process.argv[2]
const raw = fs.readFileSync(file)
const text = zlib.zstdDecompressSync(raw).toString('utf8')

const lines = text.split('\n').filter(Boolean)
console.log('记录条数:', lines.length)
console.log('解压后字符数:', text.length)

const count = (s) => text.split(s).length - 1
for (const kw of ['<dialogue_bubble>', '气泡台词格式', '【名字】', '片假名', '$bubble[', '〔']) {
  console.log('出现次数', kw, '=', count(kw))
}

// 找出所有含 dialogue_bubble 的记录，打印它所在的角色与长度
let idx = 0
for (const line of lines) {
  idx += 1
  if (!line.includes('<dialogue_bubble>')) continue
  let rec
  try { rec = JSON.parse(line) } catch { console.log('  第', idx, '行不是 JSON'); continue }
  const role = rec.role || (rec.message && rec.message.role) || rec.type || '?'
  const body = JSON.stringify(rec)
  const at = body.indexOf('<dialogue_bubble>')
  console.log('\n--- 第', idx, '行  role=', role, ' 长度=', body.length, '---')
  console.log(body.slice(Math.max(0, at - 160), at + 620))
}
