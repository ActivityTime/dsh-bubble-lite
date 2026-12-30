// dsh-bubble-lite — 浏览器侧（lazy-CJS factory 格式）
//
// 独立气泡渲染：不读舞台角色表，不要求 @bubble: 的 handle/变体段/第五段语音段。
// 只认一种行格式：行首〔名字〕接正文（旧【名字】仍兼容）；其余文字按普通叙述渲染。
//
// 接入点：slots "conversation.chat.node" 的 assistant-step。
// 安全策略：
//   1. 先等原生 assistant-step 条目出现，再注册自己（拿不到原生就不注册，插件保持隐形）；
//   2. 没有本插件标记的消息，整条原样交给原生组件渲染，不接管；
//   3. 任何异常都退回原生渲染。

window.__ModuleLoader__.load({
  id: 'dsh-bubble-lite',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    let React = null
    try { React = require('react') } catch { React = null }
    if (React === null) {
      exports.apply = () => {}
      exports.inject = []
      return module.exports
    }
    const h = React.createElement

    const SLOT = 'conversation.chat.node'
    // 官方通道：浏览器侧用 tavernUi.callHost 调宿主侧的 tavern.handle('bubble-lite:config')。
    // 不自建 HTTP 路由、不读本体数据目录。
    const HOST_CHANNEL = 'bubble-lite:config'

    // tavernUi 比本插件晚就绪：一次取不到就永远读不到配置（历史里"设置不生效"的真因）。
    // 这里缓存一份，并在 apply 里轮询补取。
    let cachedUi = null
    function tavernUiRef() {
      if (cachedUi) return cachedUi
      try {
        const ui = hostCtx && typeof hostCtx.get === 'function' ? hostCtx.get('tavernUi') : null
        if (ui && typeof ui.callHost === 'function') cachedUi = ui
        return ui
      } catch { return null }
    }

    function callHostConfig(args) {
      const ui = tavernUiRef()
      if (!ui || typeof ui.callHost !== 'function') return Promise.reject(new Error('tavernUi.callHost 不可用'))
      return ui.callHost(HOST_CHANNEL, args)
    }

    // 兼容既有 fetch 形状的极小适配：{ ok, json() }。
    function configFetch(init) {
      const opts = init && typeof init === 'object' ? init : {}
      let args = { action: 'read' }
      if (opts.method === 'POST') {
        let config = null
        try { config = opts.body ? JSON.parse(opts.body) : null } catch { config = null }
        args = { action: 'write', config }
      }
      return callHostConfig(args).then(
        (payload) => ({ ok: !payload || payload.ok !== false, json: async () => payload }),
        (error) => Promise.reject(error),
      )
    }
    const STYLE_ID = 'dsh-bubble-lite-style'
    const SETTINGS_STYLE_ID = 'dsh-bubble-lite-settings-style'
    // 客户端脚本版本：插件热更新时页面可能仍在跑旧脚本（样式被旧 <style> 挡住、逻辑也没重跑），
    // 面板上直接印出来，就不用再靠「改了没反应」来反推。发版时与 package.json 一起改。
    const CLIENT_VERSION = '0.5.12'

    // ── 默认配置（与宿主侧 DEFAULT_CONFIG 对齐） ───────────────────────────────
    // 接管开关：全局恒为关闭，只在卡片 / 会话两层可开，未开就不接管。
    const DEFAULT_CONFIG = {
      format: { open: '〔', close: '〕' },
      // readText：朗读键默认读哪一句。translation＝译文〈〉（默认），text＝原文「」。
      // 单个气泡上的「原／译」按钮只改那一颗，这里给的是总默认值。
      speech: { enabled: true, mood: 'neutral', stripQuotes: true, readText: 'translation', figureVoice: true, baseFigure: null },
      display: { translation: true },
      appearance: {
        avatarStyle: 'solid',
        avatarBg: 'soft',
        avatarSize: '4.2em',
        radius: '.7em',
        // 气泡间距：相邻两个气泡之间、以及被散文隔开的两个气泡组之间统一用它。
        // 0.4.x 写死 .8em，连排多句时糊成一片，所以提成配置、默认放宽到 1.15em。
        gap: '1.15em',
        colorHue: 0,
        colorSat: 58,
        colorLight: 45,
        colorSpread: 9,
        // after＝颜色表排在素材色之后（素材优先）；before＝排在素材色之前（手填压过素材）。
        colorOrder: 'after',
        // bound＝只认精确绑定（默认）；boundAuto＝没绑时只在已绑定角色里按名字/别名双向匹配；auto＝去整个素材库匹配。
        figureMatch: 'bound',
      },
      characters: [],
      // 颜色表三级：{ global:[行], cards:{卡片→[行]}, sessions:{会话→[行]} }，
      // 同一个名字就近的层赢（会话 > 卡片 > 全局）。
      colors: { global: [], cards: {}, sessions: {} },
    }

    let config = DEFAULT_CONFIG
    let configRequested = false
    const configSubs = new Set()
    // 原文层气泡的重挂订阅：配置一变（版本号自增）就让 React 组件重建自己的 DOM。
    const renderSubs = new Set()
    function notifyRender() { for (const fn of renderSubs) { try { fn() } catch {} } }

    // 取证日志：本应出气泡却回落成原文时留一条线索（同「因由|会话」10 秒内只记一次，不刷屏）。
    // 宿主把回落结果渲染成静态 span，插件侧无法观测它，只能靠这里的线索定位是哪一道闸门关的。
    const markerSkipLoggedAt = new Map()
    function noteMarkerSkip(reason, sessionId) {
      try {
        const sid = String(sessionId || '')
        const key = reason + '|' + sid
        const now = Date.now()
        if (now - (markerSkipLoggedAt.get(key) || 0) < 10000) return
        markerSkipLoggedAt.set(key, now)
        console.info('[dsh-bubble-lite] 气泡回落原文：' + reason, { sessionId: sid, state: sid ? gameState.get(sid) : undefined })
      } catch {}
    }

    // 气泡里的即时操作（展开译文、♪ 原/译）是用户当场按的，属 UI 态，不该随重建丢掉：
    // 宿主重渲染、配置重画、marker 重新挂载都会走 buildBubble 重新搭一颗，
    // 不记下来就会出现「刚展开又自己收回去」。
    const bubbleUiState = new Map()
    const BUBBLE_UI_MAX = 800
    function bubbleUiKeyOf(sessionId, payload) {
      const p = payload || {}
      return [String(sessionId || ''), p.name || '', p.action || '', p.translation || '', p.text || ''].join('\u0001')
    }
    function readBubbleUi(key) {
      const hit = bubbleUiState.get(key)
      if (!hit) return null
      // 顺手当一次 LRU：常用的往后排，满了先丢最久没碰的。
      bubbleUiState.delete(key)
      bubbleUiState.set(key, hit)
      return hit
    }
    function writeBubbleUi(key, patch) {
      const prev = bubbleUiState.get(key) || {}
      bubbleUiState.set(key, { ...prev, ...patch })
      while (bubbleUiState.size > BUBBLE_UI_MAX) {
        const first = bubbleUiState.keys().next()
        if (first.done) break
        bubbleUiState.delete(first.value)
      }
    }

    // 气泡 DOM 是「构建时固化」的：颜色早就算进了内联样式，配置变了它不会自己回头。
    // 所以颜色相关的配置一变就抬一次版本号，decorateBubbles 见到版本不一致才重建。
    let bubbleRenderVersion = 0
    // 气泡 DOM 是构建时固化的，凡是被写进 DOM 的配置都要进签名，否则改完不生效：
    // format=解析规则、speech=朗读键、display=译文、appearance=头像尺寸/圆角、
    // colors=颜色表、characters=绑定项与头像/音色。
    const renderSignature = (cfg) => {
      const c = cfg || {}
      return JSON.stringify([
        c.format || null,
        c.speech || null,
        c.display || null,
        c.appearance || null,
        // colors 从扁平数组改成了三级对象，这里再按数组判断就会永远取到 []，
        // 结果改颜色表签名字符串不变，气泡一次都不会重画。原样带上。
        c.colors || null,
        Array.isArray(c.characters) ? c.characters : [],
      ])
    }
    let renderSig = renderSignature(DEFAULT_CONFIG)
    // 只重画、不重存：颜色一变就调用，页面里已有的气泡立刻换色。
    function repaintBubbles() {
      bubbleRenderVersion += 1
      notifyRender()
      try {
        decorateBubbles(document)
      } catch (error) {
        try { console.warn('[dsh-bubble-lite] 重画气泡失败', error) } catch {}
      }
    }

    // 颜色行清洗：只丢「名字色号都空」的废行，草稿行留着。
    function normalizeColorRows(rows) {
      return (Array.isArray(rows) ? rows : [])
        .filter((row) => row && typeof row === 'object')
        .map((row) => ({ name: String(row.name || '').trim(), color: String(row.color || '').trim() }))
        .filter((row) => row.name || row.color)
        .slice(0, 200)
    }
    // 旧数据是扁平数组，一律视为「全局」层，不丢已有配置。
    function normalizeColors(raw) {
      if (Array.isArray(raw)) return { global: normalizeColorRows(raw), cards: {}, sessions: {} }
      const obj = raw && typeof raw === 'object' ? raw : {}
      const cards = {}
      const sessions = {}
      const cardMap = obj.cards && typeof obj.cards === 'object' ? obj.cards : {}
      for (const key of Object.keys(cardMap)) {
        const rows = normalizeColorRows(cardMap[key])
        if (rows.length) cards[key] = rows
      }
      const sessionMap = obj.sessions && typeof obj.sessions === 'object' ? obj.sessions : {}
      for (const key of Object.keys(sessionMap)) {
        const rows = normalizeColorRows(sessionMap[key])
        if (rows.length) sessions[key] = rows
      }
      return { global: normalizeColorRows(obj.global), cards, sessions }
    }

    function mergeConfig(raw) {
      const base = DEFAULT_CONFIG
      const next = raw && typeof raw === 'object' ? raw : {}
      const appearance = { ...base.appearance, ...(next.appearance || {}) }
      return {
        ...base,
        ...next,
        format: { ...base.format, ...(next.format || {}) },
        speech: { ...base.speech, ...(next.speech || {}) },
        appearance,
        display: { ...base.display, ...(next.display || {}) },
        characters: Array.isArray(next.characters) ? next.characters : [],
        colors: normalizeColors(next.colors),
      }
    }

    // 开关只有一个来源：本局设置（宿主侧 tavern.gameSettings），渲染与提示词注入同一条线。
    const gameState = new Map()    // sessionId -> boolean（本局开关）
    const gameInfo = new Map()     // sessionId -> { cardId, cardDefault, source, configured }
    const gamePending = new Map()  // sessionId -> Promise
    const gameWatched = new Set()
    const gameTries = new Map()    // sessionId -> 已重试次数
    // 新会话刚建时宿主可能还答不上来；这些都是"要重试"的退避间隔（毫秒）。
    const GAME_RETRY_DELAYS = [300, 900, 2000]

    function gameEnabled(sessionId) {
      return sessionId ? gameState.get(String(sessionId)) === true : false
    }

    function gameDetail(sessionId) {
      return sessionId ? (gameInfo.get(String(sessionId)) || null) : null
    }

    function refreshGameState(sessionId, force) {
      const id = String(sessionId || '')
      if (!id) return Promise.resolve(false)
      if (!force && gameState.has(id)) return Promise.resolve(gameState.get(id))
      if (gamePending.has(id)) return gamePending.get(id)
      const task = callHostConfig({ action: 'state', gameId: id })
        .then((payload) => {
          // 宿主没答上来（新会话刚建、通道还没就绪）：绝不能把 false 写进缓存。
          // 一旦写进去，gameWatched 又只订阅一次，这个会话就会一直不接管，
          // 只能靠刷新页面救——那就是"卡片初值对新会话不生效"的真实成因。
          const ok = !!payload && payload.ok !== false
          if (!ok) {
            const tries = gameTries.get(id) || 0
            if (tries < GAME_RETRY_DELAYS.length) {
              gameTries.set(id, tries + 1)
              const delay = GAME_RETRY_DELAYS[tries]
              setTimeout(() => {
                gamePending.delete(id)
                refreshGameState(id, true)
              }, delay)
            }
            return gameState.get(id) === true
          }
          gameTries.delete(id)
          const enabled = payload.enabled === true
          const prev = gameState.get(id)
          gameState.set(id, enabled)
          gameInfo.set(id, payload)
          notifyConfig()
          notifyRender()
          // 开关拿到手就重画一次：不只是「翻转」时。
          // 状态是异步回来的，回来之前正文可能已经画好了（那时候还判不了开关），
          // 如果这里不再补一次，就只能等下一次 DOM 变动——正文早早画稳的场合就是「永远不转气泡」。
          if (prev !== enabled || prev === undefined) {
            try { decorateBubbles(document) } catch {}
            try { detectBuiltinBubbles() } catch {}
          }
          return enabled
        })
        .catch(() => gameState.get(id) === true)
        .finally(() => { gamePending.delete(id) })
      gamePending.set(id, task)
      return task
    }

    // 订阅本局开关：宿主侧 onGameSettingsChanged → publishState → 这里推送。
    function watchGameState(sessionId) {
      const id = String(sessionId || '')
      if (!id || gameWatched.has(id)) return
      gameWatched.add(id)
      try {
        const ui = tavernUiRef()
        if (ui && typeof ui.watchState === 'function') {
          ui.watchState(id, 'bubble-lite', (data) => {
            // 推送不是权威值：宿主发布快照可能滞后（上一轮发布的还是 false）。
            // 以前这里无条件 gameState.set(id, data.enabled)：一个过期的 false 会把气泡压成原文，
            // 而宿主行此刻已按 false 落成静态 span，插件侧再怎么刷新都不会让宿主行重绘，只能等
            // 刷新页面或下一次视图变化——即「改世界书后气泡消失、直到刷新才恢复」的卡死形态。
            // 现在的取舍：true 立即采信（开启永远安全）；false 只在本地还不是 true 时采信，
            // 否则不覆盖、交给下面的权威查询（action:'state'）裁决。
            const pushed = data && typeof data.enabled === 'boolean' ? data.enabled : null
            if (pushed === true) {
              const prev = gameState.get(id)
              gameState.set(id, true)
              if (prev !== true) {
                notifyConfig()
                notifyRender()
                try { decorateBubbles(document) } catch {}
              }
            } else if (pushed === false && gameState.get(id) !== true) {
              gameState.set(id, false)
              notifyConfig()
            }
            // 顺带把卡片标识 / 卡片默认值刷新一次，面板显示才不会停在旧值。
            refreshGameState(id, true).then(() => {
              try { decorateBubbles(document) } catch {}
              try { detectBuiltinBubbles() } catch {}
            })
          })
        }
      } catch {}
      refreshGameState(id, true).then(() => {
        try { decorateBubbles(document) } catch {}
        try { detectBuiltinBubbles() } catch {}
      })
    }

    function effectiveConfig(sessionId) {
      const base = config || DEFAULT_CONFIG
      return { ...base, enabled: gameEnabled(sessionId) }
    }

    function notifyConfig() { for (const fn of configSubs) { try { fn() } catch {} } }
    // 头像外观是纯 CSS 开关：把结论写到 body 上，已在页面里的气泡立刻跟着变。
    // 字效（data-bl-avatar）：solid＝内置实心色块；seal＝原来的「淡底描边」，原样保留不再改动；
    //   其余全部是新加档，全部走 ::before 画字。
    //   底板（data-bl-avatar-bg）：只在非 solid 时生效，用 ::after 铺一层半透明纹理。
    // 两个维度互不干扰：换字效不会丢纹理，换纹理不会改字。
    const AVATAR_STYLES = ['solid', 'inkline', 'seal', 'ink', 'relief', 'engrave', 'gold', 'chrome', 'neon', 'glass', 'sticker', 'outline']
    const AVATAR_BGS = ['soft', 'metal', 'nebula', 'paper', 'holo']
    // 老配置里的三个值（solid / seal / ink）现在都是真档，不再需要别名；保留这张表只为将来改档时兜底。
    const AVATAR_ALIAS = {}
    // 气泡间距：配置里可以是 '1.15em' / 1.15（当成 em）/ '18px'，超出 0.4–3em（或 6–48px）就退回默认。
    // 只在 body 上写一个 CSS 变量，.bl-bubbles 的 gap 与「散文隔开的两组之间」的 margin 都读它。
    const GAP_DEFAULT = '1.15em'
    // 当前生效的间距。除了写 body 变量，还会直接内联到每个容器上：
    // 热重载不会重载页面，旧 <style> 可能仍挂着旧规则，只靠 CSS 变量会「改了没反应」。
    let activeGap = GAP_DEFAULT
    function normalizeGap(raw) {
      let value = raw
      if (typeof value === 'number' && isFinite(value)) value = value + 'em'
      if (typeof value !== 'string') return GAP_DEFAULT
      // 允许省略前导 0（'.6em' / '.8em'）与省略单位（'1.15' 当 1.15em）：
      // 面板里那两档正是 '.6em' / '.8em'，旧正则要求首位必须是数字，把它们全判成无效值退回了默认。
      const m = /^(\d*\.?\d+)(em|rem|px)?$/.exec(value.trim())
      if (!m) return GAP_DEFAULT
      const n = parseFloat(m[1])
      const unit = m[2] || 'em'
      const lo = unit === 'px' ? 6 : 0.4
      const hi = unit === 'px' ? 48 : 3
      if (!(n >= lo && n <= hi)) return GAP_DEFAULT
      return n + unit
    }
    // 间距落地：变量 + 内联双写。
    // 注意两类容器的间距来源不同：多颗气泡的容器（整轮重的 React 路径）靠 flex gap；
    // 单颗气泡的容器（原文层每句一个）里 gap 无元素可分配，必须靠上下 padding。
    function applyGapVar(raw) {
      const gap = normalizeGap(raw)
      activeGap = gap
      const half = 'calc(' + gap + ' / 2)'
      try {
        const body = document.body
        if (body) body.style.setProperty('--bl-gap', gap)
        for (const el of document.querySelectorAll('.bl-bubbles')) {
          if (el.classList.contains('bl-single')) {
            el.style.gap = '0'
            el.style.paddingTop = half
            el.style.paddingBottom = half
          } else {
            el.style.gap = gap
          }
        }
      } catch {}
      return gap
    }

    function applyAvatarStyle(cfg) {
      try {
        const appearance = (cfg && cfg.appearance) || {}
        const raw = appearance.avatarStyle
        const resolved = AVATAR_ALIAS[raw] || raw
        const style = AVATAR_STYLES.indexOf(resolved) >= 0 ? resolved : 'solid'
        const bgRaw = appearance.avatarBg
        const bg = AVATAR_BGS.indexOf(bgRaw) >= 0 ? bgRaw : 'soft'
        const body = document.body
        if (!body) return
        // 排版变量也在这写：同样是「配置 → body 上的 CSS」，放别处容易漏调用点。
        applyGapVar(appearance.gap)
        if (style === 'solid') body.removeAttribute('data-bl-avatar')
        else body.setAttribute('data-bl-avatar', style)
        if (style === 'solid' || bg === 'soft') body.removeAttribute('data-bl-avatar-bg')
        else body.setAttribute('data-bl-avatar-bg', bg)
      } catch {}
    }

    // 注：会话生效状态上报已随"系统提示词注入"一并移除——宿主侧不再有任何消费者。
    // 接管与否完全是浏览器侧的单点判断（isEnabled），不需要向宿主同步。

    // 插件比 UI 桥先就绪时读配置会失败（宿主通道还没挂上）。失败就退避重试，
    // 否则整页都会停在 DEFAULT_CONFIG 上——历史里"改了设置没反应"就是这条。
    let configTries = 0
    function loadConfig(force) {
      if (configRequested && !force) return
      configRequested = true
      const retry = () => {
        if (configTries >= 12) return
        configTries += 1
        configRequested = false
        setTimeout(() => loadConfig(), 800 + configTries * 400)
      }
      // 返回这条链，调用方（「刷新气泡」）才能等配置真正读回来再重画。
      return configFetch()
        .then((r) => (r.ok ? r.json() : null))
        .then((payload) => {
          if (payload && payload.config) {
            configTries = 0
            config = mergeConfig(payload.config)
            const sig = renderSignature(config)
            if (sig !== renderSig) {
              renderSig = sig
              repaintBubbles()
            }
            notifyConfig()
            applyAvatarStyle(config)
            return
          }
          retry()
        })
        .catch(() => { retry() })
    }

    function useConfigVersion() {
      const [, bump] = React.useState(0)
      React.useEffect(() => {
        const fn = () => bump((v) => v + 1)
        configSubs.add(fn)
        return () => { configSubs.delete(fn) }
      }, [])
    }

    // ── 行解析 ────────────────────────────────────────────────────────────────
    // 只认：行首〔名字〕（动作表情）〈配音译文〉「台词」——四段全必填，缺一段就不算气泡（旧的两组「」写法仍兼容）。
    // 0.4.x 的【名字】老格式永远可解析，历史消息照旧渲染。
    // 解析同时保留四段的原始写法（raw），渲染默认原样展示，不改写包裹符。
    // 破折号「—」不在句读之列：名字可以带身份前缀，如「新来的灰斗篷——阿离」（0.5.8）；
    // 其余句读/引号/括号仍判为非名字，别把正文当名字。
    const SENTENCE_MARKS = /[，。！？；：、…～「」『』"",.!?;:()（）[\]{}]/

    // 本插件自己的气泡格式（固定前缀里写这条，模型照写，插件只解析）。
    // 判定只看括号结构，不看行：
    //   〔名字〕 [（动作）] [〈译文〉] 「台词」      动作/译文各至多一段、先后不限
    //   - 不要求在行首，也不要求行尾干净：前面后面有别的字照样认
    //   - 段与段之间允许任意空白（空格 / 制表符 / 换行），被拆到多行也认
    //   - 括号内部同符任意嵌套，段内出现任何字符都算内容
    //   - 配不平就不匹配这一段（不猜“最后一个闭符”，免得把半截括号吃进气泡）
    // 主符号：新消息按它写。
    const OPEN_CH = () => config.format.open || '〔'
    const CLOSE_CH = () => config.format.close || '〕'
    // 所有认的开闭对：主符号在前，老格式【】永远兜底。
    // 历史消息里全是【名字】，解析必须继续认；配置把主符号设成【】时不重复。
    const FORMAT_PAIRS = () => {
      const pairs = [[OPEN_CH(), CLOSE_CH()]]
      if (!pairs.some((pair) => pair[0] === '【')) pairs.push(['【', '】'])
      return pairs
    }
    const OPEN_HEADS = () => FORMAT_PAIRS().map((pair) => pair[0][0])
    const BLANK = /\s/

    // 从 text 的 at 处试匹配一颗气泡；命中返回 { name, action, translation, text, raw, start, end }
    // 每种认的开闭对依次试，先命中先算（主符号在前，旧【】兜底）。
    function bubbleAt(text, at) {
      const src = String(text || '')
      for (const pair of FORMAT_PAIRS()) {
        const hit = bubbleAtForm(src, at, pair[0], pair[1])
        if (hit) return hit
      }
      return null
    }

    function bubbleAtForm(src, at, open, close) {
      if (!src.startsWith(open, at)) return null
      const nameStart = at + open.length
      const nameEnd = src.indexOf(close, nameStart)
      if (nameEnd <= nameStart) return null
      // 名字里再出现同一个开符说明不是气泡，别把正文当名字
      if (src.slice(nameStart, nameEnd).includes(open)) return null
      const name = src.slice(nameStart, nameEnd).trim()
      if (!name || name.length > 16 || SENTENCE_MARKS.test(name)) return null
      const rawName = src.slice(at, nameEnd + close.length)

      let pos = nameEnd + close.length
      const skip = () => { while (pos < src.length && BLANK.test(src[pos])) pos += 1 }
      // 从 pos 处的开符找到同符配平的那个闭符；段内别的括号、引号、任何字符都不参与
      const take = (openCh, closeCh) => {
        if (src[pos] !== openCh) return null
        const from = pos
        let depth = 0
        for (let i = pos; i < src.length; i += 1) {
          const ch = src[i]
          if (ch === openCh) depth += 1
          else if (ch === closeCh) {
            depth -= 1
            if (depth === 0) {
              pos = i + 1
              return { text: src.slice(from + 1, i), raw: src.slice(from, i + 1) }
            }
          }
        }
        return null
      }

      let action = ''
      let rawAction = ''
      let translation = ''
      let rawTranslation = ''
      for (let guard = 0; guard < 2; guard += 1) {
        skip()
        if (src[pos] === '（' && !action) {
          const hit = take('（', '）')
          if (!hit || !hit.text.trim()) return null
          action = hit.text
          rawAction = hit.raw
          continue
        }
        if (src[pos] === '〈' && !translation) {
          const hit = take('〈', '〉')
          if (!hit || !hit.text.trim()) return null
          translation = hit.text
          rawTranslation = hit.raw
          continue
        }
        break
      }

      skip()
      let speech = take('「', '」')
      if (!speech && (src[pos] === '「' || src[pos] === '“')) {
        // 模型偶尔把台词闭引号写成弯引号 ”（开符还是「或“）：同符配不上时，
        // 在当前行内找 ” 收尾（0.5.12 容错，不跨行）。
        let lineEnd = src.indexOf('\n', pos)
        if (lineEnd < 0) lineEnd = src.length
        const closeAt = src.indexOf('”', pos + 1)
        if (closeAt >= 0 && closeAt < lineEnd) {
          speech = { text: src.slice(pos + 1, closeAt), raw: src.slice(pos, closeAt + 1) }
          pos = closeAt + 1
        }
      }
      if (!speech || !speech.text.trim()) return null
      const line = speech.text
      const rawText = speech.raw
      // 台词收尾处正好是行尾：把这一行行尾的空白与换行也算进气泡里。
      // 否则块级气泡后面还会接一颗以换行开头的文本节点，白多一行。
      let tail = pos
      while (tail < src.length && (src[tail] === ' ' || src[tail] === '\t')) tail += 1
      const end = tail < src.length && src[tail] === '\n' ? tail + 1 : pos
      return {
        name,
        action,
        translation,
        text: line,
        raw: { name: rawName, action: rawAction, text: rawText, translation: rawTranslation },
        start: at,
        end,
      }
    }

    // 整行恰好就是一颗气泡时返回它（给自检与外部调用用；运行时一律走 scanPieces）
    function parseBubbleLine(line) {
      const src = String(line || '')
      const hit = bubbleAt(src, src.search(/\S/))
      if (!hit) return null
      if (src.slice(hit.end).trim()) return null
      return hit
    }

    // 把整段文本切成「原文片 / 气泡 / 围栏块」：原文片是精确切片，不 trim、不补字
    function scanPieces(raw) {
      const src = String(raw || '')
      const heads = OPEN_HEADS()
      const regions = []
      let fence = null
      let fenceBuf = []
      let plainFrom = 0
      let lineStart = 0
      while (lineStart <= src.length) {
        const nl = src.indexOf('\n', lineStart)
        const lineEnd = nl >= 0 ? nl : src.length
        const line = src.slice(lineStart, lineEnd)
        const mark = /^\s*(```+|~~~+)\s*([A-Za-z0-9_-]*)\s*$/.exec(line)
        if (mark) {
          if (!fence) {
            regions.push({ kind: 'plain', from: plainFrom, to: lineStart })
            fence = { mark: mark[1][0], lang: (mark[2] || '').toLowerCase() }
            fenceBuf = []
          } else if (mark[1][0] === fence.mark[0]) {
            regions.push({ kind: 'fence', lang: fence.lang, text: fenceBuf.join('\n') })
            fence = null
            plainFrom = nl >= 0 ? lineEnd + 1 : src.length
          } else {
            fenceBuf.push(line)
          }
        } else if (fence) {
          fenceBuf.push(line)
        }
        if (nl < 0) break
        lineStart = nl + 1
      }
      if (fence) {
        regions.push({ kind: 'fence', lang: fence.lang, text: fenceBuf.join('\n') })
        plainFrom = src.length
      }
      regions.push({ kind: 'plain', from: plainFrom, to: src.length })

      const out = []
      for (const region of regions) {
        if (region.kind === 'fence') {
          out.push({ kind: region.lang === 'html' ? 'html' : 'code', lang: region.lang, text: region.text })
          continue
        }
        let i = region.from
        let textFrom = region.from
        while (i < region.to) {
          if (heads.includes(src[i])) {
            const hit = bubbleAt(src, i)
            if (hit && hit.end <= src.length) {
              if (i > textFrom) out.push({ kind: 'text', text: src.slice(textFrom, i), from: textFrom, to: i })
              out.push({ kind: 'bubble', ...hit })
              i = hit.end
              textFrom = i
              continue
            }
          }
          i += 1
        }
        if (region.to > textFrom) out.push({ kind: 'text', text: src.slice(textFrom, region.to), from: textFrom, to: region.to })
      }
      return out
    }

    // 渲染用：丢掉只有空白的原文片（它不承载任何可见内容），其余保持原样
    function splitBlock(raw) {
      return scanPieces(raw).filter((piece) => piece.kind !== 'text' || piece.text.trim())
    }

    // 宿主交过来的是原始内容块（kind: 'text'）：这里面只要有一颗「带译文的气泡」，
    // 这一轮正文就归插件渲染；两段式/纯台词交给 DOM 装饰那一层（只换一颗文本节点）。
    function hasMarker(blocks) {
      for (const block of blocks) {
        if (!block || block.kind !== 'text') continue
        if (scanPieces(block.text).some((piece) => piece.kind === 'bubble' && piece.translation)) return true
      }
      return false
    }

    // ── 角色与色彩 ────────────────────────────────────────────────────────────
    function hashString(value) {
      let h = 2166136261
      const s = String(value).toLowerCase()
      for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) }
      return h >>> 0
    }

    function findCharacterIn(name, cfg) {
      const src = (cfg || config) || {}
      const rows = Array.isArray(src.characters) ? src.characters : []
      const needle = String(name).trim().toLowerCase()
      for (const c of rows) {
        if (!c || typeof c !== 'object') continue
        const keys = [c.name, c.alias, ...(Array.isArray(c.aliases) ? c.aliases : [])]
        for (const key of keys) if (key && String(key).trim().toLowerCase() === needle) return c
      }
      return null
    }

    function findCharacter(name) {
      return findCharacterIn(name, config)
    }

    // ── 说话人配色：直接用 dsh-bubble-quote-ink 的随机稳定色 ─────────────────
    // 逐字来自 dsh-bubble-quote-ink/lib/client.js 的 hashName + speakerColor：
    //   FNV-1a 32bit 对名字取哈希 → 决定色相，再按 spread 微调饱和/明度。
    //   同一名字永远同一色，跨会话、跨刷新不变；不同名字色相天然分散。
    function hashName(name) {
      const text = String(name || '')
      let h = 0x811c9dc5
      for (let i = 0; i < text.length; i++) {
        h ^= text.charCodeAt(i)
        h = Math.imul(h, 0x01000193) >>> 0
      }
      return h >>> 0
    }

    // 四个参数的范围与默认值照抄 ink（appearance.randomHue/Sat/Light/Spread），
    // 现在由面板「角色颜色」里的四个输入控制，存进自己的 appearance。
    function colorParams() {
      const a = (config && config.appearance) || {}
      const num = (value, fallback, min, max) => {
        const n = Number(value)
        if (!Number.isFinite(n)) return fallback
        return Math.min(max, Math.max(min, Math.round(n)))
      }
      return {
        hue: num(a.colorHue, 0, 0, 359),
        sat: num(a.colorSat, 58, 20, 90),
        light: num(a.colorLight, 45, 25, 65),
        spread: num(a.colorSpread, 9, 0, 20),
      }
    }

    function speakerColor(name) {
      const appearance = colorParams()
      const hsh = hashName(name)
      const spread = appearance.spread
      const hue = (((hsh % 360) + appearance.hue) % 360 + 360) % 360
      const offset = spread > 0 ? (hsh >>> 8) % (spread + 1) : 0
      let sat = appearance.sat + offset - Math.floor(spread / 2)
      if (sat < 15) sat = 15
      if (sat > 95) sat = 95
      let light = appearance.light + (((hsh >>> 16) % (spread + 1)) - Math.floor(spread / 2))
      if (light < 30) light = 30
      if (light > 62) light = 62
      return 'hsl(' + hue + ' ' + sat + '% ' + light + '%)'
    }

    // 颜色表：面板里给「素材没给颜色」的角色手填的颜色。
    // 匹配和素材库同一套规则（精确 → 归一 → 宽松包含），不额外造规则。
    // 三级颜色表拍平成一条优先序列：会话行 → 卡片行 → 全局行。
    // 同一个名字在多层都写了，先扫到的那条（更近的层）就赢。
    function colorTableRows(sessionId, cardId) {
      const raw = config && config.colors
      const levels = Array.isArray(raw) ? { global: raw, cards: {}, sessions: {} }
        : (raw && typeof raw === 'object' ? raw : { global: [], cards: {}, sessions: {} })
      const out = []
      const sid = String(sessionId || '')
      if (sid) {
        const bySession = levels.sessions && levels.sessions[sid]
        if (Array.isArray(bySession)) out.push(...bySession)
        // 卡片层优先用调用方给的 cardId；没给再按会话反查（气泡路径只有会话 id）。
        const info = (typeof gameInfo !== 'undefined' && gameInfo && sessionId) ? gameInfo.get(sid) : null
        const cid = cardId ? String(cardId) : (info && info.cardId ? String(info.cardId) : '')
        const byCard = cid && levels.cards ? levels.cards[cid] : null
        if (Array.isArray(byCard)) out.push(...byCard)
      }
      if (Array.isArray(levels.global)) out.push(...levels.global)
      return out
    }

    function colorFromTable(name, sessionId, cardId) {
      const rows = colorTableRows(sessionId, cardId)
      const usable = rows.filter((row) => row && row.name && row.color)
      const exact = nameKey(name)
      if (!exact) return ''
      const hit = usable.find((row) => nameKey(row.name) === exact)
      if (hit) return String(hit.color)
      const loose = looseNameKey(name)
      if (loose.length < 2) return ''
      const near = usable.find((row) => {
        const key = looseNameKey(row.name)
        if (key.length < 2) return false
        return loose.includes(key) || key.includes(loose)
      })
      return near ? String(near.color) : ''
    }

    // 取色优先级（顺序就是需求本身）：
    //   ① 颜色表命中 → 用它（手填的色号，优先级最高，否则这一栏永远改不动）；
    //   ② 素材库给了 autoColor → 用素材的；③ 绑定项自带颜色 → 用它；
    //   ④ 都没有 → ink 的按名字哈希稳定色。
    // 注意：素材/绑定都是「自动或选人时带出来的」，不是「我就要这个色」，
    // 所以手填必须能压过它们；只有没手填的角色才吃素材与绑定。
    // 取色优先级由 appearance.colorOrder 决定（默认 after＝素材优先，尊重素材库算的 autoColor）：
    //   after ：素材色 → 绑定色 → 颜色表 → 哈希
    //   before：颜色表 → 素材色 → 绑定色 → 哈希
    function resolveColor(name, character, figure, sessionId, cardId) {
      const manual = colorFromTable(name, sessionId, cardId)
      // 三条来路都先过「算不算真配过色」：素材色、绑定项里抄来的素材色，默认灰绿一律当空，
      // 这样它才不会横在颜色表与随机色前面把用户手填的色挡住。
      const asset = cleanAssetColor(figure && figure.color)
      const bound = cleanAssetColor(character && character.color)
      const appearance = (config && config.appearance) || {}
      if (appearance.colorOrder === 'before') {
        if (manual) return manual
        if (asset) return asset
        if (bound) return bound
        return speakerColor(name)
      }
      if (asset) return asset
      if (bound) return bound
      if (manual) return manual
      return speakerColor(name)
    }

    // 面板里的色块预览没有素材上下文，就是「绑定 → 颜色表 → 哈希」这条。
    function colorFor(name, character) {
      return resolveColor(name, character, null)
    }
    // 面板「16 进制色号」那栏与色盘共用同一个值：统一收敛成 #rrggbb，非法就不算数。
    function normHex(raw) {
      let text = String(raw == null ? '' : raw).trim().toLowerCase()
      if (text.startsWith('#')) text = text.slice(1)
      if (/^[0-9a-f]{3}$/.test(text)) text = text[0] + text[0] + text[1] + text[1] + text[2] + text[2]
      return /^[0-9a-f]{6}$/.test(text) ? '#' + text : ''
    }

    // ── 素材色：和宿主、和 dsh-bubble-quote-ink 用同一套「有没有给色」的判据 ─────
    // 宿主 bubbles.js 里没配置形象色/素材色的角色，写进气泡的是一串 CSS 变量字面量：
    //   figureColor = figure.imageColor ?? figure.autoColor ?? 'var(--fork-figure-fallback)'
    // 这个变量在宿主题里固定等于 #789080（灰绿）。ink 就是拿这个字面量当「没给色」的哨兵
    // （见 dsh-bubble-quote-ink/lib/client.js：FALLBACK_COLOR = 'var(--fork-figure-fallback)'，
    //   isFallbackBubble 里 value === FALLBACK_COLOR）。
    // 所以素材库里凡是「默认色」——空串、哨兵变量本身、或等于 fallback 实色——都算没设定，
    // 取色链继续往下走（绑定色 → 颜色表 → 随机名字色），不再拿那层灰绿压住用户手填的色。
    const FIGURE_FALLBACK_VAR = 'var(--fork-figure-fallback)'
    const FIGURE_FALLBACK_HEX = '#789080'
    let figureFallbackCache = ''
    // rgb()/rgba() 也认：万一主题把变量写成 rgb 形式，比较才不会漏。
    function rgbHex(raw) {
      const m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/i.exec(String(raw == null ? '' : raw).trim())
      if (!m) return ''
      const clamp = (v) => Math.min(255, Math.max(0, Math.round(Number(v))))
      return '#' + [m[1], m[2], m[3]].map((v) => clamp(v).toString(16).padStart(2, '0')).join('')
    }
    function anyColorHex(raw) {
      return normHex(raw) || rgbHex(raw)
    }
    // 运行时读变量（换主题可能改）。这段代码可能早于样式表跑，
    // 所以只有真的读到色值才记住，读空就退回静态值、下次再试，别把兜底冻死。
    function figureFallbackColor() {
      if (figureFallbackCache) return figureFallbackCache
      try {
        const value = getComputedStyle(document.documentElement).getPropertyValue('--fork-figure-fallback')
        const parsed = anyColorHex(value)
        if (parsed) figureFallbackCache = parsed
      } catch {}
      return figureFallbackCache || FIGURE_FALLBACK_HEX
    }
    // 「这一个色号算不算真的配过色」的唯一判定：空、哨兵变量、宿主默认灰绿、非颜色都算没配。
    // 素材色与绑定项里抄来的色都走它，避免存量数据把默认灰绿当成角色色一直用下去。
    // 代价是：真有人偏爱这个灰绿、非要当角色色用，会被当未设定——手填时往上挪一格即可绕开。
    function cleanAssetColor(raw) {
      const text = typeof raw === 'string' ? raw.trim() : ''
      if (!text) return ''
      // 哨兵变量本身（宿主「没配过色」时写的就是它），容忍空白与大小写
      if (text.replace(/\s+/g, '').toLowerCase() === FIGURE_FALLBACK_VAR) return ''
      const hex = anyColorHex(text)
      // 非颜色（hsl()/color-mix()/非法串）不当可用色，否则拼进 color-mix 会整句失效。
      if (!hex) return ''
      if (hex === figureFallbackColor()) return ''
      return hex
    }
    // 素材色：口径与宿主一致（先 imageColor 再 autoColor），再把「默认色」判成空。
    function figureAssetColor(doc) {
      if (!doc || typeof doc !== 'object') return ''
      return cleanAssetColor(doc.imageColor) || cleanAssetColor(doc.autoColor)
    }
    // 照抄内置 figureInitial：取名字里第一个字母或数字并大写，没有则空串。
    function figureInitial(name) {
      const glyph = String(name || '').match(/[\p{L}\p{N}]/u)
      return glyph ? glyph[0].toUpperCase() : ''
    }

    function aliasFor(character, name) {
      if (character && typeof character.alias === 'string' && character.alias) return character.alias
      return String(name).trim()
    }

    // ── 素材库（头像 / 音色来源） ─────────────────────────────────────────────
    // 只走素材库插件公开的传输面，不碰任何会话素材、不碰舞台角色表：
    //   POST /api/dsh-asset-library/v2/control   { method:'listPackSummaries' } / { method:'getPackSnapshot', args:{packId} }
    //   GET  /api/dsh-asset-library/v2/thumbnail?packId=&hash=&size=
    const LIB_CONTROL = '/api/dsh-asset-library/v2/control'
    const LIB_THUMBNAIL = '/api/dsh-asset-library/v2/thumbnail'
    const snapshots = new Map()
    const figureMetas = new Map()

    async function libControl(method, args) {
      const response = await fetch(LIB_CONTROL, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method, args: args || {} }),
      })
      const payload = await response.json().catch(() => null)
      if (!response.ok) {
        throw Object.assign(new Error((payload && (payload.error || payload.message)) || 'LIB_CONTROL_FAILED'), {
          code: (payload && payload.error) || ('HTTP_' + response.status),
        })
      }
      return payload
    }

    function packSnapshot(packId) {
      if (!snapshots.has(packId)) {
        const promise = libControl('getPackSnapshot', { packId })
        snapshots.set(packId, promise)
        promise.catch(() => snapshots.delete(packId))
      }
      return snapshots.get(packId)
    }

    function listPacks() { return libControl('listPackSummaries', {}) }

    // 快照与人物元数据都是「读一次就永久复用」的缓存（同一个包不重复请求，渲染才不会打满接口）。
    // 代价是素材库改过之后读不到新数据，所以必须留一个明确的丢弃口：
    //   · 面板「刷新包列表」；                —— 列表变了、包内人物却还是旧的，就是这个没丢
    //   · 「重读配置 / 重画气泡」；            —— 头像、音色、颜色跟着一起刷新
    // 不在这里丢，用户改完素材库只能重启宿主才能看见，等于缓存没有出口。
    function dropPackCache() {
      snapshots.clear()
      figureMetas.clear()
    }

    // figures 可能是对象表（{figureId: doc}）也可能是数组，两种都吃。
    function snapshotFigures(snapshot) {
      const raw = snapshot && snapshot.figures
      if (!raw) return []
      const rows = Array.isArray(raw) ? raw.map((doc) => [doc && doc.id, doc]) : Object.entries(raw)
      return rows
        .map(([id, doc]) => ({ figureId: (doc && doc.id) || id, figure: doc }))
        .filter((row) => row.figure && row.figureId)
    }

    // 头像哈希：只在「启用的造型」里取，顺序照数组本身（与宿主 figureAutoSource 的
    // outfits.find(o => o.enabled) 同口径）。情绪先取 defaultEmotion，没有就取第一个。
    // 三条边界：
    //   · 全部造型都被禁用 → 视为没有头像（用户禁用造型就是不想让它出现，不能偷偷借用）；
    //   · 缺 enabled 字段（历史/自动写入的数据）→ 按启用算，免得老素材忽然全变占位；
    //   · avatars 是空对象 / 值不是非空字符串 → 跳过，继续看下一套。
    function avatarHashOf(figure) {
      if (!figure || !Array.isArray(figure.outfits)) return ''
      const enabled = figure.outfits.filter((outfit) => outfit && outfit.avatars && outfit.enabled !== false)
      for (const outfit of enabled) {
        const avatars = outfit.avatars
        const emotion = outfit.defaultEmotion || Object.keys(avatars)[0]
        const hash = avatars[emotion] || Object.values(avatars)[0]
        if (typeof hash === 'string' && hash) return hash
      }
      return ''
    }

    function thumbnailUrl(packId, hash, size) {
      return LIB_THUMBNAIL + '?packId=' + encodeURIComponent(packId) +
        '&hash=' + encodeURIComponent(hash) + '&size=' + (size || 512)
    }

    // 素材库的 figure 可能没有独立名字（名字存在人物库记录里），
    // 这时退到别名，再退到 id——不要显示成一片空白。
    function personLabel(entry) {
      const name = String((entry && entry.name) || '').trim()
      if (name && name !== '人物资料不可用') return name
      const alias = (entry && Array.isArray(entry.aliases) ? entry.aliases : [])
        .map((word) => String(word || '').trim())
        .find(Boolean)
      return alias || String((entry && entry.figureId) || '').slice(0, 6)
    }

    function describeFigure(packId, figureDoc, figureId) {
      const id = figureId || (figureDoc && figureDoc.id) || ''
      const hash = avatarHashOf(figureDoc)
      const voice = figureDoc && figureDoc.voice
      return {
        packId,
        figureId: id,
        name: (figureDoc && typeof figureDoc.name === 'string' && figureDoc.name) || '',
        aliases: Array.isArray(figureDoc && figureDoc.aliases) ? figureDoc.aliases.filter((a) => typeof a === 'string') : [],
        // 素材色走 figureAssetColor：imageColor 优先，且「默认灰绿」一律当没设定。
        color: figureAssetColor(figureDoc),
        voice: (voice && typeof voice.voice === 'string') ? voice.voice : '',
        avatarHash: hash,
        avatar: hash ? thumbnailUrl(packId, hash, 512) : '',
      }
    }

    function figureMeta(packId, figureId) {
      const key = packId + '|' + figureId
      if (!figureMetas.has(key)) {
        const promise = packSnapshot(packId)
          .then((snapshot) => {
            const row = snapshotFigures(snapshot).find((item) => item.figureId === figureId)
            return row ? describeFigure(packId, row.figure, row.figureId) : null
          })
        figureMetas.set(key, promise)
        promise.catch(() => figureMetas.delete(key))
      }
      return figureMetas.get(key)
    }

    // ── 素材库自动索引：按名字取头像与音色 ────────────────────────────────────
    // 目的：不绑卡片素材、不绑会话素材、不要求预先在面板里手动绑定，
    // 只要素材库里有同名（或别名相同）的 figure，就自动用它的头像和音色。
    const figureIndex = new Map()
    let figureIndexPromise = null
    // 素材库拉挂时不要每次渲染都重扫全库：失败后冷却 30 秒再试。
    let figureIndexRetryAt = 0
    const figureIndexListeners = new Set()

    // 素材库自己的归一规则：NFKC + 小写 + 空白折叠（dsh-asset-library/figure-names.js）。
    // 照着它做，「Ｌｕｎａ」「luna 」「Luna」才不会被当成三个不同的人。
    function nameKey(value) {
      return String(value || '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
    }

    // 宽松键：再去掉括号注释、分隔点与空白，「露娜（Alter）」「露娜·阿尔缇娜」都退化成「露娜」。
    function looseNameKey(value) {
      return nameKey(value)
        .replace(/[（(\[【〔].*?[）)\]】〕]/gu, '')
        .replace(/[\s·・.．,，、_\-—–~〜]+/gu, '')
    }

    const figureRows = []
    const figureLoose = new Map()

    function pushFigureIndex(row) {
      if (!row || !row.packId || !row.figureId) return
      figureRows.push(row)
      const keys = [row.name, ...(Array.isArray(row.aliases) ? row.aliases : [])]
      for (const key of keys) {
        const exact = nameKey(key)
        if (!exact) continue
        // 先入为主：同名冲突时以扫描顺序靠前的 pack 为准。
        if (!figureIndex.has(exact)) figureIndex.set(exact, row)
        const loose = looseNameKey(key)
        if (loose && !figureLoose.has(loose)) figureLoose.set(loose, row)
      }
    }

    function ensureFigureIndex() {
      if (figureIndexPromise) return figureIndexPromise
      if (Date.now() < figureIndexRetryAt) return Promise.resolve(figureIndex)
      const before = figureIndex.size
      figureIndexPromise = listPacks()
        .then(async (list) => {
          const packs = (Array.isArray(list) ? list : []).filter((p) => p && p.packId && !p.error)
          for (const pack of packs) {
            let snapshot = null
            try { snapshot = await packSnapshot(pack.packId) } catch { continue }
            for (const row of snapshotFigures(snapshot)) {
              pushFigureIndex(describeFigure(pack.packId, row.figure, row.figureId))
            }
          }
          for (const fn of [...figureIndexListeners]) { try { fn() } catch {} }
          // 索引是异步来的：先渲染的气泡之前拿不到头像/音色/自动色，索引到位必须重画一次。
          if (figureIndex.size !== before) repaintBubbles()
          return figureIndex
        })
        .catch(() => {
          // 素材库不可用不致命：退回纯名字配色 + 无头像，并进入冷却期。
          figureIndexPromise = null
          figureIndexRetryAt = Date.now() + 30 * 1000
          return figureIndex
        })
      return figureIndexPromise
    }

    // 三级匹配：完全一致 → 归一后一致 → 宽松键互相包含（取最长，最短 2 字防误配）。
    function figureRowOf(name) {
      const exact = nameKey(name)
      if (!exact) return null
      const hit = figureIndex.get(exact) || figureLoose.get(looseNameKey(name))
      if (hit) return hit
      const loose = looseNameKey(name)
      if (loose.length < 2) return null
      let best = null
      for (const [key, row] of figureLoose) {
        if (key.length < 2) continue
        if (!loose.includes(key) && !key.includes(loose)) continue
        if (!best || key.length > best.key.length) best = { key, row }
      }
      return best ? best.row : null
    }

    // 素材库改了（新增包/改名/换头像/改颜色/换音色）要能重扫：连同包快照一起丢，
    // 否则索引重扫读的还是那些永久缓存的旧快照，表现就是「点了刷新，什么都没变」。
    function dropFigureIndex() {
      dropPackCache()
      figureIndex.clear()
      figureLoose.clear()
      figureRows.length = 0
      figureIndexPromise = null
      figureIndexRetryAt = 0
    }

    function figureByKey(packId, figureId) {
      if (!packId || !figureId) return null
      for (const row of figureRows) {
        if (row.packId === packId && row.figureId === figureId) return row
      }
      return null
    }

    // 「没绑定时怎么找素材」三态：
    //   bound     ＝只认精确绑定（默认），没绑就不碰素材库
    //   boundAuto ＝先精确绑定；没绑就只在「本卡已绑定的角色」里按名字/别名双向匹配，永不波及全库
    //   auto      ＝先精确绑定；没绑就去全素材库索引里匹配（旧行为）
    function figureMatchMode(cfg) {
      const a = ((cfg || config) || {}).appearance || {}
      const mode = a.figureMatch
      return mode === 'auto' || mode === 'boundAuto' ? mode : 'bound'
    }

    function figureRowFromBinding(binding, fallbackName) {
      const ref = binding && binding.figure
      if (!ref || !ref.packId || !ref.figureId) return null
      const row = figureByKey(ref.packId, ref.figureId)
      if (row) return row
      return {
        packId: ref.packId,
        figureId: ref.figureId,
        name: binding.name || fallbackName || '',
        color: binding.color || '',
        avatar: binding.avatar || '',
        voice: binding.voice || null,
      }
    }

    // 只在本卡「角色与素材」已绑定的条目里找：名字/别名双向包含，取最长命中（最短 2 字防误配）。
    // 这正是老逻辑的形状，只是把搜索范围从整个素材库缩到已绑定的人。
    function figureForBoundLoose(name, cfg) {
      const src = (cfg || config) || {}
      const rows = Array.isArray(src.characters) ? src.characters : []
      const loose = looseNameKey(name)
      if (!loose || loose.length < 2) return null
      let best = null
      for (const c of rows) {
        if (!c || typeof c !== 'object') continue
        if (!(c.figure && c.figure.packId && c.figure.figureId)) continue
        const words = [c.name, c.alias, ...(Array.isArray(c.aliases) ? c.aliases : [])].filter(Boolean)
        for (const word of words) {
          const key = looseNameKey(word)
          if (!key || key.length < 2) continue
          if (key !== loose && !loose.includes(key) && !key.includes(loose)) continue
          if (!best || key.length > best.key.length) best = { key, binding: c }
        }
      }
      return best ? figureRowFromBinding(best.binding, name) : null
    }

    // 一张气泡到底用哪个素材，只走这一个入口：
    //   ① 面板里显式绑定过 figure（packId+figureId）→ 用绑定那个（索引里查不到就用绑定项自带的头像/颜色/音色兜底）
    //   ② 没绑定 → 按 figureMatch 三态决定：不找 / 只在已绑定角色里找 / 去全素材库找
    function figureForName(name, cfg) {
      const direct = figureRowFromBinding(findCharacterIn(name, cfg), name)
      if (direct) return direct
      const mode = figureMatchMode(cfg)
      if (mode === 'boundAuto') return figureForBoundLoose(name, cfg)
      if (mode === 'auto') return figureRowOf(name)
      return null
    }

    function useFigureRow(name, cfg) {
      const [, bump] = React.useState(0)
      React.useEffect(() => {
        ensureFigureIndex()
        const fn = () => bump((v) => v + 1)
        figureIndexListeners.add(fn)
        return () => { figureIndexListeners.delete(fn) }
      }, [name])
      return figureForName(name, cfg)
    }

    // 角色没有显式 avatar 时，按配置里的人物引用去素材库取头像。
    function useFigureAvatar(character) {
      const figure = character && character.figure
      const packId = figure && typeof figure.packId === 'string' ? figure.packId : ''
      const figureId = figure && typeof figure.figureId === 'string' ? figure.figureId : ''
      const [url, setUrl] = React.useState('')
      React.useEffect(() => {
        if (!packId || !figureId) { setUrl(''); return }
        let alive = true
        figureMeta(packId, figureId)
          .then((meta) => { if (alive) setUrl((meta && meta.avatar) || '') })
          .catch(() => {})
        return () => { alive = false }
      }, [packId, figureId])
      return url
    }

    // ── 语音 ──────────────────────────────────────────────────────────────────
    // 只走宿主朗读：tavernUi.speak({ gameId, speaker, text, emotion })
    //   → rpc("speechForLine") → domain/speech.js → 语音服务（和内置气泡那颗 ♪ 同一条链）。
    // 发音字典、配音提供方、缓存、舞台混音、文本清洗（speechText：剥标记、压空白、截 1000 字）全由宿主负责。
    // 这里不碰任何内部接口：不 fetch /api/dsh-tts、不取 ttsClient、不调 openAssetPackVoice。
    const HOST_SPEECH_LIMIT = 900

    // 带码的错误：按钮悬停要能读到 HOST_SPEAK_SILENT 这种原因，不能只剩一句 ReferenceError。
    function fail(code, message) {
      const error = new Error(message || code)
      error.code = code
      return error
    }

    function voiceLog(line) {
      try { console.info('[dsh-bubble-lite] ' + String(line)) } catch {}
    }

    // 在标点处切开，不丢字符；切点找不到才硬切。
    function splitSpeechText(text, size) {
      const src = String(text)
      if (src.length <= size) return [src]
      const out = []
      let rest = src
      const marks = '。！？!?…；;，,、 \n'
      while (rest.length > size) {
        let cut = -1
        for (let i = size; i > size * 0.5; i -= 1) {
          if (marks.includes(rest[i - 1])) { cut = i; break }
        }
        if (cut <= 0) cut = size
        out.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      if (rest) out.push(rest)
      return out
    }

    // 交给宿主前先把「」和 markdown 记号去掉：宿主 speechText() 只剥 * _ ~ ` # > |，
    // 引号留着会被念成「引号」。空白也在这里压平，省得宿主再压一遍。
    function speakable(text, cfg) {
      let out = String(text)
      if ((((cfg || config).speech) || {}).stripQuotes !== false) out = out.replace(/^[\s「『"']+/g, '').replace(/[\s」』"']+$/g, '')
      return out.replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim()
    }

    // 音色库里 provider=browser 的那些人物（默认人物 / 通用声音 / 旁白声音 / Microsoft Yaoyao…）
    // 不经过配音后端，走的是系统自带语音（Web Speech）。Electron 里这条经常整条没有声音列表，
    // 宿主 client 只会把失败吞成 false（"没出声"），既不报错也不说原因。这件事我们至少要说出来。
    function browserVoiceCount() {
      try {
        if (typeof speechSynthesis === 'undefined' || !speechSynthesis.getVoices) return 0
        const list = speechSynthesis.getVoices()
        return Array.isArray(list) ? list.length : 0
      } catch { return 0 }
    }

    function browserVoiceHint() {
      return browserVoiceCount() > 0 ? '' : '；这台设备没有可用的系统语音，浏览器朗读类素材（默认人物／通用声音／旁白声音等）发不出声'
    }

    async function speakViaHost(sessionId, name, line, cfg) {
      const ui = tavernUiRef()
      if (!ui || typeof ui.speak !== 'function') throw fail('HOST_SPEAK_UNAVAILABLE')
      if (!sessionId) throw fail('NO_GAME')
      const emotion = String((((cfg || config).speech) || {}).mood || 'neutral')
      const parts = splitSpeechText(line, HOST_SPEECH_LIMIT)
      let spoken = false
      for (const part of parts) {
        const ok = await ui.speak({ gameId: sessionId, speaker: name || '', text: part, emotion })
        // false＝配音关闭 / 这句被跳过 / 播放被拦；已经出过声就不从头再来，把半截当读完。
        if (!ok) throw fail(spoken ? 'HOST_SPEAK_CUT' : 'HOST_SPEAK_SILENT')
        spoken = true
      }
      return true
    }

    // ── 人物音色：借「通用声音」这一个开关，逐句指向说话人 ────────────────────
    // 宿主 speak() 的非舞台分支是 figureRefLine(tts, tts.reading().general.figure)，也就是
    // 「配音设置 › 通用声音」指向的那个素材库人物。于是念谁的台词，就把通用声音临时指向谁，
    // 念完还原——字典、缓存、任意提供方、1000 字清洗、播放器全都还是宿主那一套，我们不重写合成。
    // 用的是 dsh-tavern-tts 自己的控制接口（它设置页写的就是这个方法），不是 Tavern 内部模块。
    const TTS_CONTROL = '/api/dsh-tts/v1/control'

    const voiceState = {
      queue: Promise.resolve(),   // 切换是全局限，两句并发会互相踩：一句一句排队
      pending: 0,
      original: null,             // 真正的原通用声音（第一次切换前记下，并写进 sessionStorage）
      currentKey: '',             // 现在指向哪个人物（空＝已还原/未改）
    }
    // 原值必须跨刷新记住：否则「上次没还原成功」的那次会被当成原值，越还原越歪。
    const VOICE_ORIGINAL_KEY = 'dsh-bubble-lite.voice.original'
    const VOICE_PINNED_KEY = 'dsh-bubble-lite.voice.pinned'

    function readStoredOriginal() {
      try {
        const raw = sessionStorage.getItem(VOICE_ORIGINAL_KEY)
        return raw ? JSON.parse(raw) : null
      } catch { return null }
    }

    function storeOriginal(value) {
      try { sessionStorage.setItem(VOICE_ORIGINAL_KEY, JSON.stringify(value)) } catch {}
    }

    function markPinned(on) {
      try { if (on) sessionStorage.setItem(VOICE_PINNED_KEY, '1'); else sessionStorage.removeItem(VOICE_PINNED_KEY) } catch {}
    }

    function pinnedLastTime() {
      try { return sessionStorage.getItem(VOICE_PINNED_KEY) === '1' } catch { return false }
    }

    async function ttsControl(method, args) {
      const response = await fetch(TTS_CONTROL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ method, args: args || {} }),
      })
      if (!response.ok) throw fail('TTS_CONTROL_' + response.status)
      return response.json()
    }

    function figureKey(figure) {
      return figure && figure.packId && figure.figureId ? String(figure.packId) + '/' + String(figure.figureId) : ''
    }

    // 用户在插件设置页选定的「通用声音」（就是配音设置里那一个）。有它就不必靠"首次切换前偷看一眼"。
    function baseFigureOf(cfg) {
      const raw = (((cfg || config).speech) || {}).baseFigure
      return raw && raw.packId && raw.figureId ? { packId: String(raw.packId), figureId: String(raw.figureId) } : null
    }

    // 记下"我们动手之前"的通用声音，供念完还原。只在第一次动手前记一次。
    async function snapshotGeneral(cfg) {
      if (voiceState.original) return
      const stored = readStoredOriginal()
      const configured = baseFigureOf(cfg)
      if (stored) { voiceState.original = stored; return }
      if (configured) {
        voiceState.original = { figure: configured }
        storeOriginal(voiceState.original)
        return
      }
      const reading = await ttsControl('reading')
      voiceState.original = { figure: (reading && reading.general && reading.general.figure) || null }
      storeOriginal(voiceState.original)
    }

    async function pointGeneralVoice(figure, cfg) {
      const key = figureKey(figure)
      if (!key || key === voiceState.currentKey) return
      await snapshotGeneral(cfg)
      markPinned(true)
      await ttsControl('setReading', { general: { figure: { packId: String(figure.packId), figureId: String(figure.figureId) } } })
      voiceState.currentKey = key
    }

    async function restoreGeneralVoice() {
      if (!voiceState.currentKey) return
      const pinned = voiceState.currentKey
      const original = voiceState.original || readStoredOriginal() || { figure: null }
      voiceState.currentKey = ''
      voiceState.original = null
      try {
        // 只还原"我们自己指上去的那一次"：这期间别人（设置页、舞台、另一个窗口）改过，
        // 现值就不是我们指的人物，这时候写回去等于把人家刚选的覆盖掉。
        const now = await ttsControl('reading')
        const currentFigure = now && now.general && now.general.figure
        const current = currentFigure ? String(currentFigure.packId) + '/' + String(currentFigure.figureId) : ''
        // 指到 null（系统默认语音）时我们记的 currentKey 是 'system'，读回来是空串。
        if (current !== (pinned === 'system' ? '' : pinned)) { markPinned(false); return }
        await ttsControl('setReading', { general: original })
        markPinned(false)
      } catch (error) { voiceLog('还原通用声音失败：' + String((error && (error.code || error.message)) || error)) }
    }

    // 设置页改「通用声音」：立刻记住新的基准，再排队写一次。
    //   - 正在念某个人物时不打断它：那一句念完的还原会把新值写回去；
    //   - 所有写操作都走同一条队列，永远不会和朗读的切换交错。
    // 设置页下拉的选中值必须是「宿主给的那个 option.key」，不能拿 figureKey 自己拼：
    // readingVoices() 的 key 是 JSON 数组串，拼出来的 "pack/figure" 永远匹配不上，
    // 表现就是「改完保存了、重新打开又显示成第一项」。
    function baseVoiceOptionKey(baseFigure, options) {
      const target = figureKey(baseFigure)
      if (!target) return ''
      const hit = (Array.isArray(options) ? options : []).find((option) => option && option.value && option.value.figure && figureKey(option.value.figure) === target)
      return hit ? String(hit.key) : ''
    }

    async function setBaseVoice(figure) {
      const base = { figure: figure && figure.packId && figure.figureId ? { packId: String(figure.packId), figureId: String(figure.figureId) } : null }
      voiceState.original = base
      storeOriginal(base)
      await serialVoice(async () => {
        if (voiceState.currentKey) return
        try { await ttsControl('setReading', { general: base }) } catch (error) { voiceLog('写通用声音失败：' + String((error && (error.code || error.message)) || error)) }
      })
    }

    // 上次页面关得太急（或进程被杀）没还原：开机先把记忆里的原值写回去。
    async function healPinnedVoice() {
      if (!pinnedLastTime()) return
      const stored = readStoredOriginal()
      // 只还原"记得住是谁"的原值：快照为空（null＝系统默认语音）时不写，
      // 免得把玩家原有的通用声音莫名其妙变成系统语音。0.4.3 曾把 null 当一档，这是那批残留。
      if (!stored || !stored.figure) { markPinned(false); return }
      try {
        await ttsControl('setReading', { general: stored })
        markPinned(false)
        voiceLog('上次的通用声音已还原')
      } catch (error) { voiceLog('开机还原通用声音失败：' + String((error && (error.code || error.message)) || error)) }
    }

    // 排队：切换 → 念 → 交还；空闲了再还原，连续同一个人时不会来回改设置。
    function serialVoice(fn) {
      voiceState.pending += 1
      const run = voiceState.queue.then(fn, fn).finally(() => { voiceState.pending -= 1 })
      voiceState.queue = run.catch(() => {})
      return run
    }

    function afterVoiceIdle() {
      // 正常路径：这一句念完就还原。
      setTimeout(() => { if (!voiceState.pending) restoreGeneralVoice() }, 900)
    }

    // 兜底：播放被浏览器拦下、音频一直不结束、speak 的 Promise 永不 resolve 时，
    // finally 根本不会跑，所以这条计时必须在「开始念之前」就挂上。
    // 只有「队列没动过」才动手，免得长句续播时把音色换回去。
    function scheduleRestoreFallback() {
      const snapshot = voiceState.pending
      setTimeout(() => { if (voiceState.pending === snapshot) restoreGeneralVoice() }, 20000)
    }

    // 朗读一颗气泡：一个嗓子念到底，念不出来就报出来，绝不换声音。
    // 换嗓子属于「听起来不对但显示成功」，比直接失败更难排查。
    async function playBubble(sessionId, name, text, onState, cfg, extra) {
      const speech = (((cfg || config).speech) || {})
      if (speech.enabled === false) { onState('novoice', 'SPEECH_OFF'); return }
      const line = speakable(text, cfg)
      if (!line) { onState('empty', 'EMPTY'); return }
      const figure = (extra && extra.figure) || null
      const wantFigure = !!(figureKey(figure) && speech.figureVoice !== false)
      onState('loading')
      try {
        if (wantFigure) {
          // 指到这个人物的声音，念完还原。中途失败也要还原，别把玩家的通用声音留在别人身上。
          try {
            await serialVoice(async () => {
              await pointGeneralVoice(figure, cfg)
              scheduleRestoreFallback()
              return speakViaHost(sessionId, name, line, cfg)
            })
          } catch (error) {
            await restoreGeneralVoice()
            throw error
          }
        } else {
          await speakViaHost(sessionId, name, line, cfg)
        }
        voiceLog('朗读 ' + (name || '(旁白)') + ' chars=' + line.length + (wantFigure ? ' 人物音色=' + String(figure.figureId) : ''))
        onState('done')
      } catch (error) {
        const code = String((error && (error.code || error.message)) || 'FAILED')
        voiceLog('fail=' + code)
        if (code === 'HOST_SPEAK_CUT') { onState('done'); return }
        if (code === 'HOST_SPEAK_SILENT') { onState('novoice', code + browserVoiceHint()); return }
        if (code === 'HOST_SPEAK_UNAVAILABLE' || code === 'TTS_UNAVAILABLE' || code === 'NO_GAME') onState('unavailable', code)
        else onState('error', code)
      } finally {
        if (wantFigure) afterVoiceIdle()
      }
    }

    // ── 朗读键：文档级事件委托 ─────────────────────────────────────────────────
    // 原来是给每个按钮挂 click 监听，但正文段落会被宿主整段重建：重建后按钮还在、监听已经没了，
    // 现象就是「点朗读毫无反应，连一次网络请求都不发」。改成 document 捕获阶段统一接，
    // 朗读数据从 .bl-bubble 的 dataset 现取，节点被谁重建都不影响。
    const VOICE_DELEGATE = '__blVoiceDelegateInstalled'

    function installVoiceDelegate() {
      if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return
      if (document[VOICE_DELEGATE]) return
      document[VOICE_DELEGATE] = true
      document.addEventListener('click', (event) => {
        const target = event.target
        const btn = target && target.closest ? target.closest('.bl-bubble .fork-voice-button') : null
        if (!btn) return
        event.preventDefault()
        event.stopPropagation()
        try { handleVoiceClick(btn) } catch (error) {
          try { console.info('[dsh-bubble-lite] 朗读键异常：' + String(error && (error.code || error.message) || error)) } catch {}
        }
      }, true)
    }

    // 模块加载即装：不依赖正文 DOM 何时挂上，气泡晚出现、被重建都照样能点。
    installVoiceDelegate()

    // 页面关了也别把玩家的通用声音留在某个人物身上。
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', () => { try { restoreGeneralVoice() } catch {} })
    }

    // 上一次没收尾的切换，开机补齐（不阻塞插件加载）。
    if (typeof window !== 'undefined') setTimeout(() => { healPinnedVoice().catch(() => {}) }, 1500)

    // 朗读要「哪个会话、谁在说、念哪句、哪个人物」四项。
    //   text     ＝ 屏幕上这一颗气泡现在展示的文本（原／译由 blRead 决定）
    //   original ＝ 台词原文，只在念原文、且要和 readingUnits 对齐时才用
    //   figure   ＝ 面板绑定的素材库人物；有没有它决定能不能走人物音色
    function bubbleVoiceInput(row) {
      const data = (row && row.dataset) || {}
      const name = data.blName || ''
      // 这一颗气泡属于哪个会话，就用那个会话的配置去朗读（别用模块级全局 config）。
      const sessionId = data.blSid || currentSessionId()
      let figure = null
      try { figure = data.blFig ? JSON.parse(data.blFig) : null } catch { figure = null }
      return {
        sessionId,
        name,
        text: data.blSay || '',
        mode: data.blRead === 'translation' ? 'translation' : 'text',
        original: data.blText || '',
        figure: figure && figure.packId && figure.figureId ? figure : null,
        cfg: effectiveConfig(sessionId),
      }
    }

    function handleVoiceClick(btn) {
      const input = bubbleVoiceInput(btn.closest('.bl-bubble'))
      const ui = tavernUiRef()
      const setState = (state) => { btn.dataset.voiceState = state }
      // 播放中再点一次＝停下（和内置播放键一致），不是重新合成。
      // 两条通道都可能持有播放器（speak / playReading），两个都停。
      if (btn.dataset.voiceState === 'playing') {
        try { if (ui && typeof ui.stopSpeech === 'function') ui.stopSpeech() } catch {}
        try { if (ui && typeof ui.stopReading === 'function') ui.stopReading() } catch {}
        setState('idle')
        return
      }
      if (!String(input.text || '').trim()) { setState('idle'); return }
      setState('playing')
      Promise.resolve(playBubble(input.sessionId, input.name, input.text, (state, code) => {
        if (state === 'loading') { setState('playing'); return }
        if (state === 'done' || state === 'empty') { setState('idle'); return }
        if (state === 'error') {
          setState('error')
          const why = String(code || 'FAILED')
          // 原来只写 console，界面上就是「闪一下什么都没发生」。悬停要能读到原因。
          btn.title = '朗读失败：' + why
          voiceLog('朗读失败：' + why)
          setTimeout(() => { if (btn.dataset.voiceState === 'error') setState('idle') }, 1600)
          return
        }
        // novoice / unavailable：宿主这条链没出声，没有第二条通道可退，直接把原因挂在按钮上。
        setState('idle')
        if (code) { btn.title = '这一句没读出来：' + code; voiceLog('没出声：' + code) }
      }, input.cfg, input)).catch((error) => {
        setState('error')
        voiceLog('朗读异常：' + String((error && (error.code || error.message)) || error))
      })
    }

    // ── 叙述渲染（轻量行内 markdown） ─────────────────────────────────────────
    function inlineNodes(text, keyBase) {
      const nodes = []
      let last = 0
      let key = keyBase
      const re = /(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(_[^_\n]+_)|(`[^`\n]+`)/g
      let m
      const src = String(text)
      while ((m = re.exec(src))) {
        if (m.index > last) nodes.push(src.slice(last, m.index))
        const token = m[0]
        if (token.startsWith('**')) nodes.push(h('strong', { key: key++ }, token.slice(2, -2)))
        else if (token.startsWith('`')) nodes.push(h('code', { key: key++, className: 'bl-code' }, token.slice(1, -1)))
        else nodes.push(h('em', { key: key++ }, token.slice(1, -1)))
        last = m.index + token.length
      }
      if (last < src.length) nodes.push(src.slice(last))
      return nodes
    }

    function Prose({ text }) {
      const paragraphs = String(text).split(/\n{2,}/)
      return h('div', { className: 'bl-prose' }, paragraphs.map((p, i) =>
        h('p', { key: i, className: 'bl-para' }, inlineNodes(p, i * 50))))
    }

    // iframe 里跑的是模型输出的内容，属于不可信代码。
    // 不再给 allow-same-origin：否则它和宿主同源，能碰 window.parent、localStorage
    // 和所有同源接口（/api/dsh-tts、/api/dsh-asset-library…），沙箱等于没有。
    // 代价是父页读不到 contentDocument，高度改由被嵌入页自己 postMessage 上报（跨源允许）。
    const FRAME_HEAD = '<!doctype html><html><head><meta charset="utf-8">'
      + '<style>html,body{margin:0;padding:0}</style></head><body>'
    const FRAME_RESIZE = '<script>(function(){'
      + 'function post(){try{var d=document.documentElement,b=document.body;'
      + 'var h=Math.max(d?d.scrollHeight:0,b?b.scrollHeight:0);'
      + 'parent.postMessage({type:"bl-height",height:h},"*")}catch(e){}}'
      + 'window.addEventListener("load",post);setTimeout(post,120);setTimeout(post,600);'
      + 'try{new ResizeObserver(post).observe(document.documentElement)}catch(e){}'
      + 'document.addEventListener("click",function(){setTimeout(post,150)},true)})()<\/script>'

    function frameDoc(html) {
      return FRAME_HEAD + String(html || '') + FRAME_RESIZE
    }

    function HtmlBlock({ html }) {
      const ref = React.useRef(null)
      const [height, setHeight] = React.useState(320)
      React.useEffect(() => {
        const onMessage = (event) => {
          const frame = ref.current
          if (!frame || event.source !== frame.contentWindow) return
          const data = event.data
          if (!data || data.type !== 'bl-height') return
          const value = Number(data.height) || 0
          if (value > 0) setHeight(Math.min(Math.max(value + 10, 120), 2400))
        }
        window.addEventListener('message', onMessage)
        return () => window.removeEventListener('message', onMessage)
      }, [])
      return h('iframe', {
        ref,
        className: 'bl-frame',
        sandbox: 'allow-scripts allow-forms',
        srcDoc: frameDoc(html),
        style: { width: '100%', height: height + 'px', border: '0' },
      })
    }

    function CodeBlock({ text }) {
      return h('pre', { className: 'bl-pre' }, h('code', null, String(text || '')))
    }

    // ── 气泡 ──────────────────────────────────────────────────────────────────
    function VoiceButton({ sessionId, character, name, text, enabled, cfg }) {
      const [state, setState] = React.useState('idle')
      const [tip, setTip] = React.useState('')
      if (!enabled) return null
      const onClick = () => {
        setTip('')
        playBubble(sessionId, character, name, text, (next, detail) => {
          setState(next)
          if (detail) setTip(String(detail))
          if (next !== 'loading') setTimeout(() => setState('idle'), 1400)
        }, cfg)
      }
      const label = state === 'loading' ? '合成中' : state === 'novoice' ? '无音色'
        : state === 'unavailable' ? '语音未开' : state === 'toolong' ? '文本过长'
          : state === 'error' ? '失败' : '播放'
      return h('button', {
        type: 'button',
        className: 'bl-voice' + (state === 'loading' ? ' is-busy' : ''),
        onClick,
        title: tip ? label + '（' + tip + '）' : label,
        'aria-label': label,
      }, h('span', { className: 'bl-voice-icon', 'aria-hidden': 'true' }, state === 'loading' ? '◌' : '▶'),
        state === 'idle' ? null : h('span', null, label))
    }

    function avatarStyle(size, radius) {
      const style = {}
      if (size) { style.width = size; style.height = size }
      if (radius) style.borderRadius = radius
      return style
    }

    function BubbleRow({ item, character: boundCharacter, sessionId, live: liveCfg }) {
      // 绑定优先；没绑定只有开了「按同名自动匹配」才去素材库取（默认不取）。
      const autoRow = useFigureRow(item.name, liveCfg)
      const character = boundCharacter || (autoRow ? {
        name: autoRow.name,
        color: autoRow.color,
        figure: { packId: autoRow.packId, figureId: autoRow.figureId },
      } : null)
      // 取色走和 DOM 气泡同一个入口：素材色要真的参与，会话级颜色表也要认。
      // （以前这里调 colorFor(name, character)，figure 与 sessionId 都丢了，
      //   React 这条路径永远看不到素材色、也对不上"这一局"的颜色表。）
      const color = resolveColor(item.name, boundCharacter, autoRow || null, sessionId)
      const ownAvatar = character && typeof character.avatar === 'string' ? character.avatar : ''
      const figureAvatar = useFigureAvatar(character)
      const avatar = ownAvatar || figureAvatar
      const size = config.appearance.avatarSize || ''
      const radius = config.appearance.radius || ''
      const initial = figureInitial(item.name) || Array.from(item.name)[0] || '?'
      const avatarNode = avatar
        ? h('span', { className: 'fork-bubble-avatar bl-avatar', style: avatarStyle(size, radius) },
          h('img', {
            src: avatar,
            alt: item.name,
            // 取不到图就地把这颗盒子降级成占位首字（不再只是 display:none 留个空框）。
            onError: (e) => {
              const img = e && e.currentTarget
              const box = img && img.parentElement
              if (!box) return
              img.remove()
              markPlaceholderAvatar(box, initial, color)
            },
          }))
        : h('span', {
          className: 'fork-bubble-avatar bl-avatar bl-avatar-ph',
          style: avatarStyle(size, radius),
          // 艺术字靠 ::before{content:attr(data-initial)} 画，属性必须给到，
          // 否则 React 这条渲染路径下字效是空框（DOM 补丁路径本来就设了）。
          'data-initial': initial,
        }, initial)

      // 展示逻辑（四段，括号是原文的一部分，全部保留）：
      //   名字    → 裸名，交给原生 .fork-bubble-name 的大小字混排（绝不能带〔〕或【】）
      //   动作表情 → raw.action，即原样的（…），独立一行斜体小字
      //   台词    → raw.text，即原样的「…」，主行正文
      //   ヨミ → raw.translation，即原样的〔…〕，下方小字（可折叠）；语音按钮读的是括号里的内容
      // raw 缺失时按原格式补括号（（…）「…」「…」），保证外观一致。
      const raw = item.raw || {}
      const live = liveCfg || config
      // 语音按钮念的是译文那一句（日配角色就是日文），没有译文才退回台词。
      const voiceText = item.translation || item.text
      const showTranslation = live.display && live.display.translation !== false && item.translation
      const verb = (text) => h('span', { className: 'bl-raw' }, text)
      // 动作与台词走一遍行内标记：*斜体* / _斜体_ / **加粗** / `代码`，
      // 其余字符（括号、引号、单独的星号）原样保留。台词斜体（内心独白）靠这条生效。
      const rich = (text) => h('span', { className: 'bl-raw' }, inlineNodes(text, 0))
      const actionLabel = raw.action || ('（' + item.action + '）')
      const textLabel = raw.text || ('「' + item.text + '」')
      const translationLabel = raw.translation || ('〈' + item.translation + '〉')

      const nameInk = color
      return h('div', {
        className: 'fork-bubble bl-bubble',
        style: nameInk
          ? { '--bubble-color': color, '--bubble-name-ink': nameInk, '--mood-color': color }
          : { '--bubble-color': color, '--mood-color': color },
      },
      avatarNode,
      h('div', { className: 'fork-bubble-body' },
        h('div', { className: 'fork-bubble-head' }, h('span', { className: 'fork-bubble-name' }, item.name)),
        item.action ? h('div', { className: 'bl-action' }, rich(actionLabel)) : null,
        h('div', { className: 'fork-bubble-line bl-line' },
          h('span', { className: 'fork-bubble-text' }, rich(textLabel)),
          h(VoiceButton, {
            sessionId,
            name: item.name,
            text: voiceText,
            enabled: live.speech.enabled !== false,
            cfg: live,
            character,
          })),
        showTranslation ? h('div', { className: 'bl-translation' }, verb(translationLabel)) : null),
      )
    }

    // ── 被遮蔽条目的委托 ──────────────────────────────────────────────────────
    // slots 契约（@deepseek-ai/dsh-client-ui-slots）：
    //   · keyed slot 每个 key 只让 priority 最小的那一条渲染（lowest renders）；
    //   · entries(name) 返回全部条目，按 priority 升序；
    //   · 条目结构是 { component, options:{ key, priority, ... }, inject?, ... }。
    //     key 在 options 里，不在条目顶层 —— 这里写错会导致永远找不到原生条目。
    const DELEGATE_PRIORITY = -2

    function pickDelegateEntry(ctx, sessionId) {
      try {
        const entries = (ctx.slots.entries ? ctx.slots.entries(SLOT) : null) || []
        for (const entry of entries) {
          if (!entry || typeof entry.component !== 'function') continue
          // 注意：注册进槽位的是 BubbleNodeHost，不是 BubbleNodeView（旧代码比错了对象，是死判断）。
          if (entry.component === BubbleNodeHost) continue
          const options = entry.options || {}
          if (options.key !== 'assistant-step') continue
          // 只接排在自己后面（priority 更大）的那一条：-1 是本体 tavern，0 是内置 chat。
          if ((options.priority === undefined ? 0 : options.priority) <= DELEGATE_PRIORITY) continue
          return entry
        }
      } catch {}
      return null
    }

    // 被遮蔽的条目靠自己的 inject(sessionId) 拿到 props，必须原样补齐，否则原生渲染缺 props。
    function delegate(ctx, props) {
      const sessionId = sessionIdOf(props)
      const entry = pickDelegateEntry(ctx, sessionId)
      if (!entry) return null
      let injected = null
      if (typeof entry.inject === 'function') {
        try { injected = entry.inject(sessionId) } catch { injected = null }
      }
      return injected && typeof injected === 'object'
        ? h(entry.component, { ...props, ...injected })
        : h(entry.component, props)
    }

    // ── 消息节点 ──────────────────────────────────────────────────────────────
    let hostCtx = null

    function sessionIdOf(props) {
      const p = props || {}
      const scope = p.scope || p.tab && p.tab.scope || null
      const explicit = String(p.sessionId || (scope && scope.sessionId) || (p.tab && p.tab.sessionId) || '')
      if (explicit) return explicit
      // 原生节点不保证给 sessionId，退回 tavernView 的"当前会话"。
      try {
        const view = hostCtx && typeof hostCtx.get === 'function' ? hostCtx.get('tavernView') : null
        if (view && typeof view.getSessionId === 'function') return String(view.getSessionId() || '')
      } catch {}
      return ''
    }

    // 卡片 key：会话所属人物卡的 path（取不到则退回卡名）。
    function BubbleNodeView(props) {
      useConfigVersion()
      const ctx = hostCtx
      if (!ctx) return null
      if (props.groupPart === 'reasoning') return delegate(ctx, props)
      const data = (props.node && props.node.data) || {}
      const blocks = Array.isArray(data.blocks) ? data.blocks : []
      if (!blocks.length) return delegate(ctx, props)
      // 流式过程中半行会解析成残段，先交给原生；结算后再接管。
      if (data.status === 'running') return delegate(ctx, props)
      // 只要出现本插件不渲染的内容块（图片、附件、工具结果等），整条交回原生：
      // 接管了却跳过这些块，等于把它们吞掉。
      if (blocks.some((block) => block && block.kind !== 'text')) return delegate(ctx, props)

      // 先判开关再解析：关掉的会话不必为每条消息跑一遍解析。
      const sessionId = sessionIdOf(props)
      // 本局开关没开就彻底不接管：原样交回 DSHT 自己的节点渲染。
      // 这个值与提示词注入读的是同一个（宿主 tavern.getGameSettings），不会出现"注入开了但不渲染"。
      if (!gameEnabled(sessionId)) return delegate(ctx, props)

      // 轮询等 tavernUi（不阻塞 apply），一拿到就把配置读回来。
      ctx.effect(() => {
        let tries = 0
        const timer = setInterval(() => {
          tries += 1
          const ui = tavernUiRef()
          if (ui && typeof ui.callHost === 'function') {
            clearInterval(timer)
            loadConfig(true)
          } else if (tries >= 120) clearInterval(timer)
        }, 500)
        return () => clearInterval(timer)
      }, 'dsh-bubble-lite: ui bridge wait')
      loadConfig()
      if (!hasMarker(blocks)) return delegate(ctx, props)
      const live = effectiveConfig(sessionId)

      const children = []
      let index = 0
      for (const block of blocks) {
        if (!block) continue
        if (block.kind !== 'text') continue
        for (const part of splitBlock(block.text)) {
          if (part.kind === 'bubble') {
            children.push(h(BubbleRow, {
              key: index++,
              item: part,
              character: findCharacterIn(part.name, live),
              sessionId,
              live,
            }))
          } else if (part.kind === 'html') {
            children.push(h(HtmlBlock, { key: index++, html: part.text }))
          } else if (part.kind === 'code') {
            children.push(h(CodeBlock, { key: index++, text: part.text }))
          } else {
            children.push(h(Prose, { key: index++, text: part.text }))
          }
        }
      }
      if (!children.length) return delegate(ctx, props)
      return h('div', { className: 'fork-bubbles bl-bubbles', 'data-bubble-lite': '1', style: { gap: activeGap } }, children)
    }

    // 槽位组件：只负责订阅（本局开关 + 静态外观），渲染本身仍是上面那个纯函数。
    // 开关一变，宿主 publishState 推过来，这里 bump 一次就立刻切到/切走气泡渲染。
    function BubbleNodeHost(props) {
      const [, bump] = React.useState(0)
      React.useEffect(() => {
        const fn = () => bump((v) => v + 1)
        configSubs.add(fn)
        return () => { configSubs.delete(fn) }
      }, [])
      const sessionId = sessionIdOf(props)
      React.useEffect(() => { if (sessionId) watchGameState(sessionId) }, [sessionId])
      // 兜底：这条消息所在的会话如果一直没拿到开关值（新会话、宿主刚就绪），
      // 就每 2 秒重算一次，最多 6 次；拿到值立刻停。不用刷新页面。
      React.useEffect(() => {
        if (!sessionId || gameState.has(sessionId)) return undefined
        let tries = 0
        const timer = setInterval(() => {
          if (gameState.has(sessionId) || tries >= 6) { clearInterval(timer); return }
          tries += 1
          refreshGameState(sessionId, true)
        }, 2000)
        return () => clearInterval(timer)
      }, [sessionId])
      return BubbleNodeView(props)
    }

    // ── 正文气泡：只换「四段台词」那一个段落 ──────────────────────────────────
    // 设计约束：除这一段台词本身，其它任何节点、任何样式都不碰。
    // 会话 id 直接从对话页容器读（data-conversation-session），不注册任何 turn view。
    let ctxRef = null

    // 装饰侧只要四段；规矩全部交给 bubbleAt 一份实现，避免两套正则各说各话。
    // 只有「整段就是一颗气泡（前后允许空白）」才返回载荷——嵌在段落中间的按 scanPieces 切。
    function bubblePayload(rawLine) {
      const pieces = scanPieces(rawLine)
      const bubbles = pieces.filter((piece) => piece.kind === 'bubble')
      if (bubbles.length !== 1) return null
      const other = pieces.filter((piece) => piece.kind !== 'bubble')
      if (other.some((piece) => piece.text.trim())) return null
      const parsed = bubbles[0]
      return { name: parsed.name, action: parsed.action, translation: parsed.translation, text: parsed.text }
    }

    // 台词色：角色色 82% + 墨色 18%（参考 dsh-bubble-quote-ink 的默认配比），
    // 比纯角色色沉一点、又比正文黑亮，保证「」一眼能认出是谁在说话。
    const QUOTE_MIX = 0.82
    function quoteInk(color) {
      const text = String(color || '').trim()
      const hex = text.replace('#', '')
      if (hex.length !== 6) return text || '#141413'
      const mix = (a, b) => Math.round(a * QUOTE_MIX + b * (1 - QUOTE_MIX))
      const to = (i) => parseInt(hex.slice(i, i + 2), 16)
      const r = mix(to(0), 0x14), g = mix(to(2), 0x14), b = mix(to(4), 0x14)
      return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')
    }

    function inkOn(color) {
      const hex = String(color || '').replace('#', '')
      if (hex.length !== 6) return '#fff'
      const r = parseInt(hex.slice(0, 2), 16)
      const g = parseInt(hex.slice(2, 4), 16)
      const b = parseInt(hex.slice(4, 6), 16)
      const l = (0.299 * r + 0.587 * g + 0.114 * b) / 255
      return l > 0.62 ? '#2b2b2b' : '#fff'
    }

    // 头像「判定说有、实际取不到」的兜底。
    // 缩略图 URL 是按 hash 拼的：造型换过（绑定里抄的 hash 已过期）、blob 被清、包被删，
    // 都会 404，那时页面只剩一个空色块——比没头像还难看。
    // 就地把这颗节点降级成「占位首字」，不换节点：DOM 路径的朗读键就挂在这颗节点下面，
    // 整体替换会把键一起丢掉。
    function markPlaceholderAvatar(el, initial, color) {
      if (!el) return
      el.classList.add('fork-bubble-avatar-ph', 'bl-avatar')
      el.setAttribute('aria-hidden', 'true')
      el.setAttribute('data-initial', initial)
      if (color) {
        el.style.background = color
        el.style.color = inkOn(color)
      }
      // 只补一颗文本节点，绝不写 textContent=''：DOM 路径的朗读键就挂在这颗节点下面，
      // 整段清空会把键一起抹掉（点不出声、只剩色块）。
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 1 && child.tagName === 'IMG') child.remove()
      }
      let text = null
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType === 3) { text = child; break }
      }
      if (!text) {
        text = document.createTextNode(initial)
        el.insertBefore(text, el.firstChild)
      } else {
        text.nodeValue = initial
      }
      return el
    }

    // 三道声波，结构照内置朗读键：[data-fk-layer] 里的 .fork-voice-wave 由 DSHT 的
    // fork-voice-wave 动画控制（playing 时依次闪动），不自己写 keyframes。
    const VOICE_ICON = '<svg viewBox="0 0 12 12" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round">'
      + '<g data-fk-layer>'
      + '<path class="fork-voice-wave" data-wave="1" d="M4.1 4.7a1.9 1.9 0 0 1 0 2.6"/>'
      + '<path class="fork-voice-wave" data-wave="2" d="M6.3 3.1a4.2 4.2 0 0 1 0 5.8"/>'
      + '<path class="fork-voice-wave" data-wave="3" d="M8.5 1.5a6.5 6.5 0 0 1 0 9"/>'
      + '</g></svg>'
    // 结构照抄原生气泡（BubbleRow）：.fork-bubble > .fork-bubble-portrait > .fork-bubble-avatar(+ph)
    //                                     + .fork-bubble-body > .fork-bubble-head > .fork-bubble-name(.ch/.cs)
    // 只在原生没有的位置补三样：动作行、译文折叠、朗读键。样式一律走原生类名 + 变量，不覆盖字体与墨色。
    // ── 成对星号 → 斜体（只此一种，且只在气泡的动作/台词里）────────────────────
    // 气泡在宿主 marked.parse 之前就被摘走，*…* 永远不会被展示层渲染，所以这里补一次。
    // 口径尽量窄，宁可不动：
    //   · 只认单个 ASCII 星号成对；**加粗** 整段放过（开头/结尾贴着星号就不算开符）；
    //   · 星号前有反斜杠＝转义，放过；
    //   · 内容首尾带空白、或内容只有数字/运算符（2*3*4 这种算式），放过；
    //   · 内容里再出现星号就不跨过去，只吃最近的一对。
    const EMPHASIS_RE = /(?<![*\\])\*(?!\*)([^*\n]+?)\*(?!\*)/g
    function appendEmphasis(el, text) {
      const src = String(text == null ? '' : text)
      if (src.indexOf('*') < 0) { el.appendChild(document.createTextNode(src)); return el }
      EMPHASIS_RE.lastIndex = 0
      let last = 0
      let m
      while ((m = EMPHASIS_RE.exec(src))) {
        const inner = m[1]
        const trimmed = inner.trim()
        const mathy = /^[\d\s.,%+\-*/=()]+$/.test(inner)
        if (!trimmed || trimmed !== inner || mathy) continue
        if (m.index > last) el.appendChild(document.createTextNode(src.slice(last, m.index)))
        const em = document.createElement('em')
        em.className = 'bl-em'
        em.textContent = inner
        el.appendChild(em)
        last = m.index + m[0].length
      }
      if (last < src.length) el.appendChild(document.createTextNode(src.slice(last)))
      return el
    }

    function buildBubble(payload, sessionId, cfgOverride) {
      const live = cfgOverride || effectiveConfig(sessionId)
      // 素材只有一个来源：面板里显式绑定过的那个；没绑定就不拿素材库画
      // （除非「角色与素材」里把未绑定时的匹配方式切成了「按同名自动匹配」）。
      const figure = figureForName(payload.name, live)
      // 绑定项也用这一局的配置去找，别拿模块级全局 config（否则会话/卡片层的绑定对不上素材）。
      const bound = findCharacterIn(payload.name, live)
      const character = bound || (figure ? {
        name: figure.name || payload.name,
        color: figure.color || '',
        figure: { packId: figure.packId, figureId: figure.figureId },
      } : null)
      const color = resolveColor(payload.name, bound, figure, sessionId)
      // 名字配色照内置：内置每个说话人都会拿到一个「临时发言人色」（temporarySpeakerColors），
      // 所以 BubbleRow 的 figureName 恒为真、--bubble-name-ink 恒等于角色色。
      // 首字 .fork-bubble-ch / 第三字 .fork-bubble-cs 吃这个色，其余字吃 var(--fork-ink) 墨色。
      const nameInk = color
      const initial = figureInitial(payload.name)

      const wrap = document.createElement('div')
      // bl-single：这里只装一颗气泡，flex gap 分不出空隙，间距由上下 padding 承担（见 applyGapVar）
      wrap.className = 'fork-bubbles bl-bubbles bl-single'
      wrap.style.gap = '0'
      wrap.style.paddingTop = 'calc(' + activeGap + ' / 2)'
      wrap.style.paddingBottom = 'calc(' + activeGap + ' / 2)'
      const row = document.createElement('div')
      row.className = 'fork-bubble bl-bubble'
      // 朗读键的数据写进 dataset，交给文档级委托读（节点被宿主重建后监听会丢，dataset 不会）。
      // blText/blTrans 两份文本都留着：「原／译」按钮只改 blRead，blSay 跟着换，
      // 委托那边永远只认 blSay，不用管现在是哪一种。
      const uiKey = bubbleUiKeyOf(sessionId, payload)
      const uiState = readBubbleUi(uiKey)
      const defaultRead = (live.speech && live.speech.readText) === 'translation' && payload.translation ? 'translation' : 'text'
      const readMode = uiState && uiState.read ? uiState.read : defaultRead
      row.dataset.blName = payload.name || ''
      row.dataset.blText = payload.text || ''
      row.dataset.blTrans = payload.translation || ''
      row.dataset.blRead = readMode
      row.dataset.blSay = (readMode === 'translation' ? payload.translation : payload.text) || ''
      row.dataset.blSid = String(sessionId || '')
      row.dataset.blFig = figure ? JSON.stringify({ packId: figure.packId, figureId: figure.figureId }) : ''
      row.style.setProperty('--bubble-color', color)
      if (nameInk) row.style.setProperty('--bubble-name-ink', nameInk)
      row.style.setProperty('--mood-color', color)

      const portrait = document.createElement('div')
      portrait.className = 'fork-bubble-portrait'

      const portraitUrl = (figure && figure.avatar) || (bound && bound.avatar) || ''
      let avatar
      if (portraitUrl) {
        avatar = document.createElement('span')
        avatar.className = 'fork-bubble-avatar'
        const img = document.createElement('img')
        img.src = portraitUrl
        img.alt = ''
        img.draggable = false
        // 图挂了（hash 过期 / blob 没了 / 包删了）就地降级成占位首字，别留空色块。
        img.addEventListener('error', () => {
          img.remove()
          markPlaceholderAvatar(avatar, initial, color)
        }, { once: true })
        avatar.appendChild(img)
      } else {
        // 占位头像是「实心色块 + 首字」，DOM 永远按这个结构建；艺术字全部由 body[data-bl-avatar] 的 CSS 接管
        // （::before 取 data-initial 画字、::after 铺底板纹理），只换外观不重建 DOM——
        // 这样设置面板一改，正文和预览同时变，不用刷新。
        avatar = markPlaceholderAvatar(document.createElement('span'), initial, color)
        avatar.classList.add('fork-bubble-avatar')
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
      // 名字沿用内置的逐字结构：首字 .fork-bubble-ch（1.45em 放大）、第三字 .fork-bubble-cs，
      // 其余字 1em。颜色统一由 CSS 走 --bubble-name-ink（内置只给首/尾字上色，中间字会落墨黑）。
      Array.from(payload.name).forEach((ch, index) => {
        const span = document.createElement('span')
        if (index === 0) span.className = 'fork-bubble-ch'
        else if (index === 2) span.className = 'fork-bubble-cs'
        // 与内置一致：data-figure-ink 只加在首/第三字，且只在 figureName（有配置色）时加。
        if ((index === 0 || index === 2) && nameInk) span.setAttribute('data-figure-ink', '4.5')
        span.textContent = ch
        nameEl.appendChild(span)
      })
      // 动作表情直接复用内置气泡的 mood 胶囊：.fork-bubble-head 是 flex + wrap + gap .1em/.5em，
      // 名字和它天然同一行，宽度不够自动折行——间距、字号、配色全部由 DSHT 自己给，不另写。
      const action = document.createElement('span')
      action.className = 'fork-bubble-mood'
      // 动作里的 *心想* 要出斜体（心声的写法就在这一段和台词上）
      appendEmphasis(action, payload.action)
      head.appendChild(nameEl)
      // 形态三（只有台词）没有动作段，不给空胶囊占位
      if (payload.action) head.appendChild(action)

      const text = document.createElement('div')
      text.className = 'fork-bubble-text'
      const line = document.createElement('span')
      line.className = 'fork-bubble-line'
      const quote = document.createElement('span')
      quote.className = 'bl-quote'
      // 「」是展示层补的括号，台词本身一个字节都不改；只有成对 *…* 变成 <em>。
      appendEmphasis(quote, '「' + payload.text + '」')
      // 台词跟随角色色。行内写实色而不是继承：卡片正文着色器会残留一层彩色合成图层，
      // 只有在本节点写行内色才会触发重绘，把残影压掉。
      quote.style.color = 'color-mix(in srgb, ' + color + ' 82%, var(--fork-ink, #141413))'
      line.appendChild(quote)
      text.appendChild(line)

      // 朗读键照内置做法挂到头像右下角：位置、22px 圆盘、悬停与「播放中」三道声波闪动
      // 全部由 DSHT 自己的 .fork-voice-button 规则接管，这里只负责状态与点击。
      // 判据是「有可读文本」：两段式的台词没有〈〉，也照样要能念。
      if (live.speech && live.speech.enabled !== false && (payload.text || payload.translation)) {
        const voice = document.createElement('button')
        voice.type = 'button'
        voice.className = 'fork-voice-button'
        voice.dataset.voiceState = 'idle'
        voice.title = '朗读这一句'
        voice.setAttribute('aria-label', '朗读这一句')
        voice.innerHTML = VOICE_ICON
        voice.dataset.blVoice = '1'
        // 挂到头像盒内部，而不是 portrait 下：实测 portrait 的直接子节点会被削在「头像框底边」
        // 这条水平线上（圆盘下半切平、红块实验同样被切，加多少内边距都不动），
        // 改成头像的子节点后圆盘、投影、命中区全部完整。位置仍照内置（角外 3px）。
        avatar.removeAttribute('aria-hidden')
        avatar.appendChild(voice)
      }

      body.appendChild(head)
      body.appendChild(text)

      // 「译」贴在台词行尾（和 .fork-bubble-mood 同一套胶囊配方，跟着主题走），
      // 展开的译文另起一块缩进在台词下面——不让开关自己占掉一整行。
      if (payload.translation && !(live.display && live.display.translation === false)) {
        const trBtn = document.createElement('button')
        trBtn.type = 'button'
        trBtn.className = 'bl-tr-toggle'
        trBtn.textContent = '译'
        trBtn.title = '展开／收起配音译文'
        // 展开态跟着这颗气泡走：重建后照样是展开的，不会「刚点开就自己收回去」。
        let openState = !!(uiState && uiState.open)
        trBtn.setAttribute('aria-expanded', openState ? 'true' : 'false')
        const trPanel = document.createElement('div')
        trPanel.className = 'bl-tr-panel'
        trPanel.hidden = !openState
        // 行内 span：胶囊要接着译文最后一句排（照「译」胶囊的位置感），不能掉到下一行。
        const trText = document.createElement('span')
        trText.className = 'bl-tr-text'
        trText.textContent = payload.translation
        trPanel.appendChild(trText)
        // 「原／译」：只决定朗读键念哪一份文本，念的是〈〉还是「」，按钮自己写着。
        // 默认值来自设置页的全局开关（speech.readText），这里点一下只改这一颗气泡。
        if (payload.text) {
          const readBtn = document.createElement('button')
          readBtn.type = 'button'
          readBtn.className = 'bl-tr-voice'
          readBtn.dataset.blVoiceRead = '1'
          const paint = () => {
            const mode = row.dataset.blRead === 'translation' ? 'translation' : 'text'
            // ♪ 是「这条管朗读」的暗示，字是当前被念的那一份：原＝「」，译＝〈〉。
            readBtn.textContent = mode === 'translation' ? '♪ 译' : '♪ 原'
            readBtn.title = mode === 'translation'
              ? '朗读用译文〈〉，点一下改念原文「」'
              : '朗读用原文「」，点一下改念译文〈〉'
            readBtn.setAttribute('aria-label', readBtn.title)
            readBtn.setAttribute('aria-pressed', mode === 'translation' ? 'true' : 'false')
            row.dataset.blSay = (mode === 'translation' ? payload.translation : payload.text) || ''
          }
          readBtn.addEventListener('click', (event) => {
            event.preventDefault()
            event.stopPropagation()
            const now = row.dataset.blRead === 'translation' ? 'translation' : 'text'
            if (now === 'text' && !payload.translation) return
            row.dataset.blRead = now === 'text' ? 'translation' : 'text'
            writeBubbleUi(uiKey, { read: row.dataset.blRead })
            paint()
          })
          paint()
          trPanel.appendChild(readBtn)
        }
        trBtn.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          openState = !openState
          trPanel.hidden = !openState
          trBtn.setAttribute('aria-expanded', openState ? 'true' : 'false')
          writeBubbleUi(uiKey, { open: openState })
        })
        line.appendChild(trBtn)
        body.appendChild(trPanel)
      }

      row.appendChild(portrait)
      row.appendChild(body)
      wrap.appendChild(row)
      return wrap
    }

    // 只在「正文段落」里就地替换台词行；段落本身保留（React 重渲染时靠 data-bl 标记重建）。
    function currentSessionId() {
      try {
        const holder = document.querySelector('[data-conversation-session]')
        const id = holder && holder.getAttribute('data-conversation-session')
        return id ? String(id) : ''
      } catch { return '' }
    }


    // ── 装饰：只替换「那一颗台词文本节点」──────────────────────────────────────
    // 原则：对宿主 DOM 的改动越小越稳。这一段宿主管的容器（.dsh-tavern-story-body）
    // 会被它自己反复重画（引号着色 span、流式重绘、replaceChildren），
    // 谁去清空整段 textContent，谁的气泡就会被冲掉；冲掉之后如果还留了个
    // 「这段已经处理过」的标记，就再也不会重建——「新生成的不渲染、重启才渲染」就是这么来的。
    //
    // 所以这里学 dsh-bubble-quote-ink：定位到解析得通的「文本节点」，
    // 只把这一颗文本节点换成气泡元素，段落/容器/兄弟节点一概不碰。
    // 宿主重画时最多把文本节点还回来，下一轮扫描再接上，天然幂等、天然自愈。
    const BUBBLE_SRC_ATTR = 'data-bl-src'
    // 整块委托（宿主把一句台词拆成「文字 + <em> + 文字」）时，块内原始标记只有 innerHTML 存得全
    const BLOCK_HTML_ATTR = 'data-bl-html'
    // 自动分段把一行气泡切碎、由 mergeSplitBubbleBlocks 拼回时，气泡上记着被隐藏的后续块个数
    const MERGED_TAILS_ATTR = 'data-bl-merged-tails'

    // 宿主 EJS 模板层（.dsh-tavern-script-layer）不是旁路内容：它是原文层的克隆，
    // 一旦被脚本/着色改动就接管显示（layer 显示、原文层隐藏），用户看到的正文就在这里面。
    // 所以它和原文层一样要正常出气泡（0.5.12 起不再排除）。

    // 把一颗气泡拆回原文（开关关掉、配置改了要重画、宿主换内容时用）。
    // 还原必须一字不差：行尾换行、块内行内标记都要还回去，否则正文会慢慢走样。
    function dropBubble(wrap) {
      if (!wrap || !wrap.parentNode) return
      const backup = wrap.getAttribute(BLOCK_HTML_ATTR)
      const tailCount = Number(wrap.getAttribute(MERGED_TAILS_ATTR) || 0) || 0
      if (backup != null) {
        const parent = wrap.parentNode
        parent.innerHTML = backup
        if (tailCount > 0) restoreMergedTails(parent, tailCount)
        return
      }
      const src = wrap.getAttribute(BUBBLE_SRC_ATTR)
      const text = document.createTextNode(src == null ? '' : src)
      wrap.parentNode.replaceChild(text, wrap)
    }

    function restoreBubbles(scope) {
      const root = scope && scope.querySelectorAll ? scope : document
      for (const wrap of Array.from(root.querySelectorAll('.bl-bubbles[' + BUBBLE_SRC_ATTR + ']'))) dropBubble(wrap)
    }

    // 兜底：句子里带了 *斜体* 之类的行内标记时，宿主会把一句话拆成「文字 + <em> + 文字」，
    // 单个文本节点就不成句了。这时只允许在「整块就是这个说话人这一句」的段落上动手，
    // 条件收得很紧：块里除了行内标记不许有别的东西，块里也不许已经有气泡。
    const INLINE_TAGS = new Set(['SPAN', 'EM', 'STRONG', 'B', 'I', 'U', 'S', 'CODE', 'A', 'MARK', 'SMALL', 'SUP', 'SUB'])
    function blockPiecesOnly(el) {
      for (const child of el.childNodes) {
        if (child.nodeType === 3) continue
        if (child.nodeType !== 1) return false              // 注释、CDATA 之类一律不碰
        if (child.classList && child.classList.contains('bl-bubbles')) return false
        if (!INLINE_TAGS.has(child.tagName)) return false    // 遇到 p/div/br/img/iframe 就放弃
        if (!blockPiecesOnly(child)) return false
      }
      return true
    }

    function decorateBlock(el, sessionId) {
      if (!el || !el.closest || !el.closest('.dsh-tavern-story-body')) return false
      if (el.classList && el.classList.contains('bl-bubbles')) return false
      if (el.querySelector && el.querySelector('.bl-bubble')) return false
      if (!blockPiecesOnly(el)) return false
      const source = (el.textContent || '').trim()
      if (!source) return false
      const payload = bubblePayload(source)
      if (!payload) return false
      const wrap = buildBubble(payload, sessionId)
      wrap.setAttribute(BUBBLE_SRC_ATTR, source)
      wrap.setAttribute(BLOCK_HTML_ATTR, el.innerHTML)
      wrap.dataset.blVer = String(bubbleRenderVersion)
      // 块内清空再放气泡：这已经是「改得最多」的一档，只留给拆散的行内标记用。
      el.textContent = ''
      el.appendChild(wrap)
      return true
    }


    // 一颗文本节点里可能有：气泡嵌在旁白中间、气泡被软/硬换行拆成几截、一行好几条气泡。
    // 一律按括号结构切：气泡换气泡，其余是原文的精确切片——不 trim、不补字、不加 <br>。
    function decorateTextNode(textNode, sessionId) {
      const value = textNode.nodeValue || ''
      if (!value || !OPEN_HEADS().some((ch) => value.indexOf(ch) >= 0)) return false
      const parent = textNode.parentNode
      if (!parent) return false
      const pieces = scanPieces(value)
      if (!pieces.some((piece) => piece.kind === 'bubble')) return false
      // 围栏块（html / 代码）一律不碰，避免把围栏内容当正文重排
      if (pieces.some((piece) => piece.kind === 'html' || piece.kind === 'code')) return false
      const frag = document.createDocumentFragment()
      for (const piece of pieces) {
        if (piece.kind !== 'bubble') {
          if (piece.text) frag.appendChild(document.createTextNode(piece.text))
          continue
        }
        const wrap = buildBubble(
          { name: piece.name, action: piece.action, translation: piece.translation, text: piece.text },
          sessionId,
        )
        // 存原文里这一段（含括号、段间空白、行尾换行），还原时原样写回
        wrap.setAttribute(BUBBLE_SRC_ATTR, value.slice(piece.start, piece.end))
        wrap.dataset.blVer = String(bubbleRenderVersion)
        frag.appendChild(wrap)
      }
      parent.replaceChild(frag, textNode)
      return true
    }

    // 宿主「正文排版 → 自动分段」(layoutTavernProseText) 会把超过 40 字的段落按 。！？… 重新切块、
    // 用 \n\n 拼回去：一条 `〔名〕（动作）〈译文〉「台词」` 行就被拦腰切成 2~4 个 <p>，
    // 每一块单看都是残句，谁都匹配不上气泡，整条回落成原文（0.5.11 修）。
    // 这里按兄弟块把残句拼回整句：只在「块以格式开符起头、自身不成气泡、后续块不是新开的格式行」
    // 时往后累加文本；拼成完整一颗气泡才动手——首块换成气泡，被吃掉的后续块隐藏（原文不动，可还原）。
    const MERGE_BLOCK_TAGS = new Set(['P', 'DIV', 'LI'])
    const MERGE_TAIL_ATTR = 'data-bl-merged'
    const MERGE_MAX_FRAGMENTS = 8
    const MERGE_MAX_CHARS = 600

    function restoreMergedTails(el, count) {
      let sib = el && el.nextElementSibling
      let left = count
      while (sib && left > 0) {
        if (sib.getAttribute && sib.getAttribute(MERGE_TAIL_ATTR) === '1') {
          sib.removeAttribute(MERGE_TAIL_ATTR)
          if (sib.style) sib.style.display = ''
          left -= 1
        }
        sib = sib.nextElementSibling
      }
    }

    function mergeSplitBubbleBlocks(body, sessionId) {
      if (!body || !body.querySelectorAll) return 0
      let merged = 0
      const pairs = FORMAT_PAIRS()
      for (const el of Array.from(body.querySelectorAll('p, div, li'))) {
        if (!el || !el.parentNode) continue
        if (el.closest('.bl-bubbles')) continue
        if (el.getAttribute && el.getAttribute(MERGE_TAIL_ATTR) === '1') continue
        if (el.querySelector && el.querySelector('.bl-bubble, .bl-bubbles')) continue
        const text = (el.textContent || '').trim()
        if (!text || !pairs.some((pair) => text.startsWith(pair[0]))) continue
        if (bubblePayload(text)) continue
        let candidate = text
        const tails = []
        let sib = el.nextElementSibling
        let done = false
        while (sib && tails.length < MERGE_MAX_FRAGMENTS) {
          if (!MERGE_BLOCK_TAGS.has(sib.tagName)) break
          if (sib.closest('.bl-bubbles')) break
          if (sib.getAttribute && sib.getAttribute(MERGE_TAIL_ATTR) === '1') break
          if (sib.querySelector && sib.querySelector('.bl-bubble, .bl-bubbles')) break
          const next = (sib.textContent || '').trim()
          if (next) {
            if (pairs.some((pair) => next.startsWith(pair[0]))) break
            candidate += next
            if (candidate.length > MERGE_MAX_CHARS) break
            tails.push(sib)
            const payload = bubblePayload(candidate)
            if (payload) {
              const wrap = buildBubble(payload, sessionId)
              wrap.setAttribute(BUBBLE_SRC_ATTR, candidate)
              wrap.setAttribute(BLOCK_HTML_ATTR, el.innerHTML)
              wrap.setAttribute(MERGED_TAILS_ATTR, String(tails.length))
              wrap.dataset.blVer = String(bubbleRenderVersion)
              el.textContent = ''
              el.appendChild(wrap)
              for (const tail of tails) {
                tail.setAttribute(MERGE_TAIL_ATTR, '1')
                if (tail.style) tail.style.display = 'none'
              }
              merged += 1
              done = true
              break
            }
          }
          sib = sib.nextElementSibling
        }
        if (done) continue
      }
      return merged
    }

    function decorateBubbles(scope) {
      const sessionId = currentSessionId()
      if (!sessionId || !gameEnabled(sessionId)) { restoreBubbles(scope); return }
      const root = scope && scope.querySelectorAll ? scope : document
      const bodies = root.querySelectorAll('.dsh-tavern-story-body')
      if (!bodies.length) return
      // 1) 配置变了：先把旧气泡拆回文本，下面同一趟里按新配置重建。
      for (const wrap of Array.from(root.querySelectorAll('.bl-bubbles[' + BUBBLE_SRC_ATTR + ']'))) {
        if (wrap.dataset.blVer !== String(bubbleRenderVersion)) dropBubble(wrap)
      }
      // 2) 一趟扫完文本节点：只要含开符就交给装饰层按括号判定，先记账再动手（边扫边换会让 walker 失效）。
      const targets = []
      const openHeads = OPEN_HEADS()
      for (const body of bodies) {
        const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, null, false)
        let node = walker.nextNode()
        while (node) {
          const holder = node.parentElement
          const rawValue = node.nodeValue || ''
          if (holder && !holder.closest('.bl-bubbles')
            && !holder.closest('pre, code') && openHeads.some((ch) => rawValue.indexOf(ch) >= 0)) {
            targets.push(node)
          }
          node = walker.nextNode()
        }
      }
      for (const node of targets) {
        try { decorateTextNode(node, sessionId) } catch {}
      }
      // 2.5) 宿主的「正文排版 → 自动分段」会把一行气泡拦腰切成好几个 <p>（\n\n 分隔），
      //      逐块都成不了气泡；这里把残句按兄弟块拼回整句再出气泡。
      for (const body of bodies) {
        try { mergeSplitBubbleBlocks(body, sessionId) } catch {}
      }
      // 3) 兜底一档：整句被行内标记拆成好几截的，按「整块」处理（条件由 decorateBlock 收紧）。
      for (const body of bodies) {
        for (const el of body.querySelectorAll('p, div')) {
          if (el.closest('.bl-bubbles')) continue
          if (el.querySelector('.bl-bubble')) continue
          const text = (el.textContent || '').trim()
          if (!FORMAT_PAIRS().some((pair) => text.startsWith(pair[0]))) continue
          try { decorateBlock(el, sessionId) } catch {}
        }
      }
    }

    function mountBubbleDom(ctx) {
      if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return () => {}
      installVoiceDelegate()
      let scheduled = false
      let boundSession = ''
      // 素材库索引只在面板里被 useFigureRow 拉过；气泡这条路径没人拉，索引恒为空，
      // 于是头像、音色、素材自动色全部落空。挂载时先拉一次。
      try { ensureFigureIndex() } catch {}
      // 轮询等 tavernUi（不阻塞 apply），一拿到就把配置读回来。
      // 这段只能在挂载时注册一次：放进 run() 里会随每次 DOM 变动再注册一份，定时器越堆越多。
      ctx.effect(() => {
        let tries = 0
        const timer = setInterval(() => {
          tries += 1
          const ui = tavernUiRef()
          if (ui && typeof ui.callHost === 'function') {
            clearInterval(timer)
            loadConfig(true)
            // 挂载那一刻宿主通道可能还没挂上，索引会失败并进冷却；桥接就绪后补一次。
            try { ensureFigureIndex() } catch {}
          } else if (tries >= 120) clearInterval(timer)
        }, 500)
        return () => clearInterval(timer)
      }, 'dsh-bubble-lite: ui bridge wait')
      const run = () => {
        scheduled = false
        try {
          try { detectBuiltinBubbles() } catch {}
          const sid = currentSessionId()
          if (sid && sid !== boundSession) {
            boundSession = sid
            watchGameState(sid)
          }
      loadConfig()
          decorateBubbles(document)
        } catch {}
      }
      const schedule = () => {
        if (scheduled) return
        scheduled = true
        if (typeof queueMicrotask === 'function') queueMicrotask(run)
        else setTimeout(run, 0)
      }
      const observer = new MutationObserver((records) => {
        for (const record of records) {
          if (record.type === 'characterData') { schedule(); return }
          if (record.addedNodes && record.addedNodes.length) { schedule(); return }
        }
      })
      observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true })
      schedule()
      return () => observer.disconnect()
    }

    // ── 样式（复刻 DSHT 气泡观感，类名独立避免互相干扰） ──────────────────────
    const CSS = `
/* 骨架直接用原生气泡类名（.fork-bubbles / .fork-bubble / .fork-bubble-avatar / …），
   这里只补原生气泡没有的三样：动作表情行、ヨミ行、语音按钮。 */
/* 不再往宿主段落上挂 .bl-host：气泡是顶掉「那一颗台词文本节点」塞进去的，
   外层 <p>/<div> 是宿主的，间距交给它自己的段落 margin。 */
/* 特异性提到 0,1,1：宿主有 .fork-bubbles{gap:.8em}（0,1,0），我们的行容器同时带
   fork-bubbles / bl-bubbles 两个类，光靠文档顺序不稳（宿主随时可能在后面再插一条 style）。 */
body .bl-bubbles{display:flex;flex-direction:column;gap:var(--bl-gap,1.15em);margin:0}
/* 单颗气泡的容器里只有一个子元素：flex 的 gap 没有第二项可分配，改多少都不会动。
   原文层每命中一句就 buildBubble 出一个容器（BubbleMarkerView 一次一颗），走的就是这一类。
   所以这类容器不用 gap，改用上下 padding 承担间距——相邻两颗各出一半，合计正好一个 gap，
   而且 padding 不参与 margin 合并，不会被宿主段落的 margin 吃掉或放大。 */
body .bl-bubbles.bl-single{gap:0;padding-block:calc(var(--bl-gap,1.15em) / 2)}
/* solid：交给原生 .fork-bubble-avatar-ph（方框 4.2em/1.3、字号 1.3em、白字），一个属性都不覆盖。
   其余字效共用一套骨架：底板画在 .bl-avatar 自身，纹理画在 ::after，字画在 ::before（content 取 data-initial）。
   不碰 font-size：头像盒的 em 跟着它走，改一次盒就缩一次。 */
body[data-bl-avatar]:not([data-bl-avatar="solid"]) .bl-avatar{
  /* 不裁切：气泡 DOM 全是我们自己搭的，需要圆角的只有真实头像那张 <img>，
     所以把裁切从盒子挪到图片自己身上（见下面 .fork-bubble-avatar>img 那条）。
     盒子一旦 overflow:hidden，右下角探出的朗读键、以及各档的投影都会被削平——
     用户反复指出的「边缘截断 / 按钮被切断」根子都在这里。 */
  position:relative;overflow:visible;isolation:isolate;
  /* 统一的一层落地投影：方向和内置气泡一致（只往下、偏软），各档只叠内侧斜面、不再各写一套外投影。
     之前每档外投影的偏移/模糊/浓度都不一样，摆在同一条气泡列里就忽轻忽重，像贴错了层。 */
  --bl-av-shadow:
    0 1px 2px rgb(0 0 0 / .1),
    0 3px 6px -2px rgb(0 0 0 / .16),
    0 8px 18px -10px rgb(0 0 0 / .2);
  color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important}
/* 圆角交给图片自己：继承头像盒的 border-radius，四角依旧圆润，但盒子不再需要裁切。
   占位头像（没有 img）全靠 ::before/::after，本来就在框内，也不需要裁。 */
.bl-bubble .fork-bubble-avatar{overflow:visible}
/* 裁切真凶（2026-12-11 定案）：内置 bundle 里有
   body.dsh-tavern-shell-active [data-slot="conversation.view"] .dsh-tavern-assistant .fork-bubbles>*{content-visibility:auto;contain-intrinsic-size:auto 120px}
   这条会命中我们每个行盒子 .fork-bubble.bl-bubble。content-visibility:auto 会隐式生成
   layout/style/paint 三种包含，而 paint 包含会把「后代」的绘制裁到自身 padding box ——
   头像的 box-shadow、探出的朗读键都算后代内容，于是被行盒子边界削平。
   注意：它裁的是后代的盒子，元素自己的 background 与 box-shadow 不受影响，所以从外面怎么查
   祖先 overflow 都查不到（全家 visible），抬 z-index 也没用。
   之前用 padding:0 12px 12px 0 兜底，正好只补了右下，左侧和上侧是 0，所以用户看到
   「左边和上面也被截断」。现在直接把这层包含关掉，不再靠留白去躲。 */
body.dsh-tavern-shell-active [data-slot="conversation.view"] .dsh-tavern-assistant .fork-bubbles>.bl-bubble,
.bl-bubble{
  content-visibility:visible!important;contain:none!important}
.bl-bubble .fork-bubble-avatar>img{border-radius:inherit}
body[data-bl-avatar]:not([data-bl-avatar="solid"]) .bl-avatar::before{
  content:attr(data-initial);position:absolute;inset:0;z-index:2;
  display:grid;place-items:center;pointer-events:none;
  font:800 1.2em/1 var(--fork-font-reading,serif);letter-spacing:.01em}
body[data-bl-avatar]:not([data-bl-avatar="solid"]) .bl-avatar::after{
  content:"";position:absolute;inset:0;z-index:1;pointer-events:none;border-radius:inherit}
/* ① ② 原 seal / ink：2026-12-11 从 _backup-20261211-044757 逐字回填（用户要求原有三档保持部署版原样）。
   适配两处：overflow 一律 visible（全档统一不裁切，圆角由 <img> 自己负责）；
   font 行加 !important（新增骨架选择器特异性更高，不加会被 1.2em 顶掉）。其余数值一字未动。 */
/* 艺术字外框：内描边色环 + 底部内阴影 + 落地投影，数值逐字取 dsh-bubble-quote-ink 的
   avatarCss()（环 62%、内阴影 55% / -8px 16px -10px、投影 rgb(0 0 0 / .15)）。
   不碰 font-size：头像盒的 em 跟着它走，改一次盒就缩一次（改成 1em 时盒从 92.4 掉到 51.3）。
   字形 1.95em 照抄 ink 的 NO_PH_SCALE：ink 注释写明 1.5em 是宿主占位 1.3em 内的值，等价 1.3×1.5=1.95em；本机 em 基准 39.6px → 字 77.2px，占 92.4px 盒 84%，
 */
body[data-bl-avatar="seal"] .bl-avatar,
body[data-bl-avatar="ink"] .bl-avatar,
body[data-bl-avatar="inkline"] .bl-avatar{position:relative;overflow:visible;
  box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--bubble-color) 62%,transparent),
    inset 0 -8px 16px -10px color-mix(in srgb,var(--bubble-color) 55%,transparent),
    0 1px 3px rgb(0 0 0 / .15)}
/* seal ＝ 凸起浮雕（凸版质感）：
   底走 8%→20% 的上下渐变（上亮下略沉），加「上沿 1.5px 白高光 + 下沿内阴影 + 内描边 1px + 外投影 + 底部 1px 亮线」，
   视觉上整块从气泡里鼓出来；
   字取角色色与底色的中间调实心，配「左上 1.5px 白高光 + 右下 1.5px 暗影」双投影，
   光从左上来，字面因此凸起。字重/字号/字体/居中与另两档同源，只换画法。 */
body[data-bl-avatar="seal"] .bl-avatar{
  background:linear-gradient(180deg,
    color-mix(in srgb,var(--bubble-color) 8%,var(--fk-current-bgSolid,Canvas)) 0%,
    color-mix(in srgb,var(--bubble-color) 20%,var(--fk-current-bgSolid,Canvas)) 100%)!important;
  color:transparent!important;-webkit-text-fill-color:transparent!important;
  box-shadow:
    inset 0 1.5px 0 rgb(255 255 255 / .9),
    inset 0 -2px 3px color-mix(in srgb,var(--bubble-color) 30%,transparent),
    inset 0 0 0 1px color-mix(in srgb,var(--bubble-color) 34%,transparent),
    0 2px 4px rgb(0 0 0 / .16),
    0 1px 0 rgb(255 255 255 / .55)}
body[data-bl-avatar="seal"] .bl-avatar::before{content:attr(data-initial);position:absolute;inset:0;
  display:grid;place-items:center;font:700 1.08em/1 var(--fork-font-reading,serif)!important;
  color:color-mix(in srgb,var(--bubble-color) 58%,var(--fk-current-bgSolid,Canvas));
  -webkit-text-fill-color:currentColor;
  text-shadow:
    -1.5px -1.5px 0 rgb(255 255 255 / .95),
    1.5px 1.5px 1px color-mix(in srgb,var(--bubble-color) 45%,transparent);
  pointer-events:none}
/* ink ＝ 严格照抄 dsh-bubble-quote-ink 的 avatarCss()：
   底 radial-gradient(135% 125% at 30% 18%, 34% → 10%)；
   字 linear-gradient(170deg, 40% CanvasText → 100% 角色色) + background-clip:text；
   投影 0 1px 0 color-mix(角色色 28%, Canvas)。
   本渲染层对伪元素不填 clip，实际呈现就是“透明填充 + 1px 底面暗影勾出的细轮廓”，
   这正是参考插件在本机的真实观感，故此处按真实结果写，不再追求填色。 */
body[data-bl-avatar="ink"] .bl-avatar{background:radial-gradient(135% 125% at 30% 18%,
  color-mix(in srgb,var(--bubble-color) 34%,var(--fk-current-bgSolid,Canvas)) 0%,
  color-mix(in srgb,var(--bubble-color) 10%,var(--fk-current-bgSolid,Canvas)) 72%)!important;
  color:transparent!important;-webkit-text-fill-color:transparent!important}
body[data-bl-avatar="ink"] .bl-avatar::before{content:attr(data-initial);position:absolute;inset:0;
  display:grid;place-items:center;font:700 1.08em/1 var(--fork-font-reading,serif)!important;
  /* 字心必须留空：本渲染层对伪元素不填 background-clip:text，照抄渐变只会得到一片空白。
     空心的轮廓改用 1px 描边勾出来，色相仍在 ink 的色域里——40% 角色色混 CanvasText 到纯角色色，
     不往 --fk-current-fg 墨黑里掺（掺了会发灰发脏，和参考图的紫/青线不是一回事）。 */
  color:transparent!important;-webkit-text-fill-color:transparent!important;
  -webkit-text-stroke:1px color-mix(in srgb,var(--bubble-color) 82%,CanvasText);
  text-shadow:0 1px 0 color-mix(in srgb,var(--bubble-color) 28%,Canvas);
  pointer-events:none}
/* ②b inkline ＝ 对齐 dsh-bubble-quote-ink 的「原 ink」观感（见 对照-原版vs回填-20261211.png 左一）。
   原版两件事：
   ① 底板 radial-gradient(135% 125% at 30% 18%, 角色色34% → 10%) + 细环 inset 1.5px/62%
      + 内阴影 -8px 16px -10px/55% + 落地 0 1px 3px/.15；
   ② 字是**空心细线轮廓**，不是实心：字心留空，1px 描边勾轮廓，再压 0 1px 0 的 28% 角色色淡影。
   上一版误用 background-clip:text 把字填实，笔画变粗，用户读成「样式不一致」+「字大了」，已废弃。
   字号：1.08em。⚠ 实测口径纠正——真机里头像元素没有 .fork-bubble-avatar-ph，em 基数是气泡正文字号
   （39.6px），不是 mock 里算的 28.6px；所以 1.5em 在真机是 59.4px（占盒 0.56，就是「又大又厚」），
   1.08em≈42.8px，墨迹 37.7px，正好占 92.4px 盒的 0.41，与用户认定的正确版实机截图一致。 */
body[data-bl-avatar="inkline"] .bl-avatar{background:radial-gradient(135% 125% at 30% 18%,
  color-mix(in srgb,var(--bubble-color) 34%,var(--fk-current-bgSolid,Canvas)) 0%,
  color-mix(in srgb,var(--bubble-color) 10%,var(--fk-current-bgSolid,Canvas)) 72%)!important;
  box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--bubble-color) 62%,transparent),
    inset 0 -8px 16px -10px color-mix(in srgb,var(--bubble-color) 55%,transparent),
    0 1px 3px rgb(0 0 0 / .15)!important;
  color:transparent!important;-webkit-text-fill-color:transparent!important}
body[data-bl-avatar="inkline"] .bl-avatar::before{content:attr(data-initial);position:absolute;inset:0;
  display:grid;place-items:center;
  /* 照抄 dsh-bubble-quote-ink 的 avatarCss().avatarGlyph（渐变填色机制一模一样），
     只把字号从 ink 的 1.5em 收到 1.09em —— 1.5em 在 81px 头像框里墨迹宽占 0.68，
     而用户实机基准（901e9430）量出来是 0.469，1.09em 才精确对位。
     ink 看着「细、淡」的真正机制（此前一直误判为空心描边）：
       1) 字重是 700，并不细；
       2) 颜色是 linear-gradient(170deg, 角色色40%+CanvasText → 角色色)，
          上半段深墨、下半段直接等于角色色本身；
       3) 底板又是同一角色色的淡径向渐变，于是字形下半截几乎融进底色，只剩上半截可见。 */
  font:700 1.09em/1 var(--fork-font-reading,serif)!important;
  background:linear-gradient(170deg,
    color-mix(in srgb,var(--bubble-color,CanvasText) 40%,CanvasText) 0%,
    var(--bubble-color,CanvasText) 100%)!important;
  -webkit-background-clip:text!important;
  background-clip:text!important;
  color:transparent!important;
  -webkit-text-fill-color:transparent!important;
  -webkit-text-stroke:0!important;
  filter:none!important;
  text-shadow:0 1px 0 color-mix(in srgb,var(--bubble-color,Canvas) 28%,Canvas);
  pointer-events:none}
/* ③ relief ＝ 凸出浮雕：底板整块从气泡里顶出来，字面再浮在底板上。
   光固定从左上来——上沿 2px 白高光、右/下沿压角色色深边、外投影落地；
   字用「左上白高光 + 右下硬投影」堆出实体厚度，字色取角色色压深一档。 */
body[data-bl-avatar="relief"] .bl-avatar{
  background:linear-gradient(180deg,
    color-mix(in srgb,var(--bubble-color) 30%,var(--fk-current-bgSolid,Canvas)) 0%,
    color-mix(in srgb,var(--bubble-color) 62%,var(--fk-current-bgSolid,Canvas)) 100%)!important;
  box-shadow:
    inset 0 2px 0 rgb(255 255 255 / .98),
    inset 2px 0 1px rgb(255 255 255 / .6),
    inset 0 -3px 5px -2px color-mix(in srgb,var(--bubble-color) 75%,#000),
    inset -2px 0 3px -2px color-mix(in srgb,var(--bubble-color) 60%,#000),
    inset 0 0 0 1px color-mix(in srgb,var(--bubble-color) 55%,transparent),
    var(--bl-av-shadow)}
body[data-bl-avatar="relief"] .bl-avatar::before{
  color:color-mix(in srgb,var(--bubble-color) 58%,var(--fk-current-fg,#111))!important;
  -webkit-text-fill-color:currentColor!important;
  text-shadow:
    -1px -1px 0 rgb(255 255 255 / .98),
    0 0 1px rgb(255 255 255 / .85),
    1px 1px 0 color-mix(in srgb,var(--bubble-color) 40%,#000),
    2px 2px 1px rgb(0 0 0 / .3),
    0 4px 6px rgb(0 0 0 / .28)}
/* ④ engrave ＝ 阴刻：反向打光，字陷进底板。
   底板上沿压暗、下沿提亮；字压深，上缘 1px 白高光勾出凹陷边。 */
body[data-bl-avatar="engrave"] .bl-avatar{
  background:linear-gradient(180deg,
    color-mix(in srgb,var(--bubble-color) 42%,var(--fk-current-bgSolid,Canvas)) 0%,
    color-mix(in srgb,var(--bubble-color) 20%,var(--fk-current-bgSolid,Canvas)) 100%)!important;
  box-shadow:
    inset 0 2px 4px -1px rgb(0 0 0 / .38),
    inset 0 -1px 0 rgb(255 255 255 / .65),
    inset 0 0 0 1px color-mix(in srgb,var(--bubble-color) 40%,transparent),
    var(--bl-av-shadow)}
body[data-bl-avatar="engrave"] .bl-avatar::before{
  color:color-mix(in srgb,var(--bubble-color) 52%,#000)!important;
  -webkit-text-fill-color:currentColor!important;
  text-shadow:
    0 1px 0 rgb(255 255 255 / .95),
    0 2px 3px rgb(255 255 255 / .45),
    0 -1px 1px rgb(0 0 0 / .65),
    0 -2px 2px rgb(0 0 0 / .3)}
/* ⑤ gold ＝ 烫金箔：金实色 + 上缘白高光 / 下缘深金暗边堆出箔片厚度，底板压成暖褐让金跳出来。
   不用 background-clip:text：该画法在本渲染层不填色，字会变镂空（老 ink 档就是这么废的）。 */
body[data-bl-avatar="gold"] .bl-avatar{
  background:radial-gradient(125% 115% at 28% 12%,
    color-mix(in srgb,#6e4c12 62%,var(--fk-current-bgSolid,Canvas)) 0%,
    color-mix(in srgb,#1d1408 88%,var(--fk-current-bgSolid,Canvas)) 100%)!important;
  box-shadow:
    inset 0 0 0 1px rgb(255 214 120 / .5),
    inset 0 -6px 12px -8px #000,
    var(--bl-av-shadow)}
body[data-bl-avatar="gold"] .bl-avatar::before{
  color:#f6cd58!important;
  -webkit-text-fill-color:currentColor!important;
  /* 不给 text-stroke：中文细笔画被 1px 描边啃掉一半，字会发黑发糊，边缘改用 0 模糊的投影勾 */
  text-shadow:
    0 -1px 0 rgb(255 246 205 / .95),
    0 -2px 1px rgb(255 226 150 / .6),
    0 1px 0 rgb(138 95 20 / .95),
    0 2px 2px rgb(70 46 6 / .9),
    0 3px 3px rgb(0 0 0 / .45)}
/* ⑥ chrome ＝ 镀铬镜面：银白实色 + 上白下黑的双层斜面，底板近黑蓝，反差拉满。 */
body[data-bl-avatar="chrome"] .bl-avatar{
  background:linear-gradient(160deg,#0d1114 0%,#4c5763 48%,#0a0d10 100%)!important;
  box-shadow:
    inset 0 1px 0 rgb(220 235 250 / .55),
    inset 0 0 0 1px rgb(170 195 220 / .4),
    inset 0 -8px 14px -10px #000,
    var(--bl-av-shadow)}
body[data-bl-avatar="chrome"] .bl-avatar::before{
  color:#f7fbff!important;
  -webkit-text-fill-color:currentColor!important;
  text-shadow:
    0 0 1px rgb(8 12 16 / .55),
    0 -2px 0 rgb(255 255 255 / .95),
    0 -3px 2px rgb(190 225 255 / .6),
    0 2px 0 rgb(12 17 22 / .95),
    0 3px 3px rgb(0 0 0 / .65)}
/* ⑦ neon ＝ 霓虹灯管：暗底，字心提亮近白，外面四层同色辉光，底板留一圈内发光。 */
body[data-bl-avatar="neon"] .bl-avatar{
  background:radial-gradient(120% 110% at 50% 45%,
    color-mix(in srgb,var(--bubble-color) 30%,#06070a) 0%,
    #040507 100%)!important;
  box-shadow:
    inset 0 0 12px -2px color-mix(in srgb,var(--bubble-color) 80%,#fff),
    inset 0 0 0 1px color-mix(in srgb,var(--bubble-color) 55%,#fff),
    var(--bl-av-shadow)}
body[data-bl-avatar="neon"] .bl-avatar::before{
  color:color-mix(in srgb,var(--bubble-color) 30%,#fff)!important;
  -webkit-text-fill-color:currentColor!important;
  text-shadow:
    0 0 2px #fff,
    0 0 7px color-mix(in srgb,var(--bubble-color) 55%,#fff),
    0 0 16px color-mix(in srgb,var(--bubble-color) 85%,#fff),
    0 0 26px var(--bubble-color),
    0 0 38px color-mix(in srgb,var(--bubble-color) 70%,transparent)}
/* ⑧ glass ＝ 水晶玻璃：玻璃片底（左上高光、右下角色色），字半透明白，靠底面实影保证可读。 */
body[data-bl-avatar="glass"] .bl-avatar{
  background:linear-gradient(150deg,
    color-mix(in srgb,#ffffff 66%,var(--bubble-color)) 0%,
    color-mix(in srgb,var(--bubble-color) 58%,#ffffff) 50%,
    color-mix(in srgb,var(--bubble-color) 78%,#e8f4ff) 100%)!important;
  box-shadow:
    inset 0 1px 0 rgb(255 255 255 / .98),
    inset 0 -1px 0 rgb(255 255 255 / .5),
    inset 0 0 0 1px rgb(255 255 255 / .6),
    inset 0 -10px 16px -12px color-mix(in srgb,var(--bubble-color) 70%,#000),
    var(--bl-av-shadow)}
body[data-bl-avatar="glass"] .bl-avatar::before{
  color:rgb(255 255 255 / .97)!important;
  -webkit-text-fill-color:currentColor!important;
  text-shadow:
    0 1px 0 rgb(0 0 0 / .55),
    0 2px 4px rgb(0 0 0 / .42),
    0 0 10px rgb(255 255 255 / .45)}
/* ⑨ sticker ＝ 贴纸：白描边字 + 纸白底板，贴纸感靠内圈白环和底部一点点厚度，
   不再用「3px 实心色条」当厚度——那条硬边在气泡里像头像被切掉一截。 */
body[data-bl-avatar="sticker"] .bl-avatar{
  background:linear-gradient(180deg,#ffffff 0%,
    color-mix(in srgb,var(--bubble-color) 22%,#fff) 100%)!important;
  box-shadow:
    inset 0 0 0 1px rgb(255 255 255 / .95),
    inset 0 -2px 0 color-mix(in srgb,var(--bubble-color) 16%,#fff),
    var(--bl-av-shadow)}
body[data-bl-avatar="sticker"] .bl-avatar::before{
  color:color-mix(in srgb,var(--bubble-color,#888) 78%,#101014)!important;
  -webkit-text-fill-color:currentColor!important;
  /* 八向白描边（不用 text-stroke：描边居中会啃掉字心，且 paint-order 在 CSS 文本上不稳）。
     描边宽度收到 1px 级：2px 会把「露」「曦」这类多笔画字的心糊死。 */
  text-shadow:
    -1px 0 0 #fff,1px 0 0 #fff,0 -1px 0 #fff,0 1px 0 #fff,
    -.8px -.8px 0 #fff,.8px -.8px 0 #fff,-.8px .8px 0 #fff,.8px .8px 0 #fff,
    0 3px 0 rgb(0 0 0 / .2);
  /* 白描边在浅底会和底板糊在一起，补一圈极淡外缘把贴纸边界勾出来 */
  filter:drop-shadow(0 0 1px rgb(0 0 0 / .32))}
/* ⑩ outline ＝ 空心描边（历史 ink 档的正确做法：老写法靠 background-clip:text 填色，在本渲染层不填，
   字心直接镂空。这里改成「字心留空 + 1.25px 描边勾边」，本来就该是空心的，不存在填色问题）。 */
body[data-bl-avatar="outline"] .bl-avatar{
  background:color-mix(in srgb,var(--bubble-color) 14%,var(--fk-current-bgSolid,Canvas))!important;
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb,var(--bubble-color) 34%,transparent),
    var(--bl-av-shadow)}
body[data-bl-avatar="outline"] .bl-avatar::before{
  color:transparent!important;
  -webkit-text-fill-color:transparent!important;
  -webkit-text-stroke:1.25px color-mix(in srgb,var(--bubble-color) 88%,#1b1b22);
  /* 描边会吃掉中文细笔画的外缘，补一层同色低强度辉光把字形撑回来 */
  text-shadow:0 0 5px color-mix(in srgb,var(--bubble-color) 30%,transparent)}
/* 底板纹理：只叠一层半透明图案，不动字、不动底板底色，所以任意字效都能配。
   默认（soft / 未设）＝ 一层左上冷光，给底板一点体积感。 */
body[data-bl-avatar]:not([data-bl-avatar-bg]) .bl-avatar::after{
  background:radial-gradient(120% 100% at 30% 12%,rgb(255 255 255 / .3),transparent 62%);
  opacity:.6}
body[data-bl-avatar-bg="metal"] .bl-avatar::after{
  background:
    repeating-linear-gradient(0deg,rgb(255 255 255 / .2) 0 1px,transparent 1px 2px),
    linear-gradient(112deg,transparent 26%,rgb(255 255 255 / .55) 42%,transparent 56%);
  opacity:.85;mix-blend-mode:screen}
body[data-bl-avatar-bg="nebula"] .bl-avatar::after{
  background:
    radial-gradient(60% 55% at 24% 26%,color-mix(in srgb,var(--bubble-color) 80%,#fff) 0%,transparent 68%),
    radial-gradient(65% 60% at 78% 74%,color-mix(in srgb,var(--bubble-color) 55%,#000) 0%,transparent 70%),
    radial-gradient(circle 1.6px at 20% 72%,#fff 60%,transparent 61%),
    radial-gradient(circle 1.2px at 63% 20%,#fff 60%,transparent 61%),
    radial-gradient(circle 1.4px at 83% 46%,#fff 60%,transparent 61%),
    radial-gradient(circle 1px at 44% 84%,#fff 60%,transparent 61%);
  opacity:.95}
body[data-bl-avatar-bg="paper"] .bl-avatar::after{
  background:
    repeating-linear-gradient(45deg,rgb(0 0 0 / .06) 0 1px,transparent 1px 4px),
    repeating-linear-gradient(-45deg,rgb(255 255 255 / .5) 0 1px,transparent 1px 5px);
  opacity:.85;mix-blend-mode:multiply}
body[data-bl-avatar-bg="holo"] .bl-avatar::after{
  background:conic-gradient(from 210deg at 50% 50%,
    rgb(255 0 128 / .5),rgb(255 190 0 / .5),rgb(0 245 170 / .5),
    rgb(0 170 255 / .5),rgb(160 0 255 / .5),rgb(255 0 128 / .5));
  mix-blend-mode:overlay;opacity:.8}/* 名字：字体与配色一律交回内置，一个属性都不覆盖。
   .fork-bubble-ch（首字）/ .fork-bubble-cs（第三字）取 --bubble-name-ink＝角色色，
   其余字落 .fork-bubble-name 的 color:var(--fork-ink)＝墨色——名字本来就是两色，
   把整串刷成一个颜色是错的，已删除那条规则。 */
/* 台词行的墨色与字号由我们钉死，防止卡片主题或其它插件的正文样式串进来 */
/* 台词行不再覆盖原生排版（原生已是 1em/1.5 + inherit）；只有「」这段刻意加粗，颜色跟角色。 */
.bl-quote{white-space:pre-wrap;font-weight:500}
/* 成对 *…* 的口径：只换字形，不改字、不改色；动作胶囊里也一样 */
.bl-quote .bl-em,.fork-bubble-mood .bl-em{font-style:italic;font-weight:inherit;color:inherit}
.bl-preview{padding:.2em 0 .4em;line-height:1.5}
.bl-raw{white-space:pre-wrap}
/* 动作表情沿用内置 .fork-bubble-mood 的胶囊形状、内边距与字号，只把字色压灰：
   内置是 --mood-color 62% 混前景（偏彩），这里只留 10% 角色色、其余全走中灰，色相几乎褪尽。
   底色仍是内置的 14% 情绪色，不动。 */
.bl-bubble .fork-bubble-mood{
  color:color-mix(in srgb,var(--mood-color,var(--bubble-color)) 10%,
    var(--fk-current-fgMuted,color-mix(in srgb,var(--fork-ink,#141413) 55%,var(--fk-current-bgSolid,#fff))))!important}
/* 朗读键：内置把整套几何（30px 命中区 / 22px 圆盘 / 三道声波 / 悬停 / is-current）
   全部写在 .fork-bubble-portrait>.fork-voice-button 这条选择器上，所以不能直接搬到别处；
   而挂在 portrait 下时，绘制会被削在「头像框底边」那条线上（圆盘下半切平；用 30px 红色方块
   做对照同样被切；把 portrait 内边距加到 10px 也不动），改成头像盒的子节点就完全正常。
   于是把按钮挂进 avatar（见 buildBubble），几何自己写一份等价的：尺寸、圆盘、图标、悬停、
   focus 环、is-current 全部照内置对齐，只把圆盘的配色/厚度重做成有立体感的一枚。
   偏移照内置 -3px 减命中区差的一半，用 --voice-hit/--voice-disc 算，粗指针自动换 24/36。 */
.bl-bubble .fork-bubble-avatar{position:relative}
.bl-bubble .fork-bubble-avatar>.fork-voice-button{
  --voice-disc:22px;--voice-hit:30px;
  --voice-chip:var(--fk-current-bgSolid,Canvas);
  --voice-chip-ink:var(--fk-current-fg,CanvasText);
  /* 玻璃底色：奶油实底掺一点角色色，避免纯白；下面再用 alpha 稀释出玻璃感。 */
  --bl-glass:color-mix(in srgb,var(--voice-chip,Canvas) 86%,var(--bubble-color,CanvasText));
  position:absolute;z-index:3!important;
  right:calc(-3px - (var(--voice-hit) - var(--voice-disc)) / 2);
  bottom:calc(-3px - (var(--voice-hit) - var(--voice-disc)) / 2);
  display:grid;place-items:center;box-sizing:border-box;
  width:var(--voice-hit);height:var(--voice-hit);
  min-width:0;min-height:0;max-width:none;max-height:none;
  margin:0;padding:0;border:0;border-radius:50%;outline:none;
  background:transparent;box-shadow:none;filter:none;transform:none;opacity:1;
  color:color-mix(in srgb,var(--voice-chip-ink,CanvasText) 88%,var(--bubble-color,CanvasText));font:400 0/0 var(--fork-font-ui,sans-serif);
  letter-spacing:0;text-indent:0;appearance:none;-webkit-appearance:none;
  -webkit-tap-highlight-color:transparent;touch-action:manipulation;cursor:pointer}
.bl-bubble .fork-bubble-avatar>.fork-voice-button>svg{
  position:relative;display:block;width:13px;height:13px;margin:0;pointer-events:none;
  /* 图标墨迹不居中：viewBox 0 0 12 12，扬声器 + 两道声波的实际墨迹 bbox 是 x 2→10.91、y 2→10，
     中心 (6.457, 6) —— 横向比画布中心偏右 0.457 单位，纵向正好。直接摆正会看着「往右飘」，
     所以按 13px 渲染尺寸补偿 0.457 × 13/12 ≈ 0.5px。 */
  transform:translateX(-0.5px)}
/* 圆盘：厚玻璃小钮。
   两个极端都试过且都被否决：近白盘面 + 近白外圈 → 一圈白边（像贴纸边）；深墨实心盘 → 彩色头像上一块黑补丁。
   现在盘面几乎做实（96%→84%），透光感全部交给 backdrop 模糊和顶部高光，不再靠低 alpha；
   立体感靠「顶部 1px 高光 + 底部 1px 暗线 + 三层落影」，落影加大加深，让它真的浮在头像角上。 */
.bl-bubble .fork-bubble-avatar>.fork-voice-button::before{
  content:"";position:absolute;top:50%;left:50%;box-sizing:border-box;
  width:var(--voice-disc);height:var(--voice-disc);
  margin:calc(var(--voice-disc) / -2) 0 0 calc(var(--voice-disc) / -2);
  border:0;border-radius:50%;
  background:linear-gradient(168deg,
    color-mix(in srgb,var(--bl-glass) 96%,transparent) 0%,
    color-mix(in srgb,var(--bl-glass) 84%,transparent) 100%);
  -webkit-backdrop-filter:blur(9px) saturate(1.55);
  backdrop-filter:blur(9px) saturate(1.55);
  box-shadow:
    inset 0 1px 0 rgb(255 255 255 / .58),
    inset 0 -1px 0 rgb(0 0 0 / .1),
    0 1px 2px rgb(0 0 0 / .2),
    0 3px 8px -1px rgb(0 0 0 / .3),
    0 6px 14px -4px rgb(0 0 0 / .24);
  transition:background .12s,box-shadow .12s}
.bl-bubble .fork-bubble-avatar>.fork-voice-button.is-current::before,
.bl-bubble .fork-bubble-avatar>.fork-voice-button[data-voice-state="playing"]::before{
  background:linear-gradient(168deg,
    color-mix(in srgb,var(--bubble-color,CanvasText) 52%,transparent) 0%,
    color-mix(in srgb,var(--bubble-color,CanvasText) 34%,transparent) 100%);
  box-shadow:
    inset 0 1px 0 rgb(255 255 255 / .55),
    inset 0 -1px 0 rgb(0 0 0 / .1),
    0 0 0 1.5px color-mix(in srgb,var(--bubble-color,CanvasText) 62%,transparent),
    0 1px 2px rgb(0 0 0 / .2),
    0 3px 8px -1px rgb(0 0 0 / .3),
    0 6px 14px -4px rgb(0 0 0 / .24)}
.bl-bubble .fork-bubble-avatar>.fork-voice-button:focus-visible::before{
  outline:2px solid var(--voice-chip-ink);outline-offset:2px}
@media(hover:hover){
  .bl-bubble .fork-bubble-avatar>.fork-voice-button:hover:not(:disabled)::before{
    background:linear-gradient(168deg,
      color-mix(in srgb,var(--bl-glass) 96%,transparent) 0%,
      color-mix(in srgb,var(--bl-glass) 80%,transparent) 100%)}
  .bl-bubble .fork-bubble-avatar>.fork-voice-button:hover:not(:disabled){
    color:color-mix(in srgb,var(--voice-chip-ink,CanvasText) 94%,var(--bubble-color,CanvasText))}}
@media(pointer:coarse),(max-width:720px){
  .bl-bubble .fork-bubble-avatar>.fork-voice-button{--voice-disc:24px;--voice-hit:36px}}
/* 「译」＝台词行尾的小胶囊，尺寸照 .fork-bubble-mood（.65em/1.5、padding .05em .5em、圆角 999px），
   颜色走主题中性色，不跟随角色色：淡墨底 + 次级墨字。 */
.bl-tr-toggle{flex:none;margin:0 0 0 .5em;padding:.05em .5em;border:0;border-radius:999px;
  background:color-mix(in srgb,var(--fk-current-fg,var(--fork-ink)) 8%,transparent);
  color:var(--fk-current-fgMuted,var(--fork-ink-3,#8a8a8a));
  font:500 .65em/1.5 var(--fork-font-ui,inherit);cursor:pointer;
  transition:background-color .12s,color .12s;vertical-align:baseline}
.bl-tr-toggle:hover{background:color-mix(in srgb,var(--fk-current-fg,var(--fork-ink)) 14%,transparent);
  color:var(--fk-current-fg,var(--fork-ink))}
.bl-tr-toggle[aria-expanded="true"]{background:color-mix(in srgb,var(--fk-current-fg,var(--fork-ink)) 20%,transparent);
  color:var(--fk-current-fg,var(--fork-ink))}
/* 展开的译文另起一块，缩进对齐台词；字号跟正文，只压一点对比度。 */
.bl-tr-panel{margin:.4em 0 0;padding:0 0 0 .1em;
  color:var(--fk-current-fgMuted,var(--fork-ink-3,#8a8a8a));font-size:.92em;line-height:1.6}
/* 译文本身是「行内」的：后面那颗胶囊要接着最后一句排，不能另起一行。 */
.bl-tr-text{display:inline;white-space:pre-wrap}
/* 「原／译」：照「译」胶囊的做法，贴在行的末尾（同为行内元素 + 左边留半格），
   不掉到下一行、也不占第二行；它管的是「这一段怎么念」，不是又一层折叠。 */
.bl-tr-voice{display:inline-flex;align-items:center;gap:.25em;
  margin:0 0 0 .5em;vertical-align:baseline;
  padding:.05em .5em;border:0;border-radius:999px;
  background:color-mix(in srgb,var(--fk-current-fg,var(--fork-ink)) 8%,transparent);
  color:var(--fk-current-fgMuted,var(--fork-ink-3,#8a8a8a));
  font:500 .65em/1.5 var(--fork-font-ui,inherit);cursor:pointer;
  transition:background-color .12s,color .12s}
.bl-tr-voice:hover{background:color-mix(in srgb,var(--fk-current-fg,var(--fork-ink)) 14%,transparent);
  color:var(--fk-current-fg,var(--fork-ink))}
.bl-tr-voice[aria-pressed="true"]{background:color-mix(in srgb,var(--fk-current-fg,var(--fork-ink)) 20%,transparent);
  color:var(--fk-current-fg,var(--fork-ink))}
.bl-prose{margin:.35em 0;line-height:1.7;overflow-wrap:anywhere}
.bl-para{margin:0 0 .55em;white-space:pre-wrap}
.bl-para:last-child{margin-bottom:0}
.bl-pre{margin:.5em 0;padding:.6em .8em;border-radius:.5em;overflow:auto;font-size:.86em;
  background:color-mix(in srgb,var(--fork-ink,#888) 8%,transparent)}
.bl-html{margin:.35em 0}.bl-frame{display:block;width:100%;border:0;border-radius:.5em;background:transparent}
.bl-para code.bl-code,.bl-prose code.bl-code{padding:.05em .3em;border-radius:.3em;font-size:.92em;
  background:color-mix(in srgb,var(--fork-ink,#888) 10%,transparent)}
`


    const SETTINGS_CSS = `
.bl-sidebar{height:100%;overflow:auto;box-sizing:border-box}
.bl-sidebar .bl-settings{padding:.95em}
.bl-settings{display:flex;flex-direction:column;gap:.85em;padding:.85em;font-size:1em;line-height:1.5}
.bl-settings-head{display:flex;align-items:center;justify-content:space-between;gap:.85em}
.bl-settings-hint{color:var(--fork-ink-3,#888);font-size:.92em;line-height:1.6}
.bl-settings-note{color:var(--fork-ink-3,#888);font-size:.92em}
/* 右上角不再有保存按钮，只留一个状态位：改了立刻存，这里告诉你存没存上 */
.bl-save-state{font-size:.9em;color:var(--fork-ink-3,#888)}
/* 客户端脚本版本：灰掉的小字，只在「确认页面跑的是哪版脚本」时看 */
.bl-version{font-size:.82em;color:var(--fork-ink-3,#999);opacity:.75;letter-spacing:.02em;cursor:help}
.bl-settings-save,.bl-lib-btn,.bl-char-del{padding:.3em .85em;border-radius:.6em;border:1px solid color-mix(in srgb,currentColor 22%,transparent);
  background:color-mix(in srgb,currentColor 8%,transparent);color:inherit;cursor:pointer;font:inherit}
.bl-settings-save[disabled],.bl-lib-btn[disabled]{opacity:.5;cursor:default}
.bl-settings-text{min-height:14em;max-height:42vh;padding:.7em;border-radius:.6em;border:1px solid color-mix(in srgb,currentColor 18%,transparent);
  background:color-mix(in srgb,currentColor 4%,transparent);color:inherit;font-size:.92em;line-height:1.55;font-family:ui-monospace,monospace;resize:vertical}
.bl-lib{display:flex;flex-direction:column;gap:.6em;padding:.7em;border-radius:.7em;border:1px solid color-mix(in srgb,currentColor 14%,transparent)}
.bl-lib-row{display:flex;gap:.6em;align-items:center;flex-wrap:wrap}
.bl-lib-title{font-weight:700;letter-spacing:.04em}
.bl-tabs{display:flex;gap:.45em;flex-wrap:wrap}
.bl-tab{padding:.35em .85em;border-radius:999px;border:1px solid color-mix(in srgb,currentColor 20%,transparent);
  background:transparent;color:inherit;cursor:pointer;font:inherit}
.bl-tab.is-on{border-color:color-mix(in srgb,currentColor 62%,transparent);background:color-mix(in srgb,currentColor 12%,transparent);font-weight:700}
.bl-prompt{min-height:10em}
.bl-tabs+.bl-lib-row,.bl-tabs+.bl-settings-hint{margin-top:.3em}
/* 三级配置的三块：注入预览 / 本层编辑 / 操作条。位置固定，不再随内容长短漂移 */
.bl-inject{border:1px solid color-mix(in srgb,currentColor 12%,transparent);border-radius:.6em;
  background:color-mix(in srgb,currentColor 3%,transparent)}
.bl-inject-head{display:flex;align-items:center;gap:.55em;flex-wrap:wrap;padding:.45em .6em}
.bl-inject-label{font-size:.92em;color:var(--fork-ink-3,#888)}
.bl-inject-src{padding:.05em .5em;border-radius:999px;font-size:.88em;font-weight:700;
  background:color-mix(in srgb,currentColor 12%,transparent);border:1px solid color-mix(in srgb,currentColor 22%,transparent)}
.bl-inject-len{font-size:.88em;color:var(--fork-ink-3,#888);font-variant-numeric:tabular-nums}
.bl-inject-head .bl-lib-btn{margin-left:auto}
.bl-inject-body{margin:0;padding:.6em .75em;border-top:1px solid color-mix(in srgb,currentColor 10%,transparent);
  max-height:18em;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:.86em;line-height:1.55;
  font-family:ui-monospace,monospace;color:var(--fork-ink-2,#555)}
.bl-layer-head{display:flex;align-items:baseline;gap:.55em;flex-wrap:wrap}
.bl-layer-title{font-weight:700}
.bl-layer-state{padding:.05em .45em;border-radius:999px;font-size:.85em;color:var(--fork-ink-3,#888);
  border:1px dashed color-mix(in srgb,currentColor 22%,transparent)}
.bl-layer-state.is-on{color:inherit;border-style:solid;background:color-mix(in srgb,currentColor 10%,transparent)}
.bl-switch{display:flex;align-items:center;gap:.6em;flex-wrap:wrap;padding:.45em .6em;border-radius:.6em;
  border:1px solid color-mix(in srgb,currentColor 12%,transparent);background:color-mix(in srgb,currentColor 2%,transparent)}
.bl-switch-main{display:flex;align-items:center;gap:.45em;cursor:pointer}
.bl-switch-state{font-size:.9em;color:var(--fork-ink-3,#888)}
.bl-switch .bl-lib-btn{margin-left:auto}
.bl-actions{display:flex;gap:.5em;justify-content:flex-end;align-items:center;flex-wrap:wrap}
.bl-actions .bl-settings-save{font-weight:700}
.bl-lib-select,.bl-lib-input{padding:.3em .6em;border-radius:.6em;border:1px solid color-mix(in srgb,currentColor 20%,transparent);
  background:color-mix(in srgb,currentColor 4%,transparent);color:inherit;font:inherit;max-width:100%}
.bl-lib-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(6.2em,1fr));gap:.6em;max-height:32vh;overflow:auto;padding:.15em}
.bl-lib-card{display:flex;flex-direction:column;align-items:center;gap:.3em;padding:.45em;border-radius:.7em;cursor:pointer;
  border:1px solid color-mix(in srgb,currentColor 16%,transparent);background:color-mix(in srgb,currentColor 3%,transparent)}
.bl-lib-card.is-on{border-color:color-mix(in srgb,currentColor 60%,transparent);background:color-mix(in srgb,currentColor 10%,transparent)}
.bl-lib-card img{width:4.4em;height:4.4em;object-fit:cover;border-radius:.6em;display:block;background:color-mix(in srgb,currentColor 8%,transparent)}
.bl-lib-card .bl-lib-ph{width:4.4em;height:4.4em;border-radius:.6em;display:flex;align-items:center;justify-content:center;
  background:color-mix(in srgb,currentColor 8%,transparent);font-weight:700}
.bl-lib-card span{font-size:.9em;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.bl-chars{display:flex;flex-direction:column;gap:.3em;max-height:26vh;overflow:auto}
.bl-char{display:flex;align-items:center;gap:.6em;padding:.3em .45em;border-radius:.6em;background:color-mix(in srgb,currentColor 4%,transparent)}
.bl-char b{font-weight:700;letter-spacing:.04em}
.bl-char em{font-style:normal;color:var(--fork-ink-3,#888);font-size:.9em}
.bl-char i{width:.6em;height:.6em;border-radius:50%;flex:none;display:inline-block}
.bl-char-del{margin-left:auto;padding:.15em .6em;font-size:.9em}
.bl-colors{display:flex;flex-direction:column;gap:.35em;max-height:22vh;overflow:auto;padding:.1em}
.bl-color{display:flex;align-items:center;gap:.5em}
.bl-color .bl-lib-input{flex:1;min-width:6em}
/* 预览角色名：窄一点，别把这一行的提示语挤掉 */
.bl-preview-name{flex:0 1 12em;min-width:7em}
.bl-help{position:relative;display:inline-flex;align-items:center;flex:none;outline:none}
.bl-help-dot{display:inline-flex;align-items:center;justify-content:center;width:1.1em;height:1.1em;border-radius:50%;border:1px solid color-mix(in srgb,currentColor 32%,transparent);font-size:.78em;line-height:1;cursor:help;opacity:.62}
.bl-help:hover .bl-help-dot,.bl-help:focus .bl-help-dot{opacity:1;border-color:color-mix(in srgb,currentColor 60%,transparent)}
.bl-help-pop{position:fixed;left:0;top:0;z-index:2147483000;display:none;box-sizing:border-box;width:24em;max-width:calc(100vw - 2em);padding:.7em .8em;border-radius:.5em;background:#1d1f25;color:#f2f3f5;border:1px solid rgba(255,255,255,.16);box-shadow:0 .5em 1.6em rgba(0,0,0,.45);font:400 .8em/1.6 var(--fork-font-ui,inherit);white-space:pre-line;text-align:left;max-height:min(70vh,30em);overflow:auto;pointer-events:none;opacity:1}
.bl-help-pop[data-open="1"]{display:block}
.bl-color .bl-color-hex{flex:none;width:6.6em;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.bl-color-pick{flex:none;width:2.6em;height:1.9em;padding:0;border-radius:.5em;border:1px solid color-mix(in srgb,currentColor 22%,transparent);background:transparent;cursor:pointer}
.bl-num{flex:none;width:4.8em}
`


    // 默认提示词只有一份，在宿主侧 lib/index.js 的 FORMAT_PROMPT。
    // 这里不再复刻副本：抄一份既没人引用，又与宿主那份构成"两个默认"，迟早不一致。
    // 面板要显示内置文本时读 prompt.builtin（宿主回包），不自己拼字符串。

    // 幂等注入样式，但内容变了必须能更新。
    // 原来「id 存在就 return」：插件热重载时页面不整体刷新，旧的 <style> 一直挂在那儿，
    // 新 CSS 永远进不去 —— 表现出来就是「改了样式、刷新气泡、甚至重装插件都没变化」，
    // 而 JS 逻辑（面板、配置）已经是新的，两边版本错位。0.5.1 的间距失效就是这么来的。
    // 另外把节点移到 head 末尾：与宿主同名选择器（.fork-bubbles 的 gap）特异性打平时，
    // 靠文档顺序取胜，移到最后才是稳定的「我们覆盖宿主」。
    function ensureStyle(id, css) {
      try {
        const head = document.head || document.body
        if (!head) return
        let el = document.getElementById(id)
        if (!el) {
          el = document.createElement('style')
          el.id = id
          el.dataset.plugin = 'dsh-bubble-lite'
        }
        if (el.textContent !== css) el.textContent = css
        if (el.parentNode !== head || head.lastElementChild !== el) head.appendChild(el)
      } catch {}
    }

    // ── 设置面板 ──────────────────────────────────────────────────────────────
    // 角色表的权威来源就是这里：从素材库挑人 → 绑成「气泡里出现的名字」。
    // 气泡开关是会话级：在会话里打开这个页面时，多出一块「本会话」覆盖项。
    function SettingsPanel(props) {
      const sessionId = String((props && (props.sessionId || (props.scope && props.scope.sessionId))) || '')
      const [cfg, setCfg] = React.useState(null)
      const [draft, setDraft] = React.useState('')
      const [packs, setPacks] = React.useState([])
      const [packId, setPackId] = React.useState('')
      const [rows, setRows] = React.useState([])
      const [selected, setSelected] = React.useState(null)
      const [nameInput, setNameInput] = React.useState('')
      const [note, setNote] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [libBusy, setLibBusy] = React.useState(false)
      // 三级配置：会话 / 卡片 / 全局，默认展示会话。
      const [level, setLevel] = React.useState('session')
      // 颜色表也有三层，页签独立：开关那块的 level 管提示词，这里管颜色。
      const [colorLevel, setColorLevel] = React.useState('session')
      // 行增删后自增：用它当列表容器的 key，强制整段重挂，避免 index 复用导致文字串行。
      const [colorListVersion, setColorListVersion] = React.useState(0)
      const [prompt, setPrompt] = React.useState(null)
      const [promptDraft, setPromptDraft] = React.useState('')
      const [promptBusy, setPromptBusy] = React.useState(false)
      // 三层共用一个「注入预览」展开状态：切页签时不重置，方便对照。
      const [promptOpen, setPromptOpen] = React.useState(false)
      // 「高级 / JSON」默认收起：不该让改气泡的人第一眼看到一屏 JSON。
      const [advanced, setAdvanced] = React.useState(false)
      // 通用声音（宿主唯一那一个 reading.general）：不开舞台也能在这里改。
      const [voiceOptions, setVoiceOptions] = React.useState([])
      const [voiceBusy, setVoiceBusy] = React.useState(false)
      // 系统语音数量：浏览器朗读类素材靠它，0 就是「点了没声」的根源之一。
      const [sysVoices, setSysVoices] = React.useState(-1)

      // 手动重画：先强制重读一次配置（否则按旧的内存配置重画，等于没刷新），
      // 再丢素材索引重拉一次（头像/音色也跟着刷新），最后强制重建气泡。
      const forceRefresh = () => {
        setBusy(true)
        try { dropFigureIndex() } catch {}
        // 配置是异步读回来的：必须等它落地再重画，否则这一轮拿到的还是旧 config。
        Promise.resolve(loadConfig(true))
          .then(() => ensureFigureIndex())
          .then(() => {
            repaintBubbles()
            setNote('已重读配置，重画 ' + (typeof document !== 'undefined' ? document.querySelectorAll('.bl-bubble').length : 0) + ' 个气泡')
          })
          .catch((error) => {
            repaintBubbles()
            setNote('重画失败：' + String((error && error.message) || error))
          })
          .finally(() => setBusy(false))
      }

      const commit = (next) => {
        setCfg(next)
        setDraft(JSON.stringify(next, null, 2))
        // 字效/底板是纯 CSS 开关，立刻写 body，预览不用等保存回包。
        applyAvatarStyle(next)
      }

      // 可选声音来自宿主的公开口 readingVoices()（素材库里有声音的人物 + 系统声音），
      // 不开舞台也能拿到——它只是把素材库里的声音列出来，不需要舞台运行时。
      const loadVoices = () => {
        const ui = tavernUiRef()
        setVoiceBusy(true)
        // 系统语音是异步填充的：先读一次，1.2 秒后再确认一次，别把「还没加载」误报成「没有」。
        setSysVoices(browserVoiceCount())
        setTimeout(() => setSysVoices(browserVoiceCount()), 1200)
        Promise.resolve(ui && typeof ui.readingVoices === 'function' ? ui.readingVoices() : [])
          .then((list) => setVoiceOptions(Array.isArray(list) ? list : []))
          .catch(() => setVoiceOptions([]))
          .finally(() => setVoiceBusy(false))
      }
      React.useEffect(() => { loadVoices() }, [])

      React.useEffect(() => {
        let alive = true
        configFetch()
          .then((r) => (r.ok ? r.json() : null))
          .then((payload) => { if (alive && payload) commit(payload.config || DEFAULT_CONFIG) })
          .catch(() => { if (alive) setNote('读取配置失败') })
        return () => { alive = false }
      }, [])

      const loadPacks = () => {
        setLibBusy(true)
        setNote('')
        listPacks()
          .then((list) => {
            const items = (Array.isArray(list) ? list : []).filter((row) => row && row.packId && !row.error)
            setPacks(items)
            // 包列表变了，说明素材库动过：连同包快照一起丢，名字索引再重扫一次。
            dropFigureIndex()
            if (!items.length) { setNote('素材库里没有可用素材包'); return }
            // 正在看的那个包也要真的重读一遍：只换列表不重读，表现就是「点了刷新，包内人物一动不动」。
            const keepPack = items.some((row) => row.packId === packId) ? packId : items[0].packId
            loadFigures(keepPack, selected && selected.figureId)
            // 名字索引也重建一次：头像/颜色/音色变了，已经画出来的气泡要跟着换。
            try { ensureFigureIndex() } catch {}
          })
          .catch((error) => setNote('读素材库失败：' + ((error && error.code) || error)))
          .finally(() => setLibBusy(false))
      }

      const loadFigures = (id, keepFigureId) => {
        if (!id) return
        setPackId(id)
        if (!keepFigureId) setSelected(null)
        setLibBusy(true)
        packSnapshot(id)
          .then((snapshot) => {
            const list = snapshotFigures(snapshot).map((row) => describeFigure(id, row.figure, row.figureId))
            setRows(list)
            // 刷新时尽量留住原来点中的那个角色（还在这个包里的话），别把人踢回「先点一个角色」。
            setSelected(keepFigureId ? (list.find((row) => row.figureId === keepFigureId) || null) : null)
            setNote(list.length ? '' : '这个包里没有人物')
          })
          .catch((error) => setNote('读包失败：' + ((error && error.code) || error)))
          .finally(() => setLibBusy(false))
      }

      const characters = (cfg && Array.isArray(cfg.characters)) ? cfg.characters : []
      const base = cfg || DEFAULT_CONFIG

      // 素材库的一条记录合并进 characters：同一个人换个叫法不会堆成两条。
      // 判重只认两件事：① 同一个 figure（packId+figureId）② 同一个气泡名。
      // 绝不能拿「别的条目撞了个别名」当同一个人——素材库里 `dafeiyu` 同时挂在露娜 / 翠寰 / 大肥猪身上，
      // 按别名交集判重会把后面绑的人都并进第一条，表现就是「只能加入 2 个」。
      const upsert = (state, entry, label) => {
        const next = (Array.isArray(state.characters) ? state.characters : []).slice()
        const labelKey = nameKey(label)
        const keyOf = (c) => [c.name, c.alias, ...(Array.isArray(c.aliases) ? c.aliases : [])].filter(Boolean).map(nameKey)
        const sameFigure = (c) => !!(c.figure && entry.packId && entry.figureId
          && c.figure.packId === entry.packId && c.figure.figureId === entry.figureId)
        const sameName = (c) => keyOf(c).includes(labelKey)
        let at = next.findIndex((c) => c && typeof c === 'object' && sameFigure(c))
        if (at < 0) at = next.findIndex((c) => c && typeof c === 'object' && sameName(c))
        // 别的条目已经占掉的写法不许再挂过来，否则一个名字会同时指向两个人。
        const taken = new Set()
        next.forEach((c, i) => {
          if (!c || typeof c !== 'object' || i === at) return
          for (const key of keyOf(c)) taken.add(key)
        })
        const aliases = []
        const seen = new Set([labelKey])
        const push = (word) => { const key = nameKey(word); if (!key || seen.has(key)) return; seen.add(key); aliases.push(String(word).trim()) }
        // 合并到已有条目时沿用原来的气泡名（换叫法不该悄悄改名），新叫法落进别名。
        const keptName = at >= 0 && next[at].name ? next[at].name : label
        if (nameKey(keptName) !== labelKey) seen.delete(labelKey)
        if (at >= 0) {
          for (const word of [next[at].alias, ...(Array.isArray(next[at].aliases) ? next[at].aliases : [])]) {
            if (word) push(word)
          }
        }
        if (nameKey(keptName) !== labelKey) push(label)
        for (const word of (Array.isArray(entry.aliases) ? entry.aliases : [])) {
          if (!word) continue
          if (taken.has(nameKey(word))) continue
          push(word)
        }
        const binding = {
          name: keptName,
          figure: { packId: entry.packId, figureId: entry.figureId },
          voiceAlias: entry.voice || entry.name || (entry.aliases && entry.aliases[0]) || '',
        }
        if (aliases.length) binding.aliases = aliases.slice(0, 12)
        // 头像直接抄素材库的缩略图地址：名字索引没建好时也能先显示。
        if (entry.avatar) binding.avatar = entry.avatar
        if (at >= 0) next[at] = { ...next[at], ...binding, color: next[at].color || entry.color || '' }
        else next.push({ ...binding, color: entry.color || '' })
        return { ...state, characters: next }
      }

      const bind = () => {
        if (!selected) { setNote('先在网格里点一个角色'); return }
        const label = nameInput.trim()
        if (!label) { setNote('先填一个气泡里出现的名字'); return }
        const next = upsert(base, selected, label)
        commit(next)
        save(next)
      }

      const bindAll = () => {
        if (!rows.length) { setNote('先载入一个包'); return }
        let state = base
        let added = 0
        for (const entry of rows) {
          const label = entry.name || (entry.aliases && entry.aliases[0])
          if (!label) continue
          state = upsert(state, entry, label)
          added += 1
        }
        commit(state)
        save(state)
        setNote('已加入 ' + added + ' 个角色')
      }

      const remove = (index) => {
        const next = characters.slice()
        next.splice(index, 1)
        const nextCfg = { ...base, characters: next }
        commit(nextCfg)
        save(nextCfg)
      }

      // ── 角色颜色：三级颜色表（会话 > 卡片 > 全局），每层各自存一份 ─────────
      const colorStore = (() => {
        const raw = cfg && cfg.colors
        if (Array.isArray(raw)) return { global: raw, cards: {}, sessions: {} }
        if (raw && typeof raw === 'object') {
          return { global: Array.isArray(raw.global) ? raw.global : [], cards: raw.cards || {}, sessions: raw.sessions || {} }
        }
        return { global: [], cards: {}, sessions: {} }
      })()
      // 这里必须自己取卡片 id：面板里的 cardId 声明在下面，渲染期引用会撞 TDZ 直接把面板炸掉。
      const colorCardId = String((gameDetail(sessionId) || {}).cardId || '')
      const colorLevelKey = colorLevel === 'session' ? String(sessionId || '') : colorLevel === 'card' ? colorCardId : ''
      const colorRows = colorLevel === 'global'
        ? colorStore.global
        : (((colorLevel === 'session' ? colorStore.sessions : colorStore.cards)[colorLevelKey]) || [])
      // 本层有没有自己的值：没有就是「跟随上层」，页签上要标出来，否则用户以为改了全局其实改了本局。
      const colorLevelStored = colorLevel === 'global' ? colorStore.global.length > 0 : colorRows.length > 0
      const colorOrder = (cfg && cfg.appearance && cfg.appearance.colorOrder) === 'before' ? 'before' : 'after'
      // ink 的原值，面板「恢复默认」就是回到这四个数。
      const COLOR_BASE = { colorHue: 0, colorSat: 58, colorLight: 45, colorSpread: 9 }
      // 问号里显示的算法：与 speakerColor() 的计算逐行对齐，改公式时这里要跟着改。
      const COLOR_HELP = [
        '取色顺序随上面的开关：素材后＝素材色 → 绑定色 → 颜色表 → 哈希；素材前＝颜色表 → 素材色 → 绑定色 → 哈希',
        '素材色＝素材库里的「形象色」，没填才用「自动色」；为空、或等于宿主默认灰绿（--fork-figure-fallback，本主题 #789080）时，一律当作素材没给色，继续往下取。',
        '只有走到最后一步（哈希兜底），下面这四个数才生效。',
        '',
        'hue   = (hash % 360 + 色相) % 360',
        'sat   = clamp(饱和度 + d − ⌊抖动/2⌋, 15, 95)',
        'light = clamp(亮度 + e − ⌊抖动/2⌋, 30, 62)',
        'd = (hash >> 8)  % (抖动 + 1)',
        'e = (hash >> 16) % (抖动 + 1)',
        '',
        'hash 取自角色名，跨会话固定不变。',
        '台词色 = color-mix(该色 82%, 墨黑 #141413)',
      ].join('\n')
      // 浮层必须挂到 body：侧栏是 overflow:auto，任何后代的 absolute 层都会被裁掉。
      // 挂到 body 后拿不到面板上的 --fk-* 变量，所以开的时候把面板算好的前景背景色抄一份。
      const helpPopNode = () => {
        if (typeof document === 'undefined') return null
        let node = document.getElementById('bl-help-pop')
        if (!node) {
          node = document.createElement('div')
          node.id = 'bl-help-pop'
          node.className = 'bl-help-pop'
          node.setAttribute('role', 'note')
          document.body.appendChild(node)
        }
        return node
      }
      const hideHelpPop = () => {
        const node = typeof document === 'undefined' ? null : document.getElementById('bl-help-pop')
        if (node) node.dataset.open = '0'
      }
      const showHelpPop = (el, text) => {
        const node = helpPopNode()
        if (!node || !el || typeof el.getBoundingClientRect !== 'function') return
        node.textContent = text
        // 底色是 CSS 里写死的实色，这里只管内容与定位。
        // 以前抄面板的 computed 背景，遇到半透明皮肤就整块透明，字叠在正文上没法看。
        node.style.background = ''
        node.style.color = ''
        node.style.left = '0px'
        node.style.top = '0px'
        node.dataset.open = '1'
        const rect = el.getBoundingClientRect()
        const box = node.getBoundingClientRect()
        const pad = 8
        let left = rect.left + rect.width / 2 - box.width / 2
        left = Math.max(pad, Math.min(left, window.innerWidth - box.width - pad))
        let top = rect.bottom + 6
        // 下面放不下就翻到上面，防止贴底被视口截断
        if (top + box.height > window.innerHeight - pad) top = Math.max(pad, rect.top - box.height - 6)
        node.style.left = Math.round(left) + 'px'
        node.style.top = Math.round(top) + 'px'
        // 滚动/缩放时位置就错了，直接收起，重新悬停再算
        window.addEventListener('scroll', hideHelpPop, { capture: true, once: true })
        window.addEventListener('resize', hideHelpPop, { once: true })
      }
      const writeColors = (rows) => {
        const clean = (Array.isArray(rows) ? rows : [])
          .map((row) => ({ name: String((row && row.name) || '').trim(), color: String((row && row.color) || '').trim() }))
          .filter((row) => row.name || row.color)
        const store = {
          global: colorStore.global.slice(),
          cards: { ...colorStore.cards },
          sessions: { ...colorStore.sessions },
        }
        if (colorLevel === 'global') store.global = clean
        else if (colorLevel === 'session') {
          if (!colorLevelKey) return
          if (clean.length) store.sessions[colorLevelKey] = clean
          else delete store.sessions[colorLevelKey]
        } else {
          if (!colorLevelKey) return
          if (clean.length) store.cards[colorLevelKey] = clean
          else delete store.cards[colorLevelKey]
        }
        const next = { ...base, colors: store }
        commit(next)
        save(next)
      }
      // 「清空本层」：删掉这一层的整表，让下层接上来（不是覆盖成空表）。
      const clearColorLevel = () => {
        writeColors([])
        setColorListVersion((v) => v + 1)
      }
      const setColorOrder = (value) => {
        if (value === colorOrder) return
        const next = { ...base, appearance: { ...(base.appearance || {}), colorOrder: value } }
        commit(next)
        save(next)
      }
      const setColorRow = (index, patch) => {
        const rows = colorRows.slice()
        const next = { ...(rows[index] || {}), ...patch }
        if (patch && typeof patch.color === 'string') {
          const hex = normHex(patch.color)
          if (!hex) return
          next.color = hex
        }
        rows[index] = next
        writeColors(rows)
      }
      const removeColorRow = (index) => {
        const rows = colorRows.slice()
        rows.splice(index, 1)
        writeColors(rows)
        setColorListVersion((v) => v + 1)
      }
      const addColorRow = () => {
        writeColors([...colorRows, { name: '', color: '#7f8fa6' }])
        setColorListVersion((v) => v + 1)
      }

      // 四个数与 ink 同范围；填了非数字就不改（留空也不算 0）。
      const setColorParam = (key, value, min, max) => {
        const raw = Number(value)
        if (String(value).trim() === '' || !Number.isFinite(raw)) return
        const n = Math.min(max, Math.max(min, Math.round(raw)))
        const next = { ...base, appearance: { ...(base.appearance || {}), [key]: n } }
        commit(next)
        save(next)
      }
      const colorParam = (key, fallback) => {
        const value = base.appearance && base.appearance[key]
        return Number.isFinite(Number(value)) ? Number(value) : fallback
      }
      const colorNow = {
        hue: colorParam('colorHue', COLOR_BASE.colorHue),
        sat: colorParam('colorSat', COLOR_BASE.colorSat),
        light: colorParam('colorLight', COLOR_BASE.colorLight),
        spread: colorParam('colorSpread', COLOR_BASE.colorSpread),
      }
      const colorIsDefault = colorNow.hue === COLOR_BASE.colorHue && colorNow.sat === COLOR_BASE.colorSat
        && colorNow.light === COLOR_BASE.colorLight && colorNow.spread === COLOR_BASE.colorSpread
      // 只动这四个数，颜色表（手填的色号）一条不碰。
      const resetColorParams = () => {
        const next = { ...base, appearance: { ...(base.appearance || {}), ...COLOR_BASE } }
        commit(next)
        save(next)
      }

      const save = (override) => {
        const target = override || cfg
        if (!target) return
        setBusy(true)
        configFetch({
          method: 'POST', credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(target),
        }).then((r) => r.json()).then((payload) => {
          if (payload && payload.ok !== false) {
            config = mergeConfig(payload.config || target)
            const sig = renderSignature(config)
            if (sig !== renderSig) {
              renderSig = sig
              repaintBubbles()
            }
            notifyConfig()
            applyAvatarStyle(config)
            setNote('已保存到插件数据')
          } else setNote('保存失败：' + ((payload && (payload.message || payload.error)) || ''))
        }).catch(() => setNote('保存失败')).finally(() => setBusy(false))
      }

      const applyJson = () => {
        let next
        try { next = JSON.parse(draft) } catch { setNote('JSON 语法错误，没有应用'); return }
        commit(next)
        save(next)
      }

      // 预览角色：空着就跟第一个绑定项走；填了就用这个名字试配色与头像。
      // 只作用于下面这条样例气泡，不写配置、不影响正文。
      const [previewName, setPreviewName] = React.useState('')
      const sampleName = previewName.trim() || (characters[0] && characters[0].name) || '露娜'
      const SAMPLE = {
        name: sampleName,
        action: '抬眼看他，声音放轻',
        text: '这儿…是哪儿呀…',
        translation: 'ココハ…ドコナノ…？',
        raw: { action: '（抬眼看他，声音放轻）', text: '「这儿…是哪儿呀…」', translation: '「ココハ…ドコナノ…？」' },
      }
      const sampleColor = colorFor(SAMPLE.name, characters[0] || null)

      // 预览必须是「同一套渲染」：直接复用 buildBubble 往容器里画，
      // 不再手写一份 JSX，否则样式一改预览就落后（这正是之前的毛病）。
      const previewRef = React.useRef(null)
      const previewKey = JSON.stringify(base)
      React.useEffect(() => {
        const host = previewRef.current
        if (!host) return
        host.textContent = ''
        try {
          host.classList.add('fork-bubbles', 'bl-bubbles')
          host.appendChild(buildBubble({
            name: SAMPLE.name,
            action: SAMPLE.action,
            text: SAMPLE.text,
            translation: SAMPLE.translation,
            raw: SAMPLE.raw,
          }, sessionId || '', base))
        } catch {}
      }, [sessionId, previewKey, characters.length, SAMPLE.name])

      // 面板一打开就把本局状态拉回来，并订阅宿主推送——否则永远停在"读取中…"。
      React.useEffect(() => {
        if (!sessionId) return
        watchGameState(sessionId)
        refreshGameState(sessionId, true)
      }, [sessionId])

      const switchOn = sessionId ? gameState.get(sessionId) : undefined
      const detail = gameDetail(sessionId)
      const cardId = (detail && detail.cardId) || ''
      const cardDefault = detail && typeof detail.cardDefault === 'boolean' ? detail.cardDefault : null
      const cardLabel = cardId ? String(cardId).replace(/\\/g, '/').split('/').filter(Boolean).slice(-1)[0] : ''

      const refreshSwitch = () => {
        if (!sessionId) return
        setBusy(true)
        refreshGameState(sessionId, true)
          .then((enabled) => setNote(enabled ? '本局已开启：提示词与气泡同时生效' : '本局已关闭：提示词与气泡都不生效'))
          .catch(() => setNote('读取本局开关失败'))
          .finally(() => setBusy(false))
      }

      const source = (detail && detail.source) || ''
      const sourceText = source === 'session' ? '来源：本会话设定'
        : source === 'settings' ? '来源：本局设置里的值'
          : source === 'card' ? '来源：卡片初值（这个会话还没设过）'
            : source === 'global' ? '来源：全局默认（卡片也没设过）'
              : '来源：默认关'

      // 会话开关：这个会话唯一真正生效的开关，任何轮次都能改（第 0 轮也一样）。
      // value === null 表示「交还上层」：删掉本会话的值，让卡片初值/全局默认重新接管。
      const setSessionSwitch = (value) => {
        if (!sessionId) { setNote('先从一个会话里打开本页，才能改本会话开关'); return }
        setBusy(true)
        callHostConfig({ action: 'session', gameId: sessionId, value })
          .then((payload) => {
            if (!payload || payload.ok === false) {
              setNote('保存本会话开关失败：' + ((payload && payload.message) || ''))
              return null
            }
            return refreshGameState(sessionId, true)
              // 会话值同时决定提示词的 session 层是否算「有覆盖」，所以提示词视图也要重读。
              .then(() => refreshPrompt())
              .then(() => {
                setNote(value === null ? '已清除本会话的值，改由卡片初值/全局默认决定'
                  : value ? '本会话已开启：气泡与提示词同时生效' : '本会话已关闭：气泡与提示词都不生效')
              })
          })
          .catch(() => setNote('保存本会话开关失败'))
          .finally(() => setBusy(false))
      }

      // 卡片初值：只决定「这张卡新建会话时气泡开关的初值」，存插件自己的数据，
      // 不写卡片文件；会话一旦有自己的值，这个初值就永久退出。
      const setCardDefault = (value) => {
        if (!cardId) { setNote('先从一个会话里打开本页，才能读到所属卡片'); return }
        setBusy(true)
        callHostConfig({ action: 'cardDefault', gameId: sessionId, cardId, value })
          .then((payload) => {
            if (!payload || payload.ok === false) {
              setNote('保存卡片默认值失败：' + ((payload && payload.message) || ''))
              return null
            }
            return refreshGameState(sessionId, true)
              .then(() => refreshPrompt())
              .then(() => {
                setNote(value === null
                  ? '已清除：这张卡新建会话时跟随默认（关）'
                  : '已保存：这张卡新建会话时气泡默认' + (value ? '开启' : '关闭'))
              })
          })
          .catch(() => setNote('保存卡片默认值失败'))
          .finally(() => setBusy(false))
      }

      // ── 提示词三级：会话 > 卡片 > 全局 > 内置 ───────────────────────────────
      // 每一级只存「这一级的覆盖」，空串＝没覆盖、跟随上一级；三级都空就用内置文本。
      const ownOf = (data, which) => {
        if (!data) return ''
        if (which === 'session') return String(data.session || '')
        if (which === 'card') return String(data.card || '')
        return String(data.global || '')
      }

      const refreshPrompt = (which) => {
        const target = which || level
        return callHostConfig({ action: 'promptRead', gameId: sessionId, cardId })
          .then((payload) => {
            if (!payload || payload.ok === false) return null
            // 只接受完整三层视图：没有 effective 的是旧版扁平回包，
            // 存下来会让「载入当前生效」变灰、切页签清空 —— 宁可保留旧状态，也不要写坏。
            if (!payload.effective || typeof payload.effective !== 'object') return null
            setPrompt(payload)
            setPromptDraft(ownOf(payload, target))
            return payload
          })
          .catch(() => null)
      }

      const switchLevel = (next) => {
        if (next === level) return
        setLevel(next)
        setPromptDraft(ownOf(prompt, next))
        setNote('')
        if (!prompt) refreshPrompt(next)
      }

      const writePrompt = (text, doneNote) => {
        setPromptBusy(true)
        const which = level
        callHostConfig({ action: 'promptWrite', level: which, gameId: sessionId, cardId, text })
          .then((payload) => {
            if (!payload || payload.ok === false) {
              setNote('保存提示词失败：' + ((payload && payload.message) || ''))
              return null
            }
            return refreshPrompt(which).then(() => setNote(doneNote))
          })
          .catch(() => setNote('保存提示词失败'))
          .finally(() => setPromptBusy(false))
      }

      // 全局默认开关：卡片没设初值时用它，等价于「卡片的默认值」。
      const setGlobalDefault = (value) => {
        setBusy(true)
        callHostConfig({ action: 'globalDefault', gameId: sessionId, value })
          .then((payload) => {
            if (!payload || payload.ok === false) {
              setNote('保存全局默认失败：' + ((payload && payload.message) || ''))
              return null
            }
            return refreshGameState(sessionId, true)
              .then(() => refreshPrompt())
              .then(() => {
                setNote(value === null ? '已清除全局默认开关（跟内置默认关）' : '已保存：全局默认' + (value ? '开启' : '关闭'))
              })
          })
          .catch(() => setNote('保存全局默认失败'))
          .finally(() => setBusy(false))
      }

      // 面板一打开就把提示词三级读回来；卡片标识晚到就再读一次。
      React.useEffect(() => {
        refreshPrompt()
      }, [sessionId, cardId])

      const effective = (prompt && prompt.effective) || null
      const effectiveSrc = (effective && effective.source) || ''
      const effectiveText = effectiveSrc === 'session' ? '本会话'
        : effectiveSrc === 'card' ? '卡片'
          : effectiveSrc === 'global' ? '全局'
            : effectiveSrc ? '默认文件' : '读取中'
      const effectiveBody = effective && typeof effective.text === 'string' ? effective.text : ''
      const effectiveLen = effective && typeof effective.length === 'number' ? effective.length : effectiveBody.length
      const ownLen = promptDraft.trim().length
      // 全局默认的「存储值」，不是「当前生效来源」。旧版拿 source==='global' 反推，
      // 于是全局明明设为开、只要卡或会话有自己的值，全局页签就显示成未勾选——三层显示互相打架。
      const globalOn = prompt && typeof prompt.globalEnabled === 'boolean' ? prompt.globalEnabled : null
      const cardOn = prompt && typeof prompt.cardEnabled === 'boolean' ? prompt.cardEnabled : null
      // 卡片初值的存储值：提示词视图更新更快，缺了才退回本局状态的 cardDefault。
      const cardStored = cardOn !== null ? cardOn : cardDefault

      // ── 三层共用的提示词区，三块固定位置 ─────────────────────────────────
      //   ① 现在真正注入的：一行「来源 + 字数」，点开看全文（只读）
      //   ② 本层覆盖：标题 + 状态 + 编辑框
      //   ③ 操作条：固定在编辑框正下方、右对齐
      // 旧版把「当前注入」压成一行带逗号的摘要，保存按钮又和清除、载入挤成一堆、
      // 长度不一、随内容浮动，所以既不知道生效的是什么，也找不着保存在哪。
      const LAYER = {
        session: { title: '本会话覆盖', hint: '留空＝跟随卡片（卡片也没设就跟全局，最后才用默认文件）' },
        card: { title: '本卡片初值', hint: '留空＝跟随全局默认；只给这张卡的新会话用' },
        global: { title: '全局默认文本', hint: '留空＝使用默认文件' },
      }

      const promptBlock = (which) => [
        h('div', { className: 'bl-inject' + (promptOpen ? ' is-open' : '') },
          h('div', { className: 'bl-inject-head' },
            h('span', { className: 'bl-inject-label' }, '现在真正注入的'),
            h('span', { className: 'bl-inject-src' }, effectiveText),
            h('span', { className: 'bl-inject-len' }, effectiveLen + ' 字'),
            h('button', {
              type: 'button', className: 'bl-lib-btn', disabled: !effectiveBody,
              onClick: () => setPromptOpen(!promptOpen),
            }, promptOpen ? '收起' : '看全文')),
          promptOpen
            ? h('pre', { className: 'bl-inject-body' }, effectiveBody || '（这一段没有注入任何文本）')
            : null),
        h('div', { className: 'bl-layer-head' },
          h('span', { className: 'bl-layer-title' }, LAYER[which].title),
          h('span', { className: 'bl-layer-state' + (ownLen ? ' is-on' : '') },
            ownLen ? '已填 ' + ownLen + ' 字' : '空'),
          h('span', { className: 'bl-settings-hint' }, LAYER[which].hint)),
        h('textarea', {
          className: 'bl-settings-text bl-prompt', value: promptDraft, spellCheck: false,
          placeholder: LAYER[which].hint,
          onChange: (e) => setPromptDraft(e.target.value),
        }),
        h('div', { className: 'bl-actions' },
          h('button', {
            type: 'button', className: 'bl-lib-btn', disabled: !effectiveBody,
            onClick: () => setPromptDraft(effectiveBody),
          }, '填入当前生效'),
          h('button', {
            type: 'button', className: 'bl-lib-btn', disabled: promptBusy || (which !== 'global' && !sessionId),
            onClick: () => { setPromptDraft(''); writePrompt('', '已清空这一层，跟随上一级') },
          }, '清空本层'),
          h('button', {
            type: 'button', className: 'bl-settings-save', disabled: promptBusy || (which !== 'global' && !sessionId),
            onClick: () => writePrompt(promptDraft, '已保存这一层'),
          }, promptBusy ? '保存中…' : '保存本层')),
      ]

      const switchRow = ({ checked, onChange, label, state: stateText, extra, disabled }) => h('div', { className: 'bl-switch' },
        h('label', { className: 'bl-switch-main' },
          h('input', {
            type: 'checkbox', checked: checked === true, disabled: disabled || busy,
            onChange: (e) => onChange(e.target.checked),
          }),
          h('span', null, label)),
        stateText ? h('span', { className: 'bl-switch-state' }, stateText) : null,
        extra || null)

      const levelTabs = h('div', { className: 'bl-tabs' }, [
        { key: 'session', label: '这一局' },
        { key: 'card', label: '这张卡' },
        { key: 'global', label: '全局' },
      ].map((tab) => h('button', {
        key: tab.key,
        type: 'button',
        className: 'bl-tab' + (level === tab.key ? ' is-on' : ''),
        onClick: () => switchLevel(tab.key),
      }, tab.label)))

      // 开关三级：三行平铺，从上到下就是优先级。旧版把它拆进三个页签，
      // 想看一眼"到底哪层在生效"要来回点三次，所以改成一次全看见。
      const switchRows = [
        sessionId
          ? switchRow({
            checked: switchOn, onChange: setSessionSwitch, label: '① 这一局', state: sourceText,
            // 只有本会话确实压着一条自己的值时才给「交还上层」的出口。
            // 没有它，一旦勾过一次，卡片改初值、全局改默认都永远追不上。
            extra: source === 'session'
              ? h('button', { type: 'button', className: 'bl-lib-btn', disabled: busy, onClick: () => setSessionSwitch(null) }, '交还上层')
              : null,
          })
          : h('div', { className: 'bl-settings-hint' }, '从一个会话里打开本页，才能看到本局状态。'),
        switchRow({
          checked: cardStored, onChange: setCardDefault, label: '② 新会话默认（这张卡）',
          state: !cardId ? '未关联卡片' : (cardStored === null ? '未设置（跟全局）' : cardStored ? '开' : '关'),
          disabled: !cardId,
          extra: cardStored === null || !cardId
            ? null
            : h('button', { type: 'button', className: 'bl-lib-btn', disabled: busy, onClick: () => setCardDefault(null) }, '清除'),
        }),
        switchRow({
          checked: globalOn, onChange: setGlobalDefault, label: '③ 全局默认',
          state: globalOn === null ? '未设置（默认关）' : globalOn ? '开' : '关',
          extra: globalOn === null
            ? null
            : h('button', { type: 'button', className: 'bl-lib-btn', disabled: busy, onClick: () => setGlobalDefault(null) }, '清除'),
        }),
      ]

      const activePane = promptBlock(level)

      return h('div', { className: 'bl-settings' },
        // 没有全局保存按钮：能改的地方都是改完立刻落盘，这里只报状态。
        h('div', { className: 'bl-settings-head' },
          h('strong', null, '独立气泡'),
          h('span', {
            className: 'bl-version',
            title: '客户端脚本版本。插件升级后这里没变，说明页面还在跑旧脚本（按 F5 重载即可），此时任何样式改动都不会生效。',
          }, 'v' + CLIENT_VERSION),
          h('span', { className: 'bl-save-state' }, busy ? '保存中…' : (note || '改动即时生效')),
          // 兜底：配置是对的但页面没跟上时点这里，丢掉素材索引按新配置把气泡整块重建。
          h('button', {
            type: 'button', className: 'bl-lib-btn bl-refresh-btn',
            title: '按当前配置重画页面上已有的气泡（不重新生成正文）',
            onClick: forceRefresh,
          }, '刷新气泡')),
        h('div', { className: 'bl-settings-hint' },
          '格式：〔名字〕（动作表情）〈配音译文〉「台词」。〈〉可省——省了就是纯台词气泡，没有「译」胶囊，朗读直接念「」。'),

        // 开关：三层平铺，从上往下就是优先级。
        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '气泡开关'),
            h('span', { className: 'bl-settings-hint' }, '从上往下优先：上面有值就不看下面')),
          switchRows),

        // 提示词：三层文本，共用一套页签。
        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '提示词'),
            h('span', { className: 'bl-settings-hint' }, '决定模型怎么写台词；长文本改完点「保存本层」')),
          levelTabs, activePane),

        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '排版'),
            h('span', { className: 'bl-settings-hint' }, '选完立刻生效，预览跟着变')),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '气泡间距'),
            h('select', {
              className: 'bl-lib-select',
              value: normalizeGap(base.appearance && base.appearance.gap),
              onChange: (e) => {
                const next = { ...base, appearance: { ...(base.appearance || {}), gap: e.target.value } }
                commit(next)
                save(next)
              },
            },
              h('option', { value: '0.6em' }, '极紧（视觉 .6+0.4≈1em）'),
              h('option', { value: '0.8em' }, '内置原值（视觉 1.2em，与内置气泡一致）'),
              h('option', { value: '1em' }, '略松（视觉 1.4em）'),
              h('option', { value: '1.15em' }, '默认（视觉 1.55em ≈ 内置 1.3 倍）'),
              h('option', { value: '1.45em' }, '很松（视觉 1.85em ≈ 内置 1.5 倍）'),
              h('option', { value: '1.8em' }, '特松（视觉 2.2em）'))),
          h('div', { className: 'bl-settings-hint' }, '基准是内置气泡：内置 gap .8em 加每行 margin .2em×2，视觉上约 1.2em。这里填的是 gap，实际留白还要再加约 .4em，所以选 .8em 就与内置完全一致。JSON 里也可以直接写 px（如 18px）。')),

        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '头像样式'),
            h('span', { className: 'bl-settings-hint' }, '选完立刻生效')),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '字效'),
            h('select', {
              className: 'bl-lib-select',
              value: (function () {
                const raw = (base.appearance && base.appearance.avatarStyle) || 'solid'
                return AVATAR_ALIAS[raw] || raw
              })(),
              onChange: (e) => {
                const next = { ...base, appearance: { ...(base.appearance || {}), avatarStyle: e.target.value } }
                commit(next)
                save(next)
              },
            },
              h('option', { value: 'solid' }, '实心色块（同内置气泡）'),
              h('option', { value: 'inkline' }, '细线空心（ink 线）'),
              h('option', { value: 'seal' }, '淡底描边（原样式，未改动）'),
              h('option', { value: 'ink' }, '细描边（原样式，空心墨线）'),
              h('option', { value: 'relief' }, '凸出浮雕'),
              h('option', { value: 'engrave' }, '阴刻镌字'),
              h('option', { value: 'gold' }, '烫金箔'),
              h('option', { value: 'chrome' }, '镀铬镜面'),
              h('option', { value: 'neon' }, '霓虹灯管'),
              h('option', { value: 'glass' }, '水晶玻璃'),
              h('option', { value: 'sticker' }, '贴纸白描边'),
              h('option', { value: 'outline' }, '空心描边'))),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '底板'),
            h('select', {
              className: 'bl-lib-select',
              value: (base.appearance && base.appearance.avatarBg) || 'soft',
              disabled: ((base.appearance && base.appearance.avatarStyle) || 'solid') === 'solid',
              onChange: (e) => {
                const next = { ...base, appearance: { ...(base.appearance || {}), avatarBg: e.target.value } }
                commit(next)
                save(next)
              },
            },
              h('option', { value: 'soft' }, '素底'),
              h('option', { value: 'metal' }, '拉丝金属'),
              h('option', { value: 'nebula' }, '星云'),
              h('option', { value: 'paper' }, '纸纹'),
              h('option', { value: 'holo' }, '镭射'))),
          h('div', { className: 'bl-settings-hint' }, '字效与底板互不干扰：换字效不丢纹理，换纹理不改字；选「实心色块」时两者都不生效。'),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '预览角色'),
            h('input', {
              className: 'bl-lib-input bl-preview-name',
              value: previewName,
              placeholder: (characters[0] && characters[0].name) || '露娜',
              spellCheck: false,
              title: '填名字就用这个名字画样例：头像走素材库匹配，颜色走颜色表/随机色',
              onChange: (e) => setPreviewName(e.target.value),
            }),
            h('span', { className: 'bl-settings-hint' }, '只换样例，不改正文；清空回默认')),
          h('div', { className: 'bl-settings-hint' }, '预览（和正文气泡同一套渲染，改哪层配置就按哪层画）：'),
          h('div', { className: 'bl-preview', ref: previewRef })),

        // 朗读：只定「默认念哪一句」。单颗气泡上的 ♪ 按钮随时能改，这里给的是初始值。
        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '朗读'),
            h('span', { className: 'bl-settings-hint' }, '译文块里 ♪ 按钮的默认值；点 ♪ 只改那一颗气泡')),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '默认朗读'),
            h('select', {
              className: 'bl-lib-select',
              value: (base.speech && base.speech.readText) === 'text' ? 'text' : 'translation',
              onChange: (e) => {
                const next = { ...base, speech: { ...(base.speech || {}), readText: e.target.value } }
                commit(next)
                save(next)
              },
            },
              h('option', { value: 'translation' }, '译文〈〉（默认）'),
              h('option', { value: 'text' }, '原文「」'))),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '人物音色'),
            h('select', {
              className: 'bl-lib-select',
              value: (base.speech && base.speech.figureVoice) === false ? 'off' : 'on',
              onChange: (e) => {
                const next = { ...base, speech: { ...(base.speech || {}), figureVoice: e.target.value === 'on' } }
                commit(next)
                save(next)
              },
            },
              h('option', { value: 'on' }, '按人物（默认）'),
              h('option', { value: 'off' }, '统一用通用声音')),
          // 通用声音：宿主只有一个（reading.general.figure）。以前只能去「舞台设置 › 配音」改，
          // 不开舞台就点不进去，所以这里给同一个值开个入口，改的也是宿主那一份。
          h('div', { className: 'bl-lib-row' },
            h('span', null, '通用声音'),
            h('select', {
              className: 'bl-lib-select bl-base-voice',
              // 注意：option 的 value 是宿主给的 key（JSON 数组串），不能拿 figureKey 拼，否则永远匹配不上，
              // 下拉会退回第一项、看起来像"没记住"。
              value: baseVoiceOptionKey((base.speech && base.speech.baseFigure) || null, voiceOptions),
              title: '就是配音设置里的「通用声音」：没绑人物、或绑的人物没配音时念它',
              onChange: (e) => {
                const picked = voiceOptions.find((option) => option && option.key === e.target.value)
                const figure = picked && picked.value && picked.value.figure ? picked.value.figure : null
                const next = { ...base, speech: { ...(base.speech || {}), baseFigure: figure } }
                commit(next)
                save(next)
                Promise.resolve(setBaseVoice(figure)).catch(() => {})
              },
            },
              h('option', { value: '' }, '（跟着宿主当前设置）'),
              ...voiceOptions.filter((option) => option && option.value && option.value.figure).map((option) => h('option', {
                key: option.key,
                value: option.key,
              }, (option.group ? option.group + ' · ' : '') + option.name)))),
          h('div', { className: 'bl-lib-row' },
            h('span', null, ''),
            h('button', {
              type: 'button',
              className: 'bl-lib-btn bl-voice-reload',
              disabled: voiceBusy,
              onClick: () => loadVoices(),
            }, voiceBusy ? '读取中…' : '刷新声音列表'),
            h('span', { className: 'bl-settings-hint' }, '列的是素材库里配了声音的人物；换人选立刻写进配音设置')),
          h('div', { className: 'bl-settings-hint' },
            '系统语音：' + (sysVoices < 0 ? '检测中…' : (sysVoices > 0 ? sysVoices + ' 个' : '没有'))
            + (sysVoices === 0 ? '　—— 音色库里走「浏览器朗读」的人物（默认人物／通用声音／旁白声音／Microsoft Yaoyao 等）不经过配音后端，没有系统语音就发不出声；选 fish 类音色即可。' : ''))),
          h('div', { className: 'bl-settings-hint' }, '没写〈〉的两段式气泡仍念「」，胶囊也不会出现。'),
          h('div', { className: 'bl-settings-hint' },
            '朗读走宿主语音服务（和内置气泡同一条链）：发音字典、配音提供方、缓存、长句切分都由宿主负责。'
            + '「按人物」＝念谁的台词就把配音设置里的通用声音临时指向那个人物（素材库绑定），念完立刻还原；'
            + '那个人物没配声音、或素材包不在了，这一句自动回落通用声音。')),

        // 角色颜色：颜色表三级（会话/卡片/全局），并且可以选在素材前还是素材后生效。
        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '角色颜色'),
            h('span', { className: 'bl-settings-hint' }, '三层叠加、全部生效；同名就先看会话、再看这张卡、最后看全局')),
          // 页签：只切换「在编辑哪一层」，与上面开关那三行不是一回事。
          h('div', { className: 'bl-tabs' }, [
            { key: 'session', label: '这一局' },
            { key: 'card', label: '这张卡' },
            { key: 'global', label: '全局' },
          ].map((tab) => h('button', {
            key: 'color-' + tab.key,
            type: 'button',
            className: 'bl-tab' + (colorLevel === tab.key ? ' is-on' : ''),
            onClick: () => setColorLevel(tab.key),
          }, tab.label))),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '生效位置'),
            h('select', {
              className: 'bl-lib-select', value: colorOrder,
              onChange: (e) => setColorOrder(e.target.value),
            },
              h('option', { value: 'after' }, '在素材后生效（素材优先）'),
              h('option', { value: 'before' }, '在素材前生效（颜色表压过素材）')),
            h('span', { className: 'bl-settings-hint' },
              colorOrder === 'before' ? '手填色号优先，素材色被它盖掉' : '素材色优先，没给色的角色才用颜色表')),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '当前层'),
            h('span', { className: 'bl-settings-hint' },
              colorLevel === 'global'
                ? (colorLevelStored ? '全局层 ' + colorRows.length + ' 条，所有会话都吃这条表' : '全局层是空的，只在前后两层都没写时才没得用')
                : !colorLevelKey
                  ? '先从对应的会话/卡片里打开本页'
                  : (colorLevelStored
                    ? '本层 ' + colorRows.length + ' 条，与上层合并生效（不是替换）'
                    : '本层还没加，现在只用上层，上层不会被清空')),
            colorLevelStored
              ? h('button', { type: 'button', className: 'bl-lib-btn', disabled: busy, onClick: clearColorLevel }, '清空本层')
              : null),
          colorRows.length
            ? h('div', { className: 'bl-colors', key: 'colors-' + colorLevel + '-' + colorLevelKey + '-' + colorListVersion },
              // key 不再用「第几行」：删中间一行时，下面每行的下标都会往前挪，
              // React 会按下标复用父 div，但子 input 的 defaultValue 只在挂载时读一次，
              // 于是显示的仍是旧的「名字 + 色号」——看起来就是「删掉一行，把下一行的字吃掉了」。
              // 换成「层 + 名字 + 位置」：删行后剩下的行键位全变，重新挂载，值立刻对齐。
              // 拖色盘不改名字也不改位置，键位稳定，拖动不会被重挂打断。
              colorRows.map((row, i) => h('div', {
                className: 'bl-color',
                key: 'color:' + colorLevel + ':' + String((row && row.name) || '') + ':' + i,
              },
                h('input', {
                  className: 'bl-lib-input', defaultValue: (row && row.name) || '', placeholder: '气泡里的名字',
                  onBlur: (e) => setColorRow(i, { name: e.target.value }),
                }),
                h('input', {
                  className: 'bl-color-pick', type: 'color', value: normHex(row && row.color) || '#7f8fa6',
                  onChange: (e) => setColorRow(i, { color: e.target.value }),
                }),
                h('input', {
                  key: 'hex-' + String((row && row.color) || ''),
                  className: 'bl-lib-input bl-color-hex',
                  defaultValue: normHex(row && row.color),
                  placeholder: '#rrggbb',
                  spellCheck: false,
                  title: '16 进制色号，回车或失焦生效',
                  onChange: (e) => {
                    const hex = normHex(e.target.value)
                    if (hex) setColorRow(i, { color: hex })
                  },
                  onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
                  onBlur: (e) => {
                    const hex = normHex(e.target.value)
                    if (hex) setColorRow(i, { color: hex })
                    else e.target.value = normHex(row && row.color)
                  },
                }),
                h('button', { type: 'button', className: 'bl-char-del', onClick: () => removeColorRow(i) }, '移除'))))
            : h('div', { className: 'bl-settings-hint' }, '还没有单独配色的角色。'),
          h('div', { className: 'bl-lib-row' },
            h('button', { type: 'button', className: 'bl-lib-btn', onClick: addColorRow }, '加一条'),
            h('span', { className: 'bl-settings-hint' }, '只写名字也可以，颜色会自己分配')),
          h('div', { className: 'bl-settings-hint' },
            (colorOrder === 'before'
              ? '命中就用，素材自动色和绑定色都会被压掉。'
              : '素材给了色就用素材，绑定项有色的用绑定色，剩下的才轮到这张表。')
            + '三层是叠加：全局写 A、这张卡写 D、本局写 E，进这局 A、D、E 全生效；只有同一个名字在多层都写了，才按会话 > 卡片 > 全局 取最近的一条。'),
          h('div', { className: 'bl-settings-hint' },
            '素材那层只认真正配过的色：素材库的形象色优先，没填才用自动色；为空或等于宿主默认灰绿就当作没给色，挡不住这张表。')),

        // 随机颜色：和颜色表不是一回事。这四个数只决定「素材和历史都没给色」时
        // 按名字哈希出来的那个兜底色，所以单开一栏，别和手填的色表混在一起。
        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '随机颜色'),
            h('span', { className: 'bl-settings-hint' }, '素材色、绑定色、颜色表都没命中时，按名字哈希出来的兜底色')),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '色相 °'),
            h('input', {
              key: 'hue-' + colorNow.hue,
              className: 'bl-lib-input bl-num', type: 'number', min: 0, max: 359,
              defaultValue: colorNow.hue,
              onBlur: (e) => setColorParam('colorHue', e.target.value, 0, 359),
            }),
            h('span', null, '饱和度 %'),
            h('input', {
              key: 'sat-' + colorNow.sat,
              className: 'bl-lib-input bl-num', type: 'number', min: 20, max: 90,
              defaultValue: colorNow.sat,
              onBlur: (e) => setColorParam('colorSat', e.target.value, 20, 90),
            }),
            h('span', null, '亮度 %'),
            h('input', {
              key: 'light-' + colorNow.light,
              className: 'bl-lib-input bl-num', type: 'number', min: 25, max: 65,
              defaultValue: colorNow.light,
              onBlur: (e) => setColorParam('colorLight', e.target.value, 25, 65),
            }),
            h('span', null, '抖动'),
            h('input', {
              key: 'spread-' + colorNow.spread,
              className: 'bl-lib-input bl-num', type: 'number', min: 0, max: 20,
              defaultValue: colorNow.spread,
              onBlur: (e) => setColorParam('colorSpread', e.target.value, 0, 20),
            }),
            h('button', {
              type: 'button', className: 'bl-lib-btn', disabled: colorIsDefault,
              onClick: resetColorParams,
              title: '回到 ink 的 0 / 58 / 45 / 9',
            }, '恢复默认'),
            h('span', {
              className: 'bl-help', tabIndex: 0, role: 'note', 'aria-label': '配色算法',
              onMouseEnter: (e) => showHelpPop(e.currentTarget, COLOR_HELP),
              onMouseLeave: hideHelpPop,
              onFocus: (e) => showHelpPop(e.currentTarget, COLOR_HELP),
              onBlur: hideHelpPop,
              onClick: (e) => showHelpPop(e.currentTarget, COLOR_HELP),
            },
              h('span', { className: 'bl-help-dot', 'aria-hidden': 'true' }, '?'))),
          h('div', { className: 'bl-settings-hint' },
            '名字一样的角色永远是同一个色，跨会话也不变。四个数只影响这个兜底色，改它们不会动颜色表和素材色。')),

        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '角色与素材'),
            h('span', { className: 'bl-settings-hint' }, '改完立刻生效'),
            h('button', { type: 'button', className: 'bl-lib-btn', onClick: loadPacks, disabled: libBusy }, libBusy ? '读取中…' : '刷新包列表'),
            h('select', {
              className: 'bl-lib-select', value: packId, disabled: !packs.length,
              onChange: (e) => loadFigures(e.target.value),
            }, packs.length
              ? packs.map((pack) => h('option', { key: pack.packId, value: pack.packId }, (pack.name || pack.packId) + ' · ' + pack.packId.slice(0, 8)))
              : h('option', { value: '' }, '（还没有包）')),
            h('button', { type: 'button', className: 'bl-lib-btn', onClick: bindAll, disabled: !rows.length }, '整包加入')),
          // 没绑定的角色到底要不要去素材库找：默认不找。之前只有「全库自动找」一种，
          // 表现就是「我明明没绑，它却按素材的头像/配色/音色渲染了」。
          h('div', { className: 'bl-lib-row' },
            h('span', null, '未绑定时'),
            h('select', {
              className: 'bl-lib-select',
              value: (() => {
                const mode = base.appearance && base.appearance.figureMatch
                return mode === 'auto' || mode === 'boundAuto' ? mode : 'bound'
              })(),
              onChange: (e) => {
                const next = { ...base, appearance: { ...(base.appearance || {}), figureMatch: e.target.value } }
                commit(next)
                save(next)
              },
            },
              h('option', { value: 'bound' }, '不用素材（只认绑定）'),
              h('option', { value: 'boundAuto' }, '绑定素材库自动匹配'),
              h('option', { value: 'auto' }, '全素材库自动匹配')),
            h('span', { className: 'bl-settings-hint' },
              (base.appearance && base.appearance.figureMatch) === 'auto'
                ? '没绑也去整个素材库按同名/别名找'
                : (base.appearance && base.appearance.figureMatch) === 'boundAuto'
                  ? '只在下面已绑定的人里按名字/别名双向匹配'
                  : '不绑就占位头像 + 名字稳定色，配音退回原生朗读')),
          h('div', { className: 'bl-lib-grid' },
            rows.length
              ? rows.map((entry) => h('div', {
                key: entry.figureId,
                className: 'bl-lib-card' + (selected && selected.figureId === entry.figureId ? ' is-on' : ''),
                onClick: () => {
                  setSelected(entry)
                  setNameInput(personLabel(entry))
                },
                title: (entry.name || entry.figureId) + (entry.voice ? ' · 有音色' : ' · 无音色'),
              },
              entry.avatar
                ? h('img', { src: entry.avatar, alt: entry.name || entry.figureId, loading: 'lazy' })
                : h('div', { className: 'bl-lib-ph' }, (entry.name || entry.figureId).slice(0, 1)),
              h('span', null, entry.name || (entry.aliases && entry.aliases[0]) || entry.figureId.slice(0, 6))))
              : h('div', { className: 'bl-settings-hint' }, '点「刷新包列表」，再选包载入人物。')),
          h('div', { className: 'bl-lib-row' },
            h('span', null, '气泡名'),
            h('input', {
              className: 'bl-lib-input', value: nameInput, placeholder: '气泡里〔〕中的名字',
              onChange: (e) => setNameInput(e.target.value),
            }),
            h('button', { type: 'button', className: 'bl-lib-btn', onClick: bind, disabled: !selected }, '加入这个角色')),
          characters.length
            ? h('div', { className: 'bl-chars' },
              characters.map((c, i) => h('div', { className: 'bl-char', key: String((c && c.name) || i) + i },
                h('i', { style: { background: (c && c.color) || colorFor((c && c.name) || '', c) } }),
                h('b', null, (c && c.name) || '?'),
                h('em', null, (c && c.figure && c.figure.figureId)
                  ? '素材库 ' + String(c.figure.figureId).slice(0, 8)
                  : ((c && c.voice && c.voice.serviceId) ? 'TTS ' + c.voice.serviceId : '未绑定素材')),
                h('button', { type: 'button', className: 'bl-char-del', onClick: () => remove(i) }, '移除'))))
            : h('div', { className: 'bl-settings-hint' }, '还没有角色。')),

        // 高级 JSON 默认收起：一屏 JSON 摊在最底下，是旧版最难懂的部分。
        h('div', { className: 'bl-lib' },
          h('div', { className: 'bl-lib-row' },
            h('span', { className: 'bl-lib-title' }, '高级'),
            h('button', { type: 'button', className: 'bl-lib-btn', onClick: () => setAdvanced(!advanced) },
              advanced ? '收起 JSON' : '展开 JSON')),
          advanced
            ? [h('div', { className: 'bl-settings-hint' },
              '直接改 JSON（characters 每项 name / alias / aliases / color / avatar / figure{packId,figureId} / voice{serviceId,voiceId,model}）。'),
              h('textarea', {
                className: 'bl-settings-text', value: draft, spellCheck: false,
                onChange: (e) => setDraft(e.target.value),
              }),
              h('div', { className: 'bl-actions' },
                h('button', { type: 'button', className: 'bl-settings-save', onClick: applyJson }, '应用并保存'))]
            : null),
      )
    }

    // ── 原文层渲染（registerTextMarker）──────────────────────────────────
    // 宿主在 markdown 与段落排版之前，用这条正则从「原文」里切出命中段：
    // 命中段整段换成我们的气泡，其余文字照常走宿主自己的 markdown 与分段。
    // 切点位于分段之前，所以括号、换行永远是完整的——「?〉 被切成两个 <p>」这类
    // 病根就出在分段之后，这里天生绕开。存档与上下文都不动，只影响这一层显示。
    const MARKER_ATTR = 'data-bl-marker'
    const CONFLICT_ID = 'bl-conflict'
    const MARKER_CSS = `
.bl-marker-host{display:contents}
#bl-conflict{position:fixed;right:16px;bottom:16px;z-index:2147483000;max-width:min(420px,86vw);
  display:flex;gap:10px;align-items:flex-start;padding:12px 14px;border-radius:10px;
  background:#2a2320;color:#f3ece4;border:1px solid #5a4a3c;
  font:13px/1.6 system-ui,-apple-system,"Noto Sans SC",sans-serif;box-shadow:0 8px 24px rgb(0 0 0 / .35)}
#bl-conflict>span{flex:1}
#bl-conflict>button{flex:none;padding:2px 8px;border-radius:6px;border:1px solid #7a6752;
  background:#3b322b;color:#f3ece4;font:inherit;cursor:pointer}
`
    let builtinSeen = false

    function escClassChar(ch) { return String(ch).replace(/[\\\]^-]/g, '\\$&') }

    // 候选段只框严格气泡结构：名字 → 可选（动作）/〈译文〉各至多一段 → 必填「台词」。
    // 不能允许〔名字〕后随意夹正文再碰巧遇到一句「…」：宿主的 renderHtmlMarkers 也会用
    // 这条正则扫描 HTML part，命中却判否时，HTML 里的前半段会被挖走、挪到 iframe 外。
    // 所以正则收紧到与 bubbleAt 同样的五形态；括号配平细节仍由 bubbleAt 最终判定。
    // 一对同符括号整体成段：段内什么字符都允许，包括「」（嵌套一层）。
    // 不把括号段单独吃掉的话，译文里的引号会被当成台词开头，正则会提前收尾，
    // 交给 bubbleAt 的片段就缺了后半截 → 判否 → 整颗气泡回落成原文（0.4.6 修的正是这条）。
    function bracketChunk(o, c) {
      return o + '(?:[^' + o + c + ']|' + o + '[^' + o + c + ']*' + c + ')*' + c
    }

    // 一对开闭符号的正则体；多对由 markerPattern 用 | 拼起来。
    function markerPatternFor(open, close) {
      const ws = '\\s*'
      const action = bracketChunk('（', '）')
      const translation = bracketChunk('〈', '〉')
      const speech = '「(?:[^「」]|「[^「」]{0,400}」){0,2000}」'
      return open + '([^' + escClassChar(close) + '\\n]{1,24})' + close
          + ws + '(?:'
            + action + ws + '(?:' + translation + ws + ')?'
            + '|'
            + translation + ws + '(?:' + action + ws + ')?'
          + ')?'
          + speech
    }

    function markerPattern() {
      const alts = FORMAT_PAIRS().map((pair) => markerPatternFor(pair[0], pair[1]))
      return new RegExp('(?:' + alts.join('|') + ')', 'g')
    }

    function useBubbleVersionTick() {
      const [, bump] = React.useReducer((n) => n + 1, 0)
      React.useEffect(() => {
        const fn = () => bump()
        renderSubs.add(fn)
        return () => { renderSubs.delete(fn) }
      }, [])
      return bubbleRenderVersion
    }

    // 气泡本体仍由 buildBubble 搭（颜色表、头像、音色、译键全在那一条路上），
    // 这里只负责把那个 DOM 挂进 React 树，并在配置变化时整颗重建。
    function BubbleMarkerView(props) {
      const version = useBubbleVersionTick()
      const holder = React.useRef(null)
      const payload = props.payload
      const sessionId = props.sessionId
      // 内容键：payload 每次渲染都是新对象，直接进依赖数组会让整颗气泡每渲染一次就重建一遍
      // （展开的译文被收起、♪ 状态回弹、头像图片重下）。依赖只认内容，payload 用 ref 读。
      const contentKey = bubbleUiKeyOf(sessionId, payload)
      const payloadRef = React.useRef(payload)
      payloadRef.current = payload
      React.useLayoutEffect(() => {
        const host = holder.current
        if (!host) return undefined
        let node = null
        try { node = buildBubble(payloadRef.current, sessionId) } catch { node = null }
        if (!node) return undefined
        node.setAttribute(MARKER_ATTR, '1')
        try { host.appendChild(node) } catch {}
        return () => { try { host.removeChild(node) } catch {} }
      }, [contentKey, sessionId, version])
      return h(React.Fragment, null,
        h('span', { className: 'bl-marker-host', ref: holder }),
        props.tail ? h('span', null, props.tail) : null)
    }

    // 开关已放行：把一段命中文本搭成气泡组件。解析不成立 / 尾巴另起一颗 → null（原文照显）。
    function bubbleElementFor(match, sessionId) {
      const hit = bubbleAt(match, 0)
      if (!hit) { noteMarkerSkip('bubbleAt 判否', sessionId); return null }
      const tail = match.slice(hit.end).trim()
      // 尾巴里又起了一颗气泡的开符：交给下一次命中，别吞。
      if (OPEN_HEADS().some((ch) => tail.includes(ch))) { noteMarkerSkip('尾巴含开符', sessionId); return null }
      return h(BubbleMarkerView, {
        payload: { name: hit.name, action: hit.action, translation: hit.translation, text: hit.text },
        sessionId,
        tail,
      })
    }

    // 本局开关未裁决（或已裁决为关）时的占位：**绝不 return null**。
    // 宿主拿到 null 会把这一段固化成静态 <span>{原文}</span>；之后开关就算变成 true，
    // 宿主消息行也不会重跑 marker.render（只有它自己重渲时才会），整场气泡消失到刷新/重启。
    // 这里改成返回一个订阅开关版本的组件：开关一变（refreshGameState / watchState 推送都会 notifyRender），
    // 组件原地重算——开 → 气泡；关/未知 → 与宿主回落同形的原文 span。
    function MarkerSwitchGate(props) {
      const sessionId = props.sessionId
      useBubbleVersionTick()
      if (!gameEnabled(sessionId)) return h('span', null, props.match)
      return bubbleElementFor(props.match, sessionId) || h('span', null, props.match)
    }

    // 宿主每命中一次就调一次：只决定“这一段要不要变成气泡”，不持有位置信息。
    function markerRender(input) {
      const bag = input || {}
      const match = String(bag.match || '')
      const sessionId = String(bag.gameId || '')
      if (!match || !sessionId) { noteMarkerSkip('缺少会话标识', sessionId); return null }
      // 生成中先不动：半个括号会闪，写完那一次再出气泡。
      if (bag.streaming) { noteMarkerSkip('streaming 标志为真', sessionId); return null }
      if (!gameEnabled(sessionId)) {
        const known = gameState.has(sessionId)
        noteMarkerSkip(known ? '本局开关为关' : '本局开关未知', sessionId)
        // 状态未知时别干等：补一次权威查询（日志节流，查询本身有 gamePending 去重）。
        if (!known) { try { refreshGameState(sessionId, true) } catch {} }
        return h(MarkerSwitchGate, { match, sessionId })
      }
      return bubbleElementFor(match, sessionId)
    }

    // 内置「气泡与配音」一旦打开就会注入 @bubble 格式提示词，和本插件的五形态互斥。
    // 只在“本插件在这一局确实开着”时才提醒：没开我们就不接管正文，也不该去教育用户。
    function detectBuiltinBubbles() {
      if (typeof document === 'undefined' || !document.querySelectorAll) return false
      const enabled = gameEnabled(currentSessionId())
      if (!enabled) { removeConflictBanner(); return false }
      let rows = null
      try { rows = document.querySelectorAll('.fork-bubble:not(.bl-bubble)') } catch { return false }
      if (!rows || !rows.length) { removeConflictBanner(); builtinSeen = false; return false }
      if (!builtinSeen) {
        builtinSeen = true
        try {
          console.warn('[dsh-bubble-lite] 检测到内置气泡（@bubble）正在渲染。内置「气泡与配音」与本插件的格式互斥：'
            + '它注入的格式提示词会和本插件的五形态打架，请在本局设置里二选一。')
        } catch {}
        ensureConflictBanner()
      }
      return true
    }

    function removeConflictBanner() {
      if (typeof document === 'undefined' || !document.getElementById) return
      const box = document.getElementById(CONFLICT_ID)
      if (box) { try { box.remove() } catch {} }
    }

    function ensureConflictBanner() {
      if (typeof document === 'undefined' || !document.body) return
      if (document.getElementById(CONFLICT_ID)) return
      const box = document.createElement('div')
      box.id = CONFLICT_ID
      const text = document.createElement('span')
      text.textContent = '内置「气泡与配音」正在生效：它注入的 @bubble 格式提示词与独立气泡的五形态互斥。'
        + '请在本局设置里关掉内置气泡（或关掉独立气泡），否则模型可能写出两种格式混在一起的行。'
      const close = document.createElement('button')
      close.type = 'button'
      close.textContent = '知道了'
      close.addEventListener('click', () => { try { box.remove() } catch {} })
      box.appendChild(text)
      box.appendChild(close)
      try { document.body.appendChild(box) } catch {}
    }

    // 宿主晚就绪：先试一次，取不到就轮询补挂（与其它桥接同一套路）。
    function registerMarkerLayer(ctx) {
      let dispose = null
      let timer = null
      let tries = 0
      const attach = () => {
        let api = null
        try { api = ctx && typeof ctx.get === 'function' ? ctx.get('tavernUi') : null } catch { api = null }
        if (!api || typeof api.registerTextMarker !== 'function') return false
        try {
          dispose = api.registerTextMarker({ pattern: markerPattern(), render: markerRender })
          try { console.info('[dsh-bubble-lite] 原文层文本标记已注册（气泡在分段之前生成）') } catch {}
        } catch (error) {
          try { console.warn('[dsh-bubble-lite] 文本标记注册失败', error) } catch {}
        }
        return true
      }
      if (attach()) return () => { try { if (typeof dispose === 'function') dispose() } catch {} }
      timer = setInterval(() => {
        tries += 1
        if (attach() || tries >= 240) {
          if (timer) clearInterval(timer)
          timer = null
        }
      }, 500)
      return () => {
        if (timer) clearInterval(timer)
        try { if (typeof dispose === 'function') dispose() } catch {}
      }
    }

    // ── 入口（rev: 103715）────────────────────────────────────────────
    exports.apply = function apply(ctx) {
      hostCtx = ctx
      ctxRef = ctx
      ensureStyle(STYLE_ID, CSS)
      ensureStyle(SETTINGS_STYLE_ID, SETTINGS_CSS)
      // 轮询等 tavernUi（不阻塞 apply），一拿到就把配置读回来。
      ctx.effect(() => {
        let tries = 0
        const timer = setInterval(() => {
          tries += 1
          const ui = tavernUiRef()
          if (ui && typeof ui.callHost === 'function') {
            clearInterval(timer)
            loadConfig(true)
          } else if (tries >= 120) clearInterval(timer)
        }, 500)
        return () => clearInterval(timer)
      }, 'dsh-bubble-lite: ui bridge wait')
      loadConfig()
      try { console.info('[dsh-bubble-lite] apply', { slots: !!ctx.slots, entries: typeof ctx.slots?.entries }) } catch {}
      ensureStyle('dsh-bubble-lite-marker-style', MARKER_CSS)

      // 把"本会话是否接管"的结论同步给宿主，宿主据此决定要不要注入四段格式提示词。
      // 提示词注入已彻底移除，宿主不再需要会话开关的上报，这里不再定时 POST。

      // 语音不再自己持 ttsClient 句柄：走 tavernUi.speak，由宿主决定有没有配音可用。

      // 注册到 assistant-step 并遮蔽原条目：keyed slot 中 priority 最小者渲染。
      // 未开启的会话、以及不含气泡行的消息，一律原样委托给被遮蔽的那一条。
      ctx.effect(() => {
        try {
          const dispose = ctx.slots.inject(SLOT, () => ctx.slots.register({
            name: SLOT,
            key: 'assistant-step',
            priority: DELEGATE_PRIORITY,
            label: '独立气泡',
            registrant: 'dsh-bubble-lite',
          }, BubbleNodeHost))
          try { console.info('[dsh-bubble-lite] registered assistant-step @ priority ' + DELEGATE_PRIORITY) } catch {}
          return dispose
        } catch (error) {
          try { console.warn('[dsh-bubble-lite] assistant-step 注册失败', error) } catch {}
          return () => {}
        }
      }, 'dsh-bubble-lite: assistant node view')

      ctx.effect(() => {
        try {
          const dispose = ctx.slots.inject('settings.section', () => ctx.slots.register({
            name: 'settings.section',
            id: 'bubble-lite',
            order: 24,
            label: () => '独立气泡',
          }, SettingsPanel))
          try { console.info('[dsh-bubble-lite] settings section registered') } catch {}
          return dispose
        } catch (error) {
          try { console.warn('[dsh-bubble-lite] settings section 注册失败', error) } catch {}
          return () => {}
        }
      }, 'dsh-bubble-lite: settings section')

      // 正文气泡：只对台词段落做就地替换，其它节点一律不碰。
      ctx.effect(() => mountBubbleDom(ctx), 'dsh-bubble-lite: bubble dom')

      // 主路径：原文层文本标记（分段之前，括号与换行完整）。
      // 取不到这个接口（旧宿主）时静默跳过，DOM 那条继续兜底。
      ctx.effect(() => registerMarkerLayer(ctx), 'dsh-bubble-lite: text marker')

      // 宿主数据变更后自愈：保存世界书 / 卡片 / 预设等会触发 dsh-tavern-data-changed
      // （宿主据此 invalidate live view 并重渲消息行）。若那一刻本局开关还没同步到位，
      // 消息行会按「未开启」落成原文；这里收到事件后强制重查权威状态并重画一次。
      ctx.effect(() => {
        const hasWin = typeof window !== 'undefined' && !!window && typeof window.addEventListener === 'function'
        const hasDoc = typeof document !== 'undefined' && !!document && typeof document.addEventListener === 'function'
        if (!hasWin && !hasDoc) return () => {}
        let lastAt = 0
        const resync = () => {
          const now = Date.now()
          if (now - lastAt < 300) return
          lastAt = now
          try {
            const sid = currentSessionId()
            if (sid) refreshGameState(sid, true)
            repaintBubbles()
          } catch {}
        }
        const names = ['dsh-tavern-data-changed', 'dsh-tavern-card-plugins-changed', 'dsh-tavern-user-plugins-changed', 'dsh-tavern-plugin-graph-applied']
        if (hasWin) { for (const name of names) window.addEventListener(name, resync); window.addEventListener('focus', resync) }
        const onVisible = () => { if (typeof document !== 'undefined' && document && document.visibilityState === 'visible') resync() }
        if (hasDoc) document.addEventListener('visibilitychange', onVisible)
        return () => {
          if (hasWin) { for (const name of names) window.removeEventListener(name, resync); window.removeEventListener('focus', resync) }
          if (hasDoc) document.removeEventListener('visibilitychange', onVisible)
        }
      }, 'dsh-bubble-lite: resync on host data change')


      // 侧边栏同款页面：复用同一个面板组件，配置读写与设置页完全一致。
      // 规范要求：只能用 ctx.get() 延迟取服务（直接 ctx.betterSidebar 会同步挂起 → 渲染器 boot 超时）；
      // 但 betterSidebar 晚于本插件就绪，一次取不到就跳过会导致页面永久缺失，所以改成轮询等待。
      ctx.effect(() => {
        let dispose = null
        let tries = 0
        const timer = setInterval(() => {
          tries += 1
          let sidebar = null
          try { sidebar = typeof ctx.get === 'function' ? ctx.get('betterSidebar') : null } catch {}
          if (sidebar && typeof sidebar.registerTab === 'function') {
            clearInterval(timer)
            try {
              dispose = sidebar.registerTab({
                // DSHT 起始页按 id 前缀分组：tavern-plugin: 开头归「插件」，其余归「其他」。
                id: 'tavern-plugin:dsh-bubble-lite:bubble-lite',
                title: '独立气泡',
                order: 21,
                single: true,
                component: function BubbleLiteTab(tabProps) {
                  const scope = (tabProps && tabProps.scope) || {}
                  return h('div', { className: 'bl-sidebar' },
                    h(SettingsPanel, { sessionId: scope.sessionId || '', visible: tabProps && tabProps.visible }))
                },
              })
              try { console.info('[dsh-bubble-lite] sidebar tab registered') } catch {}
            } catch (error) {
              try { console.warn('[dsh-bubble-lite] sidebar tab 注册失败', error) } catch {}
            }
            return
          }
          if (tries >= 120) {
            clearInterval(timer)
            try { console.info('[dsh-bubble-lite] betterSidebar 60 秒内未就绪，侧边栏页面不提供') } catch {}
          }
        }, 500)
        return () => {
          clearInterval(timer)
          try { if (typeof dispose === 'function') dispose() } catch {}
        }
      }, 'dsh-bubble-lite: sidebar tab')
    }

    module.exports.inject = ['slots']

    // 仅用于离线自检（不影响运行时）
    module.exports.__internals = { bubblePayload, parseBubbleLine, bubbleAt, scanPieces, decorateTextNode, decorateBubbles, mergeSplitBubbleBlocks, dropBubble, splitBlock, hasMarker, inlineNodes, findCharacter, colorFor, mergeConfig, snapshotFigures, describeFigure, figureAssetColor, cleanAssetColor, figureFallbackColor, normHex, avatarHashOf, thumbnailUrl, pickDelegateEntry, figureRowOf, pushFigureIndex, DELEGATE_PRIORITY, markerPattern, markerRender, MarkerSwitchGate, MARKER_ATTR }

    return module.exports
  },
})




