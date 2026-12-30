# 变更日志

`dsh-bubble-lite` — DSHT 独立气泡渲染插件。

版本形态是 **git tag**，不建 GitHub Release。最新版本 = `git tag` 里最大的那个，也可看 `package.json` 的 `version`（与 `lib/client.js` 的 `CLIENT_VERSION` 同步）。

## 版本主线

| 阶段 | 主题 | 版本 |
| --- | --- | --- |
| 0.1 | 骨架：最小改动换台词节点、素材绑定、取色与三态匹配 | 0.1.1 – 0.1.17 |
| 0.2 | 渲染方式换成原文层 marker，DOM 退为兜底 | 0.2.0 – 0.2.6 |
| 0.3 | 朗读归位：合成全交宿主语音服务 | 0.3.0 |
| 0.4 | 人物音色、通用声音入口、外观（字效 × 底板）、正则收紧 | 0.4.0 – 0.4.7 |
| 0.5 | 名字标记 `〔〕`、气泡间距可调、样式注入修复、提示词定稿、开关状态防回退、启动竞态自愈、自动分段拼回、EJS 模板层纳入装饰、弯引号台词容错 | 0.5.0 – 0.5.12 |

---

## 0.5.12 — 2026-12-31

用户报「最新会话有些没有渲染，偶尔会全局渲染失效」，例：`〔佐仓美冬〕（…）〈え、あの耳ほんもの？コスプレかなんか？` / `〉「诶，那耳朵是真的吗？还是什么cosplay？」`。

现场：H5 会话 `chat-mxtwh19j-ftm4ja`（`Luna测试角色卡`），楼层 `turn:69` / `turn:70` 是 `html` 模式消息。实测两个独立问题：

1. **宿主 EJS 模板层（`.dsh-tavern-script-layer`）被插件整层跳过**（主因）
   - 宿主 `TavernScriptLayerPart` 每组正文渲染两份：native（React 原文层）＋ `.mes_text.dsh-tavern-script-layer`（克隆层）；`mountTavernScriptLayer()` 挂载时先克隆 native 到 layer 并隐藏 layer，layer 一旦被改动（引号着色/脚本）就接管显示（layer 显示、native `hidden`），用户看到的就是 layer
   - 插件 0.5.11 的 `decorateBubbles` 第 2 步（`!inScriptLayer(holder)`）、第 2.5 步（`mergeSplitBubbleBlocks` 里 `el/sib.closest('.dsh-tavern-script-layer')`）、第 3 步的 `if (inScriptLayer(body))` 都把 layer 排除；只有第 3 步 `decorateBlock` 没挡 layer，所以 layer 里只有**完整单块**的行能出气泡
   - 于是自动分段切碎的行在可见层全未渲染：`turn:69` 可见层 3+1 颗气泡、残留 25 处原文（隐藏 native 22+7 颗 0 残留）；`turn:70` 可见层 5 颗 + 9 处残留
   - 修复：删掉 `inScriptLayer` 及全部 script-layer 排除，layer 与 native 一样走第 2 / 2.5 / 3 步装饰（layer 本就是原文层的克隆，改动它只会正常触发宿主接管）
2. **弯引号台词的闭引号写成 `”`**（模型偶尔漂移）
   - `turn:70` 有 9 行形如 `〔奈绪〕（慢慢说）〈ほんやく〉「…别给错人。”`、`〔露娜〕（追问）〈ほんやく〉“那扇门里锁的是什么人，你见过吗？”`：开符是 `「` 或 `“`，收尾却是 `”`，解析器只认 `「…」` 同符配对 → payload 为 null → 两层都回落原文
   - 修复：`bubbleAtForm` 在 `take('「','」')` 配不上时，若当前字符是 `「` 或 `“`，在当前行内找 `”` 收尾（不跨行）；正常 `「…」`、无收尾的残句、普通正文里的弯引号行为不变

### 测试

- 新增 `test/script-layer.test.cjs`（17 项全过）：script-layer 内跨块拼回 / 台词贯通 / 旁白不动 / 幂等 / `dropBubble` 还原；script-layer 文本节点正常装饰；`「…”`、`“… ”` 解析成功；正常 `「…」` 不变；无收尾仍不解析；普通正文弯引号不误认；多行文本节点弯引号收尾不吞下一行
- 全套 19 个测试文件通过（18 个旧文件 + 1 个新增）

