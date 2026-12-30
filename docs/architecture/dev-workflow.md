# 跨机协同开发预览工作流

状态：active
最近更新：2026-12-29
适用范围：Windows 机器与 Linux 托管机之间的本地开发预览闭环（编码会话可以在任意一端发起，托管固定在 Linux 一端）。本工作流只覆盖“改代码 → 本地渲染验证 → 再改”的迭代环节；生产目标已于 2026-07-12 确认为腾讯云轻量应用服务器，见 [域名与生产发布设计](../operations/domain-deployment.md)，两条链路独立运行。

## 背景与目标

个人开发习惯是：视觉审查和标注在 Windows 上用 Claude Desktop 完成（大屏、桌面端体验更好），网站进程托管固定放在一台 Linux 机器上。需要把这两端用 git 串起来，形成一个可重复的“改动 → 预览 → 反馈 → 再改动”闭环，且改动可能来自任意一端。

**一处曾经的误判（2026-07-05 现场验证后更正）**：本文件最初假设“当前 Claude Code CLI 所在环境”等同于“Linux 开发机”，即会话本身固定跑在 Linux 上。实测发现这个假设不成立——Claude Code CLI / Claude Desktop 的编码会话可以运行在 Windows 或 Linux 任意一端（取决于用户在哪台机器上发起对话），与“网站预览服务固定托管在哪台机器”是两回事，不能划等号。本文件后续把两者分开描述：**托管角色**（固定是 `192.168.0.162` 这台 Linux 机器）与**发起编码会话的机器**（可以是 Windows 也可以是 Linux，随时可能变化）。

**实现状态**：E-009 的仓库实现已在 #8 落地：`scripts/dev/preview.sh` 已改为构建并检查 Docusaurus preview 候选，再通过 worktree 外的 release/current 原子激活；`build-site.mjs --mode preview`、冻结依赖证据和 preview 制品检查也已接线。前三个提交及其 CI 依次失败关闭于不受支持的 generated-files 配置、`build --dev` 自动 debug 页面，以及已合入 `main.js` 却仍被预取的缺失 pages config chunk。当前纠正版使用 Docusaurus 官方 generated-files 环境变量、显式关闭 classic debug 路由、让拥有正文的未发布项目以不伪造预览图的安全投影进入 preview，并只在生成映射、缺失目标和 bundle 合并证据全部闭合时登记该已合并 config chunk；同一 preview 候选在 Windows Chrome 150 已从稳定复现唯一 404 转为全部 11 个浏览器探针通过。Windows 工作区的 WSL Ubuntu 使用临时官方 nvm `0.40.6` 和精确 Node `24.18.0`；当前兼容修复尚待最终 pre-commit、纠正提交与精确远端 CI。Linux 托管机实际配置迁移、运行/失败注入与真实局域网浏览器验收仍未完成，不能把仓库实现写成现场可用能力。

## 工程量判断

目标保持最小增量，理由：

- 复用已经确认的 Docusaurus 与 Node 冻结依赖，只短时构建静态候选；常驻进程继续是现有 `python3 -m http.server`，不再增加一个 Docusaurus dev server。
- 不新建常驻服务：同步与重启都是按需触发的一次性脚本，不需要 systemd/守护进程，出问题时排查成本低（用户已确认选择“按需触发”而非自动轮询）。
- 不新建标注工具：继续复用已经现场验证的 Chrome 扩展和对话式审查，不为“标注”另建服务或数据库。
- worktree 仍只有一个，负责远端提交 checkout 与候选构建；活动 Web Root 放在 worktree 外，避免 checkout 或构建失败影响上一份预览。

## 角色与环境

| 角色 | 位置 | 职责 |
|---|---|---|
| Linux 托管机 | hostname `lyty-*`，局域网地址 `192.168.0.162`，用户 `lyty`，仓库实际路径 `~/work/personal_projects/AxiomMind/Axial_Muse/AxialMuseWebsite`（含同级 `AxialMuseWebsite.preview` worktree） | 托管预览用的静态服务器、跑 `preview.sh`；**不是**"Claude Code CLI 固定所在环境"，只是网站进程固定托管在这台机器上 |
| Windows 机器 | hostname `lyty-server`，局域网地址 `192.168.0.163` | 跑 Claude Desktop / Claude Code 编码会话（直接读写本机 git 副本、执行 `sync.ps1`/`restart-remote.ps1`），配对了可控制的 Chrome 浏览器扩展用于渲染验证 |
| GitHub origin | `https://github.com/lyty1997/AxialMuseWebsite.git` | 两端共同的远程仓库，承担双向同步，无需额外中转 |

