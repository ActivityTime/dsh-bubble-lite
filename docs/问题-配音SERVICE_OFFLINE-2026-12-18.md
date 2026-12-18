# 问题记录：配音报 `SERVICE_OFFLINE`（2026-12-18）

## 症状

页面右侧错误中心：

```
[00:18:02] 配音（重复 2 次）
出错了，请稍后再试
SERVICE_OFFLINE
```

对应操作：点【灰布衫人】气泡的朗读键（译文 44 字）。

## 结论

**不是插件的问题，也不是「插件重复请求」。** 是宿主 `dsh-tavern-tts` 向 Fish Audio 合成时，请求发出后约 10 秒等不到响应就断了，由 tts 层报 `SERVICE_OFFLINE`；插件这一侧只拿到布尔的 `false`，按 0.4.4 的设计如实挂成「没读出来」。

### 证据链

1. 插件日志（`desktop-next.log`）：

```
16:18:03.424 [dsh-bubble-lite] fail=HOST_SPEAK_SILENT
16:18:03.424 [dsh-bubble-lite] 没出声：HOST_SPEAK_SILENT
```

插件只发了一次请求，失败后没有重试（0.4.4 已删除重试与回退）。

2. 同一时刻 tts 自己的 timing 日志（`host.stdout` 里的 `[dsh-tts.timing]`）共 7 条：

| 时间 (UTC) | provider | chars | outcome | settled |
|---|---|---|---|---|
| 16:15:25 | fish | 23 | SERVICE_OFFLINE | 20427 ms |
| 16:15:52 | fish | 5 | ok | 1424 ms |
| 16:16:28 | fish | 25 | SERVICE_OFFLINE | 10927 ms |
| 16:17:09 | fish | 28 | ok | 4076 ms |
| 16:17:29 | fish | 25 | SERVICE_OFFLINE | 10659 ms |
| 16:17:51 | fish | 44 | **SERVICE_OFFLINE** | 10935 ms |
| （同一文本 16:17:29 也失败） | | | | |

最后一条 `16:17:51 + 10.9 s ≈ 16:18:02`，与错误中心的时间戳完全对上。
同一时间段里最短的 5 字、28 字成功了（1.4 s / 4.0 s），说明链路本身通，是**部分请求在 10 秒左右被掐断**。

3. 网络可达性：`https://api.fish.audio/` 从本机返回 404（正常的根路由响应），不是断网。

### 「重复 2 次」是什么

宿主错误中心按「来源 + 文案」聚合同一条错误：`item.count > 1` 时在标题后补「（重复 N 次）」。
当天这条链路上 `SERVICE_OFFLINE` 出现了多次，于是显示成「重复 2 次」。**不是插件发了两遍**，也不是 fish 的 429 重试（那个只在 HTTP 429 时发生，且最多两次，日志里没有 429）。

### 加重因素：同一秒发生了一次全量插件重载

```
16:18:02.853 [host.loader] entry.patched {"pluginId":"include:dsh-tavern-tts"}
```

同一时刻（`2026/12/18 0:18:02`）`E:\MyWorkSpace\.dsh\profiles\tavern\cordis.patch.yml` 被改写，触发了所有插件 entry 重新 patch。正在等响应的合成会被打断，表现同样是 `SERVICE_OFFLINE` / 静默。
这类重载来自 profile 侧 patch 文件被改写（`cordis.patch.yml`、`cordis.yml`、`desktop-next.runtime.patch.json` 当晚都在变动），与本插件无关。

## 建议

1. **模型换代**：`dsh-tavern-tts` 的 `fish-models.js` 里 `s2.1-pro-free` 的标签已写「已由 S3 Pro Free 替代」，`FISH_DEFAULT_MODEL = 's3-pro-free'`。旧免费模型的通道明显不稳，建议在配音设置里把 Fish 模型换成 **S3 Pro Free** 再试。
2. **换提供方**：仍不稳就切在线预设（火山 / 通义 / MiniMax / OpenAI 兼容），这些的情绪与音色走各自接口，链路不依赖 fish 免费池。
3. **观察点**：重试时看 `desktop-next.log` 里的 `[dsh-tts.timing]`，`outcome=ok` 且 `firstAudio` 在 1–4 秒内就是正常；反复出现 `SERVICE_OFFLINE` 且 `settled` 恒在 10 秒档，就是通道侧限流，不必再怀疑插件。

## 插件侧可改（未改，待定）

当前失败提示是「这一句没读出来：HOST_SPEAK_SILENT」，而真正原因是错误中心里的 `SERVICE_OFFLINE`，两处割裂。可以：

- 把 `HOST_SPEAK_SILENT` 的悬停文案改成「宿主配音没出声：常见于配音服务连不上（见右侧错误中心 SERVICE_OFFLINE）／密钥失效／被浏览器拦」；
- `browserVoiceHint()` 现在无论用什么音色都会提「系统语音」，对 fish 这类后端是误导，应只在音色确实是 browser 时提。

以上均为文案改动，不改合成链路，等确认再做。

---

## 更正（2026-12-18 04:13 复发后复核）

本文「结论」一节把原因判为「fish 免费通道约 10 秒断连」，**该归因不完整，已由实测推翻**。

04:13 复发时做了对照实验：Node 的 `fetch` 直连 `api.fish.audio` 三次全部 `UND_ERR_CONNECT_TIMEOUT`（10698 / 10630 / 10597 ms），加 `NODE_USE_ENV_PROXY=1` 走 `127.0.0.1:10808` 后 799 ms 拿到响应；同一时刻 curl 走代理也是 1 秒内通。

即：失败发生在**连接建立阶段**，根因是 Node fetch 不读 `HTTP_PROXY`、直连被阻，不是免费池限流，换模型也不会解决。

完整证据、代码缺陷与修复方案见：`../问题记录-配音连接超时根因-20261218.md`。

本文「重载打断」一节仍成立，但那是叠加因素，不是 04:13 这次的原因。