### 部署与实机复验

- `部署-酒馆.ps1 -NoWait` 部署到 `E:\MyWorkSpace\.dsh\profile-data\tavern\data\plugins\dsh-bubble-lite`（`CLIENT_VERSION`/`package.json` = 0.5.12，与仓库同哈希）
- 内置浏览器刷新 `http://192.168.1.76:3081/` 后复验：`turn:69` 可见 layer 22+7 颗、0 残留；`turn:70` 12+14 颗、0 残留；全页 `.bl-bubble` 110 颗，抽查 3 条弯引号气泡台词显示正常、无 `”` 残留在气泡末尾
- 浏览器端脚本无 HMR，需刷新页面/重启 DSH 才加载 0.5.12

---

## 0.5.11 — 2026-12-30

用户报「最新会话回复气泡渲染失效」：最新回复里两条台词成段回落成原始文本，但同一消息其余 9 条台词气泡正常。

- 现场：`chat-mya78ljg-u0mtqy`（银梦界）第 2 楼 11 条气泡 9 正常 / 2 失败，失败两处都是「一行被劈成两个 `<p>`」：`…コスプレかなんか？` / `〉「诶，那耳朵是真的吗？还是什么cosplay？」`、`…って噂の…` / `〉「保健室……那个保健老师……？」`；刷新后依旧（持久层 displayText/projectionText/template HTML 全是完整一行，服务端 `projectDisplayParts` 切出的 markdown part 也是干净的 19 行）
- 根因：**宿主自带「正文排版 → 自动分段」**（`TAVERN_PROSE_DEFAULTS = { paragraphs: true, sentences: 2 }`，默认开）。`bubbleProseText()` 在非流式渲染前调 `layoutTavernProseText(text)`：超过 40 字的段落按 `。！？!?…` 切成句、每 2 句一组用 `\n\n` 重拼。失败的台词行正好被切成 3 句（日语前半 / 日语后半 / `〉「中文台词」`），前两块拼一起、第三块单独 → 在 `〉` 与 `「` 之间插入空行 → MarkdownText 渲染成两个 `<p>` → bubble-lite 拿到的只剩半句（没有闭合 `〉`），匹配失败回落原文。成功行都是 ≤2 句或切点恰好在句末
- 修复（仅改插件 `lib/client.js`，未动宿主）：`decorateBubbles` 第 2 步后新增 **2.5 跨块拼回** `mergeSplitBubbleBlocks(body, sessionId)`：
  - 只对「`<p>/<div>/<li>` 以格式开符（〔/【）起头、自身不成一颗气泡、不含已有气泡」的块启动
  - 向后按 `nextElementSibling` 累加文本（上限 8 块 / 600 字）；下一块若也是格式开符行头则不吃；拼成完整一颗气泡才动手
  - 动手时首块换成气泡（记 `data-bl-src` 原文、`data-bl-html` 原 innerHTML、`data-bl-merged-tails` 尾巴数），被吃掉的后续块加 `data-bl-merged="1"` 并 `display:none`（原文保留）；`dropBubble` 还原时按 `data-bl-merged-tails` 把后续块重新亮出来
  - 不会碰普通旁白、本就完整的气泡行、拼不成气泡的段落（测试覆盖）
- 备注：宿主这开关描述写「台词行原样保留」，但只认 `#`/`>`/`|`/`<`/`@`/列表等 raw-line 前缀，`〔名字〕` 行不在其中，所以默认开启时就会切；用户若把 设置 → 正文排版 → 自动分段 关掉也能绕过，但插件侧兼容更根本
- 测试：新增 `test/prose-split.test.cjs`（16 项）——两处真实失败行的切块拼回、台词/译文/首块结构断言、后续块隐藏、旁白与完整气泡行不受影响、重复跑幂等、`dropBubble` 完整还原、下一块为新格式行不吃、拼不成气泡不动；全套 18 个测试文件通过（assets 64 / avatar 53 / card-default 39 / colors 61 / gap 49 / host 64 / marker-gate 9 / marker 36 / md-render 20 / multiline 24 / panel 79 / parser 64 / prompt-basis 26 / promptview 16 / prose-split 16 / render 39 / ui-state 17 / voice 92）
- `node --check lib/client.js` 通过；`CLIENT_VERSION` → `0.5.11`，`package.json` → `0.5.11`