编码会话本身可能运行在 Windows 也可能运行在 Linux 托管机上（两边都能跑 Claude Code），这不影响本工作流——不管从哪一端发起改动，最终都通过 git 走到 Linux 托管机上重启预览。

Windows 机器在本工作流中只承担编辑、审查、普通 Git 操作、浏览器验收和远程触发；本站 Node.js 命令、质量检查与 Docusaurus 构建只在 Linux 执行环境运行，并由 Ubuntu CI 在合入与发布前统一验证。下述 Windows 编辑、Git 同步、浏览器审查和远程预览脚本不构成第二套构建或发布环境。

## 网络与访问

- 已确认 Windows（`192.168.0.163`）与 Linux 托管机（`192.168.0.162`）在同一局域网，可直接用局域网 IP 访问，无需 SSH 隧道或 VPN；两者之间的 ICMP 与 SSH（22 端口）均已验证连通。
- 端口：Linux 托管机 `8000` 端口已被其他项目占用，本工作流的预览服务固定用 **`8088`**，与 [CLAUDE.md](../../CLAUDE.md) 里给临时手动预览用的 `python3 -m http.server -d public 8000` 是两回事，互不冲突。预览 URL 固定为 `http://192.168.0.162:8088/`。
- **曾经的网络问题（已解决，2026-07-05）**：`preview.sh` 启动的进程监听 `0.0.0.0:8088`，但一开始从 Windows（`192.168.0.163`）对 `192.168.0.162:8088` 发起 TCP 连接会超时/被拒，而 ICMP 和 SSH（22 端口）都通；已排除 Windows 侧出站防火墙。根因确认是 Linux 托管机的主机防火墙只放行了 22 端口，用户在 Linux 端放行 8088（局域网网段）后 `Test-NetConnection` 验证通过，渲染验证也已跟着走通，见 [项目进度](../progress.md)。

## 渲染与标注机制（已现场验证）

**结论：不需要 Playwright MCP，Claude Desktop 自带的 Chrome 扩展配对机制就能用。**2026-07-05 在 Windows 端实测确认：

- Windows 本机的 `claude_desktop_config.json` 里已经有一个配对好的 Chrome 浏览器扩展（`chromeExtension.pairedDeviceName`，且 `allowAllBrowserActions: true`）。这不是 Claude Desktop 的“Artifact”沙箱预览（那个确实只能渲染模型自己生成、托管在沙箱内的内容），而是一个独立的、能真正控制用户本机浏览器的扩展桥接。
- 实测调用桥接的 `list_connected_browsers` 确认连接是活的（`isLocal: true`），并成功用 `navigate` 把浏览器导航到 `http://192.168.0.162:8088/`——渲染发生在一个真实的、用户桌面上可见的 Chrome 窗口里（不是 Desktop 自身面板内嵌，如果需要严格“Desktop 窗口内渲染”而非“Desktop 桌面上的独立 Chrome 窗口”，这一点需要用户确认是否可接受）。
- 标注方式：这套机制不提供“点选元素 + 写贴纸评论”式的可视化标注 UI。实际标注仍然是**对话式**的——用户看着渲染结果，用文字描述想要的修改；需要精确定位时，可以让 Claude 读取页面（accessibility 快照 / `get_page_text` / 截图）拿到元素引用后再描述，而不是指望一个独立的标注浮层或数据库。这与本文件最初设想的 Playwright MCP 回退方案在“标注”这一步是同一种模式，只是渲染桥接换成了官方自带的扩展。

当前没有批准的备用浏览器审查工具。现有 Chrome 扩展不可用时，先按用户决策门禁重新评估工具、依赖和数据边界，不执行历史候选命令。

## 分支与 worktree 布局

