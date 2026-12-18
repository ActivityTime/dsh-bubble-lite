// dsh-bubble-lite — 宿主侧。
//
// 只用本体公开接口：
//   1. tavern.gameSettings        —— 声明本会话开关（Tavern 在「本局设置」里画），配 present 让显示值永远真实；
//   2. tavern.getGameSettings     —— 读本会话的开关值；
//   3. tavern.promptSection       —— 开关打开时把四段格式作为稳定段落交给本体（固定前缀那一层）；
//   4. tavern.getGameCardId       —— 读本会话属于哪张卡（卡片初值按卡记）；
//   5. tavern.notifyGameSettings  —— 面板改完开关后刷新已打开的本局设置；
//   6. tavern.handle / publishState —— 浏览器侧读写开关、订阅状态。
//
// 语义（唯一口径）：
//   会话开关 = 唯一的真开关，任何时候都能改（第 0 轮也能改）。
//   卡片开关 = 只给这张卡「新建会话」一个初值，会话一旦有了自己的值，卡片开关永远不再介入。
//   渲染与提示词注入问同一句 gameEnabled()，同一条线。
// 不挂钩子、不拦请求、不读写卡片与会话文件、不碰 DSHT 任何文件、不用 turn 判断新会话。

import { readFileSync, statSync } from 'node:fs'

export const DEFAULT_CONFIG = {
  version: 1,
  format: {
    // 名字标记，形如〔露娜〕（抬眼）〈キミ〉「醒了？」。
    // 【】是 0.4.x 的老格式，解析层永远兼容，不随这里变化。
    open: '〔',
    close: '〕',
  },
  speech: {
    enabled: true,
    // 朗读一律走宿主语音服务（浏览器侧 tavernUi.speak）；音色、提供方、字典都由宿主解析，这里只留朗读行为
    mood: 'neutral',
    stripQuotes: true,
    // translation：朗读〈〉译文（默认）；text：朗读「」原文（没写译文时仍读原文）
    readText: 'translation',
    // 念谁的台词就临时把「配音设置 › 通用声音」指向那个人物（素材库绑定），念完还原。
    // 关掉＝全员同一个嗓子。走 dsh-tavern-tts 自己的控制接口，不碰 Tavern 内部模块。
    figureVoice: true,
    // 插件设置页里可以直接改「通用声音」（宿主 reading.general），存这里当基准值，
    // 念完就还原到它；null＝跟着宿主现在的设置走。
    baseFigure: null,
  },
  display: {
    translation: true,
  },
  appearance: {
    avatarStyle: 'solid',
    avatarBg: 'soft',
    avatarSize: '4.2em',
    radius: '.7em',
    // 气泡间距：相邻气泡、以及被散文隔开的气泡组之间的垂直距离（em/rem/px 都认）。
    gap: '1.15em',
    // 配色：四个参数照抄 dsh-bubble-quote-ink 的 appearance（基准色相/饱和度/亮度/抖动），
    // 决定「素材没给颜色」时那个按名字哈希出来的稳定色。
    colorHue: 0,
    colorSat: 58,
    colorLight: 45,
    colorSpread: 9,
    // 颜色表落位：after＝排在素材色之后（素材优先，颜色表只兜底）；before＝排在素材色之前（手填压过素材）。
    colorOrder: 'after',
    // bound＝只认精确绑定（默认）；boundAuto＝没绑时只在已绑定角色里按名字/别名双向匹配；auto＝去整个素材库匹配。
    figureMatch: 'bound',
  },
  characters: [],
  // 角色颜色表三级：{ global:[行], cards:{卡片→[行]}, sessions:{会话→[行]} }。
  // 同一名字就近的层赢（会话 > 卡片 > 全局）。
  colors: { global: [], cards: {}, sessions: {} },
}

const PROMPT_SECTION = 'bubble-lite-format'
const CHANNEL = 'bubble-lite:config'
const STATE_NAME = 'bubble-lite'
const SETTING_KEY = 'enabled'
// 声明默认值：什么都没设过时的兜底。卡片没设初值时也用它。
const DECLARED_DEFAULT = false
// 记录表上限，只用来区分「这个会话有值」与「这个会话从没设过」。
const MAX_RECORDS = 400

