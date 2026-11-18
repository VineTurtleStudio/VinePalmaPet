# 会话交接文档 — VinePalmaPet

> 新会话请先读这份文档恢复上下文，避免全仓库重新扫描。
> 最后更新：2026-11-19（会话 2 收尾：C+A 已完成、实机验证并分主题提交）

## 目标与用户决策

把 VinePalmaPet 做到"自己电脑上可用"，当前进入**阶段 2：功能性扩展**。

已拍板的决策（按时间顺序）：

1. 验收标准：本机自用即可，分发发布打磨后置
2. 素材：用户无帧素材 → AI 生成像素风默认宠物（**已完成并被用户认可**："目前的功能都挺好的"）
   用户后续可能提供形象参考图做 v2 素材
3. 走动行为、音效：基础跑通后再做（**现在轮到了**，见下方方案）
4. 会话管理：接近 20 万上下文时主动交接开新会话（用户重质量与 token 性价比）
5. **阶段 2 新需求（2026-11-19 用户提出）**：插件功能扩展、**接入 API 聊天**、**帮忙做任务**等

## 项目事实（新会话必读）

- Tauri 2 + React 18 + TS + zustand；桌宠本体 M0–M6 完备
  （透明窗/状态机/点击穿透/宠物包导入/沙箱插件/自启/NSIS，详见 docs/DEVELOPMENT.md）
- 环境：Node 24.22.2、Rust 1.99.0（MSVC）、Windows 10；依赖已装、能编译、能跑
- 配置目录 `%APPDATA%\com.vineturtle.vinepalmapet\`
- **插件系统现状**（docs/plugin-api.md，v1）：
  - 沙箱 iframe（`sandbox="allow-scripts"`，不透明源），postMessage RPC
  - 权限：`pet.say` / `pet.state` / `pet.read` / `config.read`；存储按 id 隔离（64 键 × 2000 字符）
  - 限流 20 次/秒；状态白名单 idle/pat/celebrate/focus/sleep/talk
  - **插件沙箱内可直接用 `fetch`**（受 WebView2 CORS 限制，不透明源发 `Origin: null`，
    目标 API 需支持 CORS；OpenAI 兼容端点多数回 `ACAO: *`，需实测）
  - 内置插件：pomodoro、water（设置里默认关闭）
- **配置里已有 `muted` 字段**（getConfig 会返回）——音效开关的地基已在
- 遗留：`pet.json` 的 `sounds` 字段是死字段；无 walk 漫游行为（**walk 素材已备好**）

## 已完成（会话 2，2026-11-19：阶段 2 的 C+A）

**C. 插件系统增强**（docs/plugin-api.md 已同步更新）：

1. `net.fetch` 权限：插件在 manifest `net` 字段声明域名白名单（精确 / `*.后缀` / `*`），
   请求经 Rust `plugin_fetch`（reqwest）代理：无 CORS、15s 连接 + 120s 总超时、
   请求体 ≤500KB / 响应 ≤8MB、3xx 不跟随。TS（PluginHost）+ Rust 双重校验白名单
2. `events` 权限 + 事件中继：`VinePlugin.emit(e, p)` 广播 `plugin://<id>/<e>` 给所有窗口；
   窗口发 `pet://plugin-event`（payload `{id, event, payload}`）→ 宿主转发进插件 iframe；
   目标插件未加载时宿主代发 `plugin://<id>/plugin:unavailable`
3. 聊天窗口：`chat.html` + `src/chat/{main.tsx, Chat.tsx, chat.css}`（复用 settings.css 主题），
   tauri.conf.json 新增 chat 窗口（隐藏启动，托盘/右键菜单「和 Vine 聊天…」+ `open_chat` 命令唤起）；
   聚焦时重发 `chat:ui-ready` 与插件重新握手；Enter 发送（含中文输入法 isComposing 保护）
4. 插件密钥配置：设置窗口新增「AI 聊天」卡片（chat 插件存在时显示），配置写插件 storage
   （`set_plugin_storage` 逐键写入），API Key 明文存 config.json（自用已接受，文档注明）

**A. API 聊天插件**（`public/plugins/chat/`，内置）：

