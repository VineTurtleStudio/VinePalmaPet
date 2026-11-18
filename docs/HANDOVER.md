# 会话交接文档 — VinePalmaPet

> 新会话请先读这份文档恢复上下文，避免全仓库重新扫描。
> 最后更新：2026-11-19（会话 3：B 任务助手 + notify 已完成、编译通过、待实机验收与提交）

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

## 已完成（会话 3，2026-11-19：阶段 2 的 B）

**notify 系统通知能力**（docs/plugin-api.md 已同步）：

1. `tauri-plugin-notification` 注册到 Builder，通知由 Rust 侧发出（不开 JS 权限面，
   capabilities 无需加 notification 权限；插件 iframe 无 Tauri 访问，`plugin_notify`
   命令只有 TS 宿主一个调用方）
2. 新权限 `notify`：`src/plugins/types.ts`（KNOWN_PERMISSIONS/PERMISSION_INFO）与
   `src-tauri/src/plugins.rs` PERMISSIONS（7 个）已同步；沙箱 API `VinePlugin.notify(title, body)`
   → `notify.send`，TS 宿主裁剪 title ≤64 / body ≤280 并做权限门
3. Windows 上应用在托盘/隐藏窗口时通知也能送达

**task 插件**（`public/plugins/task/`，内置）：

- 数据模型 `{id, text, remindAt, createdAt, done, doneAt, notified}`；storage 分片
  `tasks:0..N`（≤1800 字符）+ `tasks:len` 差量写入（chat 同款），上限 100 条；持久化
  用串行 promise 队列，防连续操作并发写同一分片
- 事件协议：任务窗口 → `task:ui-ready / task:add / task:update / task:complete /
  task:delete / task:clear-done`；插件每次变更后广播全量 `task:sync {tasks, pending, at}`，
  出错广播 `task:error`——窗口是纯展示面，数据与调度全在插件 iframe
- 提醒调度（water 风格 + 动态任务）：15 秒一跳检查到期任务 → `notify` + `say`；
  关闭应用期间错过的提醒：过期 ≤60 秒立即补，更早的静默标记 `notified` 防开屏轰炸；
  取消完成且提醒时间在未来会重新武装（`notified=false`）
- 勾选完成 → `setState("celebrate")`（被高优先级状态占用时静默降级）+ 随机夸奖气泡
- 权限：`pet.say` + `pet.state` + `notify` + `events`

**tasks 窗口**（`tasks.html` + `src/tasks/{main.tsx, Tasks.tsx, tasks.css}`，chat 模式复刻）：

- tauri.conf.json 新增 tasks 窗口（隐藏启动）；**capabilities/default.json 已加 "tasks"**
  ——「新窗口必须进 capabilities」的坑已主动避开
- 托盘菜单 + 桌宠右键菜单「任务清单…」+ `open_tasks` 命令（lib.rs）
- 聚焦时重发 `task:ui-ready` 重新握手；Enter 添加（含中文输入法 isComposing 保护）
- UI：添加行（文本 + datetime-local 可选提醒时间 + 清时间）、「全部/进行中/已完成」筛选、
  行内编辑（改/删按钮悬浮显示）、过期红标 + 已提醒徽章、清除已完成（confirm 弹窗）
- vite.config.ts rollup input 已加 tasks 入口；BUILTIN_IDS（Rust `plugins.rs` +
  `registry.ts`）已加 `task`

**B 实机冒烟已通过（2026-11-19 凌晨，CUA 自动化驱动真机）**：启用插件（设置卡片/权限
文案含「发送系统通知」渲染正确）→「试一下」出气泡「任务助手运行中」+ 系统通知弹出
→ 右键菜单「任务清单…」开窗（事件中继握手 ✅）→ 添加任务（列表/计数/全量同步 ✅）→
重启应用后任务从 storage 恢复且带「提醒 今天 02:43」徽章 ✅ → 到点提醒气泡
「别忘了：…」+「已提醒」徽章 ✅ → 勾完成出夸奖气泡「又搞定一件事，干得漂亮 🌟」
（celebrate 同 handler，priority 40 不被 talk 打断）→ 行内编辑改名 ✅ → 第二条任务勾完成
→ 清除已完成（confirm 弹窗 → 清空 → 磁盘写回 `tasks:0="[]"`）✅。

冒烟注意两点（后来者）：

1. **toast 归属瑕疵（仅 dev）**：dev 未注册 AUMID，通知左上角显示宿主名
   「Windows PowerShell」，标题/正文正确；NSIS 安装后应用有开始菜单快捷方式即正常显示