// ── 默认提示词：唯一源是 lib/format-prompt.md ─────────────────────────────
// 代码里不再存任何一份提示词字符串。要改默认，改那个文件即可——每次解析都会
// 看一眼文件的 mtime/size，变了就重读，改完不用重新挂载插件。
// 读不到就抛出：宁可加载失败，也不要悄悄退回一个"内置默认"。
const DEFAULT_PROMPT_PATH = new URL('./format-prompt.md', import.meta.url)
let promptStamp = ''
let promptText = ''

function loadDefaultPrompt() {
  const info = statSync(DEFAULT_PROMPT_PATH)
  const stamp = info.mtimeMs + ':' + info.size
  if (stamp !== promptStamp || !promptText) {
    promptText = readFileSync(DEFAULT_PROMPT_PATH, 'utf8').replace(/\r\n/g, '\n').trim()
    promptStamp = stamp
  }
  return promptText
}

// 首次加载即校验：文件缺失或为空，直接让插件加载失败。
if (!loadDefaultPrompt()) throw new Error('默认提示词文件为空：' + DEFAULT_PROMPT_PATH)

export const defaultPrompt = loadDefaultPrompt

function plain(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

// 提示词正文上限：只是防呆，正常一段格式提示词在 1–2KB。
const PROMPT_MAX = 20000
function cleanPrompt(value) {
  return typeof value === 'string' ? value.trim().slice(0, PROMPT_MAX) : ''
}

function normalizeColorRows(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => ({ name: String(row.name || '').trim(), color: String(row.color || '').trim() }))
    .filter((row) => row.name || row.color)
    .slice(0, 200)
}

// 三级归一；旧版扁平数组当「全局」层，不丢用户已有配色。
function normalizeColors(raw) {
  if (Array.isArray(raw)) return { global: normalizeColorRows(raw), cards: {}, sessions: {} }
  const obj = plain(raw)
  const cards = {}
  const sessions = {}
  const cardMap = plain(obj.cards)
  for (const key of Object.keys(cardMap)) {
    const rows = normalizeColorRows(cardMap[key])
    if (rows.length) cards[key] = rows
  }
  const sessionMap = plain(obj.sessions)
  for (const key of Object.keys(sessionMap)) {
    const rows = normalizeColorRows(sessionMap[key])
    if (rows.length) sessions[key] = rows
  }
  return { global: normalizeColorRows(obj.global), cards, sessions }
}

export function mergeConfig(raw) {
  const next = plain(raw)
  const appearance = { ...DEFAULT_CONFIG.appearance, ...plain(next.appearance) }
  return {
    ...DEFAULT_CONFIG,
    ...next,
    format: { ...DEFAULT_CONFIG.format, ...plain(next.format) },
    speech: { ...DEFAULT_CONFIG.speech, ...plain(next.speech) },
    display: { ...DEFAULT_CONFIG.display, ...plain(next.display) },
    appearance,
    characters: Array.isArray(next.characters) ? next.characters : [],
    // 颜色表三级归一；旧版扁平数组视为全局层。
    colors: normalizeColors(next.colors),
  }
}

