# dsh-bubble-lite

DSHT 的独立气泡渲染插件。当前版本 **0.5.6**；版本形态只有 git tag，不建 GitHub Release。

只认一种行格式：

```
〔角色名〕（简短动作神态）〈日文假名配音〉「中文显示台词」
```

不读舞台角色表、不要求 `@bubble:` 的 handle / 变体段 / 第五段语音段，也**不依赖** DSHT 原生气泡开关、会话素材和卡片素材。

## 文档

| 文件 | 内容 |
| --- | --- |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更日志（0.1.1 → 0.5.6，按 tag 逐条） |
| [docs/格式说明.md](docs/格式说明.md) | 五种形态、渲染路径、和旧 `@bubble:` 的差别 |
| [docs/提示词注入.md](docs/提示词注入.md) | 为什么 `promptSection` 就是固定前缀（设计存档，实现已迁移） |
| [docs/接口核查-2026-12-12.md](docs/接口核查-2026-12-12.md) | 宿主接口逐条核对 |
| [docs/审查报告-2026-12-10.md](docs/审查报告-2026-12-10.md) | 首轮实现审查 |
| [docs/问题-配音SERVICE_OFFLINE-2026-12-18.md](docs/问题-配音SERVICE_OFFLINE-2026-12-18.md) | 一次 `SERVICE_OFFLINE` 的取证与结论 |
| [docs/开发记录/](docs/开发记录/) | 逐日开发过程（12-10 / 12-11 / 12-18），含踩坑 |

目录约定：文档在 `docs/`；本地备份与过程素材在 `_archive/`（不入库、不部署）；源码只有 `lib/`；测试只有 `test/`；`tools/` 是开发期一次性脚本。

## 开关语义（唯一口径）

- **会话开关是唯一真开关**：在任何会话里都能改，第 0 轮也能改；渲染气泡与注入提示词共用这一个值。
- **卡片开关只管初值**：决定这张卡新建会话时会话开关的初值；会话一旦有自己的值（面板里改过，或在本体「本局设置」里改过），卡片开关永久退出这个会话。
- **全局默认是卡片的默认值**：卡片没设初值时用它；卡片设了值就跟卡片。
- 判定顺序：会话自己的值 → 本体「本局设置」里的值（含分叉/导入存档带来的非默认值） → 卡片初值 → 全局默认 → 声明默认（关）。**不看轮次**。
- 三个入口读的是同一份判定：`settings.section` 面板、`tavern.promptSection` 注入、`assistant-step` 渲染。

## 提示词三级（会话 > 卡片 > 全局 > 内置）

注入的那段文本本身也可配置，层级与开关同一套，**最终以会话配置为准**：

| 层级 | 存哪里 | 生效条件 |
|---|---|---|
| 会话 | `prompts.sessions[gameId]` | 本会话有覆盖就用它 |
| 卡片 | `prompts.cards[cardPath]` | 会话没覆盖、且这一局属于该卡 |
| 全局 | `prompts.global` | 会话与卡片都没覆盖 |
| 内置 | `lib/format-prompt.md` | 三级都空 |

- 空串＝这一级没覆盖，直接往上一级走；面板里「清除覆盖」就是写空串。
- 三级只存插件自己的数据（`savePluginData`），不写卡片、不写会话文件。
- 面板三个可切换的卡片：**会话配置（默认）/ 卡片配置 / 全局默认**，每档都有编辑器、保存、清除覆盖、载入上一级生效文本。

