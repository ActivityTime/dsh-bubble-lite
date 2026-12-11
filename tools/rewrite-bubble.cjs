const fs = require('fs')
const p = 'G:/Users/ACTIM/Downloads/工作目录/【DSH-Tavern】结构分析/dsh-bubble-lite/lib/client.js'
let s = fs.readFileSync(p, 'utf8')

const start = s.indexOf('    function buildBubble(payload, sessionId) {')
const end = s.indexOf('    // 只在「正文段落」里就地替换台词行')
if (start < 0 || end < 0) throw new Error('buildBubble block not found')

const body = `    function inkOn(color) {
      const hex = String(color || '').replace('#', '')
      if (hex.length !== 6) return '#fff'
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255
      return l > 0.62 ? '#2b2b2b' : '#fff'
    }

    // 结构照抄原生气泡（BubbleRow）：.fork-bubble > .fork-bubble-portrait > .fork-bubble-avatar(+ph)
    //                                     + .fork-bubble-body > .fork-bubble-head > .fork-bubble-name(.ch/.cs)
    // 只在原生没有的位置补三样：动作行、译文折叠、朗读键。样式一律走原生类名 + 变量，不覆盖字体与墨色。
    function buildBubble(payload, sessionId) {
      const live = effectiveConfig(sessionId)
      const color = colorFor(payload.name)
      const initial = (Array.from(payload.name)[0] || '?').toUpperCase()

      const wrap = document.createElement('div')
      wrap.className = 'fork-bubbles bl-bubbles'
      const row = document.createElement('div')
      row.className = 'fork-bubble bl-bubble'
      row.style.setProperty('--bubble-color', color)
      row.style.setProperty('--bubble-name-ink', color)
      row.style.setProperty('--mood-color', color)

      const portrait = document.createElement('div')
      portrait.className = 'fork-bubble-portrait'

      const figure = figureRowOf(payload.name)
      const hash = figure && figure.avatar
      let avatar
      if (hash && figure.packId) {
        avatar = document.createElement('span')
        avatar.className = 'fork-bubble-avatar'
        const img = document.createElement('img')
        img.src = thumbnailUrl(figure.packId, hash, 512)
        img.alt = ''
        img.draggable = false
        avatar.appendChild(img)
      } else {
        avatar = document.createElement('span')
        avatar.className = 'fork-bubble-avatar fork-bubble-avatar-ph'
        avatar.setAttribute('aria-hidden', 'true')
        avatar.style.background = color
        avatar.style.color = inkOn(color)
        avatar.textContent = initial
      }
      const size = live.appearance && live.appearance.avatarSize
      if (size && size !== '4.2em') {
        avatar.style.width = 'calc(' + size + ' / 1.3)'
        avatar.style.height = 'calc(' + size + ' / 1.3)'
        avatar.style.fontSize = 'calc(' + size + ' / 3.2)'
      }
      const radius = live.appearance && live.appearance.radius
      if (radius) avatar.style.borderRadius = radius
      portrait.appendChild(avatar)

      const body = document.createElement('div')
      body.className = 'fork-bubble-body'

      const head = document.createElement('div')
      head.className = 'fork-bubble-head'
      const nameEl = document.createElement('span')
      nameEl.className = 'fork-bubble-name'
      Array.from(payload.name).forEach((ch, index) => {
        const span = document.createElement('span')
        if (index === 0) span.className = 'fork-bubble-ch'
        else if (index === 2) span.className = 'fork-bubble-cs'
        span.textContent = ch
        nameEl.appendChild(span)
      })
      head.appendChild(nameEl)

      const action = document.createElement('div')
      action.className = 'bl-action'
      const actionText = document.createElement('span')
      actionText.className = 'bl-raw'
      actionText.textContent = payload.action
      action.appendChild(actionText)

      const text = document.createElement('div')
      text.className = 'fork-bubble-text'
      const line = document.createElement('span')
      line.className = 'fork-bubble-line'
      line.textContent = '「' + payload.text + '」'
      text.appendChild(line)

      if (live.speech && live.speech.enabled !== false && payload.translation) {
        const voice = document.createElement('button')
        voice.type = 'button'
        voice.className = 'bl-voice'
        voice.title = '朗读这一句'
        voice.setAttribute('aria-label', '朗读这一句')
        voice.textContent = '▶'
        voice.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          try {
            const ui = ctxRef && typeof ctxRef.get === 'function' ? ctxRef.get('tavernUi') : null
            if (!ui) return
            if (voice.classList.contains('is-busy') && typeof ui.stopSpeech === 'function') {
              ui.stopSpeech()
              voice.classList.remove('is-busy')
              return
            }
            voice.classList.add('is-busy')
            Promise.resolve(ui.speak({ gameId: sessionId, speaker: payload.name, text: payload.translation }))
              .then(() => voice.classList.remove('is-busy'))
              .catch(() => voice.classList.remove('is-busy'))
          } catch {}
        })
        text.appendChild(voice)
      }

      body.appendChild(head)
      body.appendChild(action)
      body.appendChild(text)

      if (payload.translation && !(live.display && live.display.translation === false)) {
        const tr = document.createElement('details')
        tr.className = 'bl-translation'
        const trSum = document.createElement('summary')
        trSum.className = 'bl-translation-toggle'
        trSum.textContent = '译'
        const trText = document.createElement('span')
        trText.className = 'bl-raw bl-translation-text'
        trText.textContent = payload.translation
        tr.appendChild(trSum)
        tr.appendChild(trText)
        body.appendChild(tr)
      }

      row.appendChild(portrait)
      row.appendChild(body)
      wrap.appendChild(row)
      return wrap
    }

`

s = s.slice(0, start) + body + s.slice(end)
fs.writeFileSync(p, s, 'utf8')
console.log('buildBubble rewritten')