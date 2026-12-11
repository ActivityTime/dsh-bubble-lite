const fs = require('fs')
const p = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js'
let s = fs.readFileSync(p, 'utf8')

const start = s.indexOf('.bl-bubbles{')
const endMark = '.bl-voice.is-busy{opacity:1}'
const end = s.indexOf(endMark)
if (start < 0 || end < 0) throw new Error('css block not found')

const css = `.bl-host{margin:.5em 0}
.bl-host:first-child{margin-top:0}
.bl-bubbles{display:flex;flex-direction:column;gap:.55em;margin:0}
.bl-avatar-ph{display:flex;align-items:center;justify-content:center;
  font:600 1em/1 var(--fork-font-reading,"Noto Serif SC","Source Han Serif SC",serif);text-shadow:0 1px 0 rgb(0 0 0 / .14)}
.bl-raw{white-space:pre-wrap}
.bl-action{margin:.06em 0 .28em;color:var(--fork-ink-3,#8a8a8a);
  font:italic .86em/1.5 var(--fork-font-reading,"Noto Serif SC","Source Han Serif SC",serif);letter-spacing:.02em;overflow-wrap:anywhere}
.bl-action .bl-raw{white-space:normal}
.bl-voice{display:inline-flex;flex:none;align-items:center;justify-content:center;width:1.4em;height:1.4em;
  margin:0 0 0 .45em;padding:0;border:1px solid color-mix(in srgb,var(--bubble-color,#888) 30%,transparent);
  border-radius:50%;background:color-mix(in srgb,var(--bubble-color,#888) 8%,transparent);
  color:color-mix(in srgb,var(--bubble-color,#888) 72%,var(--fork-ink,#222));
  font:600 .58em/1 inherit;cursor:pointer;opacity:.32;vertical-align:text-bottom;
  transition:opacity .15s,background .15s}
.bl-bubble:hover .bl-voice,.bl-voice:focus-visible{opacity:1}
.bl-voice:hover{background:color-mix(in srgb,var(--bubble-color,#888) 18%,transparent)}
.bl-voice.is-busy{opacity:1;background:color-mix(in srgb,var(--bubble-color,#888) 26%,transparent)}
.bl-translation{display:inline-flex;align-items:baseline;gap:.35em;margin:.4em 0 0;
  color:var(--fork-ink-3,#8a8a8a);font-size:.76em;line-height:1.5;letter-spacing:.02em}
.bl-translation-toggle{flex:none;padding:.02em .5em;border:1px solid color-mix(in srgb,currentColor 26%,transparent);
  border-radius:999px;cursor:pointer;font-size:.92em;line-height:1.5;opacity:.75;user-select:none;list-style:none}
.bl-translation-toggle::-webkit-details-marker{display:none}
.bl-translation-toggle:hover{opacity:1}
.bl-translation[open]{display:block}
.bl-translation-text{display:block;margin:.25em 0 0;font-size:1.06em;opacity:.85;white-space:pre-wrap}`

s = s.slice(0, start) + css + s.slice(end + endMark.length)
fs.writeFileSync(p, s, 'utf8')
console.log('css rewritten')