沿用全局 git 工作流约定（`main` 稳定 / `dev` 开发主干 / `feature/描述` 特性分支），并新增一个专用于预览的 worktree，理由是：Linux 端可能同时存在“CLI 自己在 `dev` 上直接改动”和“Windows 端某个 `feature` 分支需要马上预览”两件事，两者不应该共用同一个工作目录互相打扰。

```
AxialMuseWebsite/                  # 当前目录，Linux CLI 日常开发用，跟随 dev
AxialMuseWebsite.preview/          # 专门用于 checkout 待验收分支并构建候选制品
```

- Linux 主目录（实际路径 `~/work/personal_projects/AxiomMind/Axial_Muse/AxialMuseWebsite`）：日常直接改动使用，正常提交到 `dev` 或临时 `feature/*` 分支。
- Linux 预览 worktree（同级 `AxialMuseWebsite.preview`）：不直接编辑代码，只 detached checkout 远端提交并短时构建候选；Python 静态服务器读取 worktree 外的活动制品，和主目录互不干扰。2026-07-05 已现场确认这个 worktree 真实存在且是分离头指针模式。
- Windows 端：clone 同一个仓库（`https://github.com/lyty1997/AxialMuseWebsite.git`），可在 `feature/描述` 分支工作区编辑、提交并 push，不直接改 `dev` / `main`；合入和发布前由 Ubuntu CI 统一验证。

**创建方式的一处约束**：git 不允许同一个分支在两个 worktree 里同时被检出（比如主目录已经在 `dev`，预览 worktree 就不能再 `git checkout dev`，会报 `already used by worktree`）。所以预览 worktree 用 `git worktree add --detach ../AxialMuseWebsite.preview dev` 建成**分离头指针（detached HEAD）**模式，之后每次要看哪个分支的效果，都是 `git checkout --detach <分支或 origin/分支的最新提交>`，而不是切到分支本身。这样无论主目录当前停在哪个分支，预览 worktree 都不会和它冲突，包括预览 `dev` 或 `main` 自己的场景。

**Windows 端的 worktree 是另外一回事，工具链自带，不用手动管理**：如果 Windows 端用 Claude Code / Claude Desktop 的编码会话来改代码，工具链本身会给每个会话自动建一个独立 worktree + 分支（例如 `.claude/worktrees/<会话名>`，分支名形如 `claude/<会话名>`），和主目录（跟随 `main`）互不干扰。这天然满足"发生改动时用 worktree 隔离"的诉求，不需要在这份设计里再手动搭一套 Windows 侧 worktree 管理机制。该会话分支后续必须先普通 push；只有远端 `dev` 没有相对 `main` 的独有提交并已 fast-forward 对齐到精确 `main` 时，才可先合入 `dev` 再走 `dev -> main` PR。`dev` 有并行工作时保持会话分支独立，经确认后直接向 `main` 提 PR，避免夹带未完成开发。

## 源码同步脚本（双向、一键）

两端共用同一个 GitHub 远程，“双向同步”不需要额外的中转服务，一个薄的 shell / PowerShell 脚本封装 `fetch + pull --rebase + push` 即可：

- `scripts/dev/sync.sh`（Linux / macOS / Git Bash 通用）：给当前分支执行 `git fetch`，`git pull --rebase`，若有本地未推送的提交则 `git push`。
- `scripts/dev/sync.ps1`（Windows PowerShell）：同样的逻辑，供 Windows 端 Claude Desktop 或用户直接运行。额外支持一个可选开关 `-RestartPreview`（默认不开，不影响与 `sync.sh` 的对等行为）：推送成功后顺带调用 `restart-remote.ps1` 通过 SSH 让 Linux 端预览重启，把"改代码→同步→重启→查看"收成一条命令。
- 两个脚本都提交进仓库，随 git 同步分发到两端，不需要分别维护。
- D-072 后，Windows 仍可用 `sync.ps1` 获取远端变更、推送普通功能分支提交并触发 Linux 预览；该脚本只负责 Git 同步和远程触发，不运行或替代质量检查，提交在合入与发布前由 Ubuntu CI 统一验证。
- **踩过的坑**：`.ps1` 文件里带中文注释时必须存成**带 BOM 的 UTF-8**。Windows PowerShell 5.1 解析 `.ps1` 源码时，没有 BOM 就按系统 ANSI 代码页（这台机器是 GB2312）解码，会把 UTF-8 的中文字节序列读成乱码，进而在字符串/括号处报一堆看似无关的语法错误。判断依据：这类报错只在直接执行 `.ps1` 文件时出现，`Read`/`cat` 出来的内容看着完全正常。修法是用 `[System.Text.UTF8Encoding]::new($true)` 之类方式重新写盘，确保开头是 `EF BB BF`。