- **渲染接入（原文层为主，DOM 兜底）**：主路径注册 `tavernUi.registerTextMarker`，在 markdown 与段落排版**之前**从原文里切出候选段（正则只框候选，判不成立就返回 `null`，原文照显），命中段整段换成气泡；这样括号与换行天然完整，不会被宿主的分段排版按句读切开。DOM 那条（`MutationObserver` + `decorateTextNode`）降级为兜底：只在 marker 不生效的场合（旧宿主、工作台等）接手，marker 摘走的文字它看不到，两条路不会重复渲染。**不注册 `turnView`、不接管整轮正文**（那会连带丢掉人物卡 HTML 与 markdown 旁白）。
- **与内置气泡互斥**：内置「气泡与配音」一开就注入 `@bubble` 格式提示词，与本插件的五形态打架；**只在本插件当前会话的开关为开时**，检测到页面上出现非本插件的 `.fork-bubble` 才控制台警告一次并弹一张可关闭的提示卡（开关关掉时提示卡自动撤掉），不替用户改任何设置。
- **会话 id**：直接读对话页容器的 `[data-conversation-session]`，不依赖任何插件视图或探针。
- **气泡上的即时时态**：展开「译」、切换 `♪ 原/译` 都记在内存里（键＝会话＋名字＋动作＋译文＋台词），宿主重渲染或配置重画把气泡整颗重建后照样保持原态；只在本次页面生命周期内有效，刷新回默认收起。
- **斜体**：气泡在宿主 `marked.parse` 之前就被摘走，markdown 不会作用于气泡内容。插件只补一种——**成对的单个 ASCII 星号 `*…*` 渲染成 `<em>`**，作用在动作与台词上（译文与朗读数据不动）。`_斜体_`、`**加粗**`、反引号、`2*3*4` 这类算式、`\*转义\*` 全部原样显示。
- **样式**：骨架直接复用原生气泡类名（`.fork-bubbles` / `.fork-bubble` / `.fork-bubble-avatar` / `.fork-bubble-body` / `.fork-bubble-head` / `.fork-bubble-name` / `.fork-bubble-mood` / `.fork-bubble-text` / `.fork-voice-button`），主题变量跟着 DSHT 皮肤走；插件只补原生没有的两样：台词行尾的「译」胶囊与展开的译文块。
- **头像**：从素材库取。角色绑 `figure{packId,figureId}` 后自动拉该 figure 默认造型头像（`/api/dsh-asset-library/v2/thumbnail`）；`avatar` 可直接覆盖。**没绑定就不取**（见「素材解析」）。
- **配音**：合成只走宿主朗读 `tavernUi.speak`（和内置气泡同一条语音服务），字典 / 提供方 / 缓存 / 切分全由宿主负责。人物音色不用开舞台：念谁的台词就把「通用声音」临时指向谁，念完还原。
- **稳定配色**：名字 FNV-1a 哈希落调色板；素材库形象色（`imageColor`）/ 自动色（`autoColor`）或颜色表可覆盖，默认灰绿视为未配色。
- **角色判定**：`name` / `alias` / `aliases` 任一命中；未配置的名字照样出气泡（自动色、无音色）。

## 格式（动作必填，译文可省）

> 默认提示词**只有一份**：`lib/format-prompt.md`。本文与 `docs/格式说明.md` 只是说明，不参与注入（有 `test/prompt-basis.test.mjs` 锁住）。

```
〔名字〕（动作表情）〈配音译文〉「台词」     ← 提示词教的写法
〔名字〕〈配音译文〉（动作表情）「台词」      ← 译文写在动作前面也认
〔名字〕（动作表情）「台词」                ← 没有〈〉就是纯台词气泡，不显示「译」
〔名字〕〈配音译文〉「台词」／〔名字〕「台词」 ← 只有台词也成气泡
```

0.4.x 的 `【名字】` 老格式仍然解析（历史消息照旧渲染），但提示词只教 `〔名字〕`。

| 段 | 写法 | 用途 |
|---|---|---|
| 角色名 | `〔名字〕` | 决定头像、配色、音色 |
| 动作表情 | `（…）`，至多一段 | 斜体小字，不配音；**可省** |
| 配音译文 | `〈…〉`，至多一段 | 送 TTS 的那段（日文，平假名为主，禁用简体中文）；**可省** |
| 台词 | `「…」`，必填且在最后 | 气泡正文（展示，中文） |

```
〔露娜〕（捋了下鬓发）〈ヤットオキタネ〉「你终于醒了。」
〔樱〕（轻轻捻起裙角）〈ズットマッテイマシタ〉「……她一直在等您。」
〔Luna〕（看着时音本体，嘴角弯起一丝笑意）「那我就先看看你的特别之处吧。」
```

