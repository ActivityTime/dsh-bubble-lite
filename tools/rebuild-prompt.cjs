const fs = require('fs')
const prompt = fs.readFileSync('G:/Users/ACTIM/Downloads/工作目录/DSH-Tavern-角色卡世界书工作空间/素材库/eroTW_5M/气泡提示词语.txt', 'utf8').replace(/\r/g, '').trim()
const BT = String.fromCharCode(96)
const body = prompt.split(BT).join('\\' + BT).split('${').join('\\${')

const p = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/index.js'
let s = fs.readFileSync(p, 'utf8')
const endTag = '</dialogue_bubble>' + BT
const end = s.indexOf(endTag)
const start = s.lastIndexOf('export ', end)
if (start < 0 || end < 0) throw new Error('markers missing')
s = s.slice(0, start) + 'export const FORMAT_PROMPT = ' + BT + body + BT + s.slice(end + endTag.length)
fs.writeFileSync(p, s, 'utf8')
console.log('index.js prompt rebuilt')