- OpenAI 兼容 `/chat/completions`，非流式；system prompt 人设（Vine 豆芽精灵，设置里可改）
- 白名单内置 GLM/DeepSeek/OpenAI/Kimi/SiliconFlow/OpenRouter/Groq/Mistral/Together/Qwen/
  零一万里/MiniMax + localhost/127.0.0.1；自用改白名单 = 编辑 plugin.json 的 net 字段
- 历史持久化：plugin storage 分片存（`history:0..N` ≤1800 字符/片 + `history:len`，差量写入，
  上限 24 条 ×2000 字符）；每次发消息前 `storage.all()` 重读配置（改 Key 即时生效，无需重载）
- 交互：聊天窗口收发 + 气泡回复（可关，`bubbleReplies`）；`plugin:test`（设置里「试一下」）
  会真实发一次连通性测试；错误按 401/404/429/5xx 映射成人话
- 权限：`pet.say` + `events` + `net.fetch`；BUILTIN_IDS（Rust+TS registry）已加 `chat`

验证状态：`tsc --noEmit` ✅、`vite build` ✅、`cargo check` ✅。
**实机冒烟测试已通过（假 Key 全链路）**：启用插件 → 设置填 deepseek 假配置 → 保存 →
「试一下」气泡报「连接失败：HTTP 401」→ 聊天窗口发消息 → 红色横幅「API Key 无效或没有权限
（HTTP 401）」留存。证明了 设置→storage→插件沙箱→net.fetch 白名单→Rust reqwest→真实
HTTPS→错误映射→chat:error 广播→聊天窗口 全链路（含双向事件中继、模型徽章、气泡）。
**唯一未测**：真实 API Key 的成功回复与历史持久化（成功路径才写 storage）——用户填 Key 即测。

冒烟测试中发现并修复的两个坑（后来者注意）：

1. **新窗口必须加进 capabilities**：`src-tauri/capabilities/default.json` 的 `windows` 数组
   原来只有 pet/settings，chat 窗口的所有 IPC（listen/emitTo/invoke）全被拒——症状是
   聊天窗口永远显示「插件未就绪」。已加 "chat"。以后加窗口先改这里
2. **事件时序覆盖**：插件在 `chat:error` 后总会发 `chat:status`（handleSend 的 finally），
   聊天窗口的 status handler 曾无条件 `setError(null)`，错误横幅刚显示就被清掉。已改为
   status 不清 error（error 只在发新消息或收到回复时清除）

## 已完成（会话 1，2026-11-19）

1. 依赖修复：npm install + esbuild postinstall 手动放行
   （`node node_modules/esbuild/install.js`；重装依赖后若 vite 报 esbuild 错就重跑）
2. 像素风素材：`scripts/make-pixel-pet.mjs`（零依赖 Node 脚本，自带 PNG 编码器）
   - 32×32 逻辑网格 ×10 = 320×320 帧，"豆芽精灵 Vine"
   - idle(8f@7) blink(4f@12) happy(12f@14) focus(6f@6) sleep(8f@5) talk(6f@10) **walk(8f@10)**
   - `public/pets/vine/` 已全部替换；pet.json 含 walk 状态(priority 5)
   - 自检：`node scripts/make-pixel-pet.mjs --ascii`；旧脚本 make-placeholder-pet.ps1 已废弃未删
3. 实机验证：tauri:dev 编译 2m10s ✅，运行正常 ✅，截图+视觉模型确认渲染正确 ✅
   - 修复过图集 blit 行列颠倒 bug（帧序号误加 Y 坐标 → 渲染成涂抹色块）
4. ⚠️ **git 未提交**：素材替换 + 新脚本 + 本文档都在工作区，新会话第一件事建议先提交

## 阶段 2 剩余方案（未做部分）

### C 剩余

- `notify` 系统通知能力（tauri-plugin-notification）——计划并入 B（任务提醒用）

### A 后续增强（可选）

- 流式回复（气泡逐字出）；上下文裁剪策略现在只有「最近 16 条」

### B. 任务助手插件（下一步主体）

- 任务列表：加/完成/删除；完成时 `VinePlugin.setState("celebrate")`
  （celebrate 动画已存在，priority 40）
- 提醒：结合 notify 能力；参考 water 插件的调度写法
- 进阶：与 chat 联动——LLM 从自然语言提取任务（"明天 3 点提醒我交报告"）