## 预览服务脚本（目标协议，按需触发）

- **控制器测试隔离**：测试只将真实 `preview.sh` 的字节复制到私有临时脚本目录，不复制同目录的开发配置；Git 仓库、命令替身、端口与状态均由 fixture 提供。必须覆盖源目录存在可覆盖状态路径的配置时仍不加载该配置的反例，禁止通过修改真实配置来使测试通过。
- **配置来源**：`PREVIEW_HOST`、`PREVIEW_PORT` 与新的 `PREVIEW_STATE_DIR` 来自不进版本库的 `scripts/dev/dev-workflow.env`。`PREVIEW_STATE_DIR` 必须是仓库和所有 worktree 外的绝对路径，候选、release 与 `current` 必须位于同一文件系统；旧 `PREVIEW_SERVE_DIR` 已从已提交 example 删除。每台机器的实际 gitignored 配置必须在现场显式迁移；当前 Windows clone 没有该文件，Linux 托管机的真实值尚未改动或验证。
- 状态目录固定分责：`candidates/<sha>.<pid>/` 保存本次未激活构建，`releases/<sha>/` 只保存不可变 Web Root，`current` 原子指向并直接编码活动 release SHA，`run/` 保存 PID、请求分支、worktree HEAD、候选 SHA、排他锁与最近失败，`logs/` 保存非公开日志。运行元数据不得放入 release 或被 HTTP 提供。
- `scripts/dev/preview.sh` 继续只在 Linux 托管机使用，并保留四类子命令：
  - `start <branch>`（兼容旧名 `serve <branch>`）：取得排他锁，严格验证远端分支，精确 fetch 和 detached checkout `origin/<branch>`，构建并检查候选；活动 `current` 就绪后才启动 Python 服务。已有服务或失败的首次候选都不得被误报为成功。
  - `restart [branch]`：不传分支时读取上次请求分支；完成 checkout 后先断言 Node 精确匹配 `.nvmrc`、当前 manifest/lock 与已独立准备的本地冻结依赖一致，再通过 E-008 的 wrapper 执行 Docusaurus `build --dev`。候选通过制品门禁后，先原子 rename 为 `releases/<sha>`，再原子替换 `current`；服务已运行时不停止或更换 PID。
  - `stop`：只停止经命令行与服务目录双重确认属于本站的 Python 进程，保留 `current` 和 release 以便恢复。
  - `status`：分别显示请求分支、worktree HEAD、活动制品 SHA、`mode=preview`、PID、URL 和最近失败；checkout 已更新但候选未激活时不得显示为预览成功。
- **失败与回滚**：fetch、checkout、Node、依赖、build 或候选检查失败时删除本次 candidate，保持旧 `current` 和 Python PID。切换后 localhost HTTP 冒烟失败时原子恢复旧 symlink；首次启动没有旧 release 时停止新服务。并发 `serve/restart` 由同一非阻塞排他锁拒绝，不能交错删除或切换候选。
- **依赖边界**：预览脚本不运行 `npm install`、`npm ci`、`npm audit`、依赖解析或下载，不修复缺失依赖；只读解析当前 manifest/lock 是验证冻结安装证据的必要步骤，不会改写依赖图。冻结依赖必须在 D-077/#9 完成后由独立受控步骤准备，并与当前 checkout 的 manifest、lock、精确 Node/npm 证据绑定；不匹配时只报告并保留旧预览。
  - 预览 worktree 的冻结安装由独立获准流程完成后，在该 worktree 使用主 Node 执行一次 `node scripts/dev/preview-dependencies.mjs prepare` 写入私有证据；证据绑定 manifest、lock、隐藏 lock、Node/npm，并对除证据文件自身外的完整 `node_modules` 路径、类型、权限、链接目标与普通文件字节形成确定性树摘要。正常 `start/restart` 只执行 `verify`；checkout 改变上述输入或安装树任一字节时验证失败，必须重新走独立安装/准备流程，不能由预览脚本自行修复。