---
## 0.5.10 — 2026-12-21

用户报「最新会话回复气泡渲染失效」：DSHT 10:29 重启后那一次页面加载里，消息区 80 条全是原始 `〔…〕` 文本、朗读键 0 个；10:53 重启应用后气泡自动恢复 80/80。

- 取证（只读，未改宿主）：日志 02:28–02:30Z 宿主重启后，bubble-lite 02:30:23 `apply`、02:30:24 `原文层文本标记已注册`、**02:30:25 出现一次 `气泡回落原文：本局开关未知`**，此后到重启前再无任何 `markerRender` 日志；renderer 无任何异常栈，聊天数据（`session.message.turn`、`index.json` 的 `mode:"story"`）与插件数据（`cardDefaults` 开启）均正常；10:53 重启后的新加载日志里没有 `本局开关未知`，UIA 实测 `朗读这一句` 80 个、原始文本 0 条
- 根因：**启动竞态 + 宿主静态回落**。页面加载时消息行先于插件「本局开关」RPC 返回就渲染了，`markerRender` 在开关未知时 `return null` → 宿主 `TavernPluginMarker` 把该段固化成静态 `<span>{原文}</span>`（`rendered == null ? fallback : ...`）。此后就算 `refreshGameState` 拿到 `enabled:true` 并 `notifyRender()`，**宿主消息行也不会重跑 `marker.render`**（除非它自己重渲）→ 整场气泡卡在原文，直到刷新/重启
- 修复：`markerRender` 在「本局开关未知 / 为关」时不再 `return null`，改为返回订阅开关版本的组件 `MarkerSwitchGate`：
  - 开关未开 → 渲染与宿主回落同形的 `<span>{原文}</span>`（视觉一致）
  - 开关变 `true`（`refreshGameState` / `watchState` 推送都会 `notifyRender()` 抬版本）→ 该组件原地重算，经 `bubbleElementFor()` 直出气泡，不依赖宿主行重渲
  - 气泡解析（`bubbleAt` / 尾巴含开符）拆成 `bubbleElementFor(match, sessionId)` 供两条路径复用；`streaming` / 无会话 / 解析不成立仍返回 `null`
- 测试：新增 `test/marker-gate.test.cjs`（9 项）——未知态不返回 null、未知态原文 span、解析 true 后原地变气泡、开关为关返回占位组件、推送 true 自愈；全套 17 个测试文件通过（assets 64 / avatar 53 / card-default 39 / colors 61 / gap 49 / host 64 / marker-gate 9 / marker 36 / md-render 20 / multiline 24 / panel 79 / parser 64 / prompt-basis 26 / promptview 16 / render 39 / ui-state 17 / voice 92）

---

## 0.5.9 — 2026-12-19

用户报「修改世界书时，气泡渲染会消失；一直持续到刷新/再次操作才恢复，消失时消息区显示原始 `〔名字〕（动作）「台词」` 文本」。

- 定位（静态读宿主 + 日志取证）：宿主保存世界书会 `notifyTavernDataChanged(["worldbooks","cards"])` → `liveTavernView.invalidate()` → 重拉 `getSession` → 消息行重渲。消息行重渲那一刻会同步调 `markerRender`，任何一票否决都会让宿主把该段落成**静态原文 span**；之后插件侧的 `notifyConfig()` 只唤醒 `BubbleNodeHost`，**不会**让宿主行重渲 → 原文卡到下次刷新/视图变化（结构性死锁）
- 插件侧最可疑的闸门：`watchState` 推送直接 `gameState.set(id, data.enabled)`，一个滞后的 `{enabled:false}` 快照即可把开关压成 false（此时正好赶上世界书保存后的重渲就卡死）。宿主 `resolve()`/`publish()` 经核实不会算错，未证实该快照何时会滞后
- 修复 1：`watchState` 推送不再无条件覆盖——`true` 立即采信；`false` 仅在本地还不是 `true` 时采信，否则不覆盖、交给 `refreshGameState` 的权威查询（`action:'state'`）裁决
- 修复 2：`refreshGameState` 成功落地后补一次 `notifyRender()`（此前只 `notifyConfig()`，原文层气泡组件不一定会重建）
- 修复 3：`exports.apply` 增加「宿主数据变更后自愈」effect：监听 `dsh-tavern-data-changed` / `dsh-tavern-card-plugins-changed` / `dsh-tavern-user-plugins-changed` / `dsh-tavern-plugin-graph-applied` / `focus` / `visibilitychange(visible)`（300ms 节流）→ 强制权威重查本局开关 + `repaintBubbles()`（测试 VM 无 `addEventListener` 时自动跳过）
- 修复 4：`markerRender` 各回落分支留节流取证线索（`[dsh-bubble-lite] 气泡回落原文：<因由>`，同因由同会话 10 秒一条，不刷屏）；「本局开关未知」时顺手补一次权威查询
- 测试：全套 16 个测试文件通过（`marker`/`panel`/`render` 均含 apply 路径）

