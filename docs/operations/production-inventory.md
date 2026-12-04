# 生产环境清单

状态：active（#40 已验收关闭；DNSSEC 按 D-168 延期）
最近更新：2026-12-04
适用范围：M0 生产环境非敏感事实与验证记录

## 2026-11-14 / #42 服务器维护只读盘点

用户授权本轮只读盘点定时器、日志轮转、磁盘阈值和账本备份。通过既有严格 SSH 与 `sudo -n` 读取运行属性、配置和文件元数据；未读取访问、错误或认证日志正文，journal 仅查看文件头时间和占用信息。未执行任务、轮转、清理、备份或恢复，未修改服务器配置、凭证、云资源或 GitHub Issue；正常 SSH/sudo 审计日志仍会产生。本节为现场事实，不表示 #42 已完成。

| 项目 | 当前证据 | 与设计或验收的差距 |
|---|---|---|
| 系统定时任务 | `certbot.timer`、`logrotate.timer`、两个 apt timer 均 enabled/active/persistent；相关服务最近结果为 success，零 failed unit；Nginx、TAT、自动安全更新、rsyslog、journal、cron 服务 active | 在已盘点的 systemd/cron 入口中，未发现站点专用的每日/周/月维护、磁盘阈值或账本备份任务；系统自带任务不能替代这些能力 |
| 重复调度与厂商任务 | Certbot cron 与 logrotate daily 脚本含 systemd 运行时保护；root 的周期任务指向腾讯云 Stargate 脚本，未发现站点/账本备份或磁盘检查逻辑 | 保留既有厂商任务；不把其存在或执行结果当作 #42 验收 |
| 访问日志 | `nginx -T` 成功；实际加载的六个公网 server 块及本机 server 均 `access_log off`，当前 access 文件为空 | 仍有 14 份非空旧访问日志归档，文件修改时间为七月；关闭新日志不会自动删除历史数据 |
| 错误日志 | 六个公网 server 均为 `error_log /dev/null crit`；全局仍有 `/var/log/nginx/error.log`，其当前文件为空，另有三份六月/七月旧归档 | 当前公网错误日志不落盘，与维护手册的管理员可读、保留 7 天设计不一致；不能仅调整轮转份数就称日志能力已落实 |
| 日志轮转 | Nginx 为 daily / rotate 14 / notifempty / compress / delaycompress / create 0640；auth/syslog 为 weekly / rotate 4 / notifempty，已轮转文件权限 0640。`logrotate --debug /etc/logrotate.conf` 退出 0，无配置错误 | 份数不等于天数。debug 明确因当前文件为空跳过 Nginx 轮转，最后轮转记录仍在七月；缺少独立于新日志写入的到期处理，无法证明错误日志 7 天及 auth 目标 30 天的实际保留 |
| journal | 持久化 journal 存在，显式覆盖为 `ForwardToSyslog=yes`；未发现 `MaxRetentionSec` 显式设置，文件头可追溯到六月 | system/auth 信息还可能保留在 journal，不能只修改 auth.log 的轮转就宣称完成保留治理；本次没有读取事件正文或执行 vacuum |
| 磁盘与 inode | 本轮采样磁盘使用率 15.94%，inode 使用率 4.82%；所查站点、状态和日志目录落在相同使用率的文件系统 | 设计尚未确认资源告警阈值；在所查本地自动化入口未发现站点阈值检查。当前空闲不等于已配置告警，不自行设定百分比或自动清理条件 |
| 账本完整性 | 活动账本 root:root/0600，历史目录 root:root/0700；受部署锁保护的四代摘要链及活动 release 校验通过，事务 idle | 当前账本与原目录内的历史链属于同一故障域，不能代替独立备份 |
| 账本备份 | 发现发布事务的 before/after 账本及升级自测副本；最近事务 after 账本与当前账本摘要相同。`/var/backups` 所见是系统包数据库备份 | 未发现独立、例行、带保留规则和校验回执的账本备份；自测及发布事务文件不冒充例行备份。本轮未核验腾讯云当前快照或做恢复演练 |
| release 留存 | 20 个目录均通过现有 release 读取校验；10 个与当前账本兼容、10 个不兼容，当前版本兼容 | 尚未发现站点清理任务，目录数超过设计默认最近 5 个成功版本；清理候选还须识别当前、兼容 fallback 和旧 worker 引用，不能只按数量、时间或单独 symlink 决定删除 |

盘点开始与终点活动版本均为 `main@c0d4a75bee73f464fb264542828238476b558f85`；四代账本及历史摘要一致，未发生发布身份或账本漂移。私有容量、完整路径元数据、调度属性及文件头证据只存于本机权限 0700 的 `/tmp/axial-issue42-inventory-BI5RQP/`，不复制日志、私钥或账号数据入库。

