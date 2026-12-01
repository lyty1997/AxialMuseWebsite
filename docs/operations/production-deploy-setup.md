# 生产调度接线清单

## 2026-12-01 / #88 周备份启动失败通知验收清单

用户要求继续验收 #88，并此前要求真实失败通知。本次针对周备份的可恢复反例是短暂持有既有生命周期锁，调用一次固定周备份入口，使启动器按既有契约记录 `DEPLOY_VERIFIER_BUSY`；这验证周任务的启动失败，不冒充账本损坏或备份写入中途失败。锁立即释放，失败事实保留并进入周状态健康门禁；失败窗口内其他认证监测也可能失败并产生通知。

1. 只读核对精确运行时和 current、维护服务及 workflow 无在途执行、每日与周状态健康、账本历史、所有现有备份和最新周回执绑定。要求至少两份有效副本且当前没有超过保留期的副本，以免后续恢复备份触发到期清理；任一前置不符则停止。
2. 持生命周期锁时仅调用一次周入口，核对非零退出及新增唯一启动失败记录，再释放锁。确认只读快照因未确认周启动失败拒绝健康；不更改账本、现存备份、日志或监测策略。
3. 启动一次既有只读 daily 监测，记录精确 workflow、脱敏回执和终态，维护者另行确认对应邮件实际收到。GitHub 自然定时可能在同一失败窗口运行；手动触发不作为自然定时验收。
4. 保留失败证据，在失败秒之后执行一次固定周备份入口，按既有策略创建并核验新副本；只对本次失败显式确认，再复核所有备份、状态和认证监测。新周备份可能按 35 天且至少两份的现有规则清理到期副本，因此第 1 步须先确认本轮没有到期候选。任一结果不符时保留现场并停止，不自动清除失败或声称验收。

本项不运行每日日志维护、不做系统盘或云快照恢复；实际邮件送达、GitHub 自然监测及备份写入中途失败分别取证。

## 2026-11-30 / #88 每日挂载与错误记录修复交付

