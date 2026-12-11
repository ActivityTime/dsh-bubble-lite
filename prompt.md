# 提示词注入：一条线，一个开关

## 结论

开关只有一份：**会话配置**（面板「会话配置」里的那个开关）。卡片配置只决定新会话的初值，全局默认只决定卡片的初值，一旦某个会话有了自己的值，上面两层就永久退出。

渲染与提示词注入读的是同一个值（宿主 `resolve()`），不存在两套判定。第 0 轮也一样，判定全程不看轮次。

```js
// 宿主侧（lib/index.js）
ctx.inject(['tavern'], (child) => {
  const tavern = child.get('tavern')

  // 1) 声明本局开关：Tavern 自己在「本局设置」里绘制，值随这一局保存
  tavern.gameSettings({
    title: '独立气泡',
    fields: [{ key: 'enabled', type: 'boolean', label: '气泡与配音', default: false,
      description: '开启后本会话按四段格式出气泡，并把该格式注入提示词；关闭则两者都不生效。' }],
  })

  // 2) 提示词注入：读同一个值
  tavern.promptSection({
    name: 'bubble-lite-format',
    target: 'story',
    text: async ({ gameId }) => ((await tavern.getGameSettings({ gameId })).enabled ? FORMAT_PROMPT : ''),
  })

  // 3) 开关变化推给浏览器侧，渲染立刻跟着翻
  tavern.onGameSettingsChanged(({ gameId, values }) =>
    tavern.publishState({ gameId, name: 'bubble-lite', data: { enabled: !!values.enabled } }))
})
```

```js
// 浏览器侧（lib/client.js）——只读 DOM，不注册 turnView / textMarker
const sessionId = document.querySelector('[data-conversation-session]')?.getAttribute('data-conversation-session')
const { enabled } = await tavernUi.callHost('bubble-lite:config', { action: 'state', gameId: sessionId })
// 渲染：MutationObserver 找到 .dsh-tavern-story-body 里的纯文本段落，
// 命中四段格式就地换成气泡；其它节点（旁白、列表、人物卡 HTML、iframe）一律不碰。
```

## 落点：为什么 `promptSection` 就是固定前缀

官方文档（`plugin-api-prompt.md`）原文：

- `promptSection({ name, text })`：往**游玩时的正文提示词**里添加插件拥有的叙事上下文，
  「段落放在 Tavern 自己的系统提示之后」，「**适合不常变的规则**」，
  「每轮都会变的内容请用 `turnSection`，不会让提示词缓存失效」。
- 文档里「上下文」阶段的输出定义是「**固定前缀**、本轮上下文（世界书、现场状态、Guide 等）」，
  `promptSection` 属于向这个阶段「添加」。

所以：`promptSection` = 固定那一层（不随轮次变），`turnSection` = 本轮那层。本插件用的是前者。

另外两条官方约束，实现里都照顾到了：

- `text` 可以是函数，「每次请求模型前调用，收到 `{ gameId }`，返回空字符串就不加」→ 按会话开关判定就靠这个。
- 「函数出错时这一段被跳过，正文照常生成」→ 判定里全包 try，读不到就当关。

## 卡片初值 / 全局默认 / 提示词三级

官方 `gameSettings` 的 `default` 只能是静态值；`present` 只能改**显示**，不能改判定来源；插件侧没有写本局设置的 setter（`setGamePlugin` 只在本体 UI 的 RPC 里），`resetGamePluginSettings` 只在「恢复默认模板」时调用，新会话不走它。所以官方没有「按卡动态默认值」这一层。

本插件的做法（不写卡片、不碰会话数据）：

- 卡片初值存在插件自己的 `savePluginData` 里（`cardDefaults[卡片路径]`），全局默认存在 `globalEnabled`，面板「卡片配置（新会话初值）」/「全局默认」读写它们。
- 判定时：会话自己有值 → 用会话值；本体本局设置里改过（`touched`）或带着非默认存储值 → 用本体那份；否则 → 卡片初值 → 全局默认 → 声明默认（关）。
- **会话一旦有值，卡片初值与全局默认都永久退出这个会话**，第 0 轮也一样；判定不看轮次（源码无 `getTurnState`）。
- 为了让本体「本局设置」里显示的值不跟实际相反，`gameSettings` 声明里带了 `present({ gameId })`，把真实生效值画出去（官方 `plugin-api-data.md:273`）。

### 提示词本身也可配置（三级）

注入文本不再写死在代码里，按 `prompts.sessions[gameId]` → `prompts.cards[cardPath]` → `prompts.global` → 内置 `FORMAT_PROMPT` 依次取值，空串表示这一级没覆盖。面板三个可切换的卡片（会话配置默认展示 / 卡片配置 / 全局默认）各有一个编辑器，读写走插件自己的 `handle` 通道（`promptRead` / `promptWrite`），依旧不碰卡片与任何内置文件。

## 边界

| 禁止项 | 本插件 |
|---|---|
| 注册事件钩子（含 `system-prompt/assemble`） | 无，`ctx.on(` 全库 0 处 |
| 拦截 / 修改会话请求 | 无 |
| 读写卡片、会话文件、内置数据 | 无 |
| 自建 HTTP 路由 | 无（原先的 `/api/bubble-lite/config` 已删除，改走官方 `handle`） |
| 自己拼路径写盘 | 无（配置走官方 `savePluginData` / `readPluginData`） |
| 改 DSHT 任何文件 | 无 |

## 自检

- 宿主 49 项：开关声明、判定同源、字符串空返回、通道读写、变化推送、缺方法降级、源码合规。
- 开关语义 33 项：卡片初值、会话值优先、本局设置优先、**无关设置变化不误判 touched**、**超限按时间淘汰而非按布尔值**、**回写整份配置不覆盖状态表**。
- 渲染 38 项：**不注册 turnView**（不接管整轮正文）、`〈〉` 新写法与旧两组 `「」` 兼容、旁白/缺段/四段后多字都不算气泡、查不到宿主时降级成不渲染。
- 解析 36 项：四段格式、边界、委托选举、素材索引。
- 面板 27 项：三级配置卡片（默认展示会话）、提示词读写、开关回写 `action:session`。