2. **CUA 驱动 datetime-local 不可行**：WebView2 date 控件分段对 UIA setValue 无响应、
   键盘被 CUA 禁（independent surface），冒烟改走「config.json 注入任务 + 重启」路径，
   顺带验证了持久化恢复；人工使用不受影响

**B 进阶未做**：chat 联动——LLM 从自然语言提取任务（「明天 3 点提醒我交报告」）。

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

C 已全部完成（net.fetch/events/聊天窗口/插件密钥 + notify）。剩余：

### A 后续增强（可选）

- 流式回复（气泡逐字出）；上下文裁剪策略现在只有「最近 16 条」
- B 进阶：与 chat 联动——LLM 从自然语言提取任务（"明天 3 点提醒我交报告"）

### 并行小项（用户认可的既有待办）

- **走动漫游**：walk 素材已就位；engine/PetStage 加漫游逻辑
  （待机 N 秒后随机走 → 窗口平滑移动 + 水平翻转朝向 → 到边界折返），设置加开关
- **音效**：接活 pet.json `sounds` 字段（wav 播放 + 复用 config.muted）

**顺序建议**：用户验收 B → 走动/音效穿插。

## 关键文件地图（阶段 2 会用到）

| 关注点 | 文件 |
| --- | --- |
| 插件宿主/RPC/权限校验/net.fetch/事件中继 | src/plugins/{PluginHost.tsx, rpc.ts, registry.ts, types.ts} |
| 插件导入/文件读取（Rust） | src-tauri/src/plugins.rs（含 net 白名单解析） |
| 插件联网代理（Rust） | src-tauri/src/net.rs |
| 聊天窗口 UI | src/chat/{Chat.tsx, chat.css}、chat.html |
| 任务清单窗口 UI | src/tasks/{Tasks.tsx, tasks.css}、tasks.html |
| AI 聊天插件（逻辑全在沙箱里） | public/plugins/chat/{plugin.json, plugin.html} |
| 任务助手插件（逻辑全在沙箱里） | public/plugins/task/{plugin.json, plugin.html} |
| 设置窗口（聊天配置卡片在 Settings.tsx） | src/settings/Settings.tsx |
| 宠物窗口与交互入口 | src/pet/PetStage.tsx |
| 气泡（聊天输出面） | src/pet/Bubble.tsx |
| 状态机/渲染引擎 | src/pet/engine.ts |
| 窗口定义（pet/settings/chat/tasks） | src-tauri/tauri.conf.json |
| 菜单/托盘/open_chat/open_tasks/plugin_notify | src-tauri/src/lib.rs |
| 内置插件参考 | public/plugins/{pomodoro,water,chat,task}、examples/plugin-template |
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
- 新窗口必须同步三处：tauri.conf.json windows + capabilities/default.json windows +
  vite.config.ts input（tasks 是现成参照）
- 插件权限白名单两处同步：src/plugins/types.ts 与 src-tauri/src/plugins.rs PERMISSIONS

## 会话切换检查清单

- [x] C+A 编译验证（tsc / vite / cargo check）
- [x] C+A 实机冒烟测试（假 Key 全链路 401 验证通过，见上文）
- [x] git 提交 C+A 工作区（3 个主题提交：素材 / 插件系统+聊天窗口基建 / chat 插件+文档）
- [ ] 真实 API Key 联测（用户做：填 Key → 试一下 → 真实对话 → 气泡 → 清空记录）
- [x] B 任务助手插件 + notify（代码完成，tsc / vite build / cargo check 全过）
- [x] B 实机冒烟（CUA 自动化：启用/试一下/开窗/增/重启恢复/到点提醒/已提醒徽章/
      celebrate 夸奖/行内改/清除已完成 全通过，见会话 3 记录）
- [ ] B 日常使用验收（用户做：托盘「任务清单…」加自己的任务，提醒时间走 datetime
      控件——冒烟只验了数据链路，控件人工输入未测）
- [x] git 提交 B（主题提交见 git log）
- [ ] 走动漫游 + 音效

测试残留状态：config.json 里 chat 插件保持启用（endpoint=https://api.deepseek.com/v1、
model=deepseek-chat 留作参考值，apiKey 已清空）；task 插件保持启用，任务存储为空清单
（`tasks:0="[]"`）。用户打开任务窗口直接可用。

## 新会话开场白（复制可用）

> 先读 docs/HANDOVER.md 恢复上下文。继续 VinePalmaPet 阶段 2 收尾：做走动漫游 +
> 音效——走动用 walk 素材 + engine/PetStage 漫游逻辑（待机 N 秒随机走 → 平滑移动 +
> 水平翻转 → 边界折返，设置加开关），音效接活 pet.json sounds 字段复用 config.muted。

（若 B 尚未实机验收，先提醒用户按检查清单验收 B 再开工。）