名字用方头括号 `〔〕`；动作 `（）`、译文 `〈〉`、台词 `「」`。写成半角 `()`、或把译文写成第二组 `「」`，就当普通叙述（不猜、不吞正文）；旧 `【名字】` 依旧解析。判定只看括号结构，不看行：气泡不在行首、前后还跟着字、甚至被换行拆成几截都认；段与段之间允许任意空白。段内容空着、括号配不平，不算气泡；台词之后的行外文字原样留在正文里。段内容里的引号、括号（台词中的 `『…』`、动作中的 `（…（…）…）`）按嵌套处理，不影响判定；三段均不设长度上限。

原文层的候选正则也守同一条口径（0.4.6 起，0.4.7 起收紧结构）：`〈…〉` 与 `（…）` 先整段吃掉，段里出现 `「」`、换行、反斜杠续行都不会让这一条回落成原文——之前译文里自带引号会被正则当成台词开头、提前收尾，整颗气泡就没了。同时只框「名字后可选的（动作）/〈译文〉 → 必填「台词」」这种严格五形态，不再把选项/叙述里的 `【1】…正文…「引用」` 误当气泡候选（否则宿主扫描 HTML part 时会把命中段从选项里挖走）。

朗读念哪一份由「原／译」决定：有 `〈〉` 时气泡的译文块里有一颗 `♪ 原 / ♪ 译` 胶囊，**默认念〈〉译文**（设置页「朗读 › 默认朗读」可改成默认念「」）；没有 `〈〉` 的气泡不显示「译」，直接念「」。

展示规则：名字**不带** `〔〕`（原生 `.fork-bubble-name` 是大小字混排，多一对括号会顶坏排版）；动作的 `（）`、台词与译文的 `「」` 原样保留；括号内一字不改，星号下划线也不清洗。渲染时直接取解析留下的 `raw` 片段，所以括号形态跟原文完全一致。正文按括号结构切：命中括号的那一段换气泡，前后是原文精确切片（不 trim、不补字、不插 `<br>`），关掉开关按 `data-bl-src` 原样拼回。

## 安装（酒馆插件方式，热加载）

DSHT 的酒馆插件就是 `profile-data/tavern/data/plugins/<文件夹>` 下的一个自包含目录，Tavern 自己扫描、生成守卫入口、写进 profile 的 `cordis.patch.yml`，并用 `fs.watch` 热同步。**不再用 `dsh plugin add link:`**（那是 DSH 的 profile 插件，两条通道同名会互判重名）。

部署目录：`E:\MyWorkSpace\.dsh\profile-data\tavern\data\plugins\dsh-bubble-lite`。插件目录里的 `部署-酒馆.ps1` 就是这件事的脚本版（先删目录、再复制源码）。

- **装/卸/换目录＝热加载**：文件夹出现→生成 `.tavern-entry.mjs` 并挂载（日志三条：`game setting declared` / `prompt section registered` / `host channel registered`）；文件夹删掉→条目从 patch 移除、插件卸载。全程不用重启 DSH。
- **只覆盖文件不会重载**：入口路径没变，Node 模块缓存不会重新 import，Tavern 的更新通道会标 `.tavern-restart.json`（需重启）。所以更新代码一律"先删目录、再放新文件"，实测 15:21:46 与 15:22:41 两次装载都没重启。
- 生成物 `.tavern-entry.mjs` / `.tavern-status.json` / `.tavern-source.json` 由 Tavern 维护，**不要手改**；停用放一个 `.tavern-disabled` 文件即可。
- 浏览器侧仍要刷新页面（客户端模块在页面加载时注册）。
- 切过来之后旧数据文件 `plugin-data/Include.json` 成为孤儿（数据归属名从 `Include` 变成插件名 `dsh-bubble-lite`），新的存在 `plugin-data/dsh-bubble-lite.json`，面板里重设一次即可。

## 配置

配置存在**插件自己的数据**里（`tavern.savePluginData` / `readPluginData`），不写卡片、不写会话文件、不自拼目录；面板「保存」或 JSON 框写回同一份。