---

## 0.5.8 — 2026-12-19

修复名字里带破折号的气泡整行不渲染（用户报「新来的灰斗篷——阿离」那条没渲染）。

- 根因：名字校验用的 `SENTENCE_MARKS` 句读类里含破折号 `—`。`〔新来的灰斗篷——阿离〕` 名字 10 字（<16 上限）却因含 `—` 被 `bubbleAtForm` 判成非气泡 → 整行退回纯文本
- 破折号（「——」）是常见的身份前缀/停顿写法，不属于句读；从 `SENTENCE_MARKS` 中移除 `—`（`～` 等其余符号保留，`【注意，这里有问题】` 这类仍按非气泡处理）
- 测试：`parser.test.cjs` 加「名字带破折号——能解析」正例（名字与动作逐字断言）；`marker.test.cjs` 加候选正则命中 + `markerRender` 出组件两条全链路用例
- 全套 16 个测试文件通过：parser 64/64、marker 36/36（其余同 0.5.7）

## 0.5.7 — 2026-12-19

修复气泡间距「完全不存在任何效果」——**结构性错误：gap 用在了没有第二个子元素的容器上**。

- 原文层每命中一句台词就 `buildBubble()` 出一个容器（`BubbleMarkerView` 一次渲染一颗），容器里只有一颗 `.fork-bubble`。单子元素的 flex 容器里 `gap` 恒等于 0，**把 `.8em` 调到 `1.8em` 布局也不会有任何变化**
- 容器之间还夹着段尾 `<span>{tail}</span>`，所以 `.bl-bubbles+.bl-bubbles{margin-top}` 这条相邻兄弟规则基本也匹配不上，一并删除
- 这类容器加 `.bl-single` 标记，改由 `padding-block: calc(var(--bl-gap) / 2)` 承担间距：相邻两颗各出一半，合计正好一个 gap。padding 不参与 margin 合并，不会被宿主段落的 margin 吃掉或放大
- React 整轮容器（可能真有多颗气泡）继续用 flex `gap`，两条路径在 `applyGapVar()` 里分流
- `gap.test.cjs` 49 项，新增「单颗容器必须走 padding」「CSS 把单颗容器的 gap 归零」「相邻 margin 规则不得回归」等结构护栏

## 0.5.6 — 2026-12-19

修复「气泡间距完全不生效」。

- **取值解析**：`normalizeGap` 的正则要求首位必须是数字，面板里的 `'.6em'`、`'.8em'` 两档（省略前导 0）全被判成无效值、静默退回默认 1.15em —— 选中它们时变量根本没变。改为 `^(\d*\.?\d+)(em|rem|px)?$`，面板 option 值同步规范成 `0.6em` / `0.8em`
- **内联兜底**：新增 `applyGapVar()`，除了写 `body` 的 `--bl-gap`，还把间距直接内联到每个 `.bl-bubbles` 上；新容器创建时即带 `style.gap`。这样不再依赖页面里的样式表是否为最新（热重载不会重载页面，旧 `<style>` 可能仍在）
- **测试**：新增 `test/gap.test.cjs` 43 项，把六个档位与边界逐个锁死 —— 此前间距从 0.5.1 引入到 0.5.5 没有任何断言
- 已排除的误判：宿主 `.fork-bubbles{gap:.8em}` 特异性 (0,1,0) 低于我们的 `body .bl-bubbles` (0,1,1)，覆盖关系不是病因

## 0.5.5 — 2026-12-19