后续先补齐磁盘/inode 阈值、备份频率/保留/失败通知和日志保留执行边界，再准备仓库候选及隔离反例。systemd、logrotate、journal、root-owned 备份位置、快照或清理的生产写入仍按 [#42](https://github.com/lyty1997/AxialMuseWebsite/issues/42) 单独授权；本轮不执行，也不关闭 Issue。

### 同日清理前检：发现退役协议缺口，未删除

用户随后要求清理不兼容 release。重新持生命周期/部署锁核对，仍为 20 个目录、10 个兼容和 10 个 `DEPLOY_RELEASE_INCOMPATIBLE_ROUTE`，current 与四代账本摘要未变。生产三个相关部署模块摘要与本地源码相同。

从删除结果反查后续调用发现，历史成功集合没有区分退役与当前可用版本，fallback 遍历先读文件再判断兼容性。临时真实磁盘对照中，保留旧目录时，有效授权的新增重定向发布成功；仅删一个已不兼容旧目录时，发布返回 `DEPLOY_REJECTED`、事务原因 `DEPLOY_INTERNAL`，未走到有效授权消费，current/账本保持原值。因此本次没有删除或移动服务器 release、历史事务或收据。诊断程序及结果保存在本机 0700 目录 `/tmp/axial-issue42-cleanup-AeHeWl/`；问题与盘点缺口由 [#88](https://github.com/lyty1997/AxialMuseWebsite/issues/88) 跟进。现有清理授权继续有效，须先具备不会破坏后续部署的退役机制，再重新核验并执行。

## 使用规则

本文只记录恢复站点所需的非敏感事实。密码、恢复代码、API token、支付资料、注册人身份信息和个人联系方式不得写入本文或仓库；它们由站点所有者在密码管理器和供应商后台维护。

生产站点已按 D-166/D-167 启用，未核验字段保持“未设置”或“未核验”。每次域名、DNS、托管或发布分支变化后同步更新，并在变更记录中留下日期与原因。

2026-11-11：[验收证据](https://github.com/lyty1997/AxialMuseWebsite/issues/40#issuecomment-6787165536)已回填并读回核验，#40 已以 `completed` 关闭；以下生产身份为 2026-11-10 的只读复核，不宣称本日重新连接服务器。

2026-11-10 的只读复核：生产为 `main@05984ea43bf167b4a3d03bb82dc86cf1f2b528b4`，成功 CI run `42066991961` attempt 1、artifact `13433568915` 与 GitHub production deployment `7579620285` 一致。六条公开页面、36 个公开文件及服务器 release 完整性通过；22 笔事务无 pending、四代账本链完整，观察开始后未发现发布事务或 current 切换。UTC 2026-11-06 至 2026-11-09 的 290 次采样覆盖 72 小时 16 秒，零失败/空档；终点 80 项公网和 24 项浏览器视口检查通过，直连与既有代理路径可用。明确技术验收通过；代理出口未知的事实保留，但独立外网来源证明不是 #40 的强制前置。完整身份、摘要、失败回执与边界见[终点独立复核](production-health.md#2026-11-10-终点独立复核)。本轮无 Git 发布、生产配置或服务写入；下表中旧日期仍表示当时观测，不改写历史云控制面或系统维护回执。

2026-10-25 历史上线事实：`main@2cf04ee` 六项 CI 和唯一新增 TAT 成功；公开 HTTPS、一次 prepared 发布及真实续期 dry-run 已独立验收。八目标/十一个未变组件/五份备份、六个发布事务、未变账本、七次 reload 通过；详见[执行回执](public-https-setup.md)。

## 所有权

| 项目 | 当前值 |
|---|---|
| 站点所有者 | 项目所有者 |
| GitHub 仓库 | `https://github.com/lyty1997/AxialMuseWebsite` |
| 生产分支 | `main` |
| 开发主干 | `dev` |
| 域名注册商 | 腾讯云 |
| 权威 DNS | 腾讯云 DNSPod，已通过公共 DNS 核验 |
| 托管平台 | 腾讯云轻量应用服务器 |

## 域名与 DNS

| 项目 | 当前值 | 最近验证 |
|---|---|---|
| 注册域名 | `axialmuse.com` | 用户于 2026-07-12 确认 |
| canonical URL | `https://www.axialmuse.com/` | 2026-10-25 公网严格 TLS、真实字节与 Chrome 验收 |
| nameserver | `broderick.dnspod.net`、`sandpaper.dnspod.net` | 2026-10-25 两权威 NS/公共 DNS 核对 |
| DNSSEC | 未发现父区 DS/域名 DNSKEY；D-168 确认暂缓，保留免费套餐 | 2026-10-25 公共 DNS；2026-10-26 用户决定 |
| 根域重定向 | HTTP/HTTPS 根域均按同代 exact 规则单跳至 canonical，路径/查询保留 | 2026-10-25 四主机公网验收 |
| 域名到期日 | 未设置 | - |
| 自动续费 | 未设置 | - |

DNS 记录上线后按以下格式记录用途，不记录仅存在于供应商后台的验证 secret：

| 类型 | 名称 | 目标或用途 | 代理状态 | TTL |
|---|---|---|---|---|
| A | `@` | 已存在，默认线路，目标匹配实例 metadata 的公网 IPv4 | DNSPod | 600 秒 |
| A | `www` | 已存在，默认线路，同根域目标 | DNSPod | 600 秒 |
| A | `<project-slug>` | 仅为已批准项目显式创建；当前无记录 | DNSPod | 计划 600 秒 |
| AAAA | `@` / `www` | 当前无记录；M0 不计划启用 | DNSPod | - |

2026-10-25 所有者确认后台只有上述符合预期的 A，没有其他线路或 MX/TXT/CAA。此为所有者脱敏确认，不是本会话经 DNSPod API 全量导出的证据；公共查询也不构成完整 zone 枚举。任何 DNS/DNSSEC 写入前仍须私密保存全量旧值并另获授权。#39 HTTPS 已验收；2026-10-26 D-168 确认 DNSSEC 延期，#38 按现有 DNS 收尾。未购买、迁移或新增 HTTPS 类型记录，HSTS/CAA 和活动监测见[具体边界](production-health.md)。

## 腾讯云轻量应用服务器

| 项目 | 当前值 |
|---|---|
| 实例地域 | 中国上海；用户于 2026-07-13 确认，并于 2026-07-30 人工核验同一目标实例、地域/镜像/规格和生命周期未发现阻断偏差 |
| 操作系统与版本 | Ubuntu Server 24.04 LTS 64bit；2026-07-29 通过严格主机密钥校验的 SSH 只读命令核验 |
| 镜像类型 | Ubuntu Server 系统镜像；用户于 2026-07-30 在控制台核验具体镜像与目标实例未发现阻断偏差，精确镜像标识不写入仓库 |
| CPU 与架构 | 2 个在线 CPU，Linux `x86_64` / Debian `amd64`；2026-07-29 服务器只读核验 |
| 内存 | 约 2 GiB；2026-07-29 服务器只读核验，只记录容量，尚无已批准资源阈值 |
| 系统盘 | 50 GB 块设备；2026-07-29 服务器只读核验，用户于 2026-07-30 在控制台复核资源规格未发现阻断偏差；实时使用率和精确控制面值保留在私密现场记录 |
| 当前用途 | 用户确认只读盘点发现的既有静态网页为此前部署且可删除；其专属配置和 Web Root 已于 2026-07-29 清理。主站源码、Node/npm、数据库、容器与其他应用内容未发现；额外管理身份和腾讯云代理的首启来源已经归因，用户选择本轮保留 TAT 与腾讯云代理，额外管理身份已按 D-118 完成可逆禁用 |
| 公网 IP | 不写入仓库，从腾讯云控制台与 DNS 查询 |
| 实例到期与自动续费 | 用户于 2026-07-30 人工核验未发现阻断偏差；精确值不写入仓库 |
| 快照能力与当前恢复点 | 用户于 2026-07-30 人工核验快照支持、配额与控制台恢复入口未发现阻断偏差，D-117 加固前快照保留为历史恢复点；2026-08-02 又为 D-122 已提交的当前加固态创建软件事务前系统盘快照，确认控制台终态正常且恢复通道可用。均未执行恢复演练，精确快照标识不写入仓库，恢复或删除未授权 |
| TAT agent | 目标机本地 agent 已核验为腾讯云组件且 active/enabled，无新增公网监听；用户于 2026-07-30 人工核验控制面 online 且无未知任务，并选择本轮保留 TAT 与腾讯云代理。D-129 新 boot 的脱敏诊断再次确认本地 `tat_agent.service` active/running/enabled；用户又在 D-130 人工确认当前腾讯云控制面正常。该人工确认与本机服务证据分开记录；精确版本、任务和服务姿态保留在私密现场记录 |
| Web 与 TLS 组件 | 2026-10-25 Nginx 配置测试、严格 TLS 与真实续期 hook 通过；Nginx/Certbot timer active/enabled。双域名 lineage 为 `/etc/letsencrypt/live/axialmuse.com`，到期 `2027-01-23 13:33:10 UTC`；叶证书 SHA-256 `215ddd80bfef1ebf99fd5f823716a2d0d578690621a92cac07726bf898f423d0`。仅 IPv4 80/443 和本机 18080；HSTS 关闭 |
| SSH、账户与系统防火墙 | D-159 当前复核严格 WireGuard SSH 和非交互 sudo；公钥专用、禁止 root/密码/键盘交互/空密码认证和唯一 authorized_keys 策略通过。UFW 仅允许 Web、WireGuard UDP 和目标/来源均限定隧道地址的 wg0 TCP 22，服务器双栈转发关闭。详细身份、地址、规则与密钥不入库；D-118 至 D-135 历史保留于下方验证记录 |
| 腾讯云入站边界 | WireGuard 完成时所有者已确认 Web TCP 80/443、单一 WireGuard UDP 入站和公网 TCP 22 关闭。D-159 只复核主机 UFW 与严格隧道 SSH，未重新读取或修改云规则；不把主机观测当作云控制面独立证明 |
| 软件与源码边界 | `/root`、`/home`、`/srv`、`/opt`、`/var/www` 与 `/usr/local` 未发现 Node/npm、容器运行时、主站源码 clone、`node_modules` 或 Node manifest；Git 及系统下载、归档、哈希工具已存在 |
| 系统更新 | 只读核验窗口内观察到当前管理身份另行发起并完成系统包升级，用户于 2026-07-30 确认是本人有意执行；关键服务与配置终态复核通过。Ubuntu 官方自动安全更新服务及两个 apt timer 已启用，未配置自动重启。D-124 于 2026-08-02 以单一事务精确升级 `distro-info-data`、`libssl-dev`、`libssl3t64`、`openssl`、`tzdata`、`tzdata-legacy` 六包，并新增七个 Certbot 最小包，零额外、零移除且未执行 `autoremove`；当时的独立软件后验通过。D-129 后来执行唯一维护重启并确认 boot 改变；diagnostic-only remainder 在同一新 boot 证明精确包、自动更新和 `reboot-required` 缺席等当前语义门禁通过，但 vendor/cross-reboot posture 正式契约仍 pending，也没有重新建立基线 |
| 生产目录 | #37 已创建并验收 `/srv/axialmuse` 与 `/var/lib/axialmuse`；#39 最终 current 为 `2cf04ee8a781af1181b8e377a395d0a211c27e3e`，六个事务全部成功，URL 账本摘要保持 `2bd67fdfc737ea75047eb235cb64495865f5c91ac5d58bf1b2eaf42a2573d4de`；精确升级备份保留 |
| Web Root | 目标：活动 `site-release.conf` 中 `/srv/axialmuse/releases/<sha>/payload` 的精确绝对路径；`current` 只在配置解析时选代 |
| 生产分支 | `main` |
| 发布方式 | GitHub Actions 从精确 main 构建不可变 artifact，经受限 TAT 校验/原子安装、同代 Nginx 和账本兼容检查；#34/#37 与 #39 的公网模式均已独立验收 |
| 构建位置 | 目标：仅 GitHub Actions 构建；PR/`main` 的 `website-quality` 与 release-eligible `production-artifact` 各自在独立 runner 构建，只有后者对 `main` 精确 SHA fresh rebuild + full quality 的 build 可部署；生产服务器不构建 |
| Build command | `build`、`package:artifact` 与 `check:artifact` 已进入 canonical main；`a5ad326` 的 CI run `30986857755` 中 production-artifact job 成功。本轮以该 CI 认证 #36 源码前置，真实 ZIP/下载/部署仍归后续独立验收 |
| Output directory | Docusaurus production 输出为默认 `build/`，临时交付根为 `dist/release/`，均不提交；服务器精确 release 的 `payload/` 已部署，14 个文件公网字节与 CI artifact 一致 |
| Artifact 身份 | 已实现提交 SHA、source build tree、releaseContentSha256、七项 producer outputs 与跨 Action seal。a5ad326 已有成功 producer run；本轮未提取或重新验收实际 artifact ID/digest/ZIP，不据此声称服务器发布成功 |
| Artifact 内容 | 已实现 payload/metadata 的确定性封装并进入成功的 canonical main producer；生产 ZIP 的独立取回复验、消费和真实发布仍待后续任务 |
| 服务器 artifact 校验器 | 已从首次安装的 `7c0865f` 前向升级到 canonical `main@a5ad326`。D-159 分别认证五个 blob，以 bootstrap receipt 摘要作 CAS head，唯一升级返回 committed/upgraded。新会话独立证明 verifier/golden 字节、root:root、目录 0755、verifier 0755、golden 0644、单链接/live inode、6 向量自测和 receipt 链一致；旧 slot/genesis/event receipt 保留，仅清理本次五文件传输目录 |
| 跨 job build 边界 | E-015 固定不上传或下载中间 build artifact；`production-artifact` 在 fresh runner 自包含重建、重验和封装，避免消费其他 job 文件系统 |
| 发布新鲜度 | #34 已由本地提交 `2c40e87` 在活动 workflow 外实现七项 producer outputs、当前 GitHub context、canonical main/run/artifact/head/digest 的两次 main 交叉核验，以及 main 不取消/生产串行的静态 concurrency 候选；尚未接入真实 workflow/API，concurrency 仍不替代新鲜度 |
| Workflow token | prerequisite 与 #14 producer 的 `contents: read` 已由本地提交 `7b5cc47` 配置，其他 producer scope 为 `none`；#34 本地提交 `2c40e87` 的静态 deploy fixture 只允许 `contents: read`、`actions: read`，但尚未写入活动 workflow 或真实 environment |
| TAT 调度 | #34 已实现固定 `ap-shanghai`、单 command/instance、五参数 `InvokeCommand` 的 TC3 签名与 dry-run；成功 `status: dispatched` 只记录 invocation ID，不表示 task/部署成功。实际 command/instance、CAM、environment 与 #37 终态查询均未接线 |
| Artifact 读取 | canonical 仓库为 public，但 2026-10-19 实测 ZIP 下载匿名 HTTP 401；服务器须按 D-161 使用仅本仓库 `Actions:read` 的专用 GitHub App，凭证与真实下载验收尚待。GitHub environment protection 的实际配置仍待接线验收 |
| 服务器发布职责 | #35 verifier 和 #37 持锁不可变安装/URL 账本/精确 SHA 激活已安装并验收；#39 以显式 root-only 模式接入同代公网配置、严格 TLS 和固定续期 hook，继续复用 verifier 与部署锁及完整账本兼容恢复 |
| 活动重定向身份 | 当前 main 的真实 artifact `12602585347` 通过 verifier 和独立公网验收；两条运行规则、公开路由和 Nginx include 均与同代 release 绑定 |
| URL 暴露账本 | 目标：`/var/lib/axialmuse/url-exposure-ledger.json`；每次 reload 前只追加候选的全部规范 200 路径和新增或改指的 registered 301 边，`canonical-slash` 不入边账本但 target 由路由预写保护；记录每次 deployment 前后摘要并由 root-owned 备份保护，当前未创建 |
| 回滚兼容谓词 | 目标：每个历史 published route 仍可解析，每条历史 301 边的 source/target 收敛到同一当前 200；只有目标文件但缺少 source 规则不算兼容 |
| 服务器主站工具边界 | 不安装 Node/npm，不拉取主站源码，不从源码 checkout 执行脚本或构建；2026-07-29 对登录 home、`/srv`、`/opt`、`/var/www` 与 `/usr/local` 的只读扫描未发现 Node/npm、源码 clone、`node_modules` 或 Node manifest |

### #36 第一阶段服务器只读核验

2026-07-29 经用户授权，只通过已核对主机密钥的 SSH alias 执行非交互、脱敏的服务器侧只读盘点；所有特权读取均使用 `sudo -n`。D-113 的 Agent 探针本身没有安装、升级、删除或编辑软件与文件，没有改变用户、SSH、防火墙、systemd、Nginx、TAT、DNS、TLS 或云资源，也没有运行部署、artifact 校验或 HTTP 冒烟；随后 D-114 另行授权并完成了上文记录的旧静态站点定向清理与 Nginx reload，不扩大到其他状态。继续核验时观察到当前管理身份另行发起的系统包升级已经完成；该动作不属于 D-113 探针或授权，用户后来按 D-115 确认升级是本人有意执行。具体命令、逐项状态和当前安全姿态只保留在私密现场记录；公开仓库不使用复合 SSH 入口的整体退出码替代每个探针的独立证据。

| 核验域 | 公开结论 |
|---|---|
| 系统、架构与资源 | Ubuntu 24.04、`x86_64` / `amd64` 与用户提供的系统基线一致；资源值已记录，控制面实例、规格与生命周期人工核验未发现阻断偏差 |
| 监听、进程、软件与源码边界 | 监听均已映射到本机进程；旧静态网页已由所有者确认并删除，腾讯云代理的本机来源已归因且用户选择本轮保留；Node/npm、数据库、容器、开发服务和主站源码未发现 |
| SSH、管理身份与双层防火墙 | 额外交互身份的创建来源和闲置状态已经查明，D-118 可逆禁用及独立后验已经完成；D-119/D-120 SSH 全局策略已通过两条独立严格公钥会话和最终后验并达到 `committed_clean`。D-122 OS UFW 已按最小 IPv4 边界提交，第二条严格 SSH、提交状态清理及重启前稳态均通过；D-128 component-aware transition 又以 `status=complete outcome=committed` 完成。D-129 唯一重启后，严格 SSH unavailable→available、boot 改变、system running、normalized non-vendor oracle 与防火墙双读稳定已经确认；IPv4 YJ 链声明、引用和规则持续缺席，完整 post-reboot 因而 pending。云层 TCP 80/443 和单一 SSH 来源是重启前最后由用户确认的精确规则事实；用户在 D-130 又人工确认当前腾讯云控制面正常。精确地址、端口与规则正文只保留在私密现场记录 |
| Web、TLS、TAT 与系统运行时 | 旧静态站点已删除；D-124 当时的独立软件后验证明无未知非本地 TCP 监听、Nginx/TAT active、failed unit 为零，Ubuntu 官方 Certbot 七包、CLI/timer 和无 ACME 状态通过。D-129 新 boot 的 diagnostic-only remainder 又在两条间隔 10 秒的新会话中一致证明 Nginx、Certbot、监听、failed units 与本地 TAT 当前语义门禁通过；原正式完整后验仍因 vendor/cross-reboot posture 契约 pending。用户已在 D-130 人工确认当前腾讯云控制面正常；D-132 首轮 formal 在继承的 `ExecStart` 形态门禁失败且未形成 receipt。D-133 当前分类确认 TAT 为 `single-zero` 且 unit/fragment/process 门禁均为真，unattended-upgrades 为 `numeric-pair` 且 unit/fragment 门禁均为真；D-134 已把该差异编码为严格 unit-aware v2 本地候选，这两步本身均不构成 formal acceptance。后续获准的一轮 v2 formal 已在同一 boot 的两条 fresh SSH 会话中间隔至少 10 秒完成，所有 gates 均为真，结果为 `status=accepted-with-residuals`、`vendorState=fully_absent`、`aggregateDisposition=accepted_residual_unattributed`，且 `serverMutationPerformed=false`。Python 3.12 前置运行时已盘点；verifier bootstrap 只有工作区候选，没有现场安装证据 |
| 系统补丁与重启 | 最近系统包升级后的关键服务和配置复核通过，用户确认升级是本人有意执行；D-117 降为历史恢复点，当前 D-122 加固态软件事务前快照已确认正常且恢复通道可用。Ubuntu 官方自动安全更新服务和两个 apt timer 已启用，未配置自动重启；D-124 精确六包升级与七包新增及当时的独立软件后验已经完成。D-129 的唯一维护重启已经执行，SSH unavailable→available、boot identity 改变和同一新 boot system running 已确认；正式 post 在 vendor declaration predicate 失败，结果保持 `post-reboot-pending`。diagnostic-only remainder 证明 `reboot-required` 缺席、包/自动更新及其余当前语义门禁通过，但重启前后聚合 posture 摘要不等；未重新建立基线，也未第二次重启 |
| 当前恢复点 | 用户确认 D-122 加固态软件事务前系统盘快照在腾讯云控制台为正常，控制台或 TAT 恢复通道可用；未执行恢复演练，恢复或删除仍须另行授权 |
| #36 证据与重启门禁 | D-125 正式隔离重建回执按当时 schema 继续保留 `environmental_inconclusive`；TEST-NET 重放支持 initial-enable 到 persisted reload/cold-start 时序作为 103/105 差异的强结构候选。D-126 以唯一一次获准的服务器只读语义变换探针得到 `status=complete oracleMatch=true`，只证明 transition 前的当前内容关系；D-128 在独立授权下执行 component-aware transition 并得到 `status=complete outcome=committed`。D-129 又在独立授权下只执行一次重启；授权已消费，结果因 vendor declaration predicate 不满足而保持 pending。D-130 新建的只读逐组件语义验收源码/契约已本地审计；D-132 获准的一轮 formal 以 `remote-posture-exec-start-shape` 失败，没有 receipt 或自动重试，也不改写 D-129。D-133 随后以一次同 boot 隐私安全分类确认当前 TAT `single-zero` 与 unattended-upgrades `numeric-pair` 形态及对应布尔门禁，但不构成 formal receipt。D-134 已本地升级 unit-aware v2 policy/schema、receipt 路径与正反例；后续获准的一轮 v2 formal 已生成 mode `0600`、被 Git 忽略的本地私有 receipt，并完成独立校验：两条 fresh SSH 会话位于同一 boot、间隔至少 10 秒，所有 gates 均为真，结果为 `status=accepted-with-residuals`、`vendorState=fully_absent`、`aggregateDisposition=accepted_residual_unattributed`、`serverMutationPerformed=false`。该结果不改写 D-129/D-132，也不追溯证明历史因果；除正常 SSH/sudo 审计副作用外，本轮没有服务器或云资源写操作。#36 只剩 bootstrap、verifier 与 golden 进入 canonical `main` 后的 verifier 现场安装；第二次重启、服务恢复、再基线、云规则变更或 #37 仍须另行授权 |
| 腾讯云控制面 | 用户于 2026-07-30 提供脱敏逐项结论：实例/生命周期、快照能力/配额、恢复入口、TAT/任务、代理保留和账号保护未发现阻断偏差；2026-08-02 确认 Web IPv4 入站已开放。方案 A 删除额外 SSH 来源并失联后，用户曾恢复此前三条受限规则集合；严格 SSH 成功，服务器实际来源仍是槽位 2 且与 OS UFW 唯一 SSH 来源匹配。用户之后在 D-129 前确认两个额外来源已再次删除、云层只保留该同源单一 SSH 入口；D-128/D-129 没有修改云规则。用户在 D-130 又人工确认按当前主机侧证据未发现问题，且当前腾讯云控制面正常；该结论不是 Agent 从本机进程独立推导的控制面证明。另有一条历史出带宽告警无法确定归因；用户按 D-116 接受仅限该单次告警的残余不确定性，未来复发或持续异常仍重新失败关闭 |

第一阶段结论仍为 **GAP / 失败关闭**，不是 #36 完成证据。旧静态站点、控制面基础核验、当前 D-122 加固态恢复点、额外管理身份的可逆禁用、D-119/D-120 SSH 全局策略、D-122 OS 防火墙重启前稳态、云 Web 入站，以及 D-124 精确软件事务和当时的独立后验已经收敛，TAT 与腾讯云代理按用户决定保留。D-125 正式隔离重建结果为 `environmental_inconclusive`；D-126 只读探针关闭 transition 前的当前内容关系，D-128 唯一正式 component-aware transition 得到 `status=complete outcome=committed`。D-129 随后只执行一次维护重启，确认 SSH unavailable→available、boot 改变和 system running；完整 post-reboot 因 IPv4 YJ vendor 声明、引用和规则缺席而保持 `post-reboot-pending`。用户在 D-130 人工确认当前主机侧无已知问题且腾讯云控制面正常，新只读逐组件源码/契约已本地审计。D-132 首轮 formal 在语义观测阶段以 `remote-posture-exec-start-shape` 失败，没有生成 receipt 或自动重试；该错误码本身不标识具体 unit。D-133 单次同 boot 当前分类确认 TAT 为 `single-zero` 且 unit/fragment/process 门禁均为真，unattended-upgrades 为 `numeric-pair` 且 unit/fragment 门禁均为真；它把候选修正收窄到 TAT outer normalizer，但不追溯证明 D-132 瞬时根因，也不构成 formal。D-134 已本地完成严格 unit-aware v2 候选、schema/receipt 隔离与反例审计。后续获准的 v2 formal 已生成并独立校验私有 receipt：两条 fresh SSH 会话位于同一 boot、间隔至少 10 秒且所有 gates 均为真，结果为 `status=accepted-with-residuals`、`vendorState=fully_absent`、`aggregateDisposition=accepted_residual_unattributed`、`serverMutationPerformed=false`；D-129/D-132 历史保持不变。除正常 SSH/sudo 审计副作用外，本轮没有服务器或云资源写操作，也没有第二次重启、UFW reload/再基线、手工补链、腾讯服务重启、云规则或快照操作。#36 当前只失败关闭于 bootstrap、verifier 与 golden 进入 canonical `main` 后的 verifier 现场安装；任何恢复、再次重启以及 #37 均须新的明确授权。

在上述正式回执之后，D-125 又开展了不连接服务器、不读取真实配置或使用真实地址的 TEST-NET 补充重放。UFW 0.36.2 源码顺序与非敏感等价配置连续两次复现 initial-enable 103、reload 105：首次 `enable` 先加载当时没有 IPv6 用户规则的 `user6.rules`，logging 随后才把两个标准 IPv6 rate-limit 终止规则写入持久配置，后续 reload/cold-start 才加载它们。等价配置中 IPv4 投影不变、IPv6 只新增这两个规则，IPv6 user input/output/forward 为空，且没有 jump/goto 进入对应 limit 链，因此新增规则在该等价配置下不可达。这只支持首次启用时序作为当前 103/105 mismatch 的强结构候选；重放结果与正式回执仅完成逐链数量绑定，不能证明真实规则内容 exact 一致。现有冻结 transaction/evidence 已按契约清理真实输入，仅余不可逆 hash/摘要，无法再恢复输入完成本机 exact 重放；该路径已经失败关闭，正式 `environmental_inconclusive` 和最早 full-live 摘要的组件缺失残余继续保留。D-126 随后执行了唯一一次获准的只读语义变换探针并返回 `status=complete oracleMatch=true`，闭合当前规范化 non-vendor 与冻结 oracle 的两规则变换关系；它没有传出配置、规则或摘要值，也没有写服务器。用户在 D-128 接受历史不确定性后另行授权并完成 component-aware transition，结果为 `status=complete outcome=committed`；该结果仍不追溯证明历史因果。D-129 后来执行唯一维护重启，原 formal 永久保持 `post-reboot-pending`。D-132 首轮 D-130 formal 已失败且没有 receipt；D-133 单次当前分类已把后续候选修正范围收窄到 TAT `single-zero` outer normalizer，D-134 已完成对应 v2 本地契约。后续获准的 v2 formal 已形成并独立校验 `accepted-with-residuals` 私有 receipt，不改写 D-129/D-132；#36 只剩受 canonical `main` 前置约束的 verifier 现场安装。

## 项目体验子域名

| 项目 | 当前值 |
|---|---|
| 注册表 | `docs/contracts/project-experiences.json` |
| 命名模式 | `https://<project-slug>.axialmuse.com/` |
| 默认发布模式 | `static` |
| 默认索引策略 | `noindex` |
| DNS 策略 | 显式 A 记录，不使用泛解析 |
| Nginx 策略 | 精确 `server_name`，独立 Web Root |
| 证书策略 | 每个项目单独签发单主机证书 |
| 已登记项目数 | 1 |
| 已批准在线体验数 | 0 |
| `live` 项目数 | 0 |

| 项目 | 保留主机名 | 状态 | 当前公开方式 | DNS |
|---|---|---|---|---|
| DocRestore | `docrestore.axialmuse.com` | `planned` / `dnsProvisioning: disabled` | 主站项目说明和 GitHub 仓库；演示视频后续追加 | 禁止创建 |

## 备案与合规

| 项目 | 当前值 |
|---|---|
| 主站 ICP 服务备案号 | `沪ICP备2026029086号-1`；维护者于 2026-12-04 提供备案服务信息，本机未独立取得工信部查询结果 |
| 腾讯云接入备案 | 用户于 2026-12-04 确认备案及接入正常、网站名称与当前公开内容相符 |
| 页脚 ICP 备案号 | 2026-12-04 只读核查时生产仍展示缺少后缀的旧号码；目标为完整服务号 `沪ICP备2026029086号-1` 并链接 `https://beian.miit.gov.cn/`，候选当时尚未发布 |
| 公安联网备案 | 未核验 |

## 搜索与公开入口

| 项目 | 当前值 |
|---|---|
| 主站项目目录 | `docs/contracts/projects.json`；已登记 2 个项目，均待随主站发布 |
| `robots.txt` | 未发布 |
| `sitemap.xml` | 未发布 |
| Google Search Console | 未设置 |
| 公开身份入口 | GitHub 个人主页 `https://github.com/lyty1997` |
| 访问分析 | 不引入 |

## 日志边界

| 项目 | 当前值 |
|---|---|
| Nginx access log | 公网与 bootstrap vhost 已关闭；精确活动配置独立匹配 |
| Nginx error log | 公网请求 error log 为 `/dev/null crit`，避免 URL/query 留存；配置测试、操作和失败诊断保留在 root-only 升级目录 |
| SSH/system auth log | 计划按系统轮转，目标 30 天 |
| 外部日志服务 | 不引入 |

## 最近生产验证

| 检查 | 结果 | 时间 | 对应提交/部署 |
|---|---|---|---|
| DNS | `@`/`www` A 匹配预期服务器，无 AAAA/CNAME；本轮未修改 | 2026-10-25 | 现有 DNS 身份和实际公网连接复核 |
| DNSSEC | D-168 确认暂缓；#38 依调整后的现有 DNS 范围验收关闭，不购买或修改 NS/DS | 2026-10-26 | [关闭证据](https://github.com/lyty1997/AxialMuseWebsite/issues/38#issuecomment-6409820383)与用户决定 |
| TLS/HTTPS | 双 SAN/系统信任/14 个 payload 哈希/四主机/CSP/浏览器通过，真实续期 dry-run 与新增成功 hook 回执匹配；实际七次 reload | 2026-10-25 | `main@2cf04ee` / CI `40201521669` / artifact `12602585347`，详细回执见上方链接 |
| SSH 全局策略 | D-119/D-120 已由两条全新的严格公钥专用会话复核管理身份、`sudo -n`、服务、配置树与全部有效值，事务终态为 `committed_clean` | 2026-07-30 | 脱敏现场验收；不记录主机、账号、IP、指纹或密钥摘要 |
| OS 防火墙 | D-122 已提交 UFW 最小 IPv4 入站边界，完成第二条严格 SSH、事务临时状态精确清理及重启前稳态验收；D-122 验收时，既有腾讯 YJ 链相较该事务写入前保持不变 | 2026-08-01 | 脱敏现场验收；开发机本地 UFW 与腾讯云控制面均未操作 |
| 软件与 Certbot 基线 | D-124 精确完成六包升级与七包新增，零额外、零移除；独立软件后验确认全部十三包、APT 标记、Certbot CLI/官方 timer、无 ACME 状态及既有 SSH/UFW/YJ/Nginx/TAT/监听边界 | 2026-08-02 | 该回执形成时尚未重启、签发证书或安装 verifier；D-129 diagnostic remainder 已通过当前软件语义门禁，D-129 原 formal 保持 pending；D-132 首轮 D-130 formal 失败且没有 receipt。D-133 分类与 D-134 本地契约本身不替代 formal，但后续获准的 unit-aware v2 formal 已形成并独立校验 `accepted-with-residuals` 私有 receipt；verifier 仍未现场安装 |
| 云 SSH 管理通道 | 用户在 D-129 前确认此前恢复的两个额外来源已再次删除；当时云层只保留与 OS UFW 唯一 SSH 来源规则匹配的同源管理入口 | 2026-08-03 | D-128 formal 前后的严格 SSH 与 sudo 后验通过；D-129 未修改云规则，用户在 D-130 又人工确认当前腾讯云控制面正常 |
| D-125 UFW 隔离重建 | `enable`、`reload`、`cold-start` 各两次均完成且稳定；三模式归一化规则投影一致，结构计数仅重建侧 IPv6 规则数多 2，但精确归一化规则摘要不匹配，结论为 `environmental_inconclusive` | 2026-08-02 | 取证前后现场归一化投影与 config/package/boot 摘要组相同；随机容器与本地临时敏感配置副本按契约清理。未写服务器、未 reload、未重启、未重新建立基线；敏感转移授权已消费 |
| D-125 TEST-NET 补充候选 | UFW 源码顺序和非敏感等价重放支持 initial-enable 时序作为 103/105 差异的强结构候选；等价配置中 IPv6 只新增两个标准 limit 终止规则，且在无 IPv6 用户规则配置下不可达 | 2026-08-02 | 未连接服务器或读取真实配置；与正式回执仅有逐链数量绑定。冻结证据不含可恢复真实输入且 hash 不可逆，本机 exact 重放已失败关闭；正式回执继续为 `environmental_inconclusive`。后续 D-126 已完成当前内容关系探针 |
| D-126 一次性只读语义变换探针 | `status=complete oracleMatch=true`；当前规范化 non-vendor 投影加入两条公开标准 IPv6 rate-limit 终止规则后精确等于冻结 oracle | 2026-08-02 | 授权已消费；未写服务器、reload、重启或重新建立基线。仅证明当前内容关系，不证明历史因果，也不授权 transition、verifier、云规则变更或 #37 |
| D-128 component-aware transition | `status=complete outcome=committed`；一次受 watchdog 保护的 runtime transition 已提交，normalized non-vendor、vendor 安全语义、UFW、严格 SSH/sudo、服务、监听、配置、包、boot 与零 failed unit 后验通过 | 2026-08-03 | 授权已消费且 cleanup complete；D-125 历史结论不变。未重启、再基线、修改云规则、安装 verifier 或进入 #37 |
| D-129 唯一维护重启与 post-reboot | 唯一重启已执行；SSH unavailable→available、boot 改变和 system running 已确认。正式 post 与一次同 boot resume 均失败于 `remote-vendor-declaration`；多次诊断证明 non-vendor oracle、IPv6 vendor 缺席和双读稳定，但 IPv4 YJ 声明、引用及规则持续缺席。diagnostic-only remainder 以两条间隔 10 秒的新会话通过其余当前语义门禁，重启前后聚合 posture 摘要不等 | 2026-08-03 | 一次性授权已消费，结果保持 `post-reboot-pending` 且 `formalAccepted=false`；未第二次重启、reload/再基线、手工补链、重启腾讯服务或修改云控制面 |
| D-130 只读逐组件 semantic acceptance | 用户确认当前主机侧无已知问题且腾讯云控制面正常；新契约只接受 vendor `fully_absent` 或原严格 `rejecting` 完整态，保留其余逐组件门禁，并把旧 pre/post 聚合不等显式记为 `accepted_residual_unattributed` | 2026-08-04 | D-132 首轮 formal 以 `remote-posture-exec-start-shape` 失败且未生成 receipt；D-133 当前分类收窄到 TAT `single-zero` outer normalizer。D-134 随后把本地候选升级为 unit-aware v2：TAT 仅单值零、unattended-upgrades 仅数字对、Nginx 既有内层规则不扩大，并以整串 grammar、policy/schema、v1/v2 receipt 隔离、live binding 与 mutation 反例完成本地审计。后续获准的一轮 v2 formal 在同一 boot 的两条 fresh SSH 会话中间隔至少 10 秒通过全部 gates，生成并独立校验 mode `0600`、被 Git 忽略的私有 receipt；结果为 `status=accepted-with-residuals`、`vendorState=fully_absent`、`aggregateDisposition=accepted_residual_unattributed`、`serverMutationPerformed=false`，且不改写 D-129/D-132 |
| D-159 verifier 升级 | 五个 canonical blob/前向关系通过；CAS 升级 committed/upgraded；新会话独立核验字节、权限、live binding、receipt 链、保留旧 slot 和 6 个自测向量；主机状态未漂移 | 2026-10-16 | `a5ad326`；101 项 Python 回归通过；生产发布未执行 |
| 生产冒烟 | 未执行 | - | - |
| 桌面端渲染 | 未执行 | - | - |
| 移动端渲染 | 未执行 | - | - |
| 恢复演练 | 未执行 | - | - |

## 变更记录

| 日期 | 变更 | 原因 | 验证 |
|---|---|---|---|
| 2026-10-16 | D-159 完成 verifier 原子升级与 #36 当前基线复验 | WireGuard 管理通道恢复后完成既定 #36 范围 | committed/upgraded；新会话独立验收通过；保留旧组件/receipt；未发布站点、重启或修改网络/服务/云配置 |
| 2026-08-04 | 执行 D-130 unit-aware v2 formal 只读验收 | 以 D-134 已审计的严格逐 unit 契约取得 D-129 之后的独立当前态证据，同时保留 D-129/D-132 历史结论 | 两条 fresh SSH 会话位于同一 boot、间隔至少 10 秒且所有 gates 均为真；本地私有、被 Git 忽略且 mode `0600` 的 v2 receipt 已生成并独立校验，结果为 `status=accepted-with-residuals`、`vendorState=fully_absent`、`aggregateDisposition=accepted_residual_unattributed`、`serverMutationPerformed=false`。除正常 SSH/sudo 审计副作用外，没有服务器或云资源写操作；#36 只剩 canonical `main` 后的 verifier 现场安装，#37 继续暂停 |
| 2026-08-04 | 按 D-133 执行一次隐私安全只读 ExecStart 分类 | 在不输出原始现场字段或修改验收契约的边界内，把 D-132 的两个 outer-normalizer 候选收窄到可审计的当前形态 | 远端连接前修复首轮复审发现的尾部误分类；最终候选通过固定依赖、同 boot、challenge、干净环境、命令白名单和正反例审计。一次新 SSH 会话确认 TAT 为 `single-zero` 且 unit/fragment/process 门禁均为真，unattended-upgrades 为 `numeric-pair` 且 unit/fragment 门禁均为真。没有 receipt、重试或服务器/云写入；契约修正与 formal 重跑仍待分别授权 |
| 2026-08-04 | 按 D-134 本地升级 D-130 unit-aware v2 契约 | 只把 D-133 已分类的 TAT 单值零作为该 unit 的严格展示等价值；其他 unit 不全局放宽 | v2 候选显式传入 unit，整串匹配固定字段顺序并拒绝未知 unit、交叉 status、缺失/重复/乱序/额外字段、第二记录和尾随内容；policy、remote/local schema、receipt 路径及 mutation 证据同步升级。仅执行本地审计，没有服务器连接、formal、receipt 或 Git 发布 |
| 2026-08-03 | 按 D-132 执行一轮 D-130 formal 并失败关闭 | 以新的逐组件契约取得 D-129 之后的独立只读验收证据 | 本地审计通过后进入同一新 boot 的正式只读流程；语义观测返回 `remote-posture-exec-start-shape`，未生成 receipt、未自动重试。没有服务器或云控制面写入、第二次重启、reload、补链、再基线、恢复、verifier 或 #37；具体 unit 归因、契约修正和再次 formal 均待新授权 |
| 2026-08-03 | 按 D-130 固定新的只读逐组件 semantic acceptance 源码与证据契约 | 在保留 D-129 失败历史的同时，以当前逐组件事实验收完整 vendor 状态，并显式接受旧聚合摘要不可再分解的残余 | 所有者人工确认当前主机侧无已知问题且腾讯云控制面正常；源码、schema、live binding、systemd 范围及 vendor partial/换态反例通过本地审计。未连接服务器、未执行 formal、未生成 receipt，也未改写 D-129 或实施任何服务器/云/Git 写操作 |
| 2026-08-03 | 按 D-129 执行唯一维护重启并失败关闭完整 post-reboot | 在 D-128 committed 后验证 OS、软件、服务与双层防火墙跨重启稳态 | fresh preflight 通过后授权永久消费，只发送一次重启；SSH unavailable→available、boot 改变和 system running 已确认。正式 post 与同 boot resume 在 vendor declaration predicate 失败，本地结果保持 pending；diagnostic-only remainder 又在两条间隔 10 秒的新会话中通过其余当前语义门禁，但跨重启 posture 摘要不等且不构成 formal acceptance。未第二次重启、reload、再基线、服务恢复、云规则或快照操作 |
| 2026-08-03 | 按 D-128 完成唯一一次获准的 component-aware transition | 在接受 D-125 历史因果不确定性且云层已为单一 SSH 来源的边界内，把当前 normalized non-vendor 从 frozen current 受控变换到 D-126 已认证的 frozen oracle | 正式结果为 `status=complete outcome=committed`；consumed/result 绑定一致，授权已消费且 cleanup complete。UFW、vendor 语义、严格 SSH/sudo、服务、监听、配置、包、boot 与零 failed unit 后验通过；未重启、再基线、修改云规则、安装 verifier 或进入 #37 |
| 2026-08-02 | 按 D-126 完成唯一一次获准的服务器只读语义变换探针 | 在不传出真实配置、规则或摘要值且不写服务器的边界内，判定当前规范化 non-vendor 投影加两条公开标准规则是否命中冻结 oracle | 固定输出为 `status=complete oracleMatch=true`，授权随一次性消费点永久消费。结果仅证明当前内容关系，不改写 D-125 历史 `environmental_inconclusive`，也不授权 transition、重启、reload、重新建立基线、verifier、云规则变更或 #37 |
| 2026-08-02 | 开展 D-125 的 TEST-NET 非敏感时序候选重放 | 判断正式回执中 103/105 mismatch 是否存在可复现的 UFW 生命周期结构候选，同时避免无依据扩大敏感配置处理 | UFW 0.36.2 源码审计与等价配置候选入口连续两次复现 initial-enable 103、reload 105，IPv4 投影不变且 IPv6 只新增两个标准 rate-limit 终止规则；IPv6 用户规则为空且无 jump/goto 进入 limit 链，故新增规则在等价配置中不可达。它与正式回执仅有逐链数量绑定，不能证明真实规则内容 exact 一致；冻结 transaction/evidence 不含可恢复真实输入，hash 不可逆，本机 exact 重放已经失败关闭。正式 `environmental_inconclusive` 与最早 full-hash 组件证据缺失残余继续保留；该证据缺口随后进入 D-126 当前内容关系探针 |
| 2026-08-02 | 按 D-125 完成一次获准的正式 UFW 隔离重建取证 | 在不写服务器、不 reload、不重启且不重新建立基线的边界内，尝试判定恢复 SSH 后的现场归一化摘要差异能否由冻结环境重建解释 | 固定、无网络、只读根且仅授予 `NET_ADMIN` 的本地容器对三个 UFW 路径各运行两次；六次均完成且稳定，三模式归一化规则投影一致。结构计数的唯一差值是重建侧 IPv6 规则数多 2，但精确归一化规则摘要不匹配，结果为 `environmental_inconclusive`；不能证明服务器漂移或差异唯一来自环境。前后现场归一化投影及 config/package/boot 摘要组相同；随机容器和本地临时敏感配置副本按契约清理。本次敏感转移授权已经消费，后续由 D-126 继续核验当前内容关系 |
| 2026-08-02 | 恢复此前三条受限云 SSH 规则集合，并暂停单来源再次收敛 | 方案 A 删除额外来源后管理通道失联；恢复后又发现完整软件稳态的最终 `live-hash` 与旧证据不一致 | 严格 SSH 成功，服务器实际来源仍对应槽位 2 并匹配 OS UFW 唯一规则。完整 `post-software` 失败于最终 `live-hash`；随后冻结 capture 证明配置、包与 boot 摘要一致，脱敏投影多次稳定且 vendor 的 28 条规则全部为 `REJECT`，但旧证据缺少 vendor/nonvendor 分量，不能严格归因。未执行重启、服务器写操作或 UFW/云规则再改；该证据缺口随后进入 D-125/D-126，云单来源、重启、verifier 与 #37 继续等待 component-aware transition 决定 |
| 2026-08-02 | 用户按云方案 A 删除额外 SSH 来源后，管理通道门禁重新打开 | 删除后连续三次严格 SSH 都在 TCP 22 建连阶段超时，无法证明保留规则仍对应当前开发机出口 | 三次探针均未建立会话、执行服务器命令或触发维护重启。先恢复最后已知可用的受限云规则集合，或精确加入当前开发机实际公网 IPv4；严格 SSH 恢复后从服务器连接元数据识别来源、复跑 `post-software` 并重新收敛单来源。在此之前禁止维护重启、verifier 安装和 #37 |
| 2026-08-02 | 按 D-124 完成六包升级、七包 Certbot 最小安装及独立软件后验 | 在维护重启前把已批准补丁与 ACME 客户端基线收敛为精确、可复核的软件状态 | 最终写前模拟与实际事务均为六升级、七新增、零额外、零移除，未执行 `autoremove`；journald-only 一次性 systemd 单元成功，root 回执提交后由独立 verifier 复核完整 dpkg/auto 状态、Certbot CLI/timer、无 ACME 状态和原有服务/网络边界。未重启、未请求证书、未改 DNS/Nginx/SSH/UFW/TAT |
| 2026-08-01 | 按 D-122 完成目标服务器 UFW 事务、提交后临时状态清理和重启前稳态 | 在保留现有管理通道及腾讯云代理链的前提下，把 OS 入站面收敛为 SSH 单来源与 IPv4 Web 80/443 | 失败尝试均在提交前回滚或经精确闭包恢复；最终事务由第二条全新严格公钥会话通过后提交，专用清理只删除本事务的两个运行时 marker 和 33 个状态成员，随后 SSH、sudo、UFW 双栈默认/规则、YJ 链、Nginx、TAT、监听、包状态和零 failed unit 后验通过。未操作开发机本地 UFW 或腾讯云控制面 |
| 2026-07-30 | 按 D-119/D-120 完成 SSH 全局策略与唯一 `AuthorizedKeysFile .ssh/authorized_keys` 的可回退加固 | 移除密码、键盘交互、空密码、root 登录和未使用 legacy key path 的认证面，同时保持现有管理通道身份 | 前三次均在持久提交点前因 reload 状态尚未收敛而由 300 秒 watchdog 恢复并确认 `baseline_clean`；第四次以不放宽 daemon 身份和服务健康断言的有界收敛门禁通过，随后完成两条独立严格公钥会话、sudo、配置树和完整策略后验，原子同步 canonical drop-in、取消 watchdog 并清理私有状态，终态 `committed_clean` |
| 2026-07-30 | 以可回退事务完成额外高权限交互身份的可逆禁用 | 该首启身份未发现活动用途，继续保留直接管理能力会扩大生产管理面 | D-118 在快照正常后获得精确执行授权；唯一候选、活动引用、业务所有权、特权组和 sudo 图前置门禁通过，移除唯一受控直接 sudo 规则并设置账户过期/不可交互 shell；独立 SSH 在提交窗口验证当前管理 sudo、`sshd -t`、非目标配置和运行时后提交，回执与最终脱敏后验通过，账户/home/密钥/其他文件保留且 home 摘要未变，私有回滚材料已清理 |
| 2026-07-30 | 创建升级及旧站清理后的当前加固前系统盘快照 | 为账户、SSH、OS 防火墙和补丁重启建立受控回退基线 | 用户确认腾讯云控制台终态成功/正常；仅闭合快照存在与状态，未执行恢复演练，也未授权恢复、删除或其他服务器/云写操作 |
| 2026-07-30 | 按 D-116 接受单次历史出带宽告警的残余不确定性 | 现有证据无法逐进程归因，但已排除有意包升级和随后发生的旧站清理，补充内网监控只显示短时入向峰值后恢复，当前无持续异常或未知公网/Web 监听 | 仅解除该既有告警对 #36 的阻断；未来复发、持续高流量、新未知监听/进程或新控制面异常仍重新失败关闭，未授权任何云或服务器写操作 |
| 2026-07-29 | 继续完成 #36 的账户/云代理来源归因和包升级后只读终态复核 | 收敛第一阶段未知身份/进程，并发现核验窗口内独立发生的系统包状态变化 | 额外交互账户归因为首启用户数据，腾讯云代理归因为 cloud-init/Tencent 本地组件且无新增公网监听；升级后 SSH/Nginx/TAT 与 systemd 终态通过，但系统要求重启。精确身份、安全和包值只留私密记录；操作意图、控制面、快照、加固、安装和重启仍暂停 |
| 2026-07-29 | 按 D-114 删除用户确认废弃的旧静态站点、专属 Nginx 配置和启用链接 | 清除 #36 盘点发现且已由所有者确认无须保留的既有内容，同时不扩大到 Nginx 软件、父目录或其他系统状态 | 前置对象、引用和树边界复核通过；`nginx -t`、reload 与独立终态复核通过，三个目标均不存在，父目录保留且为空，Nginx active、server block 为零、TCP 80/443 无监听。首次入口因把父目录链接计数的预期减一误判为漂移而在删除后非零，未重复删除，改由独立只读命令确认真实成功状态 |
| 2026-07-29 | 完成 #36 第一阶段服务器侧只读现场盘点并记录非敏感结果 | 在任何快照、加固或部署前核对空机、系统、监听、身份、软件与运行时基线 | 严格 host key SSH、`sudo -n` 只读命令和脱敏投影均完成；OS/架构与 Node/npm/源码缺席符合预期，但既有未归因服务与文件、管理身份及安全基线存在阻断偏差，云控制面事实仍未核验，未执行任何服务器或云写操作 |
| 2026-07-29 | 在活动 workflow 外实现 #34 deploy 身份/main 新鲜度、无 Secret 预检、受限 TAT dispatch 与并发静态候选 | 让旧 run、main 漂移或 artifact 身份不匹配在 CAM Secret/Tencent API 前失败，并为 #37 提供 invocation 接口 | 28/28 定向合成 fixture、固定 Node 24.18.0 完整 quality、JavaScript 语法和差异检查通过；没有真实 GitHub API、Secret、TAT invocation、task 终态或生产部署证据 |
| 2026-07-29 | 按 D-110 由本地提交 `7b5cc47` 接入 canonical `main` push 的 fresh `production-artifact`、固定完整 SHA 的官方 upload Action、单次精确上传和七项校验后 outputs | 闭合 E-015/CODE-020 的最终 build 字节所有权，并为 #34/#35 提供明确的 artifact 身份边界 | 本地静态与合成 fixture 契约已通过；提交尚未推送，且没有 canonical `main` 真实 run、upload、artifact ID/digest、可下载 ZIP、required checks 或 Issue 关闭证据 |
| 2026-07-18 | 记录 E-014 的同版本服务端 301、精确 SHA Web Root/include、只追加 URL 暴露账本、历史 source/target 收敛谓词和 fallback/forward-only 恢复边界 | 静态跳转页无法返回真实 301，请求期 `current` Web Root 会在 graceful reload 中混用新旧代，且只检查目标文件会误放缺少历史 source 规则的回滚 | 设计已落盘；生成器、artifact、账本、Nginx、TAT 和服务器操作均未实施 |
| 2026-07-18 | 记录 E-015 的 production artifact 自包含重建、同 job build tree/封装闭包、唯一 ID/双摘要输出、main HEAD 新鲜度和最小 token 边界 | GitHub jobs 文件系统隔离；直接封装另一个 job 的 `build/` 没有输入，建立中间 handoff 又会增加 Action、归档、重跑和过期协议；concurrency 不保证旧 run 不会晚到 | 设计已落盘；选择在 `production-artifact` fresh runner 重新执行完整主端点质量，不实现中间 build artifact；workflow 与 Action 均未修改 |
| 2026-07-18 | 记录 E-005 的 GitHub Actions `build/` artifact、TAT 受限参数和服务器只校验/解包/切换目标 | D-078 委托内部工程细节后形成静态制品交付决定 | 设计已落盘；Action、凭证、workflow、TAT、服务器与 DNS 操作均未实施，仍需对应准入、核验和授权 |
| 2026-07-13 | DocRestore 改为公开仓库展示，演示视频作为后续增强，明确不提供在线体验 | 用户确认自有后端只用于私有运行和录制，首版不承担公网服务 | 注册表禁止 DNS provisioning；视频素材不阻塞首次上线 |
| 2026-07-13 | 登记 DocRestore 静态前端入口，保持 `planned` 与 `noindex` | 用户提供首个项目、子域名、仓库、分支和外部后端边界 | 已核对本地 README、前端构建配置和相对 API 实现；外部后端与公网认证待决策 |
| 2026-07-13 | 记录上海地域、Ubuntu Server 24.04 LTS 64bit、专用空机、完整 ICP 备案号和接入成功状态 | 用户补充生产事实 | 待腾讯云控制台、官方备案查询与服务器只读核验 |
| 2026-07-13 | 建立项目体验子域名注册、DNS、Nginx、证书与发布基线 | 用户要求为各项目提供体验入口 | 注册表当前为空，待提供首批项目清单 |
| 2026-07-12 | 核验 DNSPod nameserver，确认 A/AAAA/DS 均未配置 | 建立 DNS 切换前基线 | `dig` 公共查询 |
| 2026-07-12 | 记录 `axialmuse.com`、腾讯云注册、ICP 已备案声明和轻量服务器 | 用户提供既有生产资源事实 | 待控制台与服务器现场核验 |
| 2026-07-12 | 建立生产环境清单模板 | 为域名与上线阶段提供非敏感真相源 | 文档质量门禁 |