```json
{
  "format": { "open": "〔", "close": "〕" },
  "speech": { "enabled": true, "mode": "library", "serviceId": "", "stripQuotes": true },
  "display": { "translation": true },
  "appearance": { "avatarSize": "4.2em", "radius": ".7em", "gap": "1.15em", "palette": ["#c06a5c", "#5277a8", "#4e9080"] },
  "characters": [
    {
      "name": "露娜",
      "aliases": ["luna", "月"],
      "color": "#8d9bcc",
      "figure": { "packId": "<素材包 id>", "figureId": "<人物 id>" },
      "voice": { "serviceId": "", "voiceId": "<fish voiceId>", "model": "s2.1-pro-free" }
    }
  ],
  "cardDefaults": { "<卡片路径>": true },
  "sessions": { "<会话 id>": true },
  "touched": { "<会话 id>": 1796912940837 }
}
```

- `cardDefaults`：卡片 → 新会话初值（只影响这张卡的新会话）。
- `sessions`：会话 → 面板里设定的开关值。
- `touched`：会话 → 在本体「本局设置」里被改过的时间戳（只用来区分「显式设过」与「还没设过」）。

**朗读只有一条合成链：宿主语音服务**

	tavernUi.speak({ gameId, speaker, text, emotion }) → 宿主 speechForLine → domain/speech.js → 语音服务（和内置气泡那颗 ♪ 完全同一条链）。因此：

- 发音字典（全局激活的那一个预设）**生效**；
- 配音提供方由宿主路由，任意后端都行，插件不认识也不需要认识；
- 缓存、舞台混音、播放器都由宿主负责；插件不自建 `<audio>`、不存 data URL、不调合成接口；
- 文本先过宿主 `speechText()`（剥标记、压空白、**截 1000 字**），所以插件侧按 900 一段在标点处切，逐段 `speak`；
- 同一时间只读一句，新的一句打断旧的（和内置一致）；播放中再点 ♪ ＝ `stopSpeech()`。

**人物音色怎么来的（0.4.0）**：宿主的非舞台分支是 `figureRefLine(tts, tts.reading().general.figure)`——念的是「配音设置 › 通用声音」指向的那个素材库人物。于是插件在念某一句之前，用 **dsh-tavern-tts 自己的控制方法** `setReading` 把通用声音临时指向这句的说话人（面板里绑定的人物），念完（空闲 900ms）立刻还原；连续同一个人不来回改。合成、字典、缓存、切分仍然全在宿主里，插件只改"这一段谁的声音"。

- 没绑定人物、或那个人物在配音设置里没配声音、或控制接口不可用 → 这一句**自动回落通用声音**，不会点了没声；
- 念原文还是译文都走这条，所以「译文 + 人物音色」也能同时成立（`readingUnits` 那条路做不到，它只认原生 `@bubble` 行）；
- 设置页「朗读 › 人物音色」可以关掉，关掉就是全员同一个嗓子，且完全不碰全局设置。

**通用声音在哪改（0.4.1）**：那个"保底嗓子"就是配音设置里的一个值（`reading.general`）。原来只有「舞台设置 › 配音」能改，不开舞台点不进去，所以设置页「朗读 › 通用声音」直接给了一个下拉：列的是素材库里配了声音的人物（宿主公开口 `readingVoices()`，不需要舞台运行时）。选完立刻写进配音设置，并存成插件配置 `speech.baseFigure` 当基准 —— 之后每句念完都还原到它；选「（跟着宿主当前设置）」＝不设基准。

并发上有两条硬规矩：所有 `setReading` 都走同一条队列（朗读切换与面板写入永不交错）；还原前先读现值，只在"现值仍是我们指上去的那个人物"时才写回 —— 期间别人改过就跳过，不抢写。

**念不出来时怎么办（0.4.4）**：一个嗓子念到底，**不换声音**。人物音色念不出来就如实报错（错误码写进按钮 `title`），不会退回通用声音、更不会换成系统语音——换嗓子是「听起来不对但显示成功」，比直接失败更难查。中途失败也会把通用声音还原，不把玩家的设置留在别人身上。

## 设置面板里怎么绑人

1. 「刷新包列表」→ 下拉选包 →「载入人物」（`listPackSummaries` + `getPackSnapshot`）。
2. 网格点一个人物 → 填「气泡名」→「绑定这个人物」；要整包用就「整包加入」。
3. 「保存」写回 `config.json`；JSON 框是高级入口，「应用 JSON」先校验再落到内存。

## API 合规