### 并行小项（用户认可的既有待办）

- **走动漫游**：walk 素材已就位；engine/PetStage 加漫游逻辑
  （待机 N 秒后随机走 → 窗口平滑移动 + 水平翻转朝向 → 到边界折返），设置加开关
- **音效**：接活 pet.json `sounds` 字段（wav 播放 + 复用 config.muted）

**顺序建议**：用户验收 C+A → B（含 notify）→ 走动/音效穿插。

## 关键文件地图（阶段 2 会用到）

| 关注点 | 文件 |
| --- | --- |
| 插件宿主/RPC/权限校验/net.fetch/事件中继 | src/plugins/{PluginHost.tsx, rpc.ts, registry.ts, types.ts} |
| 插件导入/文件读取（Rust） | src-tauri/src/plugins.rs（含 net 白名单解析） |
| 插件联网代理（Rust） | src-tauri/src/net.rs |
| 聊天窗口 UI | src/chat/{Chat.tsx, chat.css}、chat.html |
| AI 聊天插件（逻辑全在沙箱里） | public/plugins/chat/{plugin.json, plugin.html} |
| 设置窗口（聊天配置卡片在 Settings.tsx） | src/settings/Settings.tsx |
| 宠物窗口与交互入口 | src/pet/PetStage.tsx |
| 气泡（聊天输出面） | src/pet/Bubble.tsx |
| 状态机/渲染引擎 | src/pet/engine.ts |
| 窗口定义（pet/settings/chat） | src-tauri/tauri.conf.json |
| 菜单/托盘/open_chat | src-tauri/src/lib.rs |
| 内置插件参考 | public/plugins/{pomodoro,water,chat}、examples/plugin-template |
| 素材生成 | scripts/make-pixel-pet.mjs |

## 坑与注意事项

- 重装依赖后 esbuild 报错 → `node node_modules/esbuild/install.js`
- 改素材：改 make-pixel-pet.mjs 的 ANIMS 表 → `--ascii` 自检 → 正式生成
  （跳跃上限 4px，叶子会顶网格边；精灵 32×32，身体中心 (15.5,20)）
- tauri:dev 是长驻进程：验证完记得 taskkill vinepalmapet.exe 或停后台任务
- 首次 tauri:build 要从 GitHub 下 NSIS 工具链（~30MB），网络慢可设
  `$env:HTTPS_PROXY`
- 视觉验证走 scripts/capture-screen.ps1 截图；PNG 大图分析工具可能解析失败，
  程序化解码校验更可靠（会话 1 有现成片段可参考思路）
- 聊天链路调试顺序：聊天窗口横幅（插件未启用？）→ DevTools 看 pet://plugin-event
  是否到达宠物窗口 → 插件 iframe 控制台看 net.fetch 报错 → Rust 白名单报错文案含域名
- 改 chat 插件的 net 白名单要同步改 plugin.json（内置插件无 UI 配置白名单的口子）

## 会话切换检查清单

- [x] C+A 编译验证（tsc / vite / cargo check）
- [x] C+A 实机冒烟测试（假 Key 全链路 401 验证通过，见上文）
- [x] git 提交当前工作区（3 个主题提交：素材 / 插件系统+聊天窗口基建 / chat 插件+文档）
- [ ] 真实 API Key 联测（用户做：填 Key → 试一下 → 真实对话 → 气泡 → 清空记录）
- [ ] B 任务助手插件（含 notify）
- [ ] 走动漫游 + 音效

测试残留状态：config.json 里 chat 插件保持启用，endpoint=https://api.deepseek.com/v1、
model=deepseek-chat 留作参考值，apiKey 已清空。用户首次打开聊天窗口会看到「还没有配置」
引导横幅 → 打开设置填自己的 Key 即可。

## 新会话开场白（复制可用）

> 先读 docs/HANDOVER.md 恢复上下文。继续 VinePalmaPet 阶段 2 收尾：做 B 任务助手
> 插件（任务列表 + celebrate 动画 + notify 系统通知，参考 water 的调度写法），做完
> 任务增删改查和提醒后停下来给我看。

（做走动漫游/音效则替换最后一句：走动用 walk 素材 + engine/PetStage 漫游逻辑，
音效接活 pet.json sounds 字段复用 config.muted。）
