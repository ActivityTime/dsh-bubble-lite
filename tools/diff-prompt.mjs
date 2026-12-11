// 比对「运行时真正的默认提示词」与「用户维护的基准文件」。
// 源码里 ``` 是转义的 \`\`\`，直接比源码会误判，所以这里把模板字面量真正求值后再比。
import fs from 'node:fs'

const basisPath = process.argv[2]
const sourcePath = process.argv[3]

const basisRaw = fs.readFileSync(basisPath, 'utf8').replace(/\r\n/g, '\n')
const basis = basisRaw.slice(0, basisRaw.indexOf('</dialogue_bubble>') + '</dialogue_bubble>'.length)

const src = fs.readFileSync(sourcePath, 'utf8').replace(/\r\n/g, '\n')
const BT = String.fromCharCode(96)
const START = 'FORMAT_PROMPT = ' + BT
const s = src.indexOf(START) + START.length
const e = src.indexOf(BT + '\n\nfunction plain')
if (s < START.length || e < 0) {
  console.error('没找到 FORMAT_PROMPT 字面量')
  process.exit(2)
}
const body = src.slice(s, e)
const runtime = new Function('return ' + BT + body + BT)()   // 真正求值，转义还原

const norm = (t) => t.replace(/\r\n/g, '\n').trim()
const a = norm(basis)
const b = norm(runtime)

console.log('基准（你的文件）长度:', a.length)
console.log('运行时实际注入长度:', b.length)
console.log('逐字一致:', a === b)

if (a !== b) {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) {
      console.log('\n首个差异 @', i)
      console.log('基准  …', JSON.stringify(a.slice(Math.max(0, i - 50), i + 50)))
      console.log('运行时…', JSON.stringify(b.slice(Math.max(0, i - 50), i + 50)))
      break
    }
  }
  if (a.length !== b.length) {
    const longer = a.length > b.length ? a : b
    console.log((a.length > b.length ? '基准多出' : '运行时多出'), JSON.stringify(longer.slice(n)))
  }
  process.exit(1)
}