| 调用 | 类型 | 依据 |
|---|---|---|
| `ctx.slots.inject / register / entries` | 标准 | DSH 客户端槽位服务 |
| `ctx.inject(['ttsClient'])` | 已移除 | 0.3.0 起不需要句柄，合成全交宿主 |
| `tavern.gameSettings({ title, fields, present })` | 标准 | `plugin-api-data.md:253/273`，本会话开关 + 真实显示值 |
| `tavern.getGameSettings({ gameId })` | 标准 | 读本会话开关 |
| `tavern.promptSection({ name, text })` | 标准 | 固定前缀那一层的官方入口 |
| `tavern.getGameCardId({ gameId })` | 标准 | 读本会话所属卡片（卡片初值按卡记） |
| `tavern.onGameSettingsChanged / notifyGameSettings / publishState` | 标准 | 开关联动与面板刷新 |
| `tavern.handle('bubble-lite:config')` + `tavernUi.callHost` | 标准 | 浏览器侧读写开关与配置的唯一通道 |
| `tavern.readPluginData / savePluginData` | 标准 | 插件自己的数据（含卡片初值） |
| `POST /api/dsh-asset-library/v2/control` | 公开传输面 | `listPackSummaries` / `getPackSnapshot` |
| `GET /api/dsh-asset-library/v2/thumbnail` | 公开传输面 | `packId` + `hash` + `size`，PNG |
| `POST /api/dsh-tts/v1/control`（仅 `reading` / `setReading`） | 第三方插件自有接口 | dsh-tavern-tts 设置页写的就是这两个方法；插件只借它做「这段谁的声音」，不做合成、不导出音频 |
| ~~`/api/dsh-tts/v1/synthesis`~~ | 不使用 | 需要宿主签发的 grant，插件拿不到，试过 403 |
| ~~`voiceSynth` / `voiceSynthExport`~~ | 不使用 | 200 字上限、不传 language（字典失效）、仅 fish 可导出 |
| ~~POST /api/dsh-tavern/openAssetPackVoice~~ | 已移除 | 应用内 RPC，不是接口 |

不注册任何事件钩子，不自建 HTTP 路由，不读会话数据、不碰卡片与内置文件，不改 DSHT 任何文件。

## 已知边界

- 人物音色靠「临时改通用声音」实现，所以**朗读是串行的**：一句念完才念下一句（连续点不同人物会排队，不会互相踩设置）。页面关闭时会兜底还原。
- 长句按 900 字在标点处切段、逐段 `speak`（宿主 `speechText` 会截 1000 字）；播放中再点 ♪ 等于 `stopSpeech()`。
- 发音字典对气泡朗读**生效**（和内置气泡同一条 `tts.synthesize` 链）。
- 动作表情只认行首那种 `*…*` / `（…）`；正文里的星号不受影响。
- 优先级方向（-2 vs -1）与 `ctx.slots.entries` 是否读到原生组件，以运行时日志为准；拿不到原生条目时插件静默不注册。






## 接入契约（2026-12-10 更正）

依据 `@deepseek-ai/dsh-client-ui-slots` 实现（从 `app.asar` 内提取核对）：

- `conversation.chat.node` 是 **keyed** slot，每个 key 只让 **priority 最小** 的条目渲染（`lowest renders`）。
- `slots.entries(name)` 返回全部条目，按 priority 升序；条目结构是
  `{ component, options: { key, id, order, label, priority }, inject?, children?, locale?, registrant? }`。
  **key 在 `options` 里，不在条目顶层。**
- ~~用 `priority: -2` 遮蔽 `assistant-step`~~ —— 2026-12-11 起**不再走 slot 遮蔽**：遮蔽会让「没命中标记」的消息也经我们这层，
  一旦漏判就整条消息被换掉。现在走 DOM 就地替换，slot 完全不参与。

两条红线：

1. **绝不把消息降级成纯文本**。找不到可委托条目时返回 `null`，而不是自己重画正文。
2. **提示词只走官方通道**。用 `tavern.promptSection` 声明一段文本（开关关时返回空串即整段不加），本体把它放在自己的系统提示之后——固定前缀那一层。不注册 `system-prompt/assemble`，不读也不改 `assembly.sections`，不挂钩子、不拦会话请求。

## 素材解析