- **索引边界**：preview 配置全站 `noIndex: true`、关闭 sitemap，所有 HTML 必须含 `noindex, nofollow`；canonical 仍使用生产 origin，局域网 IP/端口不进入制品。production 必须反向证明没有继承全站 noindex，预览的成功不能替代 production build、断链或发布门禁。
- **端口泄漏检测**：文本制品除 host/URL 外，还检查赋值、对象属性和 HTML 属性中的独立访问端口配置（包括 `port`、`previewPort`、`PREVIEW_PORT`）；正文中的普通数字、较长数字或其他端口不因与访问端口部分相同而被拦截。
- 现有端口占用和 PID 所有权保护继续保留，但目标 PID 校验的服务目录改为 `${PREVIEW_STATE_DIR}/current`，不再检查 worktree 的 `public/`。
- 触发方式仍有两种：Linux 端直接执行，或 Windows 端 `restart-remote.ps1` 通过 SSH 触发同一 Linux 命令；后者只远程触发，不运行 Node 或建立第二套构建环境。
- **触发方式有两种，都已验证可用**：
  1. 人工经由 Linux 端会话执行（原始设计）：不管是 Claude Code 会话还是用户自己登录，只要在 Linux 托管机上直接跑 `preview.sh restart` 即可。
  2. Windows 端直接 SSH 触发（见下一节"远程重启"）：不需要额外开一个 Linux 端会话，`restart-remote.ps1` 会通过 SSH 在 Linux 托管机上执行同一个 `preview.sh restart`，两种方式最终跑的是同一段远端逻辑，只是发起点不同。

## 远程重启（Windows → Linux，通过 SSH）

为了让"改源码→同步→重启→查看"能在 Windows 一端一次性发起、不必再手动切到 Linux 端会话，新增：

- `scripts/dev/restart-remote.ps1`（只在 Windows 端用）：SSH 到 Linux 托管机，`cd` 到仓库实际路径后执行 `./scripts/dev/preview.sh restart <分支>`。不重新实现远端逻辑，只是把"喊它跑一次"这一步从 Windows 补上。默认分支取本地当前分支，也可用 `-Branch` 显式指定。`PreviewHost`/`RemoteRepoPath`/`RemoteUser`/`SshKeyName` 同样从 `dev-workflow.env` 读取（命令行参数可覆盖），缺失 `PreviewHost`/`RemoteRepoPath` 时报错并提示补全配置。
- **命令注入加固（2026-07-09 新增）**：`$Branch` 与 `$RemoteRepoPath` 会被拼进远端 SSH 命令字符串（单引号包裹），脚本新增白名单校验（分支名只允许 `[A-Za-z0-9._/-]`）与黑名单校验（仓库路径拒绝 `'`、`"`、`;`、`&`、`|` 等元字符），防止值里带的元字符逃逸引号包裹、在远端执行任意命令。
- 依赖：Windows 到 `192.168.0.162`（用户 `lyty`）的免密 SSH 登录，用一把**专用**密钥（`~/.ssh/id_ed25519_axialmuse_preview`，不复用 GitHub 那把）。配置了 `RemoteUser`/`SshKeyName` 时脚本会显式用 `user@host` 并 `-i ~/.ssh/<密钥> -o IdentitiesOnly=yes` 发起 SSH；都没配置时退回裸 `ssh <host>`，改由 `~/.ssh/config` 里 `Host 192.168.0.162` + `IdentityFile` + `IdentitiesOnly yes` 解析。无论走哪条路，公钥都需要用户手动追加到 Linux 端 `~/.ssh/authorized_keys`（这一步涉及修改远端机器的访问控制，Claude 不代为操作，只生成密钥对和使用说明）。**注意**：仅仅在本地 `known_hosts` 里出现远端主机指纹，不代表免密登录已经生效，配好后必须实际执行一次 SSH 命令验证能无密码登录成功。
- `sync.ps1 -RestartPreview` 会在推送成功后自动调用这个脚本，实现单条命令收尾。

## 端到端迭代流程

