# 自动化维护与运行手册

状态：draft
最近更新：2026-12-04
适用范围：M0 腾讯云主站与项目体验子域名的自动发布、监测、备份、安全维护与故障处理

## 2026-11-05 — #61 分层 CI 本地候选

当前分层决定见 [#61 修订方案 A](../architecture/open-decisions.md#2026-11-05--61-修订方案-a本地实施授权)，更新原四个 prerequisite 的职责。标准托管 runner 的公开仓库计算时间免费；本次只减少重复执行，不声称账单收益，不修改 artifact 保留、计费或分支保护。

- dev push 只运行 `Website quality gates` 的主 Node 完整集成，包括零依赖 quality、安装后完整历史、typecheck、test 和 production build；不编译图表，不运行最低 Node，不上传制品。
- 任意 PR 使用默认 merge ref，主/最低 Node 各执行完整相同负载，主 job 另编译 PlantUML；PR 不上传、不部署。
- main push 的 `Website quality gates` 只断言主 Node 并编译图表，`Minimum Node compatibility` 完整验收。`Production artifact` 直接 needs 这两个 job 且只接受全部成功，再在全新 runner 对精确 main SHA 自包含完整重验、构建和上传；既有 `Deploy production` 消费同一 run outputs，协议与身份门禁不变。
- `Diagram compile check`、`Supply chain evidence` 不再是独立检查，前者并入主质量 job，后者由 quality 内的静态供应链检查负责。本地 hook 和四个保留的检查名称不变。分层不会新建 GitHub required checks；main 当前未配置分支保护和 ruleset，晋级仍须人工核对当前 PR 的两个完整检查。

本地验收依次使用 `node scripts/quality/check-ci-workflow.mjs`、CI 调度和 npm 隔离正反 fixture、双 Node 完整 quality/history/typecheck/test/build，以及固定 jar 的真实图表编译。静态契约拒绝额外 job、事件/条件漂移、required workflow 顶层路径过滤、共享缓存、浅历史、浮动 Action 和失败绕过。真实 dev/PR/main 执行、耗时对比与 Issue 关闭仍待后续 Git 授权；不得把本地事件 fixture 当作 GitHub 已调度证据。

**服务器兼容前置**：旧下载器要求已移除的两个独立 job，会阻断新拓扑发布。必须按[下载器兼容升级顺序](production-deploy-setup.md#2026-11-05--61-下载器兼容升级前置)，先在旧 CI 下交付、认证安装兼容模块并验证旧拓扑真实下载，再晋级四 job workflow。下载器同时接受新旧完整成功集合，不放行部分缺失或失败的旧检查；本地候选通过不代表服务器已更新。

## 目的

本文定义 `axialmuse.com` 主站及已登记项目体验上线后的最低运行标准，让日常维护依赖可重复检查和明确告警。首版由 Nginx 承载静态站点与静态项目体验，优先自动化发布、证书、健康检查和备份，不引入应用后端、数据库或第三方页面监测脚本。

D-053 至 D-079 与 E-005/E-010 至 E-015 已固定静态站、工具链、供应链、测试、历史、301、artifact、Nginx/Certbot、Actions/TAT 和 Ubuntu/systemd 运维边界。仓库已具有 #13/#33/#35/#14/#34 的 301、release、verifier、producer 和受限 dispatch 能力，但 canonical `main` artifact 与活动 TAT 尚待。#36 已完成服务器盘点、旧站清理、控制面核验、额外身份处置、D-119/D-120 SSH、D-122 OS UFW 和 D-124 软件事务；D-125 历史正式回执仍为 `environmental_inconclusive`。D-126 已关闭当前内容关系缺口，D-128 component-aware transition 已返回 `status=complete outcome=committed`。D-129 的唯一维护重启已执行并确认新 boot，但完整 post-reboot 因 vendor declaration predicate 不满足而 pending。D-130 已记录所有者当前确认并完成新只读逐组件源码/契约的本地审计；D-132 首轮 formal 以 `remote-posture-exec-start-shape` 失败且没有 receipt。D-133 单次同 boot 当前分类已确认 TAT 为 `single-zero` 且 unit/fragment/process 门禁均为真，unattended-upgrades 为 `numeric-pair` 且 unit/fragment 门禁均为真；它不是 formal receipt。D-134 已本地完成严格 unit-aware v2 候选。后续获准的一轮 v2 formal 已使用同一 boot、间隔至少 10 秒的两条 fresh SSH 会话通过所有 gates，生成并独立校验 mode `0600`、被 Git 忽略的私有 receipt；结果为 `status=accepted-with-residuals`、`vendorState=fully_absent`、`aggregateDisposition=accepted_residual_unattributed`、`serverMutationPerformed=false`，且不改写 D-129/D-132。除正常 SSH/sudo 审计副作用外，本轮没有服务器或云资源写操作。#36 只剩 canonical `main` 后的 verifier 现场安装，#37 继续暂停。

## 服务目标

| 指标 | M0 目标 |
|---|---|
| 发布来源 | 仅 GitHub `main` 的精确提交 |
| 恢复时间目标 RTO | 4 小时 |
| 单个静态项目体验 RTO | 8 小时，不影响主站恢复优先级 |
| 恢复点目标 RPO | GitHub 最后一个成功生产提交 |
| 可用性观察 | 每日自动冒烟检查，发布后立即检查 |
| 域名与服务器续费 | 自动续费开启，提前 60/30/7 天人工确认 |
| TLS 告警 | 剩余有效期低于 21 天 |
| 内容复核 | 每月一次 |
| 权限与恢复复核 | 每季度一次 |

这些是个人项目的内部运行目标，不是对外服务等级承诺。

## 自动化流水线

### Pull Request 门禁

每个面向 `dev` 或 `main` 的 PR 必须自动执行：

- JavaScript 语法检查。
- E-010 npm 配置、双端点版本闭包、隔离环境、lockfile 来源与旁路检查。
- Markdown 索引和内部链接检查。
- 契约词表与禁用表达检查。
- 常见密钥形态扫描。
- 静态站点入口、资源和关键锚点检查。
- E-010 正常、异常和边界 fixture。
- PlantUML 图表编译检查。

#### Docusaurus 目标门禁

上述列表描述迁移前骨架已经存在的检查。接入 Docusaurus 后，普通 PR/生产发布与显式依赖准入合计必须实现 D-053 已确认的全部能力类别；每类能力在哪个入口执行由 D-077 与 D-099 的边界决定：

- D-073 的三个 Docusaurus 包保持同一精确版本，仓库只存在一个 `package-lock.json`；正常验证、CI 与构建只能通过 E-010 的隔离 `ci` profile 在全新 cache 中冻结安装并完成可重复 Docusaurus 构建，不能直接调用 npm 或恢复共享 npm cache。
- D-076/D-079 的首轮候选直接依赖名称和 manifest 版本表达必须精确匹配获批清单，其中 `@types/node` 只作为 E-012 测试类型直接开发候选；范围的实际解析结果由唯一 lockfile 冻结。未列直接依赖、候选传递依赖或 lockfile 漂移必须进入 D-052 准入流程，不能因模板存在、传递提升或 ambient 声明而放行。
- 只有主端点可通过 E-010 的隔离 `resolve-lock` profile 解析已批准 manifest；入口在启动 npm 前清除用户与全局配置、共享 cache、代理和自定义 CA 影响，并离线核验官方 registry 与无 scoped/auth 配置。候选 lockfile 必须是版本 3，只能引用官方 npm registry，并由零第三方依赖策略脚本失败关闭检查直接清单、来源、适用节点的 `resolved`/`integrity`、声明许可证与安装脚本标记。
- 正常安装前按 lockfile 获取精确 tarball，但不得执行包代码或脚本；复核 integrity，并检查实际 `package.json`、许可证文件、NOTICE 和生命周期脚本。许可证证据缺失、未知、推测性、复杂或未批准时暂停，生命周期脚本默认拒绝，任何例外必须按精确 `name@version` 重新取得用户确认。
- 候选报告先供人工填写尚未提交的逐包预审 admissions；这些字段只表示许可证、脚本、用途和义务预审已闭合，不表示真实图最终准入。隔离 `sbom-native` profile 只生成 npm 原生 SPDX 2.3 语义输入；E-011 规范器移除原生易变时间与 UUID namespace，按明确无序集合稳定排序，并对固定 npm 生成但不符合 SPDX 2.3 `idstring` 的 package ID 做逐包证明、全引用一致且碰撞失败的语法合法化；固定 npm 因重复物理路径输出的完全相同 relationship triple 只在字段和引用验证后收敛为一个集合成员；lock 缺失许可证而 native 为 `NOASSERTION` 时，只允许同轮 integrity 已验证 tarball 的实际声明补足 canonical `licenseDeclared`，任何非空声明冲突仍失败。随后使用显式 UTC 秒精度 `createdAt` 与 canonical 摘要派生 namespace；name、version、purl 和关系语义不得改变，并生成 canonical 但尚未准入的确定性 SBOM、evidence 与 `THIRD_PARTY_NOTICES`。两个空临时目录的输出必须逐字节相同；CI 和构建不得读取系统时间补齐。`package.json`、lockfile、人工准入记录与派生制品分别只拥有直接意图、完整图、不可派生结论和生成结果，不得相互复制成人工维护的依赖清单。
- 隔离 `audit` profile 只属于显式依赖首次准入或依赖图变化后的重准入，不属于普通 push/PR CI；其全图审计必须包含开发依赖，`moderate`、`high`、`critical` 阻断，`low` 报告，禁止使用审计自动修复子命令，registry/audit 不可用时失败关闭，最终人工图准入结论只能在漏洞门禁通过后形成。audit 失败时不得提交预审 admissions 或三件套，也不得运行双端点 `ci`。当前 admissions schema 和派生制品都不单独编码 audit/最终批准状态，因此最终结论还必须由同一次受限 audit 证据、显式决定记录和双端点结果共同证明，不能由普通 CI 的静态闭包代替。该构建期请求会向官方 npm registry 发送包名和版本，回退协议可能发送完整 lockfile 树及 npm/Node/平台/架构/环境元数据；不包含站点内容或访问者、账户、评论数据，也不产生浏览器请求。
- audit 与显式最终准入决定通过后，首次真实图完整准入使用 `node scripts/quality/run-final-supply-chain-admission.mjs`，并按固定顺序提供候选报告/receipt、原始 audit/receipt 和最终决定五个绝对受限路径；入口不生成或推断人工决定。它先持有并复核五份 `/tmp` 证据、仓库六项供应链固定输入、正式 admissions/evidence/NOTICE/SBOM 及目录链，再调用下层零参数 `run-dual-endpoint-ci.mjs` 核心。双端点命令必须由精确主端点在 Linux x64 运行；它不调用 nvm、不改变本机默认版本、不接触仓库根 `node_modules`，而是在两个私有 `/tmp` project copy 中分别调用 E-010 `ci`。最低 Node 只从固定 Node.js 官方 `24.16.0` Linux x64 制品临时下载；在 64 MiB 上限内核对固定 SHA-256 后，受控系统 tar 只消费该已验证内存快照，archive 在 tar 后仍复核，解压信任树在版本/npm 探针和最低 worker 前后保持同一身份与内容状态。主端点使用当前 Node `24.18.0`/npm `11.16.0`。任一证据、端点、共同输入摘要、根输入复核、临时对象身份复核或安全清理失败都不产生最终成功 receipt。双端点 receipt 和最终 composite receipt 分别保存在 `/tmp` 的 `0700` 目录和 `0600` 文件中；最终 receipt 嵌入无包名准入摘要、完整双端点结果及其摘要，只有命令成功返回的精确 `receipt.json` 才能作为最终 artifact，`receipt.pending` 和 cleanup-uncertain 残留必须拒绝。失败输出只保留受控错误码与泛化说明，普通日志不得包含包名、npm 输出、本机路径或环境值。临时安装树和最低 Node 在先 quarantine、后逐对象证明所有权的清理闭环中删除；显式准入流程的受限证据目标保留期为 30 天，普通 CI 不产生或上传 audit artifact。单独双端点 receipt 只证明安装端点，不构成最终准入。该流程要求仓库根与同 UID 临时区没有并发写者；纯 Node 最后一次身份检查到逐路径删除之间的纳秒级窗口不是可被 receipt 消除的原子隔离。
- 构建配置保持 `future.v4: true` 与 `blog: false`，且不启用搜索、统计或其他未批准的浏览器外部请求。
- Docusaurus 管理的目标源码按 D-076 的官方根 `tsconfig` 继承、显式收紧、首轮 `include` 和无自定义 `paths` 规则独立运行 `tsc --noEmit`；E-012 的测试 program 另行覆盖 NodeNext/ES2024、Node types 与临时 emit，由当前 Node `--test` 直接执行；Docusaurus build 再独立验证框架加载和静态制品。三项都必须通过，不能互相替代。
- 失败关闭检查 D-075 的物理层边界、跨层深层导入、宽泛 `export *` 与未批准自定义路径别名；具体工具和接线按 D-078 在实现前落盘并验证。
- E-012 的 `test` 入口必须在系统临时目录编译并执行领域/构建 TypeScript 测试，稳定显式列出 `*.test.js`，拒绝零测试、无扩展名或 `.ts` 运行时说明符、loader、实验解析、按需下载的包执行器和仓库内 emit，并在主 Node 与最低 Node 端点运行同一测试集合。
- E-013 的历史门禁必须以统一结构化 frontmatter 解码，从完整非浅 Git worktree 扫描当前 `HEAD` 可达祖先和 PR merge commit 两个父历史；拒绝 partial/promisor/alternate object store、缺失对象、任何协议访问、source-name/articleId 改绑或删除后重引、平行分支独立引入同一 ID，以及稳定注册表 ID 重引。不得扫描 `--all`、远端废弃分支或用当前树 fallback 代替历史。
- 已审查内容被独立重应用后需要汇合历史时，只接受[同源导入记录](../contracts/content-history-imports.json)所绑定的文章/主题身份、首次引入 commit、同一路径和相同 blob；逐项证据不匹配则拒绝。该例外的 schema 与失败边界见 CODE-018，不自动把相同 ID 或正文视为同源，不读取未提交白名单，不放宽删除、改绑或日期门禁。
- lint、Markdown/MDX frontmatter 和内容模型校验。
- 内部链接、资源、路由、canonical、sitemap、草稿泄漏和关键公开事实检查；E-014 还要求同一 production payload 派生旧路径/无斜杠 301，拒绝静态 source HTML、缺失目标、链、环和配置注入。
- 发布态项目素材与机器路径白名单检查：根配置固定 `staticDirectories: []`，仅服务端 `postBuild` 从已验证私有临时树复制；`build/assets/projects/**` 与 production 白名单逐路径、逐字节一致，未发布素材的路径/字节，以及仓库根、候选输出、generated files、受控构建与事务临时根等服务端绝对路径及其 JSON/JavaScript slash 转义、单层或双层 percent/file URL、Base64/Base64URL、十六进制等受控常见可逆文本表示均未进入最终文本制品；percent 与十六进制的 ASCII 大小写组合同样阻断。
- PlantUML 编译与静态 SVG 制品检查。
- 许可证准入（未知或未获批即失败）、传递依赖、第三方声明或 SBOM 和 Secret 检查；漏洞检查由显式依赖准入/重准入与 Dependabot Alerts 承担，不在普通 push/PR CI 重复联网。
- 构建制品外部请求 allowlist，以及依据真实制品验证的 CSP。
- 桌面端和移动端真实浏览器、关键链接和可访问性检查。#28 的主题回归复用 E-012 中的真实 production 内容 fixture，由系统已有 Chromium 通过 DevTools Protocol 探测固定视口、精确断点、computed style、200% 根文本、reduced motion、hydration、console、network、overflow 与截图摘要；不下载浏览器、不新增 npm 依赖，浏览器缺失或任一探针失败时不得跳过。该测试当前属于 Node 24 本地测试程序；迁移前 workflow 尚未调用 `run-tests.mjs`，在 #32 完成接线前不得把 GitHub Actions success 表述为浏览器回归已在 CI 运行。
- 发布后 HTTPS、逐条单跳 301、唯一 `Location`、查询保留、目标 200、关键页面和资源冒烟。

D-077 已固定 npm 原生能力加零第三方依赖策略脚本、SPDX JSON、NOTICE 生成、漏洞阈值、脚本默认拒绝和审计失败关闭边界；E-010/E-011 已进一步固定并实现隔离入口、项目 `.npmrc` schema、临时环境、官方 registry 预检、lock 来源扫描、SPDX 规范化和稳定 evidence。#21 已完成固定策略与 admission schema、真实候选审查、精确 tarball 下载/解析、NOTICE 与 evidence、audit v2 严格解析、正式三制品发布、静态闭包、最终证据持有、双端点冻结安装和 composite receipt 的真实图本地验收。首版仍不引入第三方许可证扫描器、SBOM 生成器或 GitHub Dependency Review Action。

上述实现最初由离线 fixture 验收；D-081/D-082 授权后，真实解析、1,225 项精确候选/admissions、35/11/12 补充法律证据、正式 SBOM/evidence/NOTICE、当时漏洞全零的 audit、最终决定及 Node 24.18.0/24.16.0 双端点证明均已闭合。最初诊断的 20 个 moderate、1 个 high 已由两项精确传递 override 后的首轮最终 lock 和当时 audit 全零结果取代；2026-07-26 后续观测到的 18 个 high 仍是未修复风险，并按 D-099 移出普通 CI 而非视为已解决。后续联网动作继续受官方来源与受限证据边界约束；新增依赖、Action、脚本例外和其他外部操作继续受原门禁约束。缺失输入、零测试、浅/不完整历史、缺失或预存构建制品、静态重定向页、build 竞争修改或 payload/规则摘要不一致必须失败，不能沿用迁移前检查中对不存在入口的跳过行为；所有发布必需 job 通过后，`production-artifact` 才能在 fresh runner 重建、重验并封装最终 build。

D-065 的文章创建命令只允许作者在获准 Linux 环境显式运行；Git hook、CI、预览和发布门禁不得生成或修复内容。D-066 至 D-079 与 E-012 至 E-015 固定 Node 24、类型、测试、完整历史、301 和 production job 自包含重建；D-097 至 D-102 已形成对应 workflow，#13/#33/#35/#14 已形成发布链仓库能力。尚未完成 #8 preview、#14 canonical `main` artifact，以及 #36 在有效 D-130 unit-aware v2 receipt 已形成后仍待的 verifier 现场安装。D-125 历史回执仍为 `environmental_inconclusive`；D-126 已闭合当前内容关系，D-128 component-aware transition 已以 `status=complete outcome=committed` 完成，D-129/D-132 失败历史保持原状。真实内容树除获准作者操作外始终只读。

D-080 已单独完成当前 Linux 作者用户的固定 nvm/Node 24 安装与本地 pre-commit 自动选择：系统和新 Bash 默认 Node 保持不变，hook 不读取用户 npm `prefix`、不修改 shell 初始化或 alias，缺少精确运行时时失败且不联网。#24 文章创建工具已完成本地验收并依 D-103 获准纳入当前专题分支提交及同名临时 ref；这不改变系统默认 Node，也不等于远端验收或授权创建真实文章。

D-067/D-097 的 Ubuntu CI 边界与当前实施状态如下：

- 主质量 job 在任何质量命令前按 E-013 使用准入后完整 commit SHA 的 `actions/checkout`，设置 `fetch-depth: 0`、`persist-credentials: false` 且不启用 partial/sparse checkout；PR 不覆盖默认 merge ref。随后断言实际 Node 等于 `.nvmrc`、随附 npm 等于 D-073 主基线，并且 `actions/setup-node` 通过 `node-version-file` 消费该文件且不配置 npm cache；除受审依赖变更外只通过 E-010 的隔离 `ci` profile 冻结安装，并证明 `package.json` 与 `package-lock.json` 前后哈希不变。质量与构建 npm scripts 由隔离 `run-script` profile 调用；依赖冻结的 E-013 则由 `node scripts/quality/run-content-history.mjs` 在 `quality` 后独立调用。主基线的发布必需检查整体必须分别包含 D-074 的 `tsc --noEmit`、E-012 的 `test`、E-013 的历史门禁和 Docusaurus build；`website-quality` 的 job-local build 不发布，只有 E-015 的 `production-artifact` 在同一精确基线重新执行完整负载后产生的制品可以发布。Ubuntu PlantUML job 不运行历史门禁，无需为此扩大 checkout。
- Ubuntu CI 的最低版本任务使用与主质量相同的 E-013 完整 checkout，先断言实际 Node 等于 `engines.node` 下界、随附 npm 等于 D-073 最低端点，再对同一 manifest、项目 npm 配置与 `package-lock.json` 运行隔离 `ci` profile，证明 manifest/lock 前后哈希不变，并与主入口通过隔离 `run-script` profile 调用同一共享质量、独立类型检查、同一个 `scripts/quality/run-tests.mjs` 测试入口和静态构建负载，同时直接调用同一个安装后历史入口；它只替换版本断言，不写 lockfile、不跳过其他检查、不产出发布制品，也不触发文章创建或发布。
- 两个入口必须封闭，不得使用通用跳过版本检查的环境变量或参数；版本契约还要验证 `.nvmrc` 是兼容范围内的单个非浮动精确版本，最低版本任务值与 `engines` 下界一致。
- 只有明确的受审依赖变更可以在主基线按 D-077 生成候选 `package-lock.json`；候选经过证据审查和人工准入后，才可与对应 `package.json` 一并进入正常冻结安装。普通作者验证、非依赖 PR、最低端点和发布流程不得改写依赖图。首次迁移必须证明两个 npm 端点能读取同一 lockfile；任一端点失败时阻止迁移并回到依赖决策，不得重写锁文件掩盖不兼容。
- Node 24 安全 patch 被发现后及时发起独立升级 PR；其他 patch 至少每月检查。升级 PR 先修改 `.nvmrc` 候选值，Ubuntu CI 的主任务和最低版本任务、PlantUML 及届时发布必需门禁通过后才允许合并，不得自动合并，也不得在普通 patch PR 中修改 `engines` 边界。

D-097 至 D-099 已实现固定 Action SHA、Node 24 双端点、完整 checkout、隔离负载、历史与静态供应链证据；已观测的 18 个 high 依赖节点继续按未修复风险跟踪。#33/#35/#14 已形成 release、服务器 verifier 与 producer 能力，但尚无对应 GitHub-hosted 真实 artifact。#36 已完成服务器盘点、SSH、OS UFW 与软件事务；D-125 历史回执仍为 `environmental_inconclusive`，D-126 已闭合当前内容关系，D-128 component-aware transition 已以 `status=complete outcome=committed` 完成。D-129 的唯一重启已执行但完整后验 pending；D-132 首轮 formal 失败历史保持不变，D-133/D-134 完成分类与本地 v2 契约后，后续获准的 unit-aware v2 formal 已形成并独立校验 `accepted-with-residuals` 私有 receipt。历史因果仍未证明；#36 只剩 canonical `main` 后的 verifier 现场安装，再基线和 #37 继续失败关闭。生产服务器不安装 Node/npm、不拉源码、不执行构建。

影响 UI 的 PR 还必须在 E-009 的局域网静态预览制品完成桌面端、平板端和移动端截图。预览状态须报告活动 artifact SHA 与待验收提交一致；每个 HTML 均为 `noindex, nofollow`、无 sitemap，且 draft 只在“草稿”组可见。M0 没有公网 PR 预览，截图和质量结果共同作为合并证据；当前脚本尚未迁移完成，因此迁移前 `public/` 截图不能作为 Docusaurus 页面验收。

### 生产发布

当前 prerequisite workflow 尚未成为 `main` required checks；#14/#33/#35/#34 已形成 producer、release、verified staging 与受限 dispatch 候选，但没有 canonical `main` 真实 producer、artifact、invocation 或真实 ZIP 复验。D-119/D-120、D-122、D-124 已完成；D-125 历史回执仍为 `environmental_inconclusive`。D-126 已关闭当前内容关系缺口，D-128 component-aware transition 已以 `status=complete outcome=committed` 完成。D-129 的唯一重启已发生，但完整 post-reboot 仍 pending；D-132 首轮 formal 已失败且没有 receipt，D-133/D-134 的分类与本地契约本身不替代 formal。后续获准的 unit-aware v2 formal 已形成并独立校验 `accepted-with-residuals` 私有 receipt，且 `serverMutationPerformed=false`；D-129/D-132 历史不变。#36 只剩 canonical `main` 后的 verifier 现场安装；D-136 已确认先晋级仓库前置、再安装、最后回填证据的两阶段节奏，并已取得第一阶段 topic -> `dev` -> `main` Git 晋级授权；服务器写入、verifier 安装和后续 evidence 晋级仍须分别授权。#37 的 TAT/账本/激活/恢复继续禁止，#34 活动 environment/CAM/TAT 接线也未完成。

1. PR required checks 与本地预览验收均通过。
2. PR 合入 `main`。
3. GitHub Actions 对精确 `GITHUB_SHA` 运行 `website-quality`（主 Node 断言与图表）和 `node-minimum`（完整负载）；两项必须全部成功，不能用 `always()`、`continue-on-error` 或 skipped 结果绕过。静态供应链属于 quality，普通 CI 不执行 live audit。
4. 非 matrix `production-artifact` 在 fresh runner 对同一 SHA 完整 checkout，验证 `HEAD` 后证明 checkout 中没有预存 `build/`/`dist/`，再以全新隔离 cache 冻结安装，并依次重新执行主端点零第三方依赖 `quality`、独立 E-013 历史入口、`tsc --noEmit`、E-012 Node ESM 测试和 Docusaurus production build，同时完成资源白名单与制品泄漏检查。它不下载 `website-quality` 输出，不读取 preview、原始素材目录或本地旧 build。
5. 同一 job 紧接着对该唯一 `build/` 计算前后树摘要，在 `dist/release/` 生成 `payload/`、确定性 `metadata/runtime-redirects.json`、`metadata/nginx/redirects.conf`、release 身份和逐文件摘要；独立复验后，从 exact release 全文件树计算不写入 artifact 的 `releaseContentSha256`，随即只上传一次并取得外层 `artifactDigest`。`deploy-production` 只消费 artifact ID、两个独立摘要及 repository/run/SHA job outputs，不按名称、latest 或跨 run 搜索。
6. `production` environment job 只以 `contents: read`、`actions: read` 的 `GITHUB_TOKEN` 复核 canonical `refs/heads/main` 仍等于本次 SHA，并验证当前 run/artifact/head SHA/外层 digest；通过前不得引用 CAM Secret 或调用腾讯云 API。随后最小权限 CAM 只向指定 TAT command 传递 workflow run/artifact 标识、提交 SHA、`artifactDigest` 与 `releaseContentSha256`。旧 run 晚到、人工重跑旧 SHA 或 main 已移动都失败；历史恢复另行授权。`InvokeCommand` 返回 invocation ID 只代表调度被接受，不能把该时刻标记成 deployment 成功。
7. 服务器从固定仓库读取 artifact 元数据并下载到私有 staging；root-owned verifier 安装副本核对外层摘要、安全 ZIP 边界、独立整树摘要、内部 metadata/清单/运行规则和提交身份，成功只形成 `verified-release`，不安装、不激活。服务器不拉取源码、不运行 Node/npm，也不从源码 checkout 执行脚本。
8. #37 在同一个持续持有生产 concurrency 的 job 中，有界查询精确 invocation/command/instance task 至唯一终态；非 `SUCCESS`、超时、身份不一致或结果缺失都失败。成功后在部署锁内复核 verified staging 身份与整树摘要，再把 `payload/` 与两个可部署派生文件安装到同一 `releases/<sha>/payload/`、`config/`；其余 metadata 不安装，任何 metadata 都不进入 Web Root。root-owned 固定脚本生成只引用同 SHA payload/redirect config 的 `site-release.conf`，并在隔离本机 Nginx 候选上验证全部规则，再用 URL 暴露账本校验每个历史路径可解析、每条历史边的 source/target 收敛到同一当前 200。候选的全部规范 200 路径和新增或改指的 registered 301 边必须在 reload 前只追加到账本；`canonical-slash` 不单独入边账本，但其 canonical target 已由路由预写保护。没有兼容 fallback 时默认停止，只有单独生产授权可选择 forward-only；首次发布新 canonical URL 时通常即属于该情形。
9. 账本预写成功后才切换 `current`、执行 `nginx -t` 和 graceful reload，再逐条检查 301、唯一 `Location`、查询保留、目标 200 与关键静态页面。失败只能整版恢复预选的兼容 release；forward-only 则保持历史闭包并向前修复。成功后核对预写摘要并完成账本备份与部署审计记录，随后才标记 deployment 成功；不得把规范路由延迟到冒烟后追加。
10. GitHub runner 从公网检查 HTTPS、canonical、登记和尾斜杠重定向、关键锚点和资源；发布者记录 run、artifact、payload/规则摘要、账本前后摘要、fallback/forward-only 结论、TAT invocation、部署 SHA、时间和验证结论。

两个 prerequisite 与 `production-artifact` 的 `GITHUB_TOKEN` 仅有 `contents: read`，`deploy-production` 仅有 `contents: read`、`actions: read`，未列权限全部为 `none`；禁止 write、OIDC/attestation scope 和 producer Secret。production environment 限制为 `main`，deployment concurrency 同时只允许一个发布；concurrency 只保证互斥且不保证等待顺序，不能替代 main HEAD 新鲜度检查。CAM 凭证只允许调用和查询指定 command/instance，不允许执行任意命令或管理其他云资源。

项目体验由各自仓库的 production workflow 发布，使用独立 environment、CAM 凭证、TAT command、deploy key、release 目录和 concurrency group。一个项目的发布失败不得占用或回滚主站及其他项目的版本。

### 定时检查

2026-10-26 D-168 确认 DNSSEC 延期，免费加固与运行监测先推进。DNSSEC 检查当前验证未启用状态及父区无陈旧 DS，不能要求未部署的签名链或将缺席误报为成功。先建立本机只读采样和反例，24 小时观察及活动 schedule/通知分别验收；本机后台采样不等于 GitHub 定时通知已上线。HSTS/CAA 的精确配置和生产写入继续按[免费加固与运行观察](production-health.md)审查。

以下计划任务仍未创建；D-097 的四个 CI job 不代表定时维护 workflow 已经存在。

M0 在 GitHub Actions 增加以下计划任务：

| 频率 | 检查 | 失败表现 |
|---|---|---|
| 每日 | 生产首页 HTTPS、scheme/host canonical、登记与尾斜杠 301、标题、canonical、关键锚点和资源 | Workflow 失败并由 GitHub 通知 |
| 每日 | URL 暴露账本可解析、只追加摘要连续，每个历史 source/target 在活动 release 收敛到同一 200 | 停止发布与自动回滚，进入人工恢复 |
| 每日 | TLS 剩余有效期、证书主机名 | 低于 21 天或主机名错误时失败 |
| 每日 | 注册表中所有 `live` 项目体验的 HTTPS、健康路径、返回主站入口和备案页脚 | 任一项目异常时生成失败清单 |
| 每周 | 全站内部链接、`robots.txt`、`sitemap.xml` | 生成失败清单 |
| 每周 | `@`/`www` 与已登记项目 DNS、nameserver、DNSSEC | 与生产清单和注册表不一致时失败 |
| 每月 | 内容更新时间、域名/实例到期提醒、仓库全量质量 | 生成维护 Issue 或检查报告 |

GitHub 计划任务可能延迟，不作为分钟级监控。M0 不注入浏览器端监测脚本；需要高频告警时再评估服务端外部监控及其数据边界。

### #41 自动化接线候选

2026-11-14 现场状态：已按用户授权从通过 CI 的 `main@7b224e5` 安装下述固定入口、模块、受限用户和 sudo 规则；归属/权限/摘要、正常调用和拒绝场景均通过，维护环境配置齐全。真实手动 daily [run 43574946780](https://github.com/lyty1997/AxialMuseWebsite/actions/runs/43574946780) 的 82 项、weekly [run 43576138980](https://github.com/lyty1997/AxialMuseWebsite/actions/runs/43576138980) 的 109 项通过。monthly 首次 quality 失败已追到权限反例夹具受 umask 影响，经只改测试及记录的 PR #86 晋级并实际部署 `main@a99e9b7` 后，[run 43601893555](https://github.com/lyty1997/AxialMuseWebsite/actions/runs/43601893555) 的 101 项全部通过。用户确认实际收到指定自然失败运行的通知；接线后自然 schedule 成功仍待验收。详细证据及未完成项见[进度记录](../progress.md)和 [Issue #41](https://github.com/lyty1997/AxialMuseWebsite/issues/41)。以下说明保留安装与配置契约。

依据[本轮范围和接线决定](../architecture/open-decisions.md#2026-11-13--41-自动监测工作流接线)，`.github/workflows/maintenance.yml` 候选使用三个互不相同的 UTC cron：每日 00:17、每周一 00:37、每月 1 日 00:57；这些日子每日检查仍独立运行。用户要求 #41 本批改动全部 review 通过后才开始定时任务，因此此前不得使活动 cron 在默认分支生效。手动 dispatch 必须明确选择同一三个周期之一。Pull request 运行无生产凭证的 Python 监测回归；活动任务只接受本仓库 `main`，固定 checkout SHA 和完整 Git 历史，只有 monthly 安装精确 Node。workflow 仅授予 `contents: read`；Actions 固定完整 SHA。任何认证、基线、检查或质量错误使 job 非零，失败时保留去掉到期剩余天数及私有字段的回执；回执不存在时原 job 失败不能变为成功。workflow 文件及事件/权限通过 CI 闭合文件集合和固定摘要约束，修改该文件必须同时审查并更新静态契约与反例。

服务端固定入口在已安装且认证的 release 模块根内运行 `ops.monitor.installed_snapshot`，持有 verifier 和部署状态锁，校验事务、活动 release 全文件、已成功发布身份与账本兼容后，只输出同一快照、文件摘要、页面、规则和 UTC 时间。runner 从认证输出构造每次新基线，不使用固定旧 release；独立维护的 CSP、HSTS、地址摘要与证书阈值必须由 `MONITOR_POLICY_JSON` 提供，不能从同轮公网响应学习。TAT 无参数命令、单一实例和专用非交互身份经固定内容 SHA、无参数设置、用户、工作目录、时限及输出目的地预检；每次调用核对唯一 invocation、command、instance、成功终态、退出码、完整输出和执行命令内容，云调用使用有界短进程，结果新鲜度使用本机单调耗时和 UTC 双重判定。首次基线及后续两次服务器读取必须在同一身份、账本和 release 清单上，monthly 质量结束后再次核对。固定命令不接收插值参数，runner 在云接口认证并验证本次 invocation 后将本地随机量绑定到该次证据；没有使用云日志里的任意旧输出作为新证据。

生产启用必须先交付并认证安装只读入口及其模块，准备 `axial-monitor` 非交互身份及只允许调用 `/usr/local/sbin/axialmuse-monitor-snapshot` 且无参数的精确 sudo 规则。安装文件均来自通过 CI 的 canonical main 精确提交：`ops/monitor/installed_snapshot.py`、`server_evidence.py` 和 `public_health.py` 作为 root:root/0644 放入 `/usr/local/lib/axialmuse-release/ops/monitor/`，固定 shell 入口 `ops/monitor/axialmuse-monitor-snapshot` 安装为 root:root/0755 的 `/usr/local/sbin/axialmuse-monitor-snapshot`；须先核验目录/文件 owner、单链接、实际权限、已有目标和旧文件备份，再认证源与安装字节并用独立会话复核。与 verifier 闭合命名空间保持分离；安装不修改 nginx、部署命令或管理 SSH 策略。sudo 规则只能授权上述无参数入口，不授权 Python、shell 或任意路径；须测试无参数调用成功、附带参数及其他命令均被拒绝。

候选 sudoers 行为 `axial-monitor ALL=(root) NOPASSWD: /usr/local/sbin/axialmuse-monitor-snapshot ""`，其中空参数规范用于拒绝命令行参数；实际安装必须先通过 `visudo` 检查候选并核对该用户没有其他可扩大权限的规则。执行 TAT 前，还须在目标身份下用同一固定命令测试、校验服务器输出不含账本正文或凭证，并以非允许命令和额外参数做反例。来源认证、sudo 规则检查和独立身份测试不能由预期路径名代替。

腾讯云使用独立固定无参数 TAT 命令，命令内容精确为两行 `#!/bin/sh` 和 `exec /usr/bin/sudo -n /usr/local/sbin/axialmuse-monitor-snapshot`（均含 LF）；`Username=axial-monitor`、`WorkingDirectory=/`、`Timeout` 为 1 至 60 秒、`EnableParameter=false` 且不配置 COS 输出。专用 CAM 只允许对该精确命令和实例执行 `tat:InvokeCommand`，并授予 `tat:DescribeCommands` 与 `tat:DescribeInvocationTasks` 的必要只读范围；不得授予 `RunCommand`、创建/修改命令或部署权限。TAT 元数据预检与执行不是云端原子操作，云侧命令变更权限必须限制到可信管理员；执行后还复核实际命令内容，不能以检查前快照代替云侧权限管理。执行结果 base64 输出有云端长度上限，任何截断、超限、任务身份不符或未知终态均失败，不下载 COS fallback。[腾讯云任务结果格式](https://cloud.tencent.com/document/product/1340/52687) 与 [任务查询](https://cloud.tencent.com/document/product/1340/52680) 是该传输的外部接口依据。

GitHub `maintenance` environment 只允许 main；`MONITOR_POLICY_JSON` 使用变量，`MONITOR_TAT_COMMAND_ID`、`MONITOR_TAT_INSTANCE_ID`、`MONITOR_TAT_SECRET_ID`、`MONITOR_TAT_SECRET_KEY` 和 `MONITOR_EXPIRY_JSON` 使用 Secret，不得复用 production 部署凭证。标识虽非认证凭证，仍不得写入公开日志；缺失 Secret 时失败，不能回退到旧普通变量。`MONITOR_POLICY_JSON` 的精确字段为 `schema:1`、`csp`、`hsts`、`addressDigest`、`minimumCertificateDays:21`；地址摘要取经独立核验的既有生产基线。月度 Secret 的 schema 与上节私有到期记录一致，真实供应商数据及核验时间由所有者提供，不能用估计日期或计划续费替代；缺失返回失败。凭证通过 GitHub Secret 安全输入，不经聊天、仓库或日志。只读命令和 CAM 配置、Secret/变量写入、手动 dispatch、真实定时 run 与维护者实际接收通知需要分层验收；当前仓库实现或本机 fixture 不代表上述远端资源已启用。

2026-12-01 隐私根因与门禁：GitHub runner 在 shell 启动前输出步骤环境，普通变量引用的资源标识会进入日志；在该 shell 内注册遮盖已晚于环境输出。此前固定 workflow 字节摘要和部署 fixture 只能证明配置未漂移，无法判断被冻结的配置本身是否符合隐私要求。修复除将三个 workflow 的敏感标识接入 Secret 外，还须以独立安全契约约束 workflow 对变量上下文的使用及各标识的 Secret 接线，测试直接和间接回退反例，并保持原有完整字节与权限检查。Secret 遮盖不能保证识别变换后的值，程序自身仍不得输出原始或编码后的标识；真实 runner 上的遮盖效果须单独验证。[runner 输出顺序](https://github.com/actions/runner/blob/main/src/Runner.Worker/Handlers/ScriptHandler.cs)与 [GitHub Secret 遮盖边界](https://docs.github.com/en/actions/concepts/security/secrets)为外部行为依据。历史受影响日志处置与具体授权见[决策记录](../architecture/open-decisions.md#2026-12-01--88-actions-标识保护与证据处置授权)，新设计不使旧日志自动消失。

本机查看 Actions 原始日志也有独立边界：[GitHub CLI 2.45 日志查看实现](https://github.com/cli/cli/blob/v2.45.0/pkg/cmd/run/view/view.go)会在系统临时目录建立缓存，缓存的实际权限受调用进程 umask 影响；只收紧某次 `/tmp/gh-cli-cache` 的权限不能保证临时目录重建后的权限。查看 `gh run view` 的日志时，固定经 `python3 -B scripts/ops/gh_private_logs.py run view <运行号> --log` 或 `--log-failed` 启动；入口为每次调用建立仅当前用户可访问的独立临时目录，子进程使用 `umask 077`，正常或命令失败退出后清理本次目录。进程被强制终止时目录可能残留，但其权限仍限制访问。入口不替换 GitHub CLI，也不能限制绕过入口的直接调用；读取到的原始日志仍须在受控进程内筛选，不能把敏感内容输出到会话或仓库。已有历史缓存保留并单独按权限和授权处理。

沿部署输出边界继续复核，成功 `InvokeCommand` 的调用 ID 和请求 ID 原样进入 CLI JSON，API 失败的请求 ID 也会经错误上下文输出；这些云端生成值不在 GitHub 已知 Secret 中，仅迁移配置标识无法遮盖。传输验证层在检查成功响应及 API 错误后，只向公开调度回执或错误上下文提供调用与请求 ID 的 SHA-256，禁止输出原始值及云端消息；API 错误只输出受限已知类别和错误码摘要，错误上下文由固定字段投影，异常对象中的其他字段不得透传。成功调度仍只表示云端接受，不等于任务执行成功。请求 ID 摘要可用于与另有的私有云侧记录比对，但本流程不保存原始请求 ID，不能用摘要直接向云服务商提供原始 ID；未知或无效响应继续失败关闭。

通知沿用 GitHub Actions，预期接收者必须在账户设置中启用所需的 Actions 通知，并以一次可识别的受控失败及维护者实际接收记录核实；仅 job 失败不证明通知已送达。GitHub 官方说明[定时工作流通知归属会随 cron 修改或重新启用而变化](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)，公开仓库长期无活动时[计划工作流可能被自动停用](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)。因此该通道不提供分钟级可用性保证，须定期人工检查 workflow 活动状态；不以 GitHub 自身计划运行证明其在运行缺席时仍可告警。

### #41 每周 DNS 本地检查契约

本地入口为 `python3 -m ops.monitor.public_health --baseline <0600基线> --output <新回执> --internal-links --dns`。`--dns` 只用于单次检查，不能与 `--observe` 混用；复用已认证基线的 `addressDigest`，其余期望来自[生产清单](production-inventory.md)：固定根域/www、两台 DNSPod NS、无 AAAA/CNAME、DNSSEC 暂缓。主站无已登记 `live` 项目体验；以后启用项目须先扩展相应监测契约，不能自动把 planned 主机加入查询。

检查器通过 `/usr/bin/dig` 发起有界 TCP 查询，禁用用户 dig 配置、搜索后缀及自动重试，不调用 shell；显式保留 DNS 状态、问题区、应答区和授权区。非零退出、超时、非 NOERROR、截断、问题不匹配和不完整记录均失败。系统递归检查 A/AAAA/CNAME/NS；两台登记权威分别检查相同记录及 DNSKEY，空答必须有 AA 和所属区 SOA。通过系统查询发现 `.com` NS 后选择排序第一台查询父区委派和 DS，DS 空答必须是父区权威的 NOERROR/SOA。父区委派 NS、域内 NS 与登记值一致才通过；任何新 DS 或 DNSKEY 都失败并要求复核 DNSSEC 决策。DNSSEC 结果明确为 `deferred-unsigned`，不宣称密码学验证链通过。

仅在回执中保留查询角色、公开域名、记录类型、状态和稳定错误码，不记录 RR 原值、IP、解析器地址或原始 stderr。单次查询和整体命令均有超时，无旧应答回退；一次正常查询不能消除同轮其他来源的失败。该检查依赖系统解析和未签名 DNS 信任边界，不能证明未启用 DNSSEC 的防篡改能力，也不是完整 zone 枚举。底层选项依据 [ISC dig 手册](https://bind9.readthedocs.io/en/latest/manpages.html#dig-dns-lookup-utility)。

递归服务器可能返回没有 SOA 的 NOERROR/NODATA（[RFC 2308 第 2.2 节](https://www.rfc-editor.org/rfc/rfc2308.html#section-2.2)）；只要状态、问题区和 RR 计数完整，它本身不代表站点 DNS 故障。记录缺席的来源证明仍由同轮两台权威的 AA/SOA 及父区 AA/SOA 承担，不能用递归空答替代这些检查。传输失败或缺少 DNS 头部/问题区继续失败。

### #41 每周链接检查范围

2026-11-13 用户决定[排除外链检查](../architecture/open-decisions.md#2026-11-13--41-排除外链检查)。每周只检查已认证页面的站内目标、登记重定向和 HTML 锚点，不访问页面中的外站链接，不以外站 HTTP 状态或执行端访问外站的网络条件判定周任务。公开内容中的普通外链和备案链接继续保留；本站页面的备案文字及链接存在性检查仍属本站内容检查。

站内入口 `--internal-links` 的本地 URL 解析边界继续保留：相对 URL 按源页面解析，非 Web 协议跳过；HTTP 只允许默认端口或 80，HTTPS 只允许默认端口或 443，凭证、控制字符、反斜杠和非法 authority 均拒绝。解析后只验证本站路径与 fragment；合法外站 URL 跳过，不发送 DNS 或 HTTP 请求。页面出现 `<base>` 时失败，不能使用错误基址。

取消 `--external-links` CLI 和 `external_links` API 选项及专属检查器；旧调用必须显式失败，不提供兼容空操作。此前浏览器补测方案不再推进，不引入第三方浏览器请求或临时 Cookie 能力。历史失败回执保留，按新的明确范围重新运行并生成新回执。

### #41 月度本地报告契约

`node scripts/maintenance/monthly-report.mjs --expiry <0600私有到期记录> --output <新0600回执>` 使用冻结的既有结构化 frontmatter 解码器读取文章，项目日期来自唯一项目注册表；不另写 YAML/正则解析器。仅输出公开 published/archived 项目的 ID、源路径、更新时间及距今天数；草稿不会进入报告，日期非法或晚于当天则失败。年龄用于人工内容复核，没有新增“文章超过固定天数即故障”的内容政策。输入文件和目录的链接、非普通对象、超限、读取中或解析后的漂移均须拒绝，报告范围为当前源码 checkout，不能替代活动 release 身份核验。

私有到期记录为 schema 1，只有 `schema`、`verifiedAtUtc`（带 UTC 时区的 ISO 时间）、`domainExpiresOn` 与 `instanceExpiresOn`（`YYYY-MM-DD`）。记录必须由当前用户持有、单硬链且 mode 0600；不把供应商账户、支付信息、自动续费判断或实例标识写入报告。核验时间最多允许距今 35 天，未来时间拒绝；两项到期天数不超过 45 天即以 `MONTHLY_EXPIRY_APPROACHING` 失败，过期单列 `MONTHLY_EXPIRED`，保证正常月度间隔下有提前处理窗口。缺失或过期核验记录不能自动假设续费成功。所有者已确认在供应商后台核实确切到期日并私密配置；真实任务读取及周期复核尚须验收，自包含正常 fixture 不表示线上月度检查已经完成。

月度执行还必须在同一 checkout 运行既定 `quality`、内容历史、`typecheck`、`test` 和 production `build` 全量命令；报告通过不替代质量门禁通过。定时 workflow 的固定调度、精确身份、认证证据获取和通知演练在独立候选接线后验收，本地模块不创建活动任务或自动维护 Issue。

### #41 周期组合接口

`ops.monitor.periodic.run_period(period, baseline, read_evidence, ...)` 是本地组合 API，`period` 只允许 `daily`、`weekly`、`monthly`。daily 使用带前后服务器证据的公网检查；weekly 在同一入口启用站内链接和 DNS，不检查外链；monthly 在 daily 证据通过后执行固定源码与运行时校验、冻结安装、月度报告和全部质量命令。服务器 reader 是必填依赖，未接线时不提供跳过或使用旧基线单独宣告整体成功的 CLI。

证据读取统一由 `bound_probe.read_current_evidence` 生成本轮随机量并捕获调用前后时钟。服务器 UTC 与接收端允许最多 5 秒的未来偏差，超过即拒绝；已过去的证据仍最多允许 120 秒，不把时差额度加到旧证据年龄上。5 秒是针对现场亚秒级偏差的固定工程上限，不由服务器输入、网络结果或调用方参数扩大。随机量、发布身份、账本和完整快照验证继续必需，不能仅因时间落在区间内而通过。

读取耗时另由本机单调时钟约束在 0 至 120 秒内；超限返回 `MONITOR_EVIDENCE_TIMEOUT`，即使对端重新打上当前 UTC 也不能放行。接收时间以请求前的本机 UTC 加单调耗时计算，调用期间墙钟变化与单调耗时相差超过 5 秒时以 `MONITOR_CLOCK_DRIFT` 拒绝，避免时钟回拨隐藏超时或跳变制造成功。每日/每周的前后读取及月度质量结束后的第三次读取共用此入口。该判断在同步 reader 返回后执行，reader 的网络超时与取消仍须由认证传输实现；不宣称本函数能够中断阻塞 reader。正式代码不通过 sleep、改写服务器时间戳或重新请求来绕过时效失败。

每个周期先读取同一 checkout 的项目体验注册表；当前只有 planned 体验，不向其主机发请求。若注册表缺失/损坏、出现未知状态，或未来出现尚无监测实现的 live 体验，则在公网步骤前分别以 `PERIODIC_PROJECT_REGISTRY` / `PERIODIC_LIVE_EXPERIENCE_UNSUPPORTED` 失败，禁止默默跳过 live 目标。项目体验启用前须扩展健康路径、回主站入口、备案和 DNS 监测；当前候选不宣称已实现这项未来能力。

monthly 要求调用方提供绝对 Node 路径、当前仓库根、私有到期记录及新的报告路径；先验证精确 `.nvmrc`、Git HEAD 等于基线发布 SHA，且没有 tracked/untracked 工作区改动，再执行 E-010 `ci`。后续固定顺序为月度报告、E-010 `run-script quality`、既有内容历史、E-010 `run-script typecheck` / `test` / `build`。任何命令非零、信号、启动失败或超时都停止后续步骤；每步最多 45 分钟，调用者/未来 workflow 还须设置整体超时。子进程不经过 shell，清空环境后只透传运行时所需的 PATH/HOME/locale/临时目录及公开 GitHub 上下文字段；原始输出不写入共享回执，结果只保留固定步骤名、退出码和稳定错误码。环境不带服务器凭证、Cookie、proxy 凭证或其他任意外部变量。

每个命令使用独立进程组；超时或 Python 中断时终止整个进程组，关闭管道并回收直接子进程后才返回或传播中断，避免 npm、测试或构建后代在任务结束后继续写入。主线程调用时临时接管默认 SIGTERM，清理后以 143 退出并恢复原处理器；已有自定义处理器或工作线程调用的信号策略仍由调用方负责。月度报告返回 1 时仍须读取新生成的私有报告，校验检查集合、计数、状态及退出码一致后，将具体失败项（如 `expiry:domain` / `MONTHLY_EXPIRY_APPROACHING`）合并到组合回执；整体保持失败并停止后续质量命令。缺失、损坏或状态不一致的报告不能通过，也不能用通用命令错误替代有效报告中的检查证据。

监测的月度命令和 dig 共用 `bounded_process.run_process`：非阻塞同时读取 stdout/stderr，按两者合计容量累计；最多保留上限字节，只读取一个额外字节识别超限，立即清理整个进程组并失败，不能截断后记成功。月度上限为 8 MiB（`PERIODIC_OUTPUT_LIMIT`），dig 为 64 KiB（`DNS_RESPONSE_SIZE`）。超时覆盖启动后的管道读写、等待 EOF 和进程退出，使用同一绝对单调截止时间，持续输出不能续期；标准输入也以非阻塞方式发送，未提供输入时关闭，禁止维护命令等待交互。异常路径关闭管道并回收直接子进程，不再调用无容量限制的 `communicate()` 读取剩余数据。该边界约束进程组内的后代；主动脱离进程组的恶意进程隔离需要独立的系统容器/cgroup 策略，本地 runner 不宣称具备该能力。

组合回执继续保留所有已运行检查的失败和精确基线身份，任何缺失的必需步骤都不能转换成 pass。该 API 的自包含 runner fixture 只证明调度/失败传播；不表示真实 npm 安装、远端 CI、计划任务、生产服务器接入或默认通知已经发生。

月度所有质量步骤结束后重新核验 Git HEAD 与工作区，并用第三个新随机量读取服务器快照；其身份、账本与完整快照摘要必须仍等于本轮公网核验的快照，防止长时间质量检查期间发布变化却仍记旧基线通过。月度回执使用 `productionMutationsPerformed=false` 明确生产只读边界；本地冻结安装和构建会写入正常的依赖/构建目录，不以通用“无修改”字段掩盖这些本地写入。

月度报告的十项无依赖 fixture 进入既有 `quality`；冻结 frontmatter 的真实 CLI 集成另以 `node --test tests/build/monthly-report-integration.test.mjs` 验收，不加入无 `node_modules` 也必须运行的质量入口。该集成使用明确标记的私有到期 fixture，不证明供应商真实到期日期或线上到期配置。

## #88 本地维护候选

### 2026-11-15 根因修复约束

本轮按用户要求修复并定向复审，不据历史全绿推断新边界成立。依次验收四个单元：

1. 持久化发布：初始化中断后原入口可继续；完整运行请求发布前不得启动工作，准备残留不得成为无法确认的运行。故障注入覆盖持久化步骤，保留旧审计。
2. 模块代际：固定入口先经仅依赖标准库的启动器取得生命周期锁，再从单一不可变根加载；维护子进程沿用同一根。首次迁移须排空旧入口进程，禁止在活动目录逐文件替换。用真实进程屏障验证加载与升级交错。
3. 日志删除排他：先把候选移至同文件系统私有隔离区，再取得内核文件租约，最终元数据检查至 unlink 均在租约内；已有读写 fd 或映射时停止。系统目录仅接受已核实 syslog 组的组写权限；未知隔离对象保留报错。轮转器禁用份数回收、maxage 删除和压缩，防止绕过统一删除保护。测试覆盖旧 fd、新 open、组写目录及隔离恢复。
4. 退役恢复：原事实不改写；身份或引用变化后可重新授权清理，绑定原事实摘要及当前证据。物理树先进入私有隔离命名空间，再核验引用并取得文件租约，阻止普通服务按原路径打开。特权管理进程须遵守生命周期锁；不把任意特权绕过纳入保证，不把一次进程快照当作未来 open 的排他机制。

每个单元均须有使原实现失败的反例，再串联组合链、完整回归及当前候选复审。日志正文、访问日志开关、历史账本、费用及外部服务范围不变。

#### 维护进程与轮转恢复补充

2026-11-15 用户要求继续修复审查发现的两个缺口，沿用本地工程委托；本轮不含 Git 发布或生产安装。此前 420 项通过未覆盖父进程强杀和隔离请求跨轮转恢复，不能作为这两个性质的验收。

- 进程不变量：经固定入口启动的维护工作进程及其有界命令仍能修改状态时，生命周期锁和本地维护锁必须持续占用。启动器公开已持有的锁描述符，维护入口用 `pass_fds` 连续继承同一内核锁；工作进程重新登记继承集合，将它继续传给有界命令。父进程或中间工作进程的 SIGKILL 不得释放后代仍持有的锁，最后执行者退出后自动释放。未经过启动器的原兼容入口也登记其实际取得的锁。未知描述符或启动器缺少继承契约时失败，禁止默默降级。不依赖父进程的 finally 或可捕获信号处理。
- 日志不变量：任何仍绑定源路径的持久隔离请求，必须在下一次轮转前移至私有隔离位置。先持 logrotate 状态锁、核验完整计划并恢复全部待隔离文件，再释放锁调用原轮转器，最后重新取得状态锁生成并执行新清理计划；刚追加而尚未到期的待处理文件也必须隔离但不得提前删除。如果中断期间系统定时器已先改名，只在同组的已知归档命名空间按原 dev/inode 定位唯一对象，仍核验类型、属主、权限、单链接及当前时间；不得仅凭旧序号删除新文件。缺失、非唯一匹配或身份异常继续报错，不开始轮转。取得状态锁后核对路径与锁 inode 相同，避免等待期间文件被替换后错误持有旧锁。

独立验收分别使用真实启动器 → 本地维护状态 → `run_job` → 有界子命令的链路，先强杀父进程，再强杀工作进程，验证仍在写入的后代持续阻挡生命周期/维护锁，退出后可重新取得；以及发布 request 后中断 → 实际 logrotate → 完整 `logs_job` 再运行，验证原归档身份得到恢复且新归档不被误删。补充正常完成、超时/输出超限、未到期追加、锁冲突及状态漂移反例。

本轮最终候选的本地验收：`AXIALMUSE_NGINX_ACCEPTANCE=1 /usr/bin/python3 -m unittest discover -s tests/ops` 共 431 项通过，无跳过，包含现有固定容器的 Nginx/TLS 实测；完整隔离 quality、修改文件 Ruff 和差异检查通过。六组临时副本分别恢复原锁生命周期、撤销 worker 继续传锁、本地维护锁登记、轮转前恢复、未到期请求恢复或轮转后原文件身份定位，均由对应行为失败检出。证据：`/tmp/issue88-lifecycle-recovery-final-ops.log`、`/tmp/issue88-lifecycle-recovery-final-quality.log`、`/tmp/issue88-lifecycle-mutations.json`；调用链与边界复核见 `/tmp/issue88-lifecycle-recovery-review.md`。旧实现强杀后锁可重取、旧轮转顺序身份失配均已定向复现。本轮未提交、推送或生产安装；这些结果仅覆盖上述维护链和恢复状态，不替代生产验收或对任意进程的隔离保证。

状态：本地实现与隔离验收，尚未安装。依据[本地工程委托](../architecture/open-decisions.md#2026-11-14--88-本地工程判断委托)，以下持久化及命令契约只在测试目录内实施；生产写入、Git 发布和真实通知另行验收。

### release 退役与可用性

历史 `successful_releases()` 保持只读审计含义。新增可用集合为历史成功减去显式退役记录；发布、回滚、安装和活动版本检查共享该边界。没有退役记录的缺失、损坏或权限异常继续失败，不捕获后冒充合法退役。原有未初始化退役状态的部署可读；首次启用退役状态必须是显式操作，普通部署或读取不自动建立/重建目录。

退役状态位于部署状态目录内：`retirement-schema` 为 0600 的版本标记，`retirements/` 为 0700 目录，每个 `<sha>.json` 为 0600 不可覆盖记录，绑定完整计划、原安装收据摘要、当时已验证账本及历史链。历史事务、安装收据和 URL 账本不删除、不改写。标记与目录只存在一半、未知成员、符号/硬链接、记录损坏或账本断链均失败。准备文件不改变可用集合，原子发布记录后目标立即不可部署；物理删除之后才报告清理成功。中断后原计划仅在上下文不变时续跑，剩余目录仅允许原清单的子集。身份或引用变化后原计划仍拒绝；`--plan` 可为已退役但仍有剩余文件的 SHA 生成 schema 2 清理计划，额外绑定 `retirementSha256`，重新冻结当前证据和期限。执行时将新授权不可覆盖写入 `retirement-cleanups/<ID>.json`，原退役事实不变；授权 ID 在两类记录之间也不可重用。首次提交事实或清理授权均受有效期约束，同一已提交授权的恢复仍重验全部上下文。

初始化另追加一个固定 ID 的协议迁移审计记录（`status=retirement-protocol-v1`，不伪造成功发布）；先写 pending，目录/标记完整持久化后才解除。原部署状态读取器不认识该状态，按既有终态白名单拒绝；新 `locked(retirement_aware=True)` 是已升级消费者的显式能力声明，保留旧调用方式则拒绝已启用的协议。这样旧组件及混装的旧调用路径不会在退役提交与删除之间重用目录。目录、版本标记和迁移记录互相校验，缺失不能恢复为旧安装兼容路径。新的迁移记录只追加，原成功审计集合不变。

计划绑定单一完整 SHA、授权 ID、当前发布身份、账本与历史摘要/代数、原收据摘要、目标目录设备/inode、引用探针摘要及最长一小时的有效期。执行先重验计划与引用，再提交退役事实，将物理树原子移动到同文件系统的 `<site>/.retired/<sha>`；其父目录 0700，普通服务无法再次从原路径或隔离路径打开。再核验引用（包括隔离路径）和剩余清单，并持全部剩余文件的 Linux 写租约删除；已有 fd/mmap 或新的 open 请求均阻断。current、有引用的版本及账本兼容版本拒绝；不自动缩减到五个版本。特权管理进程必须遵守生命周期锁，不以快照声称约束任意 root 绕过。未知路径、字节、权限或身份异常停止，不能递归强删覆盖。

描述符预算在首次提交退役事实或新清理授权前准备：按剩余文件、目录及当前最高描述符计算额度，并预留状态读写的余量；仅在现有 hard limit 内临时提高 `RLIMIT_NOFILE` soft limit，结束或失败均恢复。额度不足或调整失败报 `DEPLOY_RETIREMENT_FD_BUDGET`，不追加本次事实或授权、不隔离目录；已有事实保持不变。不能通过分批解除写租约降低原有排他保护。验收使用超过 1,100 个文件的真实 release，在 soft limit 1024 下完成清理，并验证 hard limit 不足时首次退役和重新授权均在持久化前拒绝。

独立验收必须覆盖：原缺陷的真实事务对照、退役后兼容发布及有效 forward-only、已退役目标拒绝、未授权缺失拒绝、current/引用/兼容版本保护、锁竞争、过期和漂移、记录发布与删除之间中断及部分删除重试。此单元不改 main 新鲜度或现有一次性 forward-only 授权。

引用探针以同一生命周期锁内的 `nginx -T`、配置原件摘要、Nginx master/worker 的 PID 与启动 tick、站点目录符号链接及 `/proc` 文件引用为依据。未退出的旧 worker 即使没有打开文件，也不能凭 fd 缺席判为无引用；磁盘使用实时时钟、进程使用 boot tick，也不能靠两种时间的估算证明代际。启用退役后，认证激活在 reload 前捕获配置，等待旧 worker 全部退出并完成 smoke，再核对配置未变，持久化 `nginx-generation.json`，绑定 boot ID、master/worker 身份、current inode 及安装身份。清理时必须与现场完全匹配，worker 重生、手动 reload、重启、配置漂移或缺少代际证据均停止，等待新的认证激活，不能靠等待几秒自动消除。

首次启用后须经过一次独立授权的正常认证激活才能建立代际证据；初始化本身不 reload、不写伪造证据。其他 Nginx 实例、不可解析的动态 root/alias、读取权限不足及前后配置/进程漂移均拒绝。探针不输出配置正文、进程参数或日志；实际服务器启用前须以现场 Nginx 布局独立验收，不能用本地进程夹具宣称生产可清理。

配置引用与动态 root/alias 扫描先排除 Nginx 注释：仅在参数边界识别未转义的 `#`，引号及参数内部的 `#` 保留，注释内的引号或反斜线不能延长注释到下一行。原始 `nginx -T` 输出和配置原件仍完整参与摘要、代际绑定及前后漂移检查，注释改动也不能跳过证据重验。

现场预检发现引用探针遍历自身 `/proc/<pid>/fd` 时，先关闭了枚举目录句柄，随后读取该句柄的符号链接会错误报告进程漂移。枚举期间必须保持目录句柄打开并逐项读取，使自身句柄在被检查时仍有效；其他进程实际关闭描述符、进程身份或引用漂移仍须失败关闭。以真实 `/proc/self/fd` 与受控外部描述符消失分别验证，不能忽略所有缺失路径。

固定入口候选为 `axialmuse-release-retire`（经启动器调用 `release_commands.main`）：`--initialize` 显式启用或恢复已知中断的迁移；只放行该固定协议事务，其他未决事务照常阻断。pending、result 及 marker 均先完整原子发布，已完成协议丢失 marker 不当作初次中断重建。`--plan <完整SHA> --authorization-id <32位十六进制ID>` 保存 0600 不可覆盖计划；`--execute` 只消费固定 `retirement-plans/<ID>.json`。先保留所有 release 认证安装全部消费者与新依赖，验证兼容，再初始化和 dry plan；不能先安装删除入口或先删目录。

命令入口回归使用真实临时 release、账本和计划文件，覆盖初始化至执行的最短组合链；断言 dry plan 不删除目标、不改审计，持久化计划不可覆盖，SHA 与授权 ID 必须匹配。重复初始化、损坏/缺失计划、权限或链接异常均须拒绝且保留目标与审计。PR 监测测试 job 同时执行退役入口、固定发布命令、制品下载器及 Nginx 验收测试模块；真实 Docker 场景仍须显式 opt-in，默认跳过不等于已完成验收。

组件恢复与站点 release 回滚分开审查：协议启用后不允许恢复不认识新状态的旧部署/监测模块；它们将失败关闭。任何回退组件必须仍支持已持久化格式，不能删迁移记录或退役事实来强行恢复服务。公网代际证据只在本机及完整 HTTP/TLS smoke 都成功后发布，续期失败也不得覆盖此前证据。

### 日志保留候选

2026-11-18 按用户单次迁移授权完成现场处理：已认证运行时 `83cf2c55dd875221535478e8e18760f761cbca738a3165dadb1dc4b5402cd69b` 持生命周期和轮转锁核验计划与配置，保留旧配置后安装候选，并重启 journald 加载配置；随后强制轮转、按文件租约清理过期归档并执行 journal rotate/vacuum。前检为 17 份到期 Nginx 归档及两个空活动日志；独立后验有 19 个已 sealed 且数据已删除的记录、零待恢复项及零到期归档，包含轮转后原空活动文件。journal 占用下降，服务 active、启动时间与本次加载一致；实际认证配置和有效 journald 配置检查通过，Nginx 配置测试通过。仅核验文件元数据和服务状态，未读取或上传正文。root-only 执行回执及旧配置位于 `/var/lib/axialmuse/log-migration-20261117T184515Z/`，隔离状态保留于 `/var/lib/axialmuse/log-retention/`；current 未变且部署状态 idle。

本次没有启用每日维护定时或初始化备份，因此上述结果只证明一次处理，不证明持续保留或通知能力。轮转配置为 `rotate -1`，没有每日受控清理时归档可能继续积累；应按单独授权完成调度，不得将文件份数视为保留天数。journal 文件粒度及当时观察不证明每个事件均精确在目标期限删除。

公网 access 继续关闭；公网 error 保持 `/dev/null crit`，本次不新增访客日志。表内 error 的七天是已落盘全局技术错误及历史归档的上限目标，不表示公网当前会留存错误正文。复用现有 logrotate 的 daily/ifempty，维持创建身份与 0640；系统日志显式 `su root syslog`，兼容已核实的 root:syslog 0775 父目录。两组均 `rotate -1/nocompress`，不设置 maxage，避免其份数回收、年龄回收及压缩绕过统一删除保护。每天先持同一 logrotate 状态文件锁核验现场并恢复全部待隔离请求，释放后执行强制轮转，再重新持锁独立清扫已知归档：Nginx 四天、系统二十七天。维护失败由资源阈值及持久失败回执暴露，不能自行改成不受保护的回收兜底。journal 候选 MaxRetentionSec=27day、MaxFileSec=1day，配套每日 rotate/vacuum；不输出正文。

保留余量用于活动文件跨度及下一次清扫；正常每日间隔不超过 26 小时，超过即维护失败。mtime 仅用于归档清扫，不冒充事件时间；首次迁移须审查旧归档和活动文件的基线，未知命名、未来时间、权限/类型异常先失败。计划绑定 dev/inode/size/mtime/ctime；候选先按不可覆盖请求移动到同设备的 `/var/lib/axialmuse/log-retention/<ID>/data`，其祖先与目录均受 root 保护。取得写租约后再次核对身份、大小及 mtime，再持久 sealed 并 unlink；rename 自身改变 ctime，不将该变化当作字节改变。打开的旧 fd、映射或新 open 触发 `MAINTENANCE_LOG_OPEN`，保留数据；如果旧 fd 继续追加，后续计划重新按新 mtime 判断期限。半写请求只在准备命名空间中，无移动语义；缺失未知数据、异设备或隔离记录不符均停止。已 sealed 后的删除中断可定位续跑。隔离仅处理文件元数据，不读正文。

### 资源告警候选

真实异常的发现、通知、接手、处置、复查与人工关闭见[磁盘与 inode 真实告警闭环](resource-alerts.md)；[受控演练附件](resource-alert-drill.md)验证实际传输、通知及恢复。新增事件证据契约、演练入口及人工记录校验模型已实现本地候选，尚未进行本轮 Git 发布、生产安装或启用；以下保留原阈值与历史实现阶段记录。

仅检查根文件系统。以非保留可用空间为准：使用率达到 80%、可用空间不超过 2 GiB 或 inode 使用率达到 80% 为 warning；达到 90%、不超过 1 GiB 或 inode 达到 90% 为 critical。两级均返回非零；所有维度重新低于 warning 且可用空间大于 2 GiB 才恢复当次正常，不使用自动删除缓解阈值。读取失败、无效/负容量和空分母为失败；回执只输出检查名、级别与稳定码，不传精确容量。每日例行状态由既有 #41 认证只读链路检查，通知责任沿用仓库所有者的 GitHub 默认失败通知，实际送达需独立验收。

2026-11-18 用户选择独立接入 #41：本地候选在每次认证只读快照内检查资源，多个维度同时失败时优先报告 critical。已知资源故障使用严格的 `{schema, resourceFailure}` 封套穿过现有成功 TAT 传输；此时服务端进程退出 0 只表示诊断封套已发送，runner 严格校验白名单并使检查和 workflow 非零，不能把传输成功当作资源健康。错误封套、未知码、身份或传输异常失败关闭；不发送精确容量，也不触发维护写任务。候选尚未晋级或安装，生产的一次只读资源检查为三项 OK，不能作为持续告警证据。真实定时及本项受控失败的维护者送达仍须独立验收。

本地验证：Python 3.12 的资源、认证快照、TAT 及 runner 定向测试覆盖阈值、恢复、读取异常、伪造封套和失败码传递；启用真实 Nginx 夹具的完整运维回归 444 项通过、无跳过，日志为 `/tmp/issue88-resource-ops.log`。Ruff、Markdown、契约词、Secret 和差异检查通过。上述结果不代表远端 CI、生产安装或通知送达。

### 账本备份候选

2026-11-25 用户确认每周一次，见[频率决定](../architecture/open-decisions.md#2026-11-25--88-每周独立账本备份)。在部署锁内读取同一份通过摘要链验证的账本、全部历史及 genesis 标记，生成独立目录的 0700/0600 自包含快照与摘要；位置 `/var/backups/axialmuse-ledger`，必须显式初始化，不能位于部署状态目录内。先写私有临时目录，验证完整链与 SHA-256，再原子发布，不覆盖已有快照。写入中断保留临时现场，不计为可用备份；源漂移、锁冲突、权限变化、断链和未来时间均失败。

独立周任务 `axialmuse-ledger-backup` 先检查真实资源，再创建及校验备份，保留独立 `ledger-backup-maintenance` 回执；每周一 UTC 22:17（北京时间周二 06:17）运行，持久补跑，最长五分钟、CPUQuota=25%、MemoryMax=192M、Nice=10、IOWeight=10，不自动重试。首次安装只初始化该状态与备份根，手动成功及新鲜快照校验后才能显式启用；不调用每日维护的组合初始化入口。每周新运行均须创建新副本，允许至少两份副本随前两次成功逐步形成，不把同一轮复制两份记为两个独立恢复时点。

周回执采用独立 schema，八天内成功才新鲜；回执绑定本次副本的名称与 SHA-256，健康检查须重新校验该副本，且创建时间落在最近成功运行的起止时间内。上周或同秒的其他副本不能代替丢失的本次副本。所有未确认失败、中断及启动失败始终阻断健康，后续成功不会覆盖。认证只读快照和演练控制入口必须检查周回执和备份根，即使两者同时丢失也失败关闭；新运行时切换前须先建立两个完整目录。随原 GitHub 每日监测传播失败并使用既有维护者邮件通知。每日本地维护原 backup 槽只读核验该周状态，不再写备份；日志与资源检查继续沿用每日周期。通知仍须实际送达验收。超过限额明确失败，不自动扩容、重试或修改门限。

保留 35 天且至少两个已经验证的完整快照；只有本轮新备份重新读取验证成功后才允许回收旧备份，任何未知对象或损坏先失败。恢复验证只复制到全新隔离目录并调用相同账本验证器，禁止替换生产账本。独立路径可防误操作，仍在同一系统盘，不能代替云快照或异机灾备；本候选不假设云快照已存在，不新增云服务、凭证或费用。

清理在备份锁内先将已验证、满足保留条件的旧副本原子改名为 `.deleting-<原快照名>`，同步备份根目录后才逐文件删除；完成后再次同步根目录。待删除目录不计入完整快照，与保留现场的 `.pending-*` 写入临时目录分离。下一次清理重新验证本轮新副本及至少两个完整快照后，继续删除剩余已知文件及空目录；目录和文件仍须通过属主、权限、单链接及内容校验，允许已知文件缺失，拒绝未知成员或损坏。待删除状态也须先持久化后才能恢复删除，不能只凭前次改名调用成功推断已落盘。正式快照的完整性检查维持严格，缺失或损坏不会被自动转为待删除状态。

### 本地调度与失败传递候选

systemd 每日 UTC 22:37（在既有 GitHub daily 之前）运行 root 固定无参数入口，Persistent=true，最长七分钟、KillMode=control-group、不自动重试。启动器先取得生命周期锁并固定模块根，再持本地维护锁，按 resources → backup（只读核验周备份）→ logs 各自限两分钟执行；子进程使用父进程同一物理版本根，并继承生命周期/本地维护锁，将继承集合继续传给有界命令。锁直到最后执行者退出才释放，不依赖父进程存活。资源失败时后续写任务 blocked，本轮非零。周备份另持备份锁及部署锁，日志恢复和清理另持 logrotate 状态文件锁。服务写入白名单包含预先初始化的私有日志隔离目录。退役仍是单独审查精确计划的人工入口，不自动运行。

2026-11-30 修复候选：保留原日志和私有隔离路径、持久请求、同文件系统原子移动与文件租约。systemd 对 `/var` 使用一个可写挂载，使日志源与隔离目录处在同一挂载；同时强制加载专用 AppArmor 配置，限制文件写入、删除、改名和元数据变更只发生在原有日志、维护状态、隔离、logrotate 状态、临时目录及 `/run` 范围。服务不能使用未加载配置的宽松回退；配置缺失时服务启动失败，启动后必须在任何维护任务前核验自身配置名和 enforce 模式，否则持久记录 `MAINTENANCE_SECURITY_PROFILE` 并阻断任务。原监测仍以失败或过期状态报告。运行时的文件身份、锁和删除保护不变。验证必须在实际 systemd 和强制模式 AppArmor 下使用隔离文件，复现原配置跨挂载失败，证明新配置成功恢复待隔离请求、轮转及清理，并拒绝允许范围外的创建、写入、权限变更、跨界重命名及路径别名；还须确认已有状态布局可读。安装须先认证并加载配置，再受控切换 service 与运行时，保留旧配置和失败证据；生产维护可能轮转日志并清理到期归档，需核验实际前态和执行后回执。本候选不改变访问日志、日志保留期限、备份策略或外部服务。

2026-11-30 首次生产启动暴露策略缺口：启动器对只读 `/usr/local/lib` 及其生命周期锁取得独占 `flock` 时被 AppArmor 拒绝，业务维护尚未开始，留下启动失败事实。修正候选显式允许该目录、生命周期锁和部署锁的锁操作，同时把部署状态目录重新挂为只读；`/usr/local/lib` 原由 `ProtectSystem=strict` 保持只读。锁所需的 AppArmor 权限不能被解释为对只读挂载的写入授权。验收须在真实 systemd/AppArmor 夹具中执行实际启动器生命周期锁、完整运行时验证和部署锁，并证明这些位置仍不能写入；历史失败继续保留，不能因新候选存在而确认。

2026-11-30 第二次现场运行虽返回三个 OK，但内核审计记录两条对 logrotate 配置文件共享锁的拒绝。生产 logrotate 3.21.0 在取得配置读取锁失败后仍继续并可能以零退出，当前维护命令只看退出码，不能把该回执当作完整无误。隔离对照应使用映射到实际配置路径的合成配置，分别证明原策略返回零但输出锁错误、加入两个配置文件的锁权限后锁错误消失，且配置文件仍只读；状态文件锁及归档租约不放宽。候选还将 logrotate 在 C 环境下标准错误中以 `error:` 开头的诊断转成稳定失败码 `MAINTENANCE_LOGROTATE_DIAGNOSTIC`，不记录原始内容或路径；该规则不声称识别没有此前缀的所有警告。历史失败和本次成功回执继续保留，实际后续确认须重新审查及验收。

状态目录候选 `/var/lib/axialmuse/maintenance`，0700；本轮本地布局升级为 v2，包含 schema/lock/runs/launch-failures。初始化先在固定私有准备目录构造完整树，再 NOREPLACE 发布；备份根复用相同协议。显式初始化可恢复已知准备残留，不覆盖正式树或容忍未知成员。先手动成功执行，再显式启用。启用先完整发布 activation.json 授权，再发布 enabled 与活动 schema；中断可由 `--enable` 续跑，标记丢失仍拒绝。续跑只完成既有授权，不清除其后发生的失败或宣称健康。

已启用之后，#41 原只读证据入口额外校验维护结果，保持网络 envelope 不变：超过 25 小时无成功、权限/结构异常、未完成运行或未确认失败均非零。普通运行在 `.preparing-<ID>` 中完整写请求，原子发布为 `<ID>` 后才启动任务；准备阶段从不工作，半写准备对象可审查且不冒充已执行运行。结果与确认也完整原子发布；失败或已发布请求缺结果不会被后来成功覆盖。人工确认绑定原请求/结果摘要且要求新鲜成功及严格更高代数。

2026-11-30 诊断补充：日志隔离使用的 `renameat2` 失败时，本地维护候选将内核错误号编码为 `DEPLOY_RENAME_ERRNO_<数字>`，写入原有任务失败回执，service 通过既有结果输出将同一代码写入 journal；不记录路径、日志正文或原始异常文本。其他调用方仍看到原有 `DEPLOY_RENAME`，目标已存在仍为 `DEPLOY_RELEASE_EXISTS`；原有失败锁存与监测门禁不变。旧回执不含错误号，不能事后补写或假定其值。启动阶段若尚不能发布运行回执，只能按原启动失败路径和 journal 判读，不声称错误号一定持久化。本补充尚未生产安装，也不修复隔离挂载问题。

启动器在业务 import 前遇锁冲突或完整性错误，也不能因没加载业务代码而丢掉失败：仅维护写入口在 `launch-failures/<ID>-<秒时间>-<稳定码>/` 追加完整失败事实；目录名本身已是完整记录，无半写 JSON。只读监测入口不写此状态。下次成功不清除启动失败，`--ack <ID>` 要求成功运行开始时间严格晚于失败（同秒旧成功不能确认），追加绑定失败摘要及成功 ID 的 ack。准备/确认未知成员和目录丢失均拒绝，不能退回可选检查。未建立本地维护状态的旧生产安装仍可读，不隐式初始化。

管理候选入口 `axialmuse-maintenance-state` 仅 root 使用：`--initialize` 要求周备份健康，再建立每日本地维护状态及日志隔离目录；`--enable` 只在新鲜成功且无未处理失败/中断时启用每日监测门禁；`--ack <runID>` 绑定原证据明确确认历史失败。独立的 `axialmuse-ledger-backup-state` 使用相同三个操作，只管理周备份布局、启用及确认，不初始化每日日志维护。系统调度入口 `axialmuse-local-maintenance` 与 `axialmuse-ledger-backup` 均无参数。PR 的现有监测回归 job 包含各单元及组合测试，周备份反例加入既有测试模块，不改变已有 GitHub cron、权限或通知接线。

schema 标记区分尚未启用与已启用；启用标记丢失、只完成一半的启用或维护锁丢失均失败，不能退回旧安装的可选路径。安装审查还须核实 journald 实际加载新配置及历史日志基线，不能从 drop-in 文件存在推断进程已重读；例行入口只 rotate/vacuum，不替安装阶段执行服务重启。

### 2026-11-29 / #88 最短组合链设计与验收分解

本节整理既有[本地工程判断委托](../architecture/open-decisions.md#2026-11-14--88-本地工程判断委托)内的候选，不改变已确认的频率、保留、备份或通知策略。目标是让本地维护的失败能沿现有只读监测链被发现，且后续成功不能抹去未处理故障；具体现场安装、真实失败演练和 Git 交付仍需分别授权。此前完成的一次日志处理和周备份首次手动运行不作为持续调度验收。

| 环节 | 输入与行为 | 必须保留的结果 |
|---|---|---|
| 每日入口 | systemd 定时启动固定无参数入口，正常计划 UTC 22:37，持久补跑并有随机延迟；本地状态及入口先按安装流程准备 | service 非零或超时不得成为成功；未进入入口的系统级启动失败不能假定已产生业务回执 |
| 资源门禁 | 取得所需锁后检查根文件系统的空间和 inode | 非 OK 时记录失败，后续备份核验和日志任务为 blocked，不执行日志写入 |
| 备份核验 | 只读验证独立周任务的回执、与本轮绑定的备份及新鲜度，不创建或回收快照 | 失败计入本轮失败；资源正常时日志单元仍独立执行，日志成功不能覆盖备份失败 |
| 日志维护 | 验证配置和元数据，在锁保护下恢复隔离状态、轮转及清理到期归档，再处理 journal；不读取正文 | 任一异常记录失败；不自动重启服务、reload 配置或放宽删除保护 |
| 监测与通知 | 启用后由 #41 的认证只读快照检查本地维护及周备份状态，再由既有 GitHub daily workflow 传播结果 | 未确认的失败、未完成请求和已记录的启动失败不能被后续成功覆盖；超期按最新成功的时效判断；workflow 失败与维护者收到通知分别取证 |

状态以 root 保护的请求、结果和启动失败记录为准。请求在工作开始前持久发布，结果绑定请求摘要；健康检查要求最近一次成功不超过 25 小时，且不存在未确认的失败、未完成请求或已记录的启动失败。对于这些持久故障，修复后须先产生满足既有时序和代数要求的新成功，再由维护者显式确认对应历史记录；不得自动清除。

成功记录过期只产生当前时效门禁 `MAINTENANCE_STALE`，不会另建或锁存可确认的故障记录；只要出现新的成功且没有其他未确认故障，下一次健康检查即恢复。手动成功因此可能使过期告警消失，即使 timer 尚未恢复；须独立核对 timer 实际状态与自然触发，不能仅凭新鲜成功回执认定调度已恢复。入口启动之前的 systemd 加载或执行失败可能没有业务回执，应通过 systemd 状态与成功记录过期共同发现，不能声称所有启动失败都能立即产生记录。周备份的八天时效同样是当前门禁，已记录的周任务失败仍按确认流程保留。

2026-12-01 失败关联记录本地候选：现有 TAT 传输在云任务进入失败终态时直接抛出 `MONITOR_TAT_TERMINAL`，未把已校验的调用与任务身份交给回执；两次真实失败均因此只能按时间窗关联，不能追补不存在的历史身份。为后续可复核失败，在已匹配本轮调用、固定命令、实例、实际命令内容及新鲜创建时间，且任务 ID 格式有效时，失败回执新增 `terminalTaskEvidence`：每项只包含读取阶段、调用 ID 的 SHA-256、任务 ID 的 SHA-256、封闭终态、UTC 创建时间和可用时云侧返回的有界 32 位整数退出码（允许负数）。原始云资源身份、凭证、云响应和命令输出均不写入日志或共享回执；维护者可在受限环境将任务 ID 摘要与服务器日志或[腾讯云任务查询](https://cloud.tencent.com/document/api/1340/52680)结果核对。

只有已认证且形状完整的终态才能形成上述证据；未知状态、缺失或不匹配身份、篡改命令、异常时间和非法退出码仍失败，不能生成伪造关联。调用前失败或云任务身份不可用时不填造任务证据。bootstrap、before、after 和 monthly-final 各阶段均保留实际失败，后续成功或上层异常不得覆盖；公开失败检查绑定对应证据摘要，恢复验收不得接受非空失败证据。旧回执缺少此字段按历史格式理解，不将新字段追写到旧事件。本节是本地候选，Git 交付、生产启用和新一轮实际通知仍须各自证据。

周任务继续使用独立 timer、锁和回执；它按既有策略创建备份，本地每日任务只读核验。周任务计划日的两个计划时间相隔约 20 分钟，但重启后的持久补跑、延迟或长任务仍可能重叠，必须验证锁竞争和失败可见性，不能把日历间隔当作互斥证明。GitHub daily 的计划时间是 UTC 00:17，早晚顺序仅是计划安排，不能保证 Actions 准时运行或通知准时送达。

按以下独立不变量组织验证；历史测试和 2026-11-26 本地结果只作为起点，当前候选须重新核对覆盖与结果：

1. **执行互斥与边界**：在隔离环境复核每日任务重叠、与周任务及部署的锁竞争、子进程超时和中断，确认工作仍可写时锁不提前释放，未获锁的运行失败可见；同时检查 service 的总超时、写入白名单和权限漂移。正常、竞争与中断分别留证，不能仅凭模板通过 `systemd-analyze verify` 证明真实调度行为。
2. **单元失败传播**：分别验证资源失败阻断写入、备份失败但日志继续且整体失败、日志失败，以及损坏或缺失状态、启动失败和过期；核对稳定错误码、持久故障不可被后续成功覆盖及满足条件后的人工确认，并单独核对过期门禁可由新成功解除。保留能使错误实现变红的行为反例。
3. **最短组合链**：以隔离的真实账本与周备份、日志归档和维护状态，串联每日入口所依赖的状态执行、只读备份核验、日志处理、原认证快照与监测失败传播；同时断言每日链不创建或清理账本备份、不影响 current 和账本。明确 fixture 中替身的边界，不能把模拟通知、直接调用状态对象或本地通过当作真实 systemd、远端 workflow 或邮件送达。
4. **现场验收与交接**：在独立授权后分别核对精确源码与 CI、安装前状态及权限、手动运行回执、实际 timer 的自然触发和认证监测；手动运行会轮转日志并清理符合策略的到期归档。失败通知需先审查安全的受控方案，分别保存失败运行及维护者实际收到的证据；若通知未送达或工作流未运行，只记录事实与未覆盖边界，不将任务结果当成送达证明。向 #43 交接备份路径、摘要/身份与恢复前置、保留和已验证恢复范围，不把同盘副本或隔离账本恢复写成系统盘灾备或完整新机恢复。

上述第 1–3 项可用本地隔离 fixture 分别验收；第 4 项依赖已审查候选及独立现场授权。发现的新缺口应先复现并在不变量所属层修复，不能用全量测试通过替代定向反例。未完成各自证据前不勾选 #88 相应项，也不据此关闭 #42。

2026-11-29 已补充组合反例：隔离真实账本、周备份及日志归档，经每日固定业务入口、周备份只读 worker、维护回执和原监测快照核对正常及资源、备份、日志失败；检查失败不被后续成功覆盖，人工确认后恢复。当时客户端侧的模拟云任务固定返回失败，未连接快照结果，因此只能证明客户端处理模拟失败，不能证明快照故障传播至客户端；该缺口的复核与修复见[后续进度](../progress.md#2026-11-30--88-组合链评审复核)。fixture 替换资源采样、日志系统命令及实际启动器锁，日志部分只执行真实归档保留引擎；进程间锁、中断及有界子进程另由既有运维回归验证。向 #43 提供的候选仍是已认证 artifact、完整账本与历史链、备份名称及摘要、恢复前一致性检查与 35 天/至少两份保留策略；隔离恢复仅证明账本链，不覆盖部署事务、证书或系统盘恢复。该段是当时的本地验证记录，后续现场进展见上方交接及进度记录。

2026-11-30 已向 [#43](https://github.com/lyty1997/AxialMuseWebsite/issues/43) 交接已认证制品身份、备份与回执路径、私有副本名称和摘要的读取位置、校验入口、保留规则、恢复前置和已验证范围，详见[进度记录](../progress.md#2026-11-30--88-失败归因与-43-接口交接)。交接时只读验证的唯一周备份与当时账本及四条历史链一致；后续发布或备份后仍须重新确认。交接不等于 #42 已完成，也不证明系统盘故障恢复、自然周触发或完整新机重建。

### 本地候选验收与交付边界

2026-11-15 根因修复后重新验收：系统 Python 完整 420 项全部通过，无跳过；包含现有固定 Docker 镜像的发布/回滚、HTTP/TLS/HSTS/续期及普通用户不能重开隔离树的实测。完整隔离 quality、修改文件 Ruff、入口 shell 语法和差异检查通过。七份隔离副本分别恢复原日志删除、原运行发布、原退役恢复、原引用快照，或撤销初始化恢复、内核租约、物理模块根绑定，全部被行为测试检出；模块根反例实际输出 `old:new`，维护请求反例实际留下缺 request 的目录。日志 `/tmp/issue88-rootfix-final-ops.log`、`/tmp/issue88-rootfix-final-quality.log` 及 `/tmp/issue88-rootfix-mutations.json`。

真实生产只读预检：已核实 syslog 组写目录能被新安全校验接受，同设备检查为真，两个新 logrotate 配置经 root 的 memfd `--debug --force` 解析退出 0；未执行轮转。最终组件包在 umask 077 下构造，47 个成员全部经真实启动器验证，manifest SHA-256 为 `29936bd825bc63d57ce5a6e7bb123817e15c08cb613cf5a1c266f5047762c7a6`。这是本地候选证据，不是已提交 SHA、生产安装、定时验收或任意特权进程的排他证明；新包必须经 Git/CI 认证及首次迁移前置后才能安装。原工作区及暂存区字节不变，无新增外部服务或访客数据处理。

2026-11-15 本地证据分项如下；使用系统 `/usr/bin/python3`，不修改固定运行时门禁。

| 单元 | 可重复的测试模块（`PYTHONPATH=.:tests/ops /usr/bin/python3 -B -m unittest -v`） | 已证明的边界 |
|---|---|---|
| 退役、引用、命令 | `test_release_retirement test_retirement_references test_release_commands test_retirement_commands` | 历史不改写、退役后两种发布、缺失拒绝、引用/代际/重放/锁/中断保护、固定命令组合链及计划绑定与文件边界 |
| 日志 | `test_log_retention` | 时间推进、空活动日志仍清扫旧归档、真实 logrotate、权限/时间/类型/计划漂移拒绝 |
| 资源 | `test_local_resources` | 手算临界值、三种独立资源维度及读取失败 |
| 备份 | `test_ledger_backup` | 同代账本链、原子副本、旧副本保护、锁竞争、断链、新目录恢复、清理各持久化步骤中断重试及待删除状态严格校验 |
| 调度与组合 | `test_local_maintenance test_local_maintenance_integration` | 后续成功不覆盖失败/中断、明确确认、时效、启用丢失、真实只读命令非零及 systemd 隔离解析 |

完整运维回归 381 项中的 378 项通过、三项 opt-in 另在已有固定镜像中全部通过（发布/回滚、HTTP/TLS、HSTS 与续期），包括公网 smoke 失败不提交新代际证据。两项内存 mutation 分别撤销可用集合和维护监测门禁，行为测试按预期变红；另加载摘要匹配的原部署状态源码，证明原读取器拒绝协议迁移记录，而新能力声明接受，账本及历史成功集合未变。完整隔离 quality、Ruff、文档/契约/秘密和 CI 静态检查通过；原暂存区摘要保持不变。

实现索引：`ops/deploy/release_retirement.py`、`retirement_references.py`、`nginx_generation.py`、`retirement_commands.py` 及对应状态/事务/安装/激活消费者；`ops/maintenance/` 为资源、日志、备份、维护状态、固定入口与无 secret 模板；`ops/monitor/server_evidence.py` 与 `installed_snapshot.py` 传递失败。候选完整文件及摘要清单位于本机 `/tmp/axial-issue88-candidate-aiy9jl66/manifest.json`，包含尚未纳入 Git 的新增实现/测试，后续发布不能只提交已跟踪 diff。

本轮审查补测新增 12 项固定退役入口回归，全部通过；完整运维回归 394 项中 391 项通过、三个 Docker opt-in 默认跳过。按修改后的 PR workflow 原命令运行 209 项，206 项通过、同三个 opt-in 跳过；完整隔离 quality、Ruff 与差异检查通过。仅在进程内撤销命令的 SHA/授权 ID 绑定时，新行为测试按预期产生两条断言失败；移除任一新纳入的测试模块也被 workflow 完整性检查拒绝。日志分别为 `/tmp/axial-test-gap-focused.log`、`/tmp/axial-test-gap-all-ops.log`、`/tmp/axial-test-gap-workflow.log` 和 `/tmp/axial-test-gap-quality.log`。本轮未重跑显式 Docker 验收，不以历史通过替代当前候选的该项证据。

本地通过不代表已安装。仍需候选 review、明确 Git 发布与完整组件认证安装、日志迁移基线及 journald 实际加载核验、真实定时/通知验收和当时重新核验后的不兼容 release 清理。当前生产删除数仍为 0。备份隔离恢复只证明 URL 账本链完整，不包含部署事务、退役目录或证书，也不替代 #43 的完整恢复与系统盘故障保护。无新增第三方服务或访客日志采集，日志仅处理既有文件元数据及本机保留。

## 服务器例行任务

2026-07-30 的 #36 盘点确认 Ubuntu 自动安全更新与两个 apt timer 已启用且不自动重启；D-122 已完成 OS UFW 重启前稳态，D-124 已完成六包升级与七包 Certbot 最小安装，当时的软件后验通过且无 ACME 状态。D-125 历史回执仍为 `environmental_inconclusive`；D-126 已闭合当前内容关系，D-128 component-aware transition 已以 `status=complete outcome=committed` 完成。D-129 的唯一维护重启已执行并确认新 boot，原冻结 post-reboot 因 vendor declaration predicate 不满足而 pending；D-132 首轮 formal 在 `remote-posture-exec-start-shape` 失败且没有 receipt。D-133 单次当前分类确认 TAT 为 `single-zero` 且既有 unit/fragment/process 门禁为真，unattended-upgrades 为 `numeric-pair` 且 unit/fragment 门禁为真；该诊断不构成 formal。D-134 完成 unit-aware v2 本地修正后，后续获准的一轮 formal 已在同一 boot 的两条 fresh SSH 会话中间隔至少 10 秒通过所有 gates，结果为 `status=accepted-with-residuals`、`vendorState=fully_absent`、`aggregateDisposition=accepted_residual_unattributed`、`serverMutationPerformed=false`；私有 receipt 已独立校验，D-129/D-132 不变。任何服务恢复或第二次重启仍须新授权。verifier 安装还须等待 bootstrap、verifier 与 golden 同一提交进入 canonical `main` 并重新取得现场授权。

### 每日

- ACME timer 检查证书续期，续期后先执行 `nginx -t` 再 reload。
- 检查 Nginx、TAT agent、systemd timer、主站及项目证书和磁盘空间。
- 检查系统安全更新失败和异常登录记录。

### 每周

- 应用已验证的安全更新；内核更新需要重启时安排维护窗口，不自动无提示重启。
- 检查 Nginx 错误日志、TAT 失败任务、发布目录数量和磁盘增长。
- 验证 `current`、活动 Nginx 精确 SHA root/include、payload/规则摘要、生产 SHA 与 GitHub deployment 一致。
- 逐项核对 `live` 项目的 current symlink、生产 SHA、注册表与 deployment。

### 每月

- 创建维护前快照或轮换现有快照，遵守轻量实例快照配额。
- 确认轻量实例套餐流量、磁盘、到期日和自动续费状态。
- 检查腾讯云安全通知、GitHub 安全告警和失败 workflow。

## 日志与隐私

自托管 Web 服务会产生技术日志，必须把它作为用户数据边界的一部分，而不能继续宣称“完全没有服务器日志”。M0 采用数据最小化策略：

| 日志 | 可能字段 | 用途 | 存储 | 保留 |
|---|---|---|---|---|
| Nginx access log | IP、时间、方法、路径、状态、User-Agent | M0 默认关闭 | 不落盘 | 无 |
| Nginx error log | IP、时间、路径、错误 | 故障与攻击排查 | 轻量服务器本地，仅管理员可读 | 7 天 |
| SSH/system auth | IP、时间、账号、认证结果 | 账户安全审计 | 轻量服务器本地，仅管理员可读 | 按系统轮转，目标 30 天 |
| TAT 执行记录 | 命令 ID、实例、时间、输出 | 部署和运维审计 | 腾讯云与 GitHub deployment | 腾讯云平台策略 + GitHub 历史 |

- 不把服务器日志发送到第三方分析或日志 SaaS。
- 主站与静态项目体验沿用同一最小日志基线；动态项目必须单独定义日志字段与保留周期。
- 日志不用于用户画像、营销或访问量统计。
- 错误日志中不输出 query 中的 secret、请求头、Cookie 或部署凭证。
- 只有故障、安全事件或法律要求触发人工查看；到期轮转删除。
- 后续若开启访问日志或分析，必须先更新数据字段、用途、保留、删除和隐私说明。

## 监测内容

### 可用性

- `https://www.axialmuse.com/` 最终返回 200。
- HTTP、根域只发生设计中的永久重定向。
- 活动运行清单中的每条规则返回单跳 301 和唯一 canonical `Location`，固定测试查询串保持不变，目标在同一 release 返回 200；登记 source 不返回静态 200 页面。
- root-owned URL 暴露账本的活动摘要与最近成功 deployment 一致；其中每个历史 published route 仍可解析，每条历史 301 边的 source 与 target 在活动 release 收敛到同一当前 200。
- 首页 HTML 包含预期品牌、canonical 和关键结构。
- CSS、图片、favicon、`robots.txt` 与 `sitemap.xml` 可访问。
- 未知 Host 不返回正式站点内容。
- 注册表中所有 `live` 项目体验返回预期健康状态、备案页脚与主站返回入口。

### 域名、备案与证书

- 域名注册、ICP 备案和腾讯云接入状态正常。
- 轻量服务器和域名自动续费开启，支付方式有效。
- nameserver、A 记录和 DNSSEC 与生产清单一致。
- TLS 证书覆盖根域与 `www`，剩余有效期不少于 21 天。
- 每个 `live` 项目子域名拥有独立有效证书，DNS 与注册表一致。
- 页脚 ICP 备案号与官方查询结果一致；取得公安备案后同步展示。

### 内容与搜索

- 生产页面没有 `noindex`。
- canonical 与站点地图只使用 `https://www.axialmuse.com/`。
- 项目体验默认 `noindex`；明确批准索引的项目使用自身主机名 canonical，不进入主站站点地图。
- Search Console 的抓取或索引异常在月度复核中处理，不把收录数量作为内容质量指标。

## 备份与可恢复性

### Git 真相源

源码、公开内容、服务器配置模板、发布脚本、设计文档和 CI 配置由 Git 历史保存，GitHub 是首个远端副本。至少保留一份定期更新的本地 clone；重要生产版本使用 Git tag 或 GitHub deployment 标记。

### 轻量服务器

- 主站 release 优先从对应成功 workflow 的已验证 artifact 恢复，payload、运行清单和 Nginx 配置必须来自同一 SHA。artifact 已过期且该 SHA 仍是 canonical `main` HEAD 时，可以由常规 workflow 重新运行全部 prerequisite，并在新的 `production-artifact` fresh runner 自包含重建和验证。历史 SHA 会被 E-015 新鲜度门禁拒绝；只能经另行授权且尚未设计/实施的历史恢复流程重建，当前手册不承诺普通 rerun 可以恢复。两类路径都不得复用旧 job build、把服务器文件作为内容真相源或在生产服务器重建。
- `/var/lib/axialmuse/url-exposure-ledger.json` 是不能从单个 release 重建的只追加生产证据，由 root-owned 本地备份与系统盘快照双重保护。每次发布记录账本更新前后摘要；恢复必须使用可校验备份并人工核对 deployment 记录，丢失、损坏或摘要断链时禁止发布、回滚和静默重建。
- 每个项目 release 可从各自 Git 精确 SHA 重建，并与主站及其他项目目录隔离。
- Nginx、ACME、systemd、logrotate 和发布脚本配置后续全部在仓库保留无 secret 模板。
- 重大系统更新、Web 服务变更和首次上线前创建系统盘快照。
- 快照随实例销毁，不作为唯一备份；证书私钥可重新签发，不导出到仓库。
- 每季度从干净环境演练“配置服务器 -> 发布 SHA -> 签发证书 -> 冒烟检查”。

### 2026-12-01 / #43 恢复输入核查

当前 `LedgerBackups.restore_isolated()` 只在全新隔离目录写出账本、初始化摘要和历史链并复验，不写部署锁、事务、release 收据或其他运行状态，也不是生产账本导入命令。`axialmuse-deploy-init --new-site-ledger` 仅用于新站；隔离目录已有账本时，初始化会拒绝覆盖。恢复出的账本链可用于兼容性核对，不能直接当成已经可发布的新机。部署入口还依赖已认证的运行时及制品、可信状态和兼容 fallback；无 fallback 的发布受一次性 forward-only 批准约束，不能伪造历史成功记录或绕过门禁。

本地新增组合反例从隔离备份恢复账本链，再用真正的 artifact verifier 校验两个合成制品并检查历史 URL 兼容性：完整规则通过，缺少历史重定向的制品被拒绝；即使重算了备份旁的摘要文件，断开的历史链仍在创建恢复目录前被拒绝。这些校验不证明副本来源或新鲜度：恢复时还须按独立可信回执核对精确身份、时间和摘要。此前现场核对的四份周备份都在同一系统盘，不能保护实例销毁或无法读取该盘的情形；其他独立副本是否存在未验证。若发布新增 URL 暴露而可用异机副本仍是发布前的账本，不能据该副本保证最近成功生产提交的 RPO。异机备份位置、导出、保护、时效及新机导入事务尚待确定，不以合成 fixture、原盘快照或隔离账本恢复声称完成真实新机演练或 4 小时 RTO。

### 2026-12-04 / #20 一次性开发机副本

维护者授权一次性复制后，通过既有认证 SSH 在生命周期、备份及部署锁内核验最新成功周回执绑定的备份、当前账本与完整历史，再与当前已认证生产制品一起保存到开发机用户私有目录。副本目录 0700、文件 0600；不包含证书私钥、访问日志或云凭证。复制前后服务器身份一致，备份 SHA-256 为 `d1a5df9f72c3ba61d2af8548e85669f289729825ef218642b91df77babc26780`，制品 SHA-256 为 `34e5bac9b79b36645030f6629e7da7be65f3125dca6a0f0330b9bd87d9714662`，绑定 `main@54b2acbdb9019cd6a52c4a1cb317d6af70602c7c` 和 [CI 47259529556](https://github.com/lyty1997/AxialMuseWebsite/actions/runs/47259529556)。

独立重读副本后，四条账本历史的隔离恢复、现有制品验证器、从已验制品提取的六条页面路由及历史兼容性检查均通过；开发机与生产实例的机器和启动身份不同。该副本未验证数字签名，也不证明跨物理基础设施独立；它只代表复制时点，不自动同步，不能据此承诺后续发布的 RPO。现有 `restore_isolated()` 不生成部署锁或完整发布状态，普通初始化会拒绝覆盖已恢复账本；新机导入、正式证书、公网恢复与 4 小时 RTO 仍未实现或验收。

部署状态的只读持锁核验进一步发现，当时有 39 个不同的历史成功版本、10 个退役版本、29 个可用版本和 3 条已使用的 forward-only 批准记录，当前版本属于可用集合；这些事务、退役事实及批准记录不在上述账本副本中。合成冷恢复对照证实，补建空锁和空事务目录后，无批准的首次发布仍被拒绝，显式批准虽可使发布通过且账本保持不变，却会丢失源环境的成功版本记录。现有退役资格和批准防重放也依赖账本以外的状态；因此不能把补空目录当作完整的生产恢复。恢复方案必须明确如何可信保全或承接这些事实及其资格约束，且不得伪造历史成功或退役记录。

现有发布事务还会在执行前读取每个可用版本，未退役版本的文件缺失会失败关闭。合成对照承接包含真实退役事实的完整合成部署状态，移走一个仍可用的旧版本后收到 `DEPLOY_RELEASE_MISSING`，放回后相同回滚事务通过；当前保存的单个生产制品不能满足全部历史版本的读取要求。进一步持锁读取并校验全部 29 个可用版本，它们的 1,131 个安装文件合计 155,864,998 字节；所选事务、收据及退役元数据为 188 个文件、233,960 字节。此为只读容量清点，不代表这些材料已经异机保存或足以完成恢复。恢复方案须处理所有可用版本的材料与收据，不得将缺失默认为已退役；上述对照不是生产导入或云恢复验证。

同日本机网络对照在独立 Docker 网络命名空间内运行当前公网监测：正常时 79 项通过，仅对该容器到站点 IPv4 的 TCP 443 加拒绝规则后 62 项失败且 DNS 检查仍通过，撤销规则后 79 项再次通过。对照前后生产身份和首页 HTTPS 正常；没有修改宿主机或生产防火墙。这是监测端网络故障模拟，未运行 GitHub 工作流、未验证邮件，也不证明生产服务器实际宕机。

### #20 监测端受控故障候选

维护者接受[监测端模拟作为通知验收证据](../architecture/open-decisions.md#2026-12-04--20-监测端受控故障的验收口径)。候选只在 GitHub 托管 Linux runner 上由 `workflow_dispatch` 显式选择，限定 `main` 和 `daily`；缺省关闭，定时任务与普通手工检查不注入故障。演练不修改生产网络、服务器或云规则，并沿用现有维护 workflow、认证快照、公网检查及失败邮件通道。

该 workflow 使用的标准 `ubuntu-24.04` 托管 runner 由 GitHub 为任务提供新虚拟机，Linux 虚拟机支持免密 `sudo`，参见 [GitHub 托管运行器说明](https://docs.github.com/en/actions/reference/runners/github-hosted-runners)。本轮实际演练已验证该次 runner 的 `/usr/sbin/iptables` 和规则可执行；后续镜像可能变化，仍须逐次检查，不能据本机容器或历史运行推定。GitHub 手工运行通知面向触发者，并取决于其通知设置，参见[工作流通知说明](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)；失败运行不等于维护者已收到邮件。

已有认证基线与前置服务器快照通过后，先对当前基线执行完整公网检查；仅在站点两个固定主机名的 IPv4 解析与基线摘要一致、无 IPv6 地址且检查全通过时，在本次 runner 临时插入仅匹配这些 IPv4 和 TCP 443 的拒绝规则。规则附本次运行及尝试标识，检查生效并记录实际公网检查失败后立即按精确规则移除，再完整检查公网恢复，最后由现有链路重新读取并核验服务器快照。目标解析变化、规则安装或清除失败、前后检查不健康、预期首页失败缺失或服务器证据漂移均使演练无效；不把其他失败误标为公网故障已验收。进程正常退出或可处理异常时清除规则，无法处理的强制终止以托管 runner 生命周期结束作为边界，不能声称清理必然完成。

每次选中的演练只要能够生成共享回执，均明确标注模拟、运行 ID、尝试及 `verified` 或 `inconclusive`；只有前后公网检查健康、实际受控检查中首页失败且 DNS 通过、服务器前后认证证据一致时才可标记 `verified`。工作流仍以真实检查失败退出并上传脱敏回执；只有人工确认收到同一次运行的失败邮件，且随后有独立成功检查，才可勾选 #20 对应项。演练建立或清理失败的其他通知不计入通过。本地候选须覆盖默认关闭、非手工或非 daily 请求拒绝、解析漂移、安装和清除异常、误报、前后故障及受控网络命名空间的真实三阶段对照；后续实际演练仍须取得授权，GitHub runner、邮件和独立恢复检查须分别取得证据。

2026-12-04 的受控演练及后续恢复检查已完成，维护者确认收到对应失败邮件；证据与剩余事项见 [#20](https://github.com/lyty1997/AxialMuseWebsite/issues/20)。该模拟不证明生产服务器实际宕机，手工检查不证明自然定时成功。

### 2026-12-04 / #43 首启隔离的本地对照

用户选择 [#43 限定验收范围](../architecture/open-decisions.md#2026-12-04--43-限定验收范围)：按历史生产兼容回滚、当前只读兼容性和本机隔离恢复证据结项；真实新机/系统盘恢复、正式证书重签、公开恢复及 RTO/RPO 实测转为后续事项，项目目标及 #20/#15 的关闭条件不因本项结项自动满足。

用户确认当前轻量实例有制作自定义镜像的入口，并提出先用不含生产数据的测试镜像验证出站限制与控制台登录。轻量实例的镜像从原实例制作，与已有快照回滚不同；是否在线制作、是否允许停机、测试实例与费用、生产镜像和正式恢复均未由此决定。腾讯云轻量接口的 `ForcePowerOff` 默认 `true`，在线制作可能遗漏数据；轻量实例防火墙限制入站，不能据此认定克隆实例的出站已隔离。参见[创建镜像接口](https://cloud.tencent.com/document/api/1207/54385)及[实例防火墙](https://cloud.tencent.com/document/product/1207/44577)。

在无外部网络的本机临时容器中，以 Ubuntu 24.04 UFW 对指定虚拟 IPv4/IPv6 UDP 目的地进行启用前、默认拒绝出站、禁用后的对照：两种地址的发送分别成功、返回 `EPERM`、再次成功；拒绝出站阶段双栈回环 TCP 可连接。另在独立容器中注入无效规则表，UFW 启用失败但 IPv4 OUTPUT 已部分设置为 DROP，指定 UDP 发送返回 `EPERM`；单项消融证实期望错误码不匹配时测试失败。容器不含生产数据或凭据，不连接外网；发送成功只说明本机调用成功，不证明报文抵达。上述结果不证明腾讯云首次启动、所有目的地和协议、任意加载失败、VNC 或系统盘恢复。

现有生产 UFW 在正常启动顺序中位于 `network-pre.target` 之前，但 systemd 的顺序约束本身不证明防火墙失败时网络也停止；每日与每周 timer 的 `Persistent=yes` 还可能在克隆后补跑。用户说明当前没有测试实例，也没有预算和时间临时创建两台；本轮不创建云测试资源。腾讯云首启窗口的出站行为、加载失败反例、独立控制台登录及不影响生产的恢复镜像形成方式仍未验证，未能观察到的启动路径和目的地保持未覆盖。真实镜像一致性、可信恢复点时效、正式证书、公网恢复、4 小时 RTO 和既定 RPO 仍需独立证据。本地可复查候选位于 `/tmp/axialmuse-issue43-acceptance-plan-20261204.md`，是临时工作文件，不是长期证据或已批准的运行手册。

在不增加云资源的复核中，[#37 历史关闭回执](https://github.com/lyty1997/AxialMuseWebsite/issues/37#issuecomment-6391457633)记录了真实生产机上兼容版本的回滚与切回，及当时的本机 HTTP 和账本核验；该历史操作不证明当前版本已经回滚，也不覆盖当时尚未接线的公网 HTTPS、新机恢复或本次 RTO。现持锁只读核验 27 个 release 的文件和账本兼容性，包含 current 与 26 个其他候选；采样期间 current 和账本不变，未执行回滚。与当前 `dev` 同树的干净源码另运行两项固定 Nginx 镜像容器测试，兼容回滚与临时 CA 下的 HTTPS 恢复均通过；容器使用本机临时端口和合成数据，不使用正式证书或新机。

### 生产清单

[生产环境清单](production-inventory.md) 记录域名、注册商、DNS、服务器类型、系统版本、canonical、发布方式、备案状态和最近验证日期。公网 IP、实例 ID、账号、SecretKey、SSH 私钥、证书私钥、支付资料和身份材料不写入仓库。

## 变更管理

| 变更 | 前置要求 | 最低验证 |
|---|---|---|
| 内容更新 | 内容发布流程 | 本地预览、链接、事实与隐私审核 |
| UI 更新 | 体验设计更新或一致性确认 | 桌面/移动截图、键盘访问 |
| DNS 修改 | 旧值、目的、TTL 和回滚值 | 修改前后公共解析检查 |
| Nginx 基础模板修改 | 快照或配置备份 | `nginx -t`、四类已知主机、ACME、未知 Host、本机与公网检查 |
| 旧 URL 或 slug 修改 | 同一变更登记重定向与兼容恢复边界 | 单跳 301、查询保留、目标 200、无 source HTML、回滚目标兼容性 |
| 证书修改 | 旧证书仍有效 | 双域名、续期和 reload 测试 |
| 系统更新 | 维护窗口和快照 | 服务、端口、TAT 与站点检查 |
| 新增项目体验 | 注册表、数据边界和项目质量门禁 | DNS、精确 Host、证书、两次发布、一次回滚和主站入口 |
| 暂停/下线体验 | 状态、替代入口和凭证撤销计划 | 主站移除入口、HTTP 状态、DNS 与悬空记录检查 |
| 框架/CMS | 更新架构决策 | 构建、迁移、URL、SEO、回滚测试 |
| 用户交互 | 数据与隐私设计 | 安全、滥用、删除和导出测试 |

生产 DNS、Nginx 和证书一次只改一个逻辑目标。故障中不同时更换 nameserver、Web 服务和发布方式。

## 故障分级

| 级别 | 示例 | 处置目标 |
|---|---|---|
| P0 | 腾讯云/GitHub 账户失控、SecretKey 或私钥公开 | 立即止损、撤销凭证并恢复控制 |
| P1 | 全站不可访问、DNS/TLS/服务器故障 | 4 小时内恢复上一个可用状态 |
| P2 | 页面主要功能损坏、错误内容或备案号缺失 | 当日修复或回滚 |
| P2 | 单个项目体验损坏但主站正常 | 移除主站入口并在 8 小时内恢复或显示维护页 |
| P3 | 单个外链、轻微排版或元数据问题 | 纳入下一次维护 |

## 故障手册

### 构建锁残留（BUILD_LOCKED / CONTENT_SESSION_LOCK）

`scripts/build/build-site.mjs` 以仓库根 `.axial-muse-build.lock`（权限 `0600`，内容为单行 owner 标识、**不含 PID**）作为 owner 绑定的排他构建锁，失败关闭且不自动抢占。构建进程被 `SIGKILL`、断电或异常路径未走到 `releaseBuildLock` 时锁文件会残留，之后每次通过隔离入口运行 `node scripts/quality/run-isolated-npm.mjs run-script build`（及依赖锁身份的内容构建 session）都以 `BUILD_LOCKED` 或 `CONTENT_SESSION_LOCK` 失败。锁文件不记录 PID，因此**只能靠进程检查判断是否为陈旧锁**，不能凭锁文件本身判断。

1. 确认当前确实没有构建在运行：`pgrep -af build-site.mjs`，并核对触发构建的 CI job 或终端。存在活动构建时**不要删锁**，等其结束或正常中止。
2. 确认无活动构建后，删除仓库根的陈旧锁文件：`rm -f .axial-muse-build.lock`。该文件已被 `.gitignore` 忽略，属本地未跟踪临时物，删除不影响任何受版本控制内容。
3. 若同时残留 `.axial-muse-build-retired/`、`.axial-muse-build-candidate-*/`、`.axial-muse-build-backup-*/`，它们会在下一次取得锁后、任何新改动前由构建自身回收，通常无需手动清理；仅在明确不再需要时手动删除。
4. 重跑 `node scripts/quality/run-isolated-npm.mjs run-script build` 确认恢复。
5. 在项目进度记录被中断的原因、影响与预防措施。

### 新部署导致页面损坏

1. 确认 GitHub deployment、TAT invocation、服务器 `current`、活动 Nginx 精确 SHA、payload/规则摘要和 URL 暴露账本摘要。
2. 先用完整账本检查上一成功 release：每个历史 published route 必须可解析，每条历史边的 source/target 必须收敛到同一 200；只有目标文件而缺少 source 规则仍不兼容。兼容时通过固定 rollback command 整版切回并 reload；无兼容 fallback 或已选择 forward-only 时保持账本闭包并制作向前恢复 release。
3. 在 Git revert 问题提交并走正常 PR。
4. 重新部署后完成本机与公网冒烟。
5. 在项目进度记录原因、影响、修复和预防措施。

### 域名无法解析

1. 检查注册状态、实名状态、ICP/接入状态和 nameserver。
2. 从多个公共解析器检查 `A`、`NS`、`DS` 和 `DNSKEY`。
3. 对照 DNS 变更记录回滚本次记录，不重建整个 zone。
4. DNS 正常后再检查轻量防火墙和 Nginx。

### HTTPS 失败

1. 确认证书主机名、有效期、文件权限和系统时间。
2. 检查 80/443、防火墙、ACME timer 与最近续期输出。
3. 运行 `nginx -t`；保留仍有效旧证书，不用 HTTP 暂时绕过。
4. 修复续期后验证双域名和自动 reload。

### 服务器不可用

1. 查看腾讯云实例、电源、套餐、流量、磁盘和 TAT 状态。
2. 文件级故障优先恢复配置或 release；系统级故障再评估快照回滚。
3. 无法恢复时创建新实例，按仓库配置重建并从成功 SHA 发布。
4. 新实例验证通过后才修改 DNS。

### 凭证或账户风险

1. 撤销暴露的 CAM key、GitHub secret、私有仓库 artifact 读取凭证、项目 deploy key、SSH key 和会话。
2. 更换账户密码与双因素恢复材料。
3. 检查 GitHub、腾讯云、TAT、DNS 和系统认证日志。
4. 回滚未授权代码、DNS、TAT command 或服务器配置。
5. 凭证进入 Git 历史时按已泄露处理，不以删除当前文件代替轮换。

## 例行维护日历

### 每次发布

- 观察 GitHub Actions、TAT 和公网冒烟结果。
- 确认生产 SHA、canonical、备案页脚和移动端表现。
- 记录公开内容变化和回滚点。

### 每月

- 复核内容、搜索异常、服务器更新和错误日志。
- 确认域名与轻量实例续费、套餐流量、磁盘和证书状态。
- 检查 GitHub/Tencent Cloud 安全告警和失败任务。
- 检查 Node 24 是否发布新的非安全 patch；需要升级时创建独立 PR，不直接修改主分支或自动合并。

### 每季度

- 审核 GitHub、腾讯云、CAM、TAT command、私有仓库 artifact 读取凭证、项目 deploy key、SSH key 和双因素配置。
- 核对 DNS、服务器配置、备案信息和生产清单。
- 执行一次回滚或重建演练，并记录实际 RTO。

### 每半年

- 复核轻量服务器套餐与内容规模是否匹配。
- 检查供应商价格、限制和产品变更。
- 复核 Docusaurus 迁移、版本升级和内容规模；只有 Git 内容流程被事实证明不适用并经用户确认后才评估 CMS。

## 验收标准

- 所有主站生产版本可追溯到 `main` SHA、workflow run、不可变 artifact、SHA-256 摘要、GitHub deployment 和 TAT invocation。
- 最终 artifact 的 source build 可追溯到同一 `production-artifact` job 的完整主端点质量、build tree 摘要和封装校验；`website-quality` 的 job-local build 不具有部署身份。
- 每个生产版本的 payload、运行重定向清单、Nginx exact-location 配置和活动绝对 root/include 绑定同一 SHA；不存在只切页面或只切规则的成功状态。
- 任何发布必需的质量、供应链、图表或发布后冒烟门禁失败时，release 不得标记成功，上一已验证版本保持可用。
- 已确认的是门禁能力类别、D-074 明确指定的独立 `tsc --noEmit` 与 Docusaurus build、D-075 的模块边界检查目标、D-076/D-079/E-013 的直接依赖、生产/测试 `tsconfig` 基线、E-012 的临时编译 Node ESM 测试、E-013 的统一结构化解码、完整 Git 历史与稳定 ID lineage 状态机、E-014 的同版本服务端 301、E-015 的 production job 字节所有权，以及 D-077 的首次供应链准入工具组合、格式、阈值、外发边界与失败关闭协议。E-010/E-011 与 #21 的真实图准入、正式三制品、当时的 audit 全零和双端点 composite receipt 已完成本地验收；#22/#11 已完成本地站点基线与 E-012 runner 并远端闭环，#23 已完成 E-013 共用解码适配和内容领域核心的本地验收。D-097 的 Node 24 双端点、完整历史检查器与 DAG fixture、完整 checkout、D-098 路径泄漏修复和完整代码/构建本地负载已经验收；D-099 从普通 CI 移除 live audit 后，18 个 high 依赖节点仍是未修复风险但不再阻断本地第一阶段。尚无远端 CI 成功证据，E-014 的生成器/派生配置/Nginx 冒烟/回滚兼容检查、E-015 的封装/upload/deploy、required checks 和 production environment 仍未完成。不能把局部闭环误报为完整远端 CI、发布或生产链路已经完成。
- 自动部署不需要公网部署 SSH；生产服务器不保存主站源码、不安装 Node/npm，也不能执行任意仓库脚本或构建。
- DNS、备案、TLS、服务器和内容都有检查、告警与回滚路径。
- 访问日志默认关闭，保留的技术日志有用途、权限和删除周期。
- 仓库、快照、平台配置与账户恢复材料按不同敏感级别存放。
- 恢复演练能在 RTO/RPO 目标内还原 `https://www.axialmuse.com/`。