`config.characters` 是**唯一入口**：气泡名（`name`/`alias`/`aliases`）在面板「角色与素材」里绑定过哪个 figure，
就用哪个 figure 的头像、素材色与音色；绑定项自带 `avatar`/`color`/`voice` 时它们优先。

名字没精确对上时，按「角色与素材 › 未绑定时」的三态处理（`appearance.figureMatch`）：

| 取值 | 面板文案 | 含义 |
| --- | --- | --- |
| `bound`（默认） | 不用素材（只认绑定） | 没绑就占位首字头像 + 名字哈希稳定色，配音退回 DSHT 原生朗读 |
| `boundAuto` | 绑定素材库自动匹配 | **只在已绑定的那几个人里**按名字/别名双向包含匹配，命中就借用他们的 figure；永不波及全库 |
| `auto` | 全素材库自动匹配 | 没绑也去整个素材库索引里按同名/别名匹配（旧版行为） |

### 素材色怎么读（`cleanAssetColor`）

素材库一个 figure 有两个色字段：`imageColor`（人物面板里手填的「形象色」）和 `autoColor`（按头像自动算的色）。
读取口径与宿主 `bubbles.js` 一致——**先 `imageColor`，为空才用 `autoColor`**。

下面几种都算「素材没给色」，取色链继续往下走（绑定色 → 颜色表 → 名字哈希兜底）：

- 字段为空；
- 值是宿主那句哨兵字面量 `var(--fork-figure-fallback)`（`dsh-bubble-quote-ink` 就是用 `FALLBACK_COLOR = 'var(--fork-figure-fallback)'` 判「这行没配过色」的）；
- 值等于该变量的实色（本主题 `#789080`，运行时从 `getComputedStyle` 读，读不到用静态值兜底）；
- 不是 `#rrggbb` / `#rgb`（`hsl()`、`color-mix()`、脏串——拼进 `color-mix` 会让整句失效）。

绑定项里抄下来的 `color` 走同一套判定，所以历史数据里的默认灰绿也不会压住手填的颜色表。

三种模式都不影响精确绑定：绑定命中永远优先。

## 外观：台词颜色与头像样式（2026-12-11）

- **台词颜色跟角色走**：引号段 `span.bl-quote` 的行内色 = 角色色 82% + 墨色 18%（`quoteInk()`）。
  不写行内色会留彩色残影（卡片着色器先合成过一版彩色文本），也不允许压回墨黑。