> 状态说明：Windows 编辑、普通提交与推送、Git 同步、浏览器审查和远程触发已在 2026-07-05 现场验证；图中的 Docusaurus 候选构建与原子切换已有 #8 仓库实现，当前本地纠正版尚待最终门禁、精确远端 CI、远端配置迁移和现场重新验收。该步骤不代表 production build 或 Ubuntu CI 质量门禁。

```plantuml
@startuml
title Windows Claude Desktop 与 Linux Claude Code CLI 协同预览闭环
participant "用户" as User
participant "Windows\nClaude Desktop" as Win
participant "GitHub\norigin" as Hub
participant "Linux\nClaude Code CLI" as Linux
participant "Linux 预览\nworktree 与静态服务器" as Preview

Linux -> Preview : 启动预览服务，指定分支
activate Preview

User -> Win : 打开预览 URL 查看渲染效果
Win -> Preview : navigate 与截图
Preview --> Win : 渲染截图与元素快照
Win --> User : 展示当前效果
User -> Win : 标注或描述修改意见
Win -> Win : 在本地源码中修改
Win -> Hub : commit 并 push 到 feature 分支

User -> Linux : 请求同步并重启预览
activate Linux
Linux -> Hub : git fetch
Linux -> Preview : 构建 Docusaurus 候选并原子切换 current
deactivate Linux

User -> Win : 刷新查看最新效果
Win -> Preview : navigate 与截图
Preview --> Win : 最新渲染结果
Win --> User : 确认是否符合预期

== 反复迭代直至满意 ==

User -> Linux : 请求晋级并确认目标范围
activate Linux
Linux -> Hub : fetch 并核对 main、dev、feature
alt dev 与 main 精确对齐
  Linux -> Hub : feature 合入 dev，CI 后 dev 到 main PR
else dev 有并行提交或树差异
  Linux -> Hub : 保持 feature 独立，直接发起 main PR
end
deactivate Linux
deactivate Preview
@enduml
```

![Windows Claude Desktop 与 Linux Claude Code CLI 协同预览闭环](../diagrams/dev-workflow-loop.svg)

**已验证的捷径**：图中"User → Linux：请求同步并重启预览"这一步，如果 Windows 端就是发起改动的一方，不必真的去找一个 Linux 端会话——直接在 Windows 上跑 `sync.ps1 -RestartPreview` 即可，它会在推送成功后自己通过 SSH 触发 Linux 端的 `preview.sh restart`，等价于图中 `Win → Hub`、`User → Linux`、`Linux → Hub`、`Linux → Preview` 这几步揉在一起，少一次人工切换。

## 落地步骤 Checklist

1. ~~在 Linux 端创建预览 worktree（分离头指针模式）~~：**已完成**，`../AxialMuseWebsite.preview` 已现场确认存在。
2. ~~新增 `scripts/dev/sync.sh`、`scripts/dev/sync.ps1`、`scripts/dev/preview.sh` 三个脚本并赋予可执行权限~~：**已完成**（`ee7b400`），Linux 端两个 `.sh` 已确认带可执行位。
3. ~~Windows 端 clone 仓库，按"渲染与标注机制"一节完成一次现场验证~~：**已完成，2026-07-05**——配对的 Chrome 扩展可用，见"渲染与标注机制"一节，不需要 Playwright MCP。
4. ~~两端各跑一次 `sync.sh` / `sync.ps1`，确认能互相看到对方的提交~~：**已完成**（此前验证时把 `dev` 推到了 origin，见 [项目进度](../progress.md)）。
5. **新增并已验证**：Windows 端生成专用 SSH 密钥、用户手动装到 Linux 端 `authorized_keys`、`restart-remote.ps1` 通过 SSH 成功触发 Linux 端 `preview.sh restart`（从 `779407e` 拉到 `ee7b400` 并重启）。
6. ~~走一轮完整"改动 → 推送 → 远程重启 → Windows 端渲染确认"的端到端验证~~：**已完成，2026-07-05**。Linux 托管机放行局域网到 8088 端口的访问后，`Test-NetConnection` 从 Windows 端确认端口可达；用已配对的 Chrome 扩展 `navigate` 到 `http://192.168.0.162:8088/`，标签页标题变为真实的 `Axial Muse`、正文内容读取正常，确认渲染链路完全打通。详细记录见 [项目进度](../progress.md)。
7. **仓库实现已落地，待最终 CI 与现场验收**：`preview.sh`、环境示例、preview build/check 和冻结依赖证据已在 #8 实现；主 Node `24.18.0` 的严格类型、隔离测试和真实内容 preview 候选已经通过，仍需完成当前纠正版的最终 pre-commit 与精确双端点 CI。在 Linux 托管机还需迁移真实 gitignored 配置并准备冻结依赖证据，随后验证 draft/noindex、production 反向隔离、候选原子切换、失败保留旧页面、切换后回滚、并发拒绝、状态报告，以及 `360/768/1024/1440` 真实 Chrome 截图。