规则 3 措辞放宽：`〈〉内只写日文供 TTS 朗读（平假名为主，禁用简体中文），体现动漫语调、萌属性`。

- 此前「只写日文假名」与示例 `〈マズ水を飲んで、話を急がないで〉` 里的日文汉字冲突；新措辞下日文汉字合法，红线落在「禁用简体中文」
- `prompt-basis` 内容锁同步，补 `平假名为主` 断言

## 0.5.4 — 2026-12-19

默认提示词整篇替换为用户提供的版本（552 字）。

- 模板行：`〔角色名〕（简短动作神态）〈日文假名配音〉「中文显示台词」`
- 规则 9 条无序列表 → 6 条编号规则；新增「硬性格式，优先于前文/开场白的排版风格」与「勿破坏选项栏/状态栏等 HTML」
- 新增 ❌/✅ 正反示例对
- **清空 `plugin-data` 的三级提示词覆盖**（global + 2 个 session）：它们优先级高于文件，不清空会盖住新提示词
- `prompt-basis` 内容锁重写，修掉模板行被误算成示例行的判断

## 0.5.3 — 2026-12-19

修复「样式改动没有生效」。

- 真因在插件自己的 `ensureStyle()`：`if (document.getElementById(id)) return` 让热重载后的新 CSS 全被跳过 —— JS 是新的、CSS 是旧的，**与宿主无关**
- 改为内容比对（`el.textContent !== css` 就更新）并把节点移到 head 末尾
- `.bl-bubbles` 特异性提到 `body .bl-bubbles`；顶栏新增 `v0.5.x` 版本徽标（tooltip 提示「这里没变说明页面还在跑旧脚本，按 F5」）

## 0.5.2 — 2026-12-18

气泡间距基准对齐内置实测值。

- 从宿主打包 CSS 量出 `.fork-bubbles{gap:.8em}` + `.fork-bubble{margin:.2em 0}`，纵向视觉间距 ≈1.2em；`.fork-bubble{gap:.65em}` 是头像与正文的横向间距，与纵向无关
- 面板档位改标「视觉等效 / 内置几倍」
- 结论：0.4.x 的 `.8em` 本就与内置一致，用户觉得密的真因是「内置一段话算一个气泡，本插件一句一个气泡」

## 0.5.1 — 2026-12-18

气泡间距从写死改为可调。

- `.bl-bubbles` 的 `gap:.8em` 提成 CSS 变量 `--bl-gap`，默认 `1.15em`
- 新增 `normalizeGap()`：认 `'1.15em'` / `1.15` / `'18px'`，越界 0.4–3em（或 6–48px）退回默认
- 面板「排版 › 气泡间距」6 档

## 0.5.0 — 2026-12-18

名字标记 `【名字】` → `〔名字〕`，提示词全面改写。

- 解析层改为多括号对：`FORMAT_PAIRS()` / `OPEN_HEADS()` / `bubbleAtForm()` / `markerPatternFor()`；`scanPieces`、`decorateTextNode`、`decorateBubbles`、`markerRender` 全部走多对括号
- 旧 `【】` 保留为显示层兜底，提示词不再教
- `format` 默认改 `{open:'〔', close:'〕'}`；`format.md`、README、`package.json` 同步

## 0.4.7 — 2026-12-18

候选正则收紧为严格五形态。

- 只框「名字后可选的（动作）/〈译文〉 → 必填「台词」」，不再把选项/叙述里的 `【1】…正文…「引用」` 误当气泡候选，避免宿主扫描 HTML part 时把命中段从选项里挖走

## 0.4.6 — 2026-12-15

括号里的 `「」` 不再吃掉整条气泡。

- `〈…〉` 与 `（…）` 先整段吃掉，段里出现 `「」`、换行、反斜杠续行都不会让这一条回落成原文
- 此前译文里自带引号会被正则当成台词开头、提前收尾，整颗气泡消失

## 0.4.5 — 2026-12-12

默认提示词的配音译文措辞改为「避免中文」，去掉多余空行。

## 0.4.4 — 2026-12-12

删除三档回退链：一个嗓子念到底，不换声音。

- 人物音色念不出来就如实报错（错误码写进按钮 `title`），不退回通用声音、不换系统语音
- 中途失败也会把通用声音还原，不把玩家的设置留在别人身上