- **头像两维外观：`appearance.avatarStyle`（字效）× `appearance.avatarBg`（底板）**
  - 字效：`solid`（默认，实心色块 + 首字，同内置气泡）／`seal`（原「淡底描边」，观感原样保留）／`inkline`（**照抄 ink 插件原版**：同源径向底 + 1.5px 内细环，首字用 ink 的 170° 渐变填色——700 字重、1.09em、`角色色40%+CanvasText → 角色色`；下半截渐变融进同色底，所以看着细而淡）／`ink`（细描边：1.08em/700 + 角色色 34%→10% 径向底）／`relief` 凸出浮雕／`engrave` 阴刻镌字／`gold` 烫金箔／`chrome` 镀铬镜面／`neon` 霓虹灯管／`glass` 水晶玻璃／`sticker` 贴纸白描边／`outline` 空心描边。共 12 档（第 2 档是 `inkline`）。
  - 底板：`soft`（默认素底）／`metal` 拉丝金属／`nebula` 星云／`paper` 纸纹／`holo` 镭射。底板只在非 `solid` 时生效。
  - 原有三档全部保留为真档，`AVATAR_ALIAS` 因此清空（不再有值被偷偷映射走）。
  - **`seal` / `ink` 是原文回填**：两档的规则从 `_backup-20261211-044757` 逐字搬回（只把 `font` 行加 `!important` 抵掉新增骨架的 1.2em；`overflow` 保持内置的 `hidden`），数值一字未动，观感等于部署版原样。`seal` 的字是 1.08em/700 + 角色色 58% + 左上白高光/右下暗影；`ink` 是径向 34%→10% 底 + 渐变 clip 画字 + 1px 底面暗影。
  - `ink` 的坑：原实现的 `background-clip:text` 在本渲染层画不出色，实机落成「透明填充 + 1px 底面暗影勾出的细轮廓」——那正是它一直是的样子，属既有观感，**不要**"修"成描边或空心。
  - 实现分工：底板画在 `.bl-avatar` 自身，纹理画在 `::after`（`mix-blend-mode`），字画在 `::before{content:attr(data-initial)}`。两个维度互不干扰——换字效不丢纹理，换纹理不改字。
  - **不用 `background-clip:text`**：该画法在本渲染层 computed 正常但画不出色，字会变镂空（老 `ink` 档就是栽在这），所以烫金/镀铬改用「实色 + 多层反向斜面投影」堆金属感。**唯一例外**是原文回填的 `ink` 档——保留它是为了复刻既有观感，不是可用画法，新档一律不许用。
  - **头像盒不裁切**：真实头像的圆角由 `<img>` 自己承担（`.fork-bubble-avatar>img{border-radius:inherit}`），所以盒子可以放开成 `overflow:visible`——盒子一裁，右下角探出的朗读键和各档投影都会被削平。纹理层 `::after` 仍用 `border-radius:inherit` 保证圆角内收；艺术字本身不出框（3.23em 框里字号只有 1.2em）。
  - **外投影只有一层**：统一走骨架上的 `--bl-av-shadow`（方向与内置气泡一致、只往下），各档只叠内侧斜面。各档自写外投影会导致同一条气泡列里深浅忽轻忽重。`seal` / `ink` / `inkline` 例外：它们保留部署版自带的那层 `0 1px 3px / .15` 与 `0 2px 4px / .16`。
  - 切换是纯 CSS：结论写在 `body[data-bl-avatar]` / `body[data-bl-avatar-bg]` 上，DOM 不重建，正文与设置预览同时变。新增档位＝`AVATAR_STYLES`/`AVATAR_BGS` 里加一项 + 一条 `body[data-bl-avatar=…]` 规则。