依据[用户授权](../architecture/open-decisions.md#2026-11-30--88-每日维护挂载修复及记录交付授权)，先在隔离夹具重现跨挂载失败，并验证新 service 的同挂载原子隔离、AppArmor 强制限制、原待处理请求恢复与缺失策略时拒绝启动；CI 和现场安装不能替代这些反例。精确候选须包含完整运行时及其模板、AppArmor 配置和对应测试。

1. CI 成功后冻结 canonical main、完整运行时 manifest、策略和 service 的摘要；重新核对生命周期锁、无在途维护/部署、current、账本、周备份、每日未确认失败、待隔离对象身份及日志配置。发现非本次已知失败的漂移或未知残留即停止。
2. 验证 AppArmor 已启用且配置编译成功；只在目标配置不存在或与已核验的本次候选一致时安装并加载专用强制策略。保留旧 service、旧运行时及安装前证据；在生命周期锁下认证完整新运行时并切换指针，按核验的候选原子安装 service，再 daemon-reload。不得修改日志隔离位置或覆盖旧回执。
3. 独立会话核对新运行时全体文件、service 和策略摘要、策略强制状态与 timer 仍启用。执行一次实际每日 service，按既定策略恢复待隔离请求、轮转日志并清理到期归档；失败停止、不自动重试。成功后确认其回执与日志状态、账本和 current，随后按既有流程明确确认已查明的原失败，核对认证监测恢复。
4. 现场手动触发不代表自然定时成功或通知送达；保留原失败与修复证据，等待下次自然触发及后续监测各自验收。

首次安装后的受控运行因生命周期锁被 AppArmor 拒绝而失败，已保存启动失败及原失败，业务日志维护未开始。锁权限修复须重新认证新 CI 与完整运行时；安装前对已存在策略和 service 按旧运行时模板核对字节、owner/mode，保留两份旧文件和旧运行时。在生命周期锁内先安装带部署状态只读挂载的新 service 并 daemon-reload，此时旧策略仍拒绝启动；再原子替换并加载新强制策略，最后切换已核验的运行时指针。此顺序避免先放开部署锁写权限而尚未施加只读挂载。任一步异常即保留现场，不自动重跑或确认失败。新配置安装及下一次实际维护的授权与证据按后续记录分别确认。

锁权限修正获授权安装并执行后，回执为 OK，但内核审计发现 logrotate 配置读取锁被拒且其进程仍返回零；相关复现和候选见[进度](../progress.md#2026-11-30--88-日志配置锁审计缺口)。后续交付须先审查配置文件的窄锁权限、零退出错误传播及真实配置路径隔离反例；在用户授权 Git 晋级和生产更新、精确 main CI 成功后，重新核对已安装策略与运行时并保留旧版本，加载已认证的新策略并切换运行时。候选不更改已安装 service 的部署目录只读挂载。实际维护会轮转日志并清理到期归档；旧自然失败和启动失败只有在完整后验、错误及审计边界经核对后才可按授权确认。不能把本次带拒绝记录的 OK 回执写成完整验收。

## 2026-11-26 / #88 每日组合维护候选清单

用户要求恢复此前暂停的每日组合维护；本节列出待执行与待验收步骤，实际授权和完成状态以本节后续记录为准。沿用[本地维护契约](maintenance.md#本地调度与失败传递候选)：UTC 22:37 起每日执行，先检查资源，再只读核验周备份，最后执行日志维护；资源失败时阻断后续任务。原周备份保持独立。

2026-11-29 用户已授权本轮生产安装、自然触发和真实失败通知验收，具体范围及停止条件见[决策记录](../architecture/open-decisions.md#2026-11-29--88-每日组合维护现场验收授权)。失败通知候选：确认无其他在途维护或部署后，短暂持生命周期锁并调用固定每日入口，使入口按原契约生成 `DEPLOY_VERIFIER_BUSY` 启动失败记录，立即释放锁；验证健康快照拒绝后，手动启动既有 daily workflow 并等待终态，保留对应运行和失败回执，维护者另行确认邮件实际送达。随后在故障发生的下一秒之后执行固定每日任务获得新成功，对该次失败 ID 显式确认，再验证恢复。恢复任务同样会轮转日志并按策略清理到期归档；不修改账本、填盘、删除备份或模拟日志。失败回执、任务终态或恢复不符时保留现场，不自动清除、重试或声称验收。手动失败与自然成功可分别取证，不表示自然定时失败通知已实测。

1. 只读核对精确 main、成功 CI、生产 current、运行时 manifest、固定入口及模板字节，核实 owner/mode、单链接、生命周期锁、周备份健康、未完成发布事务及运行中的维护任务。任一身份、配置或状态不符时停止，不以历史记录代替当前读取。
2. 检查本地维护状态及日志隔离目录的当前对象、日志配置和实际 journald 设置、logrotate 状态锁、同设备及租约条件；仅核对日志元数据，不读日志正文。检查目标 service/timer 是否已存在及其内容，未知对象或未知中断状态先停止。
3. 在明确授权后，按已认证入口初始化维护状态，检查 root 归属与权限；手动执行一次固定无参数维护任务，记录退出状态和持久回执，复核账本、current、备份及日志处理结果。该步骤会轮转日志并清理符合策略的到期归档；失败时保留现场，不自动重试或确认失败。
4. 独立复核成功回执后启用状态门禁，安装已认证的 service/timer，执行 daemon-reload 并启用每日 timer；核对文件字节、权限、运行属性及下次计划。启用和手动运行不等于自然触发验收。
5. 核对自然每日运行及后续认证监测；真实失败到通知的验收须有单独审查的安全故障方案和维护者实际收到的证据。不能通过破坏账本、填盘、伪造日志或故意删除唯一备份制造失败。记录命令、退出状态、脱敏结果及未覆盖项，交接 #43；自然运行和通知未完成时不得宣称 #42 完成。

上述清单本身不授权 Git 发布、远程调度、服务器写入、云快照操作或真实恢复；本轮明确授权以本节及决策记录为准。仅已核对的 main 和现场状态适用于当次实施；漂移后重新评估。

## 2026-11-25 / #88 每周账本备份待交付清单

用户确认周备份策略；本节为本地候选，尚未认证安装或启用。方案及边界见[备份契约](maintenance.md#账本备份候选)。Git 晋级及以下具体生产安装，在本地候选可审查后按授权执行。

1. 取得精确 canonical main 的成功 CI，认证完整运行时清单与所有 Git blob，包含 `weekly_backup.py`、共享状态、producer、稳定启动器、两个新包装器及周 service/timer。不得只替换单个文件造成混代；保留旧运行时、启动器和安装回执。
2. 重新只读核验 current、账本、运行时及锁，核实独立备份根与周状态没有未知现存对象。在新运行时切换前，持生命周期锁以已认证候选初始化两处根，核对 root:root/0700、文件 0600；不调用每日维护的组合初始化入口。新认证只读入口强制要求两处存在，两处同时缺失也报错，切换后不能将缺失解释为旧安装。
3. 先手动执行固定无参数周备份入口，核验 root-only 回执、快照及 SHA-256；将实际副本恢复到新建管理员隔离目录，验证完整账本链，生产账本保持原摘要。记录实测资源消耗及超时/限额；不以本地估算代替现场值，不为形成两个时点而伪造额外副本。
4. 独立 SSH 核验后执行周状态 `--enable`，安装并验证周 service/timer 的真实文件，daemon-reload 后只启用周 timer。核对下一次周触发及实际属性、CPU/内存/IO 限额；不启用每日维护、日志写任务或云快照操作。
5. 通过已有认证只读入口和新 daily 取得健康接线证据，待真实周 timer 触发再核验自然执行。实际失败通知需另取安全、明确授权的演练证据与维护者接收确认；不修改生产账本、填盘或破坏备份制造失败。第一项策略确认与生产定时/通知验收分别记录。

云快照核验、创建/轮换与真实恢复独立推进。现有 TAT 任务查询身份未证明具备 Lighthouse 快照读取权限；未核验快照前不写已存在，不删除旧恢复点，也不将生产实例回滚作为默认恢复验收。

## 2026-11-16 / #88 不可变组件认证安装完成

按本轮提交、推送与部署授权，PR #90 合入 canonical `main@f26179be4ef84133086206cd9f019fdce8feaaad`，run `43880094965` attempt 1 的全部适用 job 成功，实际 TAT task 为 `SUCCESS / exit 0`。服务器 current 与 artifact `14231952780` 身份一致。以下 11-15 条目保留为安装前设计；本节记录实际落地状态。

- 不可变物理根为 `/usr/local/lib/axialmuse-runtimes/0fe3434a74b130d08e57bc96f4959374e234a33fff39fc69673bd73d0b0e8690`；56 个来源 blob 已与远端 main 认证，runtime manifest 全量复核。稳定启动器及九个包装器共 10 个固定入口已安装，root:root、普通单链接文件、模式与摘要均通过新会话独立验证。
- 先在服务器隔离目录验收真实父进程/中间 worker 强杀后的锁继承、固定物理根、超过 1,100 文件的低描述符限额恢复，以及 root 对服务属主文件的 Linux 写租约。确认无旧入口解释器后，持同一生命周期/部署锁原子交换目录与指针。旧业务树和入口原件位于 `/usr/local/lib/axialmuse-runtime-backups/f26179be4ef84133086206cd9f019fdce8feaaad/`，其父备份目录 0700，未删除旧组件。
- 安装回执为 `/var/lib/axialmuse/runtime-upgrade-f26179be4ef84133086206cd9f019fdce8feaaad/receipt.json`，相邻 `acceptance.log` 保留现场测试，`monitor-after.json` 保留新入口只读回执。新 SSH 复核 current、账本四代及摘要、无 pending、Nginx 配置/活动状态；本地独立制品 verifier 和真实 daily 82 项也通过，详见[完整进度](../progress.md#2026-11-16--运维修复发布与组件部署验收)。
- 本次只安装组件，不初始化退役协议、不建立清理授权、不删除 release、不迁移日志、不初始化备份或启用维护 timer；后续启用仍按独立运维范围验收。本节为部署后的本地记录，未额外触发生产发布。

## 2026-11-15 / #88 不可变组件代际候选

以下取代本文件历史步骤中的业务模块原位替换方式，尚未安装。verifier 仍保持原独立闭合目录与升级协议。

- 本地以 `/usr/bin/python3 -B ops/runtime_bundle.py --output <全新绝对目录>` 构造完整组件树。物理根名是 `runtime.json` 字节的 SHA-256，manifest 绑定每个 Python 模块及维护模板；包含固定 TAT 路径所需的 `tat-entry.py`，其内容与原标准库解析器一致。该工具只打包，不认证 Git/CI、不切换入口。
- 生产版本目录为 `/usr/local/lib/axialmuse-runtimes/<manifestSHA256>`，目录 root:root 0755、文件 0644，发布后禁止修改或覆盖。标准库启动器独立安装为 `/usr/local/lib/axialmuse-runtime-bootstrap.py`，根指针 `/usr/local/lib/axialmuse-release` 仅指向一个已认证物理版本。
- 部署、预备部署、回滚、初始化和退役命令均安装 `ops/deploy/axialmuse-release-command` 包装器；监测及两项维护入口使用各自新包装器。Certbot 实际 hook `/etc/letsencrypt/renewal-hooks/deploy/axialmuse-public` 安装 `ops/deploy/axialmuse-public-renew`。包装器先进入启动器，在任何业务 import 前持既有目录锁和 verifier 生命周期文件锁，验证全 manifest 后只把物理根加入 sys.path。维护 worker 使用父进程的同一物理根。
- 首次旧目录迁移：先冻结精确 Git/CI 来源、完整新树和所有包装器摘要；持生命周期锁安装稳定入口，排空已启动的旧部署、监测、续期解释器及其子进程，确认没有旧入口仍可派生旧解释器，再把原目录整体保留为恢复证据并切换指针。不能仅持锁就假设排空已完成，不能逐文件覆盖活动根。不能确认旧进程排空时停止迁移，保留旧生产布局；现有网站继续服务。
- 后续升级先在新物理根完整验收，再持同一生命周期锁原子切换 root-owned 指针。既有进程所绑定的版本根禁止提前回收；旧版本保留，回退组件须兼容已持久化状态。锁冲突或 manifest/owner/mode/成员异常均在导入前失败，不使用旧模块兜底。
- 维护锁继承是启动器与组件树的共同契约：稳定启动器须提供已持锁的 `lock_fds`，组件将其与本地维护锁传给实际工作进程及有界命令。认证安装必须包含本轮稳定启动器，不能只切组件指针沿用缺少该契约的旧启动器；该混装会明确失败。迁移仍须先排空旧进程。安装后在隔离状态目录复验父进程/中间工作进程强杀时锁持续占用、最后执行者退出后释放，不以 systemd unit 的 KillMode 配置代替该行为证据。
- 安装前另验证实际文件系统的 Linux 租约、root 对服务属主文件取得租约的能力、日志隔离目录同设备、systemd 写入白名单、真实 logrotate 及迁移基线。失败保留旧组件和现场，不删除 release。原候选安装清单已过期，须从修复后的精确提交重新生成。

本地真实进程验证覆盖锁占用时业务模块未加载、启动后指针变化仍按原物理根 lazy import；这不替代首次生产迁移的旧进程排空和安装后独立复验。

## 2026-11-05 — #61 下载器兼容升级前置

#61 的本地候选移除了两个独立 CI job，旧下载器仍要求它们成功，会以 `ARTIFACT_PRODUCER_NOT_READY` 拒绝新拓扑制品。兼容候选只接受以下两套完整成功集合；`Deploy production` 可以仍在运行，无须等待整体 run 完成。

| 拓扑 | 下载前必须各自唯一且 completed/success 的检查 |
|---|---|
| 旧六 job | Website quality gates、Minimum Node compatibility、Diagram compile check、Supply chain evidence、Production artifact |
| 新四 job | Website quality gates、Minimum Node compatibility、Production artifact |

旧独立检查出现时必须成对且成功，禁止把失败、跳过、取消或部分缺失解释为新拓扑。原有精确 run/attempt/SHA、下载前身份复验、摘要及签名 URL 凭证隔离继续执行。

后续 Git 和生产操作须另行授权，并严格分两阶段：

1. **先交付兼容下载器，保留旧 workflow**。独立候选只包含下载器、相应测试和升级说明，不携带本地四 job workflow 或要求该新拓扑的静态检查器。完成原拓扑 canonical main CI 后，从其精确提交认证 `ops/deploy/fetch_artifact.py` 的 blob 和 SHA-256；检查依赖接口未变，准备服务器前态、备份及恢复清单。
2. **先安装并验收，再切换拓扑**。在既有生命周期/部署锁内备份并原子替换 `/usr/local/lib/axialmuse-release/ops/deploy/fetch_artifact.py`，保持 root:root/0644、普通文件、非链接及既有权限边界；以新进程复核安装摘要，并用旧拓扑的精确制品验证真实下载入口。不触发额外 TAT、激活或 reload 作为替代验收。安装摘要和旧拓扑下载均获独立回执后，才允许四 job workflow 进入 main；随后独立核验新 main CI、制品和自动 TAT 终态。

本地夹具不能替代现场安装及下载回执。2026-11-05 服务器 root-only 隔离候选测试、旧拓扑真实下载及独立 verifier 已通过，详见[历史现场进度](../progress.md#2026-11-05--61-服务器隔离候选验收通过正式安装待-git-前置)。当时活动下载器尚未替换；后续实际晋级和安装以本节下方记录为准。回退 workflow 到旧拓扑时，兼容下载器仍适用，无需为此回退模块。

2026-11-12：兼容补丁已由 PR #83 进入 `main@05984ea43bf167b4a3d03bb82dc86cf1f2b528b4`，旧六 job CI 成功。按用户授权持双锁安装该提交认证的下载器 SHA-256 `b65de8e5455ad19b74f0f6b242fa06fb456694ab6753d125af2e54ef2fd2e457`；用新进程真实下载当前 artifact `13433568915` 并通过独立 verifier，新 SSH 后验确认权限、备份、current 和账本。回执及旧字节保留于服务器 `/var/lib/axialmuse/issue61-downloader-install-tkv2hhev/`，完整证据见[最新进度](../progress.md#2026-11-12--61-下载器兼容安装与-41-git-交付复核)。未增加 TAT、激活或 reload；四 job workflow 仍待独立晋级和实际 CI 验收。

## 2026-11-05 — #61 下载器兼容阶段

本次先行候选保持六 job workflow，只交付下载器及回归测试。旧版验收集合为 Website quality gates、Minimum Node compatibility、Diagram compile check、Supply chain evidence、Production artifact；新版为前三者中的主质量、最低 Node 与 Production artifact 三项。每项必须唯一且 completed/success；两项旧独立检查出现时必须成对且成功。Deploy production 可以仍在运行，无须等待整体 run 完成。

完成精确 canonical main CI 后，冻结下载器 blob/SHA-256、服务器前态和恢复清单。在既有生命周期/部署双锁内确认事务 idle、备份当前模块，再原子替换 `/usr/local/lib/axialmuse-release/ops/deploy/fetch_artifact.py`，保持 root:root/0644、普通文件与单链接；新进程核对摘要，真实下载旧拓扑的精确制品并由已安装 verifier 独立复验。只变更此模块，不修改凭证、TAT 模板、Nginx 或账本；安装本身不调用 TAT、激活或 reload。安装失败保留现场和备份，不重试其他发布动作。

只有上述安装及旧拓扑真实下载得到独立回执后，才允许另一个候选晋级四 job CI。本候选不得包含四 job workflow、配套静态检查器或其他并行开发改动；后续拓扑切换的 CI/TAT 证据独立验收。

## 2026-10-27 命名空间修复候选（尚未安装）

复审发现，下方历史布局把发布模块和 TAT 解析器放入 verifier 的闭合命名空间，阻断后续升级。修复候选将所有发布运行模块安装在 `/usr/local/lib/axialmuse-release/ops/deploy/`，解析器安装在 `/usr/local/lib/axialmuse-release/tat-entry.py`；旧准备入口、四个固定命令和证书续期 hook 均从新的固定根导入。目录保持 root:root/0755，模块和解析器为 root:root/0644；命令与 hook 为 root:root/0755。verifier 的 `/usr/local/lib/axialmuse/artifact-verifier/`、闭合成员列表、receipt 和既有双锁不变，不允许链接或未知成员。

这是本地修复，不表示现有服务器已经迁移。生产迁移前必须认证精确成功 main 的全部运行模块、命令、hook、解析器和新 TAT 模板；固定五参数及 CAM 权限不变，但模板字节和 SHA-256 已改变，旧控制台脚本不能直接使用。执行方案须在生命周期/部署双锁内备份旧成员，准备并复核完整新根，切换命令/hook 和保存的 TAT command，然后将旧 `ops/`、`tat-entry.py` 及其历史备份移出 verifier 命名空间，保留到 root-only 恢复目录；不得删除证据或把符号链接留在旧位置。切换期间禁止并发 TAT、verifier 升级及续期 hook。具体现场写入清单、失败恢复和动作额度另行审查；本轮不执行迁移。

当前候选 TAT 模板 SHA-256 为 `f3a5ed02428266a16790f686b8a612e93b61fef3c96bcbe6da5943eb68e72f3e`；这是候选源码摘要，不是控制台已配置证明。历史模板摘要与现场回执保持原样。

本地组合验收必须先 bootstrap，再按候选路径安装真实发布模块及解析器，运行 verifier 升级、真实系统 Python 自测和 already-current 复验，核对发布文件字节/inode/mode 不变；旧混装布局仍以 `VERIFIER_UPGRADE_STATE` 在创建升级事务之前拒绝。

## 当前验收状态（2026-10-25）

#37 已按 D-163/D-164 完成本机发布与兼容恢复。[PR #69](https://github.com/lyty1997/AxialMuseWebsite/pull/69) 合并为 `main@27d461b9d7d0745343f01b3c491ee68d267b4700`；六模块和四命令已认证安装，旧入口备份保留。run `40146353211` 两个 attempt 均为六 job 成功；第二次实际 TAT task `invt-0ab9kvg3m6` 独立确认 `SUCCESS` / exit 0。四次激活/兼容切换结束后 current 停在该 main，HTTP、账本链、批准消费和历史 staging 保全均已现场验收。

账本摘要为 `2bd67fdfc737ea75047eb235cb64495865f5c91ac5d58bf1b2eaf42a2573d4de`；唯一 Web 监听为 `127.0.0.1:18080`。后续 main push 会由已安装入口尝试完整本机激活，不能继续把 `DEPLOY_ACTIVATION_PENDING` 当作当前成功边界。公网监听、DNS/DNSSEC 与正式 TLS 仍交给 #38；当前只允许报告 `local-accepted`。完整命令、制品身份和验证结果见 [#37 关闭证据](https://github.com/lyty1997/AxialMuseWebsite/issues/37#issuecomment-6391457633)。收尾文档暂未再次晋级，以遵守本轮两次 TAT 上限。

## #34 接线阶段的历史边界

本清单落实 D-160/D-161。只有固定服务器入口完成安装、GitHub 凭证与腾讯云最小权限配置读回、活动 workflow 进入 canonical `main` 后，才可执行一次受控 TAT 调度。调用返回的 `invocation ID` 不代表任务成功或站点已上线。当前固定入口只允许下载并独立验证到私有 staging，随后以 `DEPLOY_ACTIVATION_PENDING` 和非零状态明确停止；这是 #34 调度验收的安全边界，不是 #37 生产激活完成。首次账本、forward-only、Nginx 站点/reload、DNS/TLS 和公开激活仍须分别确认。

活动 `deploy-production` job 随 `main` push 自动触发；合并接线 PR 的那次 `main` push 也会生成新的 artifact 并尝试调用 TAT。必须在合并前完成下方的腾讯云 command/CAM/实例读回及 GitHub environment 核查；PR 检查中的跳过状态不构成生产调度验收。合并后以精确 `main` SHA 的 run、TAT invocation ID 和独立 task 终态分别收据化；首次任务仍按 `DEPLOY_ACTIVATION_PENDING` 预期解释，不将其非零结束写成网站上线成功。

历史下载器曾要求整个 run 达到 `completed/success`，只允许在精确身份不变时等待最多 30 秒。[PR #68](https://github.com/lyty1997/AxialMuseWebsite/pull/68) 将该版本合入 `main@441b214` 并认证安装；[run 40069951954 attempt 2](https://github.com/lyty1997/AxialMuseWebsite/actions/runs/40069951954/attempts/2) 当时六个 job 成功，服务器任务停于 `DEPLOY_ACTIVATION_PENDING`、exit 2，18 个文件与双摘要一致。该历史证据保留。

2026-10-26 复审确认：等待整个 run 会与同 job 等待 TAT 终态形成循环依赖。本地修复候选改为验证精确 run attempt 的 `Website quality gates`、`Minimum Node compatibility`、`Diagram compile check`、`Supply chain evidence` 与 `Production artifact` 各唯一且全部成功，允许整体仍为 `in_progress/null`，也接受 `completed/success`；下载前再次验证 artifact、run 和 attempt。不完整 job 列表、未成功 prerequisite/producer、身份或过期漂移均立即拒绝，不请求 ZIP。接口使用 [GitHub 按 attempt 列出 jobs](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run-attempt)。该候选尚未晋级或安装，现有生产入口仍是此前认证版本。

## #37 本机激活候选与现场执行清单

本节是 D-163 的可审查候选方案，用户已按 D-164 授权其 Git 晋级与受控现场执行；记录时尚未实施生产写入。新站账本从首次 Docusaurus 发布开始，不导入已删除旧站的历史。公网监听、DNS 与正式 TLS 留给 #38；本轮成功状态只允许为 `local-accepted`，不能报告网站已经公网可用。

### 固定组件与写入范围

从本次专题进入 canonical `main` 且 CI 成功的精确提交认证每个源文件 blob 与 SHA-256。新增六个 root:root/0644 模块：`deployment_state.py`、`url_exposure_ledger.py`、`release_install.py`、`nginx_activation.py`、`release_transaction.py`、`release_commands.py`，安装到 `/usr/local/lib/axialmuse/ops/deploy/`。同一 `release_commands.py` 的认证字节作为 root:root/0755 的四个固定命令安装到 `/usr/local/sbin/`：

| 命令 | 固定输入与作用 |
| --- | --- |
| `axialmuse-deploy` | 既有五参数；持锁下载/验证，再安装和本机激活 |
| `axialmuse-deploy-prepared` | 同样五参数；只从确定的私有 staging 重验并激活，不下载、不调用 TAT |
| `axialmuse-rollback` | `--commit-sha <40位SHA>`；只允许历史验收成功且兼容完整账本的已安装代 |
| `axialmuse-deploy-init` | `--new-site-ledger`；仅在 current/releases/账本均缺席时初始化，不覆盖或重建 |

只有既有 `axialmuse-deploy` 会被替换，其旧字节、owner/mode 与摘要须先保存在 root-only 回退目录；其余目标必须不存在。安装前冻结精确源清单和前态摘要，逐项原子安装、同步目录并由新 SSH 会话复核。现有 TAT 参数解析器、保存的 command、GitHub App 凭证、已升级下载器及 verifier 两文件组件不改写。部署与回滚同时取得 verifier 的既有共享锁和新的部署排他锁。

初始化创建 `/srv/axialmuse/releases`（0755）、`/var/lib/axialmuse/deployment`（0700）及规范空账本（0600）。状态目录保留账本连续摘要链、原始初始化标记、安装收据和每个事务的 request/plan/result；任一不完整事务或摘要断链阻断后续入口。所有失败 staging、安装候选与批准消费证据保留，不自动删除。

首次激活在账本预写及 current 切换之后创建 `/etc/nginx/conf.d/axialmuse-local.conf`（root:root/0644），只监听 `127.0.0.1:18080`，access log 关闭，精确 include `current/config/site-release.conf`。隔离候选监听 `127.0.0.1:18081`，验收后结束该候选进程；候选配置保留在私有状态目录。每个 release 中的 wrapper 将 root/include 同时固定到同一个 40 位 SHA。现有 nginx.conf 不覆盖；站点配置一旦存在必须逐字节符合固定模板，否则停止。2026-10-24 只读核查确认上述端口空闲、站点配置缺席、conf.d 已被 nginx.conf 加载；执行前仍须重新核对。

### 一次性批准与失败边界

`deployment/forward-only.json` 必须是 root:root/0600 的单链接普通文件，使用与 `deployment_state.canonical` 相同的 UTF-8/两空格缩进/LF 字节。字段固定为 `id`（32 位小写十六进制）、`identity`（完整五参数的 snake_case 键）、`before` 和 `after`（账本前后 SHA-256）、`expires`（UTC Unix 整数秒）。有效期必须在读取时剩余 0 至 3600 秒之间；具体身份和摘要在准备现场计划时从精确 artifact 与账本计算，不使用 latest。无 Secret 字段。

批准在账本预写前移入该事务的 `approval.json` 并同步两个父目录；历史已消费的 ID 永久拒绝重放。没有兼容 fallback 且批准缺失、过期或不匹配时不切换 current。失败的 forward-only 激活保留已承诺 URL 和候选，不回退不兼容旧代；确认状态完整后，可用新精确身份和新批准向前修复。崩溃留下无终态事务或持久状态不一致时，入口停止并要求人工审计，不能通过删除记录解锁。

### 已授权的受控现场次序（D-164）

1. 将本轮窄化补丁从精确 `main` 整理到独立 `codex/*` 分支，直接向 main 提 PR；不带入 dev 的九个并行提交。PR 检查全绿且 head/base 稳定后合并。该 main push 会新增一次自动 TAT 调度，届时服务器仍为旧准备入口，预期保留 staging 并以 `DEPLOY_ACTIVATION_PENDING` 停止。
2. main CI 完成成功且独立 task/staging 双摘要复核后，认证安装上述组件，显式初始化新站账本。保持原 verifier、下载器、App 凭证、失败 staging 和 Nginx 原配置摘要证据。
3. 以 #34 已验收的 `441b2140ff0bd2e8191c107ce9ebe6f8a92eadee` / run `40069951954` / artifact `12550609976` 的既有 staging 为首次候选；再次验证其 ZIP `e987884970a39eb2e40f516d9561c9ff7ae8e44ada222dcfe49c4ac49a4ff22c` 和 release tree `a4cc5eae66894794a163ec6a6bf72b01419faca9371fff767b19fdbf18350cad`。只有原字节及最新前态一致时，才生成绑定它和精确账本前后摘要的一次性批准，通过 `axialmuse-deploy-prepared` 完成首次本机激活。
4. 先从第 1 步的新 canonical staging 验证 URL 集合与第一代兼容；不能假定“只改运维代码”就可以省略账本与 HTTP 检查。不兼容即停止，不追加 forward-only 授权。确认精确 main 未漂移后，仅完整重跑该 main CI 一次，产生新 attempt/artifact 并通过已安装的新固定入口执行第二次 TAT 调度；独立核对 task 必须 `SUCCESS` / exit 0，且真实 current、HTTP 和账本匹配。之后用固定 rollback 命令回到第一代，再回到本次 canonical 代。整个方案最多新增两次 TAT（合并时旧入口准备一次、安装后完整验收一次），共四次明确的本机激活/切换；不追加其他 main push、重跑或调用。
5. 新 SSH 会话独立复核 current SHA、全部安装文件 owner/mode/摘要、Nginx 只监听本机、实际 200/301/查询与 metadata 404、账本链/备份和四次事务结果。完整证据进入 #37 后才关闭；不能用本地 fixture 或 GitHub CI 替代现场结果。若任一动作状态不明，保留现场并停止，不消耗下一次操作掩盖问题。

上述动作依 D-164 的用户明确授权执行，不由本清单自行扩大边界。不新增第三方服务、CAM 权限、浏览器外部请求或用户数据处理。

## GitHub App：服务器只读制品

1. 在 GitHub 账号 `lyty1997` 下注册专用 **private GitHub App**，关闭 webhook；Repository permissions 只将 **Actions** 设为 **Read-only**（Metadata read 为 GitHub 基础权限），其余保持 No access。不授予组织权限或订阅事件。
2. 安装时选择 **Only select repositories**，只选 `lyty1997/AxialMuseWebsite`。记录数字 App ID 与 installation ID；生成私钥 PEM，通过不经聊天、Issue、PR 或仓库的安全通道送到服务器。
3. 服务器使用 root-owned `/etc/axialmuse/`（mode `0700`），其中 `github-app-private-key.pem`（mode `0400` 或 `0600`）与 `github-app.json`（同权限）分别保存私钥和 `{"appId":"<数字>","installationId":"<数字>"}`。目录和文件必须为 root:root、普通文件、单链接；不要在 shell history、命令行参数、TAT 输出或日志中显示私钥。
4. 固定入口按需用 PEM 签发短时 JWT，再请求仅对 `AxialMuseWebsite`、`actions:read` 的 installation token；读回 token 的仓库和权限后仅访问固定 GitHub API。ZIP 的短时 302 URL 只经 HTTPS 无 Authorization 下载，不保存或输出 URL。若 App 权限、仓库、私钥、时钟或下载行为不符，停止发布。私钥轮换时先验证新 key，再撤销旧 key。

## 腾讯云：TAT 与 CAM

1. 在目标轻量服务器所属地域 `ap-shanghai` 创建一个保存的个人 TAT 命令，名称 `axialmuse-deploy`，类型 `SHELL`，执行用户 `root`，启用自定义参数，内容与仓库 [`tat-command.sh`](../../ops/deploy/tat-command.sh) **逐字节一致**。五个参数名固定为 `workflowRunId`、`artifactId`、`commitSha`、`artifactDigest`、`releaseContentSha256`；不设置默认参数，不设置定时/周期执行器或 COS 输出。创建后只记录 `cmd-...` ID，核对内容、执行用户、参数开关和目标地域。命令必须等待服务器上的固定入口完成安装后才可执行。
2. 建专用 CAM 子账号及 API 密钥，不使用主账号密钥。自定义策略的 `action` 仅为 `tat:InvokeCommand`，`resource` 仅列下列两个精确资源，替换主账号 UIN、实际 command ID、Lighthouse instance ID；不要使用 `*`、`tat:RunCommand`、`tat:CreateCommand`、`tat:ModifyCommand` 或实例管理权限：

   ```json
   {
     "version": "2.0",
     "statement": [{
       "effect": "allow",
       "action": ["tat:InvokeCommand"],
       "resource": [
         "qcs::tat:ap-shanghai:uin/<主账号UIN>:command/<cmd-ID>",
         "qcs::lighthouse:ap-shanghai:uin/<主账号UIN>:instance/<lhins-ID>"
       ]
     }]
   }
   ```

3. 将 SecretId、SecretKey **直接**写入 GitHub `production` environment secrets，名称分别为 `TENCENTCLOUD_SECRET_ID`、`TENCENTCLOUD_SECRET_KEY`；不要经过本地仓库、聊天或日志。固定命令及实例标识分别通过同一环境的 `AXIAL_TAT_COMMAND_ID`、`AXIAL_TAT_INSTANCE_ID` Secret 提供，地域 `AXIAL_TAT_REGION=ap-shanghai` 仍使用变量；缺失标识必须失败，不回退到旧变量。Environment 仅允许 `main` 分支部署；工作流另用 `GITHUB_TOKEN` 的 `contents:read`、`actions:read` 做只读身份复核。
4. 先核对 CAM 策略、command 内容和精确实例，再由当前 canonical `main` 的成功 run 做一次调度。记录脱敏 invocation ID 和独立 task 终态；任务输出只允许固定状态码，不包含 Secret、token、签名 URL、云账号或私密主机信息。任一结果不明时不自动重试。

依据：[GitHub App 安装令牌](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)、[GitHub artifact 下载权限](https://docs.github.com/en/rest/actions/artifacts)、[腾讯云 TAT CAM 资源粒度](https://cloud.tencent.com/document/product/598/70026) 与 [InvokeCommand](https://cloud.tencent.com/document/product/1340/52678)。
