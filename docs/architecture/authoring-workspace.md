# 私有写作空间的系统与数据设计

**工程方向已确认 · 2026-12-30 · 第一阶段隔离验证中**　[界面评审稿](../product/authoring-workspace.md) · [授权与评审边界](open-decisions.md#2026-12-30-写作空间精简与同篇冲突处理) · [发布协议](../operations/authoring-release.md) · [当前实现与限制](../engineering/authoring-stage-one.md)

## 把私稿留在工作主机

公开站点继续从 Git 构建。写作时，唯一可写的私稿在工作主机上。作者确认后，发布进程只收到这一批可以公开的文件和变更清单。公开仓库无权反向查询私稿，生产服务器也不用安装编辑器、Node 或数据库。

图中按权限划分职责。首版可以共用一台私网 Linux 工作主机，分开系统账号和目录。构建进程按需启动，日常无需维护多台服务器或消息队列。

```plantuml
@startuml
!pragma layout smetana
top to bottom direction
skinparam shadowing false
skinparam defaultFontName "Microsoft YaHei"
skinparam defaultFontSize 15
skinparam defaultTextAlignment center
skinparam backgroundColor #FFFFFF
skinparam rectangleBorderColor #48647A
skinparam rectangleFontColor #162F43
skinparam rectangleBackgroundColor #F2F6FA
skinparam ArrowColor #48647A
skinparam ArrowFontColor #24425B
skinparam ArrowFontSize 13
skinparam roundcorner 10
skinparam nodesep 34
skinparam ranksep 38
rectangle "作者浏览器\n单作者会话" as Browser #E4F3EF
rectangle "本地 Markdown\n与选中的配图" as Files #E4F3EF
rectangle "私网写作服务\n鉴权 · 版本检查 · 组装候选" as App #DEECFB
rectangle "本机 SQLite\n私稿 · 历史 · 附件" as Store
rectangle "隔离构建\n无凭证 · 无外网" as Preview
rectangle "发布进程\n固定清单 · GitHub App" as Publisher #FCEBCF
rectangle "公开 GitHub 仓库\n内容分支 → PR → main" as Git #FCEBCF
rectangle "既有 Actions 与部署\n静态主站 · 上线核验" as Site #FCEBCF
Browser -down-> App : 仅作者会话
Files -right-> Browser : 手动选取
App -down-> Store : 原子保存
App -down-> Preview : 本批读者视图
App -down-> Publisher : 仅已确认的批次
Publisher -down-> Git : 首次对外公开
Git -down-> Site : 精确版本
@enduml
```

![私有写作、隔离预览和公开发布的权限边界](authoring-workspace.svg)

日常保存没有 Git 写入。预演时只读取得 `main` 的精确提交，在仓库外的私有临时目录装配候选。源码和网页合入后共用一条主站生产流程。发布进程可按提交读取既有脱敏回执，私网服务负责关联本地批次。图中省略这些反向读取。

## 复用到哪一层

| 现有入口 | 已有约束 | 拟议变化 |
| --- | --- | --- |
| [创建命令](../../scripts/author/create-article.mjs)、[日期计划](../../scripts/author/lib/article-date-edit.mjs)、[历史检查](../../scripts/quality/lib/content-history.mjs) | 显式创建分配 UUIDv7，日期操作独立，历史检查跟踪来源和首次日期 | 抽取创建时的身份校验，复用日期计算和历史规则。不能让每次自动保存都运行一遍写仓库的 CLI |
| [文章模型](../../src/domain/content/article-source.ts)、[项目目录](../../src/domain/content/project-catalog.ts) | 分类指向项目，主题必须注册。每个项目的 `relatedWriting` 最多十篇 | 保留分类与文章身份。用独立的公开树表达编排，避免把人工推荐列表当整棵树 |
| [内容扫描](../../src/build/content/loader.ts)、[构建快照](../../src/build/content/build-seal.ts) | 内容目录只有一个入口和自己的 `assets/`，未引用的素材会阻断构建 | 新增树的解码与校验，把树的字节纳入同批快照和变更检测，禁止构建途中换树 |
| [导航模型](../../src/domain/content/navigation.ts)、[侧栏生成](../../src/build/content/sidebar-generator.ts) | 已发布文章按日期排，预览草稿平铺，框架按当前源路径取 doc ID | 生成一棵经过可见性筛选的阅读树，按显式顺序遍历 |
| [页面目录](../../src/components/ContentDirectory/ContentDirectory.tsx)、[项目关联](../../src/components/ContentMeta/ContentMeta.tsx) | 页面自己渲染目录和关联文章，改框架侧栏覆盖不到这些组件 | 同步改用阅读树，文章列表、导读、上一页和下一页、搜索均验证一致性 |

### 工程选型

- **编辑器**。沿用 React 和 TypeScript，独立打包私有页面。选 [CodeMirror 6 的 Markdown 扩展](https://github.com/codemirror/lang-markdown) 和 [视图装饰](https://github.com/codemirror/view/blob/main/src/decoration.ts)。装饰只改显示。保存时以文本变更区间写回原始 Markdown，保留未改行的换行、空白、围栏、相对路径和注释。富文本整篇序列化会多一道转换，[Tiptap 的 Markdown 限制](https://tiptap.dev/docs/editor/markdown#limitations)也涉及注释和表格。对已有技术稿，保留最小 diff 更重要。
- **作者入口**。工作台独立运行在仓库 `.nvmrc` 对应的 Linux Node 上。[隔离对照](../engineering/authoring-stage-one.md#原生-http-与-https-对照)使用 [node:https](https://nodejs.org/api/https.html#httpscreateserveroptions-requestlistener) 提供同源页面与请求接口，[node:http](https://nodejs.org/docs/latest-v24.x/api/http.html) 只用于本机合成测试。请求与响应由同一个适配层处理。工作线程继续校验会话、项目归属和版本，执行 SQLite 事务。实际主机和证书见[工程评审清单](open-decisions.md#写作空间工程评审清单)。
- **构建**。[作者端打包](../engineering/authoring-stage-one.md#作者端打包对照)由 TypeScript 逐文件转译，再用 [webpack Node 接口](https://webpack.js.org/api/node/)在内存中生成一个浏览器脚本。完整类型检查另跑。主站运行图不导入作者界面或服务端模块。正式接入仍须通过唯一根锁的完整准入，禁止执行安装脚本。
- **存储**。建议一个本机 SQLite 文件，附件也作为去重的 BLOB 保存。这样恢复正文、树和素材可以共用一次事务。对比散落的 Markdown、附件目录和版本索引，少处理一类中途断电导致的不一致。单作者短事务符合 [SQLite 的单写者条件](https://sqlite.org/whentouse.html)，不把数据库放到网络共享盘。首选 [内置 `node:sqlite`](https://nodejs.org/download/release/v24.16.0/docs/api/sqlite.html)，在项目最低运行端点仍属发布候选，`DatabaseSync` 同步执行。让一个工作线程串行处理短事务，构建、网络和大文件校验都在事务外。双端点重启和压力试验不过就重新评估驱动。
- **本地文件**。源码编辑继续走[原内容流程](../operations/content-publishing.md)。网页端[手动导入](../engineering/authoring-import.md)只读取作者选中的 Markdown 和配图，复用现有编辑、上传、保存和冲突处理设计。不监听文件或分支，不提供跨入口编辑占用提示，不自动合稿。
- **发布**。独立进程串行领取已确认的网页批次，不干预人工源码 PR。私网不开入站 webhook。预演、确认、在途任务与查证时才读取相关状态。源码和网页共用[同一套生产证据](../operations/authoring-release.md#如何知道真的上线)，没有网页批次也能核验。

以上方向已采纳。尚未锁定新包版本，也未完成直接与传递依赖的许可证、脚本、漏洞、SBOM 和双端点准入。按 [D-052 与依赖策略](../contracts/dependency-policy.json)、[维护手册](../operations/maintenance.md) 单独审查。不能向公开站点引入编辑器脚本或向外部 CDN 请求资源。

## 写作数据

### 同一文档的两条版本线

`nodeId` 标识私有文档，`projectId` 从项目目录引用。正文和目录独立递增版本。改正文不占用整棵树的写锁，移动目录也不会让另一台设备正在写的段落无端冲突。两者一起变化的操作在同一事务内校验全部前提。 这里的两条版本线分别是私有正文与项目树。它们不记录当前站点版本。编辑起点 A、当前主分支 B、私稿 W 和生产记录 L 的含义见[同篇修改](../engineering/authoring-spec.md#同一篇文章从两处修改)。

| 私有记录 | 最少字段与约束 | 谁写入 |
| --- | --- | --- |
| 文档 | `nodeId`、`projectId`、`articleId`、可空 `sourceName` 与 `slug`、`headRev`。身份全局唯一，已公开的路径锁定 | 创建服务分配稳定 UUIDv7。已有文章导入原身份。作者在首次公开正文前落实路径 |
| 正文版本 | `(nodeId, rev)`、前版、原文、可编辑元数据、素材引用、写入时的编辑起点引用、来源、时间和可选恢复来源 | 网页编辑、手动导入、恢复或显式处理源码变化。历史快照不可变，写作期允许缺少元数据 |
| 树版本 | `(projectId, treeRev)`、按父节点分组的有序子项、目录标题、推荐语、公开位置标识映射 | 项目内创建、移动、排序、改推荐语。版本快照可还原顺序与父子 |
| 附件 | 私有资源 ID、项目、归属节点、文件名、类型、长度、内容摘要、不可变字节 | 服务端校验后写入。按项目去重，读取始终经归属检查，摘要不能充当下载凭证 |
| 公开绑定与编辑起点 A | 节点与公开键、文章身份、对应的提交和可还原内容的路径、模式与摘要。分别识别正文、归属节点下的资源名及目录位置、标题、推荐语 | 首次建立绑定、作者明确对照处理、核实本批合入时仅更新对应对象。网页发布另引用冻结的私稿版本 |
| 主分支快照 B | 仓库、确切提交、文件树、公开结构与文件 | 只读取得。预演固定一份，确认时重新核对。读取 B 不写回 A |
| 生产证据 L | 仓库、提交、运行编号与尝试次数、制品、部署及核验摘要、观察时间 | 只接受受信主站流程的结果。源码提交无需私有批次号，迟到的历史回执不倒退 L |
| 保存回执与历史 | 写入者、操作 ID、请求摘要、目标、前后版本、时间和结果码 | 事务内生成。重复请求返回原结果，复用同一 ID 发送其他内容则拒绝 |
| 发布计划与批次 | 计划保存原选择、用到的起点和版本、B、候选差异、预览证据、期限。确认后绑定唯一批次、冻结文件及各步回执 | 确认时按原选择重算整批差异，不维护字段级依赖表。受理后无撤销操作。私有批次号只在私网使用，不传给 GitHub 或生产环境 |

**编辑起点的生命周期。** A 放在已有的公开绑定里，历史版本保留当时的引用。私稿保存、恢复和导入不改变 A，恢复旧稿也不恢复当年的绑定。首次从已核实的公开文件建立起点时保留可还原的原文和素材引用。不能仅凭一个摘要推断旧内容。首次公开目录只建立位置与对应标题的起点，正文仍走首次发布。

核实本批合入时，按冻结清单核对原绑定及已选版本，只将匹配的对象推进到合并提交 C。第 20 版若从 19 继续写，当前指针仍为 20，之后对比 C 与 20。若绑定已被后来的处理改变，旧回执只补历史，重新对照后才能继续。合并不改历史原文，不增加正文版本，不写 L。

**身份何时产生。** 建议在显式「新建文档」事务中生成一次 `articleId`，空节点也预留，目录公开时隐藏该值。导入文件不重新分配身份。未写完的文档不必先拼出可构建的 frontmatter。旧 CLI 仍可用，网页创建需要扩充 D-065 授权入口。即使私库中没有重复，也可能与历史上已经使用的身份冲突。首次导出时再对照目标 Git 历史和整个批次检查。遇到冲突时停止，不在构建阶段换号。

**原文如何往返。** 已有文件保留原始字节和字段区间。只改正文不重排 YAML，属性面板仅产生选定字段的编辑。源码模式打开完整内容，身份、路径和发布日期等受管字段仍由服务端比较。无法无损定位字段时保留私稿，指出具体冲突，阻止错误导出。输入法组词期间依据 [EditorView 的组合输入状态](https://github.com/codemirror/view/blob/main/src/editorview.ts) 暂停局部替换。表格聚焦显示 Markdown，代码块按原文操作，图片按权限读取，复杂结构可随时退回源码。

**恢复的含义。** 恢复文章会写一个指向旧内容和旧素材的新版本。恢复树先展示移动差异，旧快照缺失的后建节点保留并要求决定位置，不能静默丢掉新稿。历史恢复只影响私有版本。主机盘满或事务失败时不移动当前版本指针，不显示成功。历史保留、导出与清理见[评审清单](open-decisions.md#写作空间工程评审清单)。

### 建议接口与并发约束

本节是接口索引。字段、来源、空值、错误和恢复条件以[私稿请求合同](../engineering/authoring-drafts.md#私网请求合同)、[手动导入](../engineering/authoring-import.md)和[发布计划接口](../operations/authoring-release.md#发布计划接口)为准，端到端示例见[详细设计](../engineering/authoring-spec.md)。

私网下统一使用 `/api/v1`。下表的路径省略此前缀。ID 为不透明字符串，版本是单调递增整数，时间由服务端写入 UTC。路径中的 `p` 是项目，`n` 是文档。服务端按数据归属复核每个 ID，从作者会话取得写入者，拒绝请求体中自行声明的写入者。

| 请求 | 输入 | 成功结果 |
| --- | --- | --- |
| `GET /projects/{p}/tree` 与 `GET /projects/{p}/docs/{n}` | 可选历史版本，按权限限制结果 | 当前树或文档和对应强 ETag。文档响应不混入随树变化的字段 |
| `POST /projects/{p}/tree` | 当前树的 `If-Match`，操作为新建、移动、调整目录标题、推荐语或处理上游结构差异。位置用父节点和可空的下一个兄弟指定 | 新树版本。新建同时返回节点 ID 与正文初版。错误父级、环、跨项目和过期锚点整笔失败 |
| `PUT /projects/{p}/docs/{n}` | 当前正文的 `If-Match`、Markdown、明确的素材引用及可选的源码差异处理选择 | 新正文版本、ETag、保存时间和不影响私存的发布问题 |
| `POST /projects/{p}/docs/{n}/assets` | 文件字节、声明类型和显示文件名 | 仅生成待引用的私有资源 ID。后续正文保存绑定，上传本身不改正文 |
| `POST /projects/{p}/docs/{n}/restore` | 目标历史版本和当前预期版本 | 作者确认后按当前条件生成新版本，树恢复同理 |
| `POST /plans`、`GET /plans/{id}`、`POST /plans/{id}/confirm`、`GET /releases/{id}` | 仅作者。依次提交选择集、读取对照与预演结果、提交所见清单摘要及一次性确认、查询批次 | 计划 ID、预览或问题清单、唯一且不可撤销的任务、可恢复进度 |

每个写请求带独立操作 ID。普通条件写用 [HTTP If-Match 的强比较](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1)，缺失返回 `428`，不接受通配覆盖。创建、上传和发布确认按各自的创建条件、归属或冻结版本校验。检查授权、幂等回执、比较当前版本、登记新版本与更新指针要在**同一次短事务**中完成。每个调用返回服务端生成的追踪号，出错只返回 `code`、追踪号和授权范围内的冲突字段。

例如，开始导入时网页为第 18 版，另一个标签页先写成第 19 版。导入请求携第 18 版条件保存得到 `412 REVISION_CONFLICT`。第 19 版不动，页面保留第 18 版和所选文件的差异。若写入成功但回包丢失，重试时先核实作者会话，原操作 ID 和相同内容返回第一次的回执。相同操作 ID 换载荷返回 `409 OPERATION_REUSED`。

编辑器按文档只保留一个在途保存，将后续输入合成下一次写入。旧回执只更新它覆盖的文本范围。服务器暂不可写返回可重试的 `503 SAVE_UNAVAILABLE`，界面不清空缓冲。路径不可见统一 `404`，无登录 `401`，角色无权执行 `403`，结构或引用校验失败 `422`。

## 公开树如何保存

本节定义存储格式。[目录投影细则](../engineering/authoring-projection.md)定义如何从勾选项计算文件、接入加载器，以及如何检查目录、正文、导读和搜索。

只有文章 frontmatter 时，公开一行目录就得先提交那篇稿子。用草稿标记过滤静态页也掩盖不了公开仓库中的源文件。建议增加一个只含公开编排的 `docs/contracts/writing-tree.json`。它只解决位置、目录标题和推荐语，绝不复制文章摘要、日期、URL、项目介绍或 Markdown。

| 字段 | 类型和意义 |
| --- | --- |
| `version`、`projects` | 格式版本、以已公开项目 ID 为键的映射。每个启用树的项目含有序的根节点数组 |
| `key` | 独立随机的公开结构键。全树唯一，不从私有节点、文章 ID、路径或创建时间推算 |
| `children` | 有序数组，允许为空。同一键只有一个位置。嵌套表达父级，不另存父指针或序号 |
| `articleId` | 可选。出现时必须恰好对应同项目的公开正文，按文章身份解析当前链接 |
| `label` | 可选纯文本。没有正文时必填。已有正文时缺省沿用公开文章标题，填写则作为明确的目录别名 |
| `intro` | 可选纯文本，仅限已公开正文。未填则读公开 `summary`，无值时不允许从私稿或正文截取 |

不含正文时，结构键和子项只负责还原树，读者只看到获准的标题和层级。客户端展示数据去掉内部索引和无用键。目录先发、正文后发沿用同一公开结构键，保留原目录标题作为别名，改回默认标题需把变化列入预览。不得用位置序号间隔、私稿数量或未发布后代占位。

例如综合文章已有正文，下一级只批准展示一条标题。下面的结构键和子项标题仅作示例。子项首次发布正文时才填入它自己的 `articleId`，父文文件保持不动。

```json
{
  "version": 1,
  "projects": {
    "vibecoding-project-scaffold": [
      {
        "key": "example-parent",
        "articleId": "019fb119-5f31-7f80-bb8b-79c2b70f1f60",
        "children": [
          {"key": "example-child", "label": "如何检查一份构建产物", "children": []}
        ]
      }
    ]
  }
}
```

1. **单一归属**。文章是否属于某项目仍由 `classification.project` 决定。启用树的项目中，每篇公开文章必须出现一次且只出现一次。拒绝悬空、重复、跨项目、环、非法项目和指向 Git 草稿的引用。`writingModules` 仅保留分类信息，不再额外生成一层重复分组。没有启用树的项目及通用技术沿用现行导航。
2. **同一份输出**。按树的前序生成阅读顺序，跳过无正文节点。侧栏有子文和正文时使用 [Docusaurus 关联现有文档的分类](https://docusaurus.io/docs/sidebar/items)，叶子正文使用 doc。无正文的空叶由本站目录组件显示普通文字，框架侧不捏造 doc 或自动索引页。只有空叶子孙的分组也不向框架输出空分类。项目即使暂时只有公开目录，站内目录和导读仍能显示。
3. **避免重复维护**。树启用时迁走该项目的 `relatedWriting`，拒绝同项目两套配置并存。导读由树遍历生成。保留现有人工推荐语，文章正文中的普通叙事链接不自动删除。`archived` 文章保留地址和归档标记。目录文字不能进入文章搜索记录、SEO、日期索引或站点地图。
4. **兼容边界**。这是对现行单一分类排序和禁止第二份成员清单约束的显式调整，需同步修订 D-055 对应的构建与侧栏规则。树不能判定文章类型，也不拥有文章发布状态。先让没有树文件的现有站点通过原回归，再启用项目。首次启用若有存量公开文章，必须把这些位置和旧关联的移交一起展示并批准。

## 私网边界与授权

私网只接受作者登录会话。作者可用自己的编辑环境直接修改项目源码文件，写作服务既不读取该目录，也不对外提供数据库路径。源码改动经独立 Git 流程合入 `main`，不会自动更新私稿的编辑起点。发布进程只接收已确认的文件，不能借作者会话修改草稿。

- **作者**。私网 HTTPS 单一来源，限制监听接口和允许的主机名。部署时在本机初始化唯一账号，不开放注册或邮件找回。建议用 Node 异步 scrypt、随机盐和可升级参数存验证值，依据 [OWASP 的口令存储建议](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt) 在目标机测算并发和内存。限制失败次数和并发，恢复账号需本机维护权限并吊销会话。
- **浏览器**。服务端会话，登录后换号。按 [OWASP 会话管理](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) 使用 `Secure`、`HttpOnly`、`SameSite=Strict`，写操作校验来源和防跨站请求伪造值。稿件、资源与预览禁止公共缓存，拒绝嵌入外站，退出后旧链接失效。私页不引入外部脚本、字体、统计或图片代理。
- **文件边界**。本地工具按作者已有的操作系统和仓库权限工作。写作服务不向它们提供私库、浏览器会话或发布凭据。导入文件中的内容不能决定写入目标、发布状态或可读路径。
- **正文与附件**。按 [OWASP 上传建议](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) 限制大小、总量、格式、真实字节与路径，私有文件放在网页根目录外。栅格图检查元数据、解码尺寸和类型。SVG 禁脚本、事件、外部引用和嵌入网页，未通过检查只留私有隔离区。普通附件按允许类型下载，不直接嵌入。现有门禁未证明支持的格式不得发布，原件与公开转换件的差异必须可见。
- **预览**。即时编辑只生成受控视图，禁止执行稿内代码。Docusaurus [默认也用 MDX 处理 .md](https://docusaurus.io/docs/markdown-features)，沿用加载器对导入、表达式、HTML 和 JSX 的限制。完整预览在无凭证、无外网、限时间和空间的独立环境构建。只传入公开基线、选中内容和受信工具链，不挂载私库。作者看候选时使用隔离的受限预览上下文，阻止访问作者 API、第三方、顶层跳转和下载。不得复用共享预览的监听端口。