- **名字保留内置拆字层次**：首字 `.fork-bubble-ch`（1.45em）、第三字 `.fork-bubble-cs`，字号层次就是名字的识别特征；区别只在内置仅给首/尾字上色（中文名会变成「大彩字 + 小黑字」），这里每个字都带行内角色色。
- **朗读键挂在头像盒内部，几何自己写**：位置照内置（角外 3px + 命中区差的一半 = 探出 7px），但宿主节点必须是 `.fork-bubble-avatar` 而不是 `.fork-bubble-portrait`——后者是直接子节点时，绘制会被削在头像底边那条线上（实测圆盘下半切平；换成 30px 红方块同样被切；加内边距无效；克隆到 `body` 或塞进头像盒里则完整）。代价是内置几何全绑在 `.fork-bubble-portrait>.fork-voice-button` 上会一起失效，所以规则要成套重写：`--voice-disc:22px`/`--voice-hit:30px`、absolute + grid 居中、`border-radius:50%`、appearance 复位、`>svg` 12px、粗指针 24/36 覆盖；`data-voice-state="playing"` 的三层声波动画不受影响（`@keyframes fork-voice-wave` 是全局的）。圆盘观感改成**厚玻璃小钮**：`border:0`（不做整圈描边——整圈就是白边的来源）、奶油底色掺 14% 角色色的渐变底 `96%→84%`（几乎做实，透光感交给 `backdrop-filter`，不再用低 alpha 换）、`backdrop-filter: blur(9px) saturate(1.55)` 让玻璃自己吸住底下的头像色（所以既不会白也不会黑）、立体靠「`inset 0 1px 0` 顶部细高光 + `inset 0 -1px 0` 底部暗线 + 三层落影 `0 1px 2px/.2`、`0 3px 8px -1px/.3`、`0 6px 14px -4px/.24`」，图标用深墨 `color-mix(--voice-chip-ink 88%, 角色色)`。走过的两个极端都留着当反例：近白盘面 + 近白外圈 = 一圈白边（像贴纸边，被否决两次）；深墨实心盘 = 压在彩色头像上一块黑补丁（也被否决）。悬停/is-current/playing 只调玻璃浓度与描边式外环，形状不动。
- **裁切真凶已定案：宿主给每个气泡行加了 `content-visibility:auto`**。内置 bundle 里有一条 `body.dsh-tavern-shell-active [data-slot="conversation.view"] .dsh-tavern-assistant .fork-bubbles>*{content-visibility:auto;contain-intrinsic-size:auto 120px}`，会命中我们每个 `.fork-bubble.bl-bubble` 行盒子。`content-visibility:auto` 隐式生成 layout/style/**paint** 三种包含，paint 包含把**后代**的绘制裁到自身 padding box——头像的 `box-shadow`、角外探出的朗读键都是后代内容，于是被行盒子边界削平。它裁的是后代盒子、不裁元素自身的 background 与 box-shadow，所以从外面顺着祖先查 `overflow` 永远是 `visible`，抬 `z-index` 也无效。修法是在插件里用更高特异性把它按回 `content-visibility:visible` + `contain:none`，公开版另附 `.bl-bubble` 同名规则兜底。旧方案 `padding:0 12px 12px 0` 已废弃：它只补了右下，左侧和上侧仍是 0，所以表现为「左边和上面也被截断」。
- **「译」是台词行尾的胶囊**：`button.bl-tr-toggle` 在 `.fork-bubble-line` 流内，尺寸照 `.fork-bubble-mood` 配方但配色走中性主题色（`--fk-current-fg` 8% / `--fk-current-fgMuted`），不跟随角色色；译文放 `div.bl-tr-panel`，点开才显示。
- **除台词与新增元素外不覆盖原生排版**：文本 `1em/1.5`、头像字号 `1.3em` 全部交回原生；只保留 `--bubble-color` 相关的着色。
- **气泡间距是唯一被接管的排版量**：`appearance.gap`，默认 `1.15em`（0.4.x 写死 `.8em`）。描写法：`'1.15em'` / `1.15`（当 em）/ `'18px'` / `'.6em'`（前导 0 可省）；超出 0.4–3em（或 6–48px）一律退回默认。面板「排版 › 气泡间距」有 6 档。
  - **两条路径，间距来源不同**——这是 0.5.7 才理清的关键：
    - `.bl-bubbles.bl-single`：原文层每命中一句就建一个容器，里面**只有一颗气泡**，单子元素 flex 里 `gap` 恒为 0，只能靠 `padding-block: calc(var(--bl-gap) / 2)` 承担，相邻两颗各出一半、合计一个 gap。用 padding 而不是 margin，是因为 margin 会与宿主段落合并（collapse），要么被吃掉要么翻倍。
    - 不带 `bl-single` 的 `.bl-bubbles`：整轮重渲染的 React 路径，可能真有多颗气泡，继续用 flex `gap`。
  - 落地方式是**变量 + 内联双写**：`body` 上写 `--bl-gap`，同时把值直接内联到每个容器（`gap` 或 `paddingTop/Bottom`），新容器创建时就带上——不依赖页面里的样式表是否为最新（热重载不重载页面，旧 `<style>` 可能还在）。
  - **踩过的两个坑**（都记在开发记录 M/N 节）：`normalizeGap` 旧正则要求首位是数字，`.6em` / `.8em` 被判无效静默回落；更根本的是 `gap` 从一开始就写在了单子元素容器上，改多少都不会动。
  - 宿主 `.fork-bubbles{gap:.8em}` 特异性 (0,1,0)，低于 `body .bl-bubbles` (0,1,1)，**覆盖关系不是病因**，别再往宿主上找。
  - **基准值取自内置气泡**（宿主 `client.js` 打包 CSS）：`.fork-bubbles{gap:.8em}` + `.fork-bubble{margin:.2em 0}`，纵横两处相加的视觉间距约 **1.2em**；`.fork-bubble{gap:.65em}` 是头像与正文的水平间距，与纵向无关。
  - 我们的行盒子是 `.fork-bubble.bl-bubble`，`.2em` 的 margin 一直生效，所以 `gap` 是**加在** .2em×2 之上的：`appearance.gap = .8em` 时与内置完全一致（视觉 1.2em），默认 `1.15em` 相当于内置的 1.29 倍（视觉 1.55em）。
  - 为什么接管：内置一段话算一个气泡，这里把每句拆成一个气泡，同样的间距下气泡数量翻数倍，`.8em` 在中文全角行高下就看不出分隔了。