export function apply(ctx) {
  ctx.inject(['tavern'], (child) => {
    let tavern = null
    try { tavern = child.get('tavern') } catch { tavern = null }
    if (!tavern || typeof tavern !== 'object') return

    // ── 插件自有数据 ──────────────────────────────────────────────────────
    // 配置键平铺在根（兼容旧数据）；
    //   cardDefaults ：卡片 → 新会话初值（true/false），只影响这张卡的新会话；
    //   sessions     ：会话 → 玩家在这个会话里亲手设的开关值；
    //   touched      ：会话 → 玩家改过的时间戳；
    //   globalEnabled：全局默认开关，卡片没设初值时用它；
    //   prompts      ：提示词三级覆盖 { global, cards{cardPath}, sessions{gameId} }，空串＝跟随上一级。
    // 全部存在 Tavern 给插件的存储里（savePluginData），不写卡片、不写会话文件。
    let doc = null
    let docLoading = null
    const readDoc = async () => {
      if (doc) return doc
      if (docLoading) return docLoading
      docLoading = (async () => {
        let raw = null
        if (typeof tavern.readPluginData === 'function') {
          try { raw = await tavern.readPluginData() } catch { raw = null }
        }
        const next = plain(raw)
        const prompts = plain(next.prompts)
        doc = {
          ...next,
          cardDefaults: plain(next.cardDefaults),
          sessions: plain(next.sessions),
          touched: plain(next.touched),
          globalEnabled: typeof next.globalEnabled === 'boolean' ? next.globalEnabled : null,
          prompts: {
            global: cleanPrompt(prompts.global),
            cards: plain(prompts.cards),
            sessions: plain(prompts.sessions),
          },
        }
        return doc
      })().finally(() => { docLoading = null })
      return docLoading
    }
    // 上限淘汰：按时间戳淘汰最旧的。sessions 里存的是布尔值、时间戳记在 touched 里，
    // 所以调用方要传 timeOf 取时间；没有时间戳的一律视为最旧（兼容旧数据）。
    const trimByTime = (map, timeOf, limit = MAX_RECORDS) => {
      const keys = Object.keys(map || {})
      if (keys.length <= limit) return map
      const at = typeof timeOf === 'function' ? timeOf : () => 0
      keys.sort((a, b) => (Number(at(a)) || 0) - (Number(at(b)) || 0))
        .slice(0, keys.length - limit)
        .forEach((key) => { delete map[key] })
      return map
    }

    // 写操作串行化：read-modify-write 并发时后写会覆盖前写。
    let writeQueue = Promise.resolve()
    const writeDoc = (mutate) => {
      const task = writeQueue.then(async () => {
        const current = await readDoc()
        // 三张表必须浅拷贝后再改：plain() 对普通对象返回同一个引用，
        // 直接改会连带改掉已缓存的 doc，写盘失败时内存状态就与磁盘不一致了。
        const before = plain(current.prompts)
        const draft = {
          ...current,
          cardDefaults: { ...plain(current.cardDefaults) },
          sessions: { ...plain(current.sessions) },
          touched: { ...plain(current.touched) },
          prompts: {
            global: cleanPrompt(before.global),
            cards: { ...plain(before.cards) },
            sessions: { ...plain(before.sessions) },
          },
        }
        try { mutate(draft) } catch {}
        const touched = plain(draft.touched)
        const sessions = plain(draft.sessions)
        const prompts = plain(draft.prompts)
        const promptSessions = plain(prompts.sessions)
        const promptCards = plain(prompts.cards)
        trimByTime(sessions, (id) => Number(touched[id]) || 0)
        trimByTime(touched, (id) => Number(touched[id]) || 0)
        trimByTime(promptSessions, (id) => Number(touched[id]) || 0)
        trimByTime(promptCards, () => 0)
        const merged = mergeConfig(draft)
        const data = {
          ...merged,
          cardDefaults: plain(draft.cardDefaults),
          sessions,
          touched,
          globalEnabled: typeof draft.globalEnabled === 'boolean' ? draft.globalEnabled : null,
          prompts: {
            global: cleanPrompt(prompts.global),
            cards: promptCards,
            sessions: promptSessions,
          },
        }
        doc = data
        if (typeof tavern.savePluginData === 'function') await tavern.savePluginData({ data })
        return data
      })
      writeQueue = task.then(() => {}, () => {})
      return task
    }
    const loadConfig = async () => mergeConfig(await readDoc())
    // 白名单：面板只允许改外观/角色这些静态配置。cardDefaults / sessions / touched
    // 是服务端独占的状态表，客户端回写一律丢弃，避免旧快照覆盖并发写入。
    const CONFIG_KEYS = ['format', 'speech', 'display', 'appearance', 'characters', 'colors']
    const pickConfig = (input) => {
      const src = plain(input)
      const out = {}
      for (const key of CONFIG_KEYS) {
        if (Object.prototype.hasOwnProperty.call(src, key)) out[key] = src[key]
      }
      return out
    }
    const saveConfig = async (input) => {
      const merged = mergeConfig(pickConfig(input))
      const data = await writeDoc((draft) => {
        for (const key of CONFIG_KEYS) {
          if (Object.prototype.hasOwnProperty.call(merged, key)) draft[key] = merged[key]
        }
      })
      return mergeConfig(data)
    }

    // ── 两个只读探针：缺失与异常一律降级 ──────────────────────────────────
    const valuesOf = async (gameId) => {
      if (typeof tavern.getGameSettings !== 'function') return {}
      try { return plain(await tavern.getGameSettings({ gameId })) } catch { return {} }
    }
    const cardIdOf = async (gameId) => {
      if (typeof tavern.getGameCardId !== 'function') return ''
      try { return String((await tavern.getGameCardId({ gameId })) || '') } catch { return '' }
    }

    // ── 唯一判定：会话值 > 本体本局设置里改过的值 > 卡片初值 > 声明默认 ────
    // 注意：全程不看轮次。会话一旦有值，卡片初值就永久退出，第 0 轮也不例外。
    const resolve = async (gameId) => {
      const id = String(gameId || '')
      const current = await readDoc()
      const cardId = id ? await cardIdOf(id) : ''
      const init = cardId ? current.cardDefaults[cardId] : undefined
      const cardDefault = typeof init === 'boolean' ? init : null
      const own = id ? current.sessions[id] : undefined
      // 三层各自的「原始存储值」一律回传：面板上的勾选框只认自己那一层，
      // 不能再用「当前生效来源是不是我」去反推，否则三层显示互相打架。
      const globalEnabled = typeof current.globalEnabled === 'boolean' ? current.globalEnabled : null
      const sessionValue = typeof own === 'boolean' ? own : null
      const shared = { cardId, cardDefault, globalEnabled, sessionValue }
      // ① 玩家在这个会话里亲手设过（面板开关）
      if (typeof own === 'boolean') {
        return { enabled: own, source: 'session', configured: true, ...shared }
      }
      const values = id ? await valuesOf(id) : {}
      const stored = values[SETTING_KEY] === true
      // ② 本体「本局设置」里改过，或这一局带着非默认的存储值（分叉、导入存档）
      if (id && (current.touched[id] || stored !== DECLARED_DEFAULT)) {
        return { enabled: stored, source: 'settings', configured: true, ...shared }
      }
      // ③ 从没设过 → 这张卡的新会话初值
      if (cardDefault !== null) {
        return { enabled: cardDefault, source: 'card', configured: false, ...shared }
      }
      // ④ 卡片也没设 → 全局默认（全局也没设就是声明默认）
      if (globalEnabled !== null) {
        return { enabled: globalEnabled, source: 'global', configured: false, ...shared }
      }
      // ⑤ 什么都没设
      return { enabled: DECLARED_DEFAULT, source: 'default', configured: false, ...shared }
    }

    // ── 提示词三级解析：会话 > 卡片 > 全局 > 默认文件 ─────────────────────
    // 空串代表「这一级没覆盖」，直接往上走一级；三级都空就用 lib/format-prompt.md。
    const ownPrompt = (map, key) => (key ? cleanPrompt(plain(map)[key]) : '')
    // 默认提示词只有一个来源：lib/format-prompt.md（每次解析现取，改文件即生效）。
    // 分级覆盖照旧，但任何一层存的文本与默认一字不差时，一律当作「没覆盖」——
    // 否则盘上会多出一份和默认相同的副本，默认一改，那份副本就变成骗人的第二源。
    const overrides = (text) => Boolean(text) && text !== defaultPrompt()
    const resolvePrompt = async (gameId, hintCardId) => {
      const id = String(gameId || '')
      const current = await readDoc()
      const cardId = hintCardId ? String(hintCardId) : (id ? await cardIdOf(id) : '')
      const map = plain(current.prompts)
      const own = ownPrompt(map.sessions, id)
      if (overrides(own)) return { text: own, source: 'session', cardId, length: own.length }
      const card = ownPrompt(map.cards, cardId)
      if (overrides(card)) return { text: card, source: 'card', cardId, length: card.length }
      const global = cleanPrompt(map.global)
      if (overrides(global)) return { text: global, source: 'global', cardId, length: global.length }
      const fallback = defaultPrompt()
      return { text: fallback, source: 'builtin', cardId, length: fallback.length }
    }

    // 提示词三层视图：读和写必须回同一个形状。
    // 旧版 promptWrite 只回扁平结果 {text, source, length}，面板把它当 prompt 存下来，
    // 于是保存一次之后 effective 丢失——「载入当前生效」变灰、切页签清空、来源显示"读取中"，
    // 这就是「会话配置的载入生效和全局对不上」的根因。现在读写共用这一份。
    const promptView = async (gameId, hintCardId) => {
      const id = String(gameId || '')
      const current = await readDoc()
      const cardId = hintCardId ? String(hintCardId) : (id ? await cardIdOf(id) : '')
      const map = plain(current.prompts)
      const cardInit = cardId ? current.cardDefaults[cardId] : undefined
      return {
        ok: true,
        gameId: id,
        cardId,
        global: cleanPrompt(map.global),
        card: ownPrompt(map.cards, cardId),
        session: ownPrompt(map.sessions, id),
        builtin: defaultPrompt(),
        default: defaultPrompt(),
        effective: await resolvePrompt(id, cardId),
        // 三层原始存储值（不是"当前生效来源"）：面板的勾选框只认自己那一层。
        globalEnabled: typeof current.globalEnabled === 'boolean' ? current.globalEnabled : null,
        cardEnabled: typeof cardInit === 'boolean' ? cardInit : null,
        sessionEnabled: id && typeof current.sessions[id] === 'boolean' ? current.sessions[id] : null,
      }
    }

    // 唯一入口：渲染、提示词注入、面板显示全部问这一句。
    const gameEnabled = async (gameId) => {
      try { return (await resolve(gameId)).enabled } catch { return DECLARED_DEFAULT }
    }
    const publish = async (id) => {
      if (!id || typeof tavern.publishState !== 'function') return
      try {
        await tavern.publishState({
          gameId: id,
          name: STATE_NAME,
          data: { enabled: await gameEnabled(id) },
        })
      } catch {}
    }

    // 1) 本会话开关：官方「本局设置」配置项。
    //    present 让「本局设置」里显示的是真实生效值（含卡片初值），不会显示成跟实际相反的默认值。
    if (typeof tavern.gameSettings === 'function') {
      try {
        child.effect(() => tavern.gameSettings({
          title: '独立气泡',
          fields: [{
            key: SETTING_KEY,
            type: 'boolean',
            label: '气泡与配音',
            default: DECLARED_DEFAULT,
            description: '本会话开关：开启后按四段格式出气泡，并把该格式注入提示词；关闭则两者都不生效。新会话的初值由卡片决定。',
          }],
          present: async ({ gameId } = {}) => {
            try { return { enabled: await gameEnabled(gameId) } } catch { return { enabled: DECLARED_DEFAULT } }
          },
        }))
        try { console.info('[dsh-bubble-lite] game setting declared: ' + SETTING_KEY) } catch {}
      } catch (error) {
        try { console.warn('[dsh-bubble-lite] 本会话开关声明失败', error) } catch {}
      }
    }

    // 2) 提示词段落：官方文档明写 text 可为函数、返回空串就不加。
    //    本体把它放在 Tavern 自己的系统提示之后——就是固定前缀那一层，不随轮次变化。
    //    文本按三级解析取（会话 > 卡片 > 全局 > 默认文件），与面板里编辑的是同一份。
    //    这个回调每轮都会被调用，所以改 format-prompt.md 不用重挂载：下一次注入
    //    就会看到新内容（按 mtime/size 判断，变了才重读）。
    if (typeof tavern.promptSection === 'function') {
      try {
        child.effect(() => tavern.promptSection({
          name: PROMPT_SECTION,
          target: 'story',
          text: async ({ gameId } = {}) => {
            let enabled = false
            try { enabled = await gameEnabled(gameId) } catch { enabled = false }
            if (!enabled) return ''
            try { return (await resolvePrompt(gameId)).text } catch { return defaultPrompt() }
          },
        }))
        try { console.info('[dsh-bubble-lite] prompt section registered: ' + PROMPT_SECTION) } catch {}
      } catch (error) {
        try { console.warn('[dsh-bubble-lite] 提示词段落声明失败', error) } catch {}
      }
    }

    // 3) 玩家在本体「本局设置」里改了开关：写进同一个会话表，再推给浏览器侧。
    //    「本局设置」和面板里的「会话配置」是同一件事（都是这一局的开关），必须落在 sessions 这一张表上。
    //    旧版只记 touched、不写 sessions，于是面板设过值之后，本局设置里再改就**改不动**——
    //    resolve 第一步用 sessions 直接返回，玩家看到两处开关互相打架。这就是「会话配置不生效」的第二个成因。
    //    宿主推来的 values 是存储值（setGameSetting / reset 都传存储值），不是 present 结果，可以安全回写。
    if (typeof tavern.onGameSettingsChanged === 'function') {
      try {
        child.effect(() => tavern.onGameSettingsChanged(async ({ gameId, values } = {}) => {
          const id = String(gameId || '')
          if (!id) return
          // 只有本插件的开关真的变了，才算「这个会话被改过」。
          // 否则在「本局设置」里动任何别的插件项，都会把这个会话判成本体的 false，
          // 把卡片初值 true 覆盖成 false。values 缺失时退回旧行为（当作可能改过）。
          const changed = values && typeof values === 'object' ? values : null
          if (changed && !Object.prototype.hasOwnProperty.call(changed, SETTING_KEY)) return
          try {
            const next = changed ? changed[SETTING_KEY] : undefined
            await writeDoc((draft) => {
              const sessions = plain(draft.sessions)
              const touched = plain(draft.touched)
              // 有值就同步成会话值（唯一真开关）；没有值只记时间戳。
              if (typeof next === 'boolean') sessions[id] = next
              touched[id] = Date.now()
              draft.sessions = sessions
              draft.touched = touched
            })
          } catch {}
          await publish(id)
        }))
      } catch (error) {
        try { console.warn('[dsh-bubble-lite] 开关变化订阅失败', error) } catch {}
      }
    }

    // 4) 浏览器侧 RPC：状态查询、会话开关读写、卡片初值读写、外观配置读写。
    if (typeof tavern.handle === 'function') {
      try {
        child.effect(() => tavern.handle(CHANNEL, async (args = {}) => {
          const action = String((args && args.action) || 'read')
          const id = String((args && args.gameId) || '')
          try {
            if (action === 'state') {
              if (!id) return { ok: true, ...(await resolve('')) }
              return { ok: true, ...(await resolve(id)) }
            }
            if (action === 'read') return { ok: true, config: await loadConfig() }
            if (action === 'write') return { ok: true, config: await saveConfig(args && args.config) }

            // 会话开关：面板里真正写的那一处。value 布尔＝设定；null＝清掉，回到跟随卡片初值。
            if (action === 'session') {
              if (!id) return { ok: false, message: '缺少会话标识' }
              const value = args && args.value
              if (value !== null && typeof value !== 'boolean') return { ok: false, message: 'value 只能是布尔或 null' }
              await writeDoc((draft) => {
                const sessions = plain(draft.sessions)
                const touched = plain(draft.touched)
                if (value === null) { delete sessions[id]; delete touched[id] } else {
                  sessions[id] = value
                  touched[id] = Date.now()
                }
                draft.sessions = sessions
                draft.touched = touched
              })
              if (value !== null && typeof tavern.notifyGameSettings === 'function') {
                try { await tavern.notifyGameSettings({ gameId: id }) } catch {}
              }
              await publish(id)
              return { ok: true, ...(await resolve(id)) }
            }

            // 卡片初值：只影响这张卡的新会话，不动已有会话，不改卡片文件。
            if (action === 'cardDefault') {
              const cardId = String((args && args.cardId) || '')
              if (!cardId) return { ok: false, message: '缺少卡片标识' }
              const value = args && args.value
              if (value !== null && typeof value !== 'boolean') return { ok: false, message: 'value 只能是布尔或 null' }
              await writeDoc((draft) => {
                const map = plain(draft.cardDefaults)
                if (value === null) delete map[cardId]
                else map[cardId] = value
                draft.cardDefaults = map
              })
              // 卡片初值/全局默认都可能改变这一局的生效值（当它还没自己的会话值时），
              // 让「本局设置」重新算一次 present，别停在上一个值。
              if (id && typeof tavern.notifyGameSettings === 'function') {
                try { await tavern.notifyGameSettings({ gameId: id }) } catch {}
              }
              await publish(id)
              return { ok: true, ...(await resolve(id)) }
            }
            // 全局默认开关：卡片没设初值时用它。只影响「还没定值的卡片」的新会话。
            if (action === 'globalDefault') {
              const value = args && args.value
              if (value !== null && typeof value !== 'boolean') return { ok: false, message: 'value 只能是布尔或 null' }
              await writeDoc((draft) => {
                draft.globalEnabled = value === null ? null : value
              })
              if (id && typeof tavern.notifyGameSettings === 'function') {
                try { await tavern.notifyGameSettings({ gameId: id }) } catch {}
              }
              await publish(id)
              return { ok: true, ...(await resolve(id)) }
            }

            // 提示词三级读写：level = session | card | global。
            // 写空串 / null ＝ 清掉这一级的覆盖，回到跟随上一级。
            if (action === 'promptRead') {
              return await promptView(id, String((args && args.cardId) || ''))
            }
            if (action === 'promptWrite') {
              const level = String((args && args.level) || '')
              const raw = args && args.text
              const typed = raw === null || raw === undefined ? '' : cleanPrompt(raw)
              // 存回与默认一字不差的文本 = 没改过：写成空串，等于删掉这一层的记录。
              const text = typed === defaultPrompt() ? '' : typed
              if (level === 'session') {
                if (!id) return { ok: false, message: '缺少会话标识' }
                await writeDoc((draft) => {
                  const map = plain(draft.prompts.sessions)
                  if (text) map[id] = text
                  else delete map[id]
                  draft.prompts.sessions = map
                  if (text) {
                    const touched = plain(draft.touched)
                    touched[id] = Date.now()
                    draft.touched = touched
                  }
                })
              } else if (level === 'card') {
                const cardId = String((args && args.cardId) || '')
                if (!cardId) return { ok: false, message: '缺少卡片标识' }
                await writeDoc((draft) => {
                  const map = plain(draft.prompts.cards)
                  if (text) map[cardId] = text
                  else delete map[cardId]
                  draft.prompts.cards = map
                })
              } else if (level === 'global') {
                await writeDoc((draft) => {
                  draft.prompts.global = text
                })
              } else {
                return { ok: false, message: 'level 只能是 session / card / global' }
              }
              await publish(id)
              // 必须回完整三层视图：面板拿它当 prompt 用，扁平结果会让「载入当前生效」失效。
              return await promptView(id, String((args && args.cardId) || ''))
            }

            return { ok: false, message: '未知动作：' + action }
          } catch (error) {
            return { ok: false, message: String((error && error.message) || error) }
          }
        }))
        try { console.info('[dsh-bubble-lite] host channel registered: ' + CHANNEL) } catch {}
      } catch (error) {
        try { console.warn('[dsh-bubble-lite] 配置通道注册失败', error) } catch {}
      }
    }
  })
}