## 从开发预览晋级到生产

> [私有写作与内容分支](../operations/authoring-release.md)尚未启用。共享开发预览不接收私稿。网页的一次确认不适用于日常开发、人工晋级或代理执行的 Git 操作。若另一条路径已更新同篇文章，按[同篇源码审核](../engineering/authoring-import.md#网页已经合入新版时)核对试合并后的图文及其相对最新 `main` 的变化。下列分支选择、授权与检查不变。

2026-11-05 的 [#61 分层候选](open-decisions.md#2026-11-05--61-修订方案-a本地实施授权)只改变 CI 负载，不改变下述 Git 授权与晋级流程。dev push 只有主 Node 完整集成；生产 PR 仍须核对 `Website quality gates`（含图表）与 `Minimum Node compatibility` 都绑定当前 merge ref 并成功。main 上这两个名称分别承担图表与最低 Node 验收，随后独立 producer 完整重验精确 SHA；不能把 main 图表 job 误认成第二次主 Node 站点测试。本地候选尚未推送，真实调度待授权后验证。

本地预览闭环结束不代表可以直接更新 `main`。主站按 D-141 先判断并行状态，再选择晋级路径：

1. 准备发布的改动在其来源 topic 或 `dev` 形成完整提交并普通推送；刷新远端 `main`、`dev` 和 topic。
2. 核对 merge-base、`origin/main..origin/dev` 提交集合和两个远端 tip 的 tracked tree。只有 `dev` 没有独有提交并已 fast-forward 到精确 `main` 时，topic 才可先合入 `dev`；否则保持 topic 独立，不改动并行中的 `dev`。
3. 来源为 `dev` 时，等待其精确 push SHA 的 CI 成功。当前 workflow 的 push 仅监听 `main` 和 `dev`，topic 普通推送不会触发 CI；topic 直接晋级时先完成本地门禁，再按第 5 步创建 PR，等待该 PR 的检查，不把不存在的 topic push CI 作为创建 PR 的前置。不修改 workflow 或跳过 PR 门禁；失败时只在来源分支范围内修复并重新推送，不能把修复直接提交到 `main`。
4. 确认局域网预览、桌面/平板/移动截图、内容审核和质量门禁均完成。
5. 创建已确认方向的生产 PR：空闲 `dev` 路径为 `dev -> main`，并行路径为 topic -> `main`；核对提交集合、三点文件差异、head/base 和可合并状态只含本任务。
6. 等待当前 PR 的 required checks 全部成功，并核对检查绑定当前 head 及预期 merge ref；head/base 未漂移后才普通合并，再观察精确 `main` CI 和 production deployment 至终态成功。创建 PR 和合并仍各自需要用户授权，topic push 不触发 CI 不构成跳过检查的理由。
7. 本地 `main` 只 fast-forward 同步 `origin/main`；是否切回或同步 `dev` 取决于其并行工作和祖先/树状态，不得无条件改动活动开发分支，也不得在 `main` 继续开发。

## 与生产发布的边界

- 本地预览继续由现有 Linux 托管机和 `8088` 端口承担，不映射到公网生产域名。
- preview 制品和状态目录不得被 `quality`、`package:artifact` 或 production workflow 读取；E-015/CODE-020 要求最终 build 只能由 `production-artifact` 在 fresh runner 自包含重建并重验，不存在 preview 或跨 job build fallback。
- 生产环境由腾讯云轻量应用服务器承担，只接收 GitHub `main` 的精确提交；详细链路见 [域名与生产发布设计](../operations/domain-deployment.md)。
- 预览脚本不得持有腾讯云 CAM 凭证，也不得直接修改生产 DNS、Nginx 或 release。