## 0.4.3 — 2026-12-12

三档兜底：人物音色 → 通用声音 → 系统默认语音，并修复还原快照。

## 0.4.2 — 2026-12-12

非 fish（浏览器朗读类）音色没声时说清原因：检测系统语音，在设置页与按钮上提示。

## 0.4.1 — 2026-12-12

通用声音有了自己的入口。

- 设置页「朗读 › 通用声音」直接给下拉，列素材库里配了声音的人物（宿主 `readingVoices()`，不需要舞台运行时）
- 选完写进配音设置并记 `speech.baseFigure` 当基准；并发上所有 `setReading` 走同一队列，还原前先读现值，只在「现值仍是我们指上去的那个人物」时才写回

## 0.4.0 — 2026-12-12

人物音色回归。

- 念某一句前用 dsh-tavern-tts 的 `setReading` 把通用声音临时指向说话人（面板绑定的人物），念完（空闲 900ms）立刻还原；连续同一个人不来回改
- 合成、字典、缓存、切分仍全在宿主，插件只改「这一段谁的声音」
- 「译文 + 人物音色」可同时成立

## 0.3.0 — 2026-12-12

朗读归位：合成只走宿主语音服务。

- 移除 `ctx.inject(['ttsClient'])`，改调 `tavernUi.speak` → 宿主 `speechForLine` → `domain/speech.js`，与内置气泡同一条链
- 发音字典、提供方路由、缓存、播放器全由宿主负责；插件不自建 `<audio>`、不存 data URL、不调合成接口
- 长句在标点处切 900 字一段，逐段 `speak`

## 0.2.6 — 2026-12-12

配音上限回到 200。

## 0.2.5 — 2026-12-12

该版 tag 无说明，属原文层渲染落地期间的内部迭代。

## 0.2.4 / 0.2.3 / 0.2.2 / 0.2.1 — 2026-12-12

原文层改造期间连续递增，tag 无单独说明。

## 0.2.0 — 2026-12-12

**原文层渲染**：主路径改为注册 `tavernUi.registerTextMarker`，在 markdown 与段落排版之前从原文切出候选段；DOM 的 `MutationObserver` + `decorateTextNode` 降为兜底。

- 括号与换行天然完整，不会被宿主的分段排版按句读切开
- 正则只框候选，判不成立返回 `null`，原文一个字节不动
- 不注册 `turnView`、不接管整轮正文

## 0.1.17 — 2026-12-12

只做括号匹配，不再看行。

## 0.1.16 — 2026-12-12

严格五形态 + 多行原样切片：气泡不在行首、前后跟着字、被换行拆成几截都认。

## 0.1.13 — 2026-12-12

台词里的 `『』` 不再把整行判死；段内引号与括号改按嵌套处理。

## 0.1.12 — 2026-12-12

素材音色空 model 的处理。

## 0.1.11 — 2026-12-11

素材库缓存失效修复。

## 0.1.10 — 2026-12-11

空头像判定。

## 0.1.9 — 2026-12-11

默认色判据补边界。

## 0.1.8 — 2026-12-11

素材默认色视为未设定；取色 / 语音 / 列表 5 处逻辑修复。

## 0.1.7 — 2026-12-11

未绑定时三态（`bound` / `boundAuto` / `auto`）。

## 0.1.6 — 2026-12-11

修复素材绑定只能加入两个的问题。

## 0.1.5 — 2026-12-11

未绑定时不使用素材。

## 0.1.4 — 2026-12-11

`♪ 原 / ♪ 译` 胶囊不再换行，贴译文行尾。

## 0.1.3 — 2026-12-11

骨架成形：只换台词文本节点（最小改动宿主）、两段式台词、原/译朗读胶囊、默认朗读改译文。

## 0.1.1 — 2026-12-11

默认提示词的配音译文改为日文假名。

---

## 附：版本日期

0.1.x、0.2.x、0.3.0、0.4.0–0.4.5 集中在 2026-12-11 / 12-12 两天；0.4.6 为 12-15；0.4.7 起（含 0.5.0–0.5.2）为 12-18；0.5.3–0.5.5 为 12-19。

详细的逐项动机、踩坑与验证过程见 [`docs/开发记录/`](docs/开发记录/)，格式规格见 [`docs/格式说明.md`](docs/格式说明.md)。
