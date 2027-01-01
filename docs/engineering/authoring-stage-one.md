# 私有写作空间第一阶段

**2026-12-30 · 隔离候选，未启用**　[父任务 #110](https://github.com/lyty1997/AxialMuseWebsite/issues/110) · [验收表](authoring-plan.md#建议工作顺序) · [授权](../architecture/open-decisions.md#2026-12-30-写作空间第一阶段实施)

## 2027-01-01 审查反馈与修复

按[本轮授权](../architecture/open-decisions.md#2027-01-01-写作空间第一阶段缺陷复核与修复)逐项复核。没有主动压缩入口，以下保留各项实施前、审查和复验的交接摘要，未将摘要计为实际压缩。

| 先后关系 | 必须保持的行为 | 独立验收 |
| --- | --- | --- |
| 选稿与写入归属，先处理 #111、#113 至 #116 的共用入口 | 只有仍生效的选稿意图能改变所选稿。每次写入都属于开始操作的文档 | 延迟新建、切稿和旧读取，核对实际写入路径与两稿版本。断线取回未送达稿，检查目录回执 |
| 组词与会话，继承选稿边界 | 仅完整输入可进入待保存快照 | 暂停、重登、在途回执与取消交错，读回原文和写入次数 |
| #112 原文与视图，继承组词边界 | 即时编辑不能越过正文边界，未编辑字节保持原样 | 选择、删除、插入、换行拼接、撤销与复杂卷首，对照原始字节 |
| #114、#116 配图对照，继承写入归属 | 每一侧展示自己的配图，保存结果与选择一致 | 比较同名不同字节、确认前请求、冲突后版本和历史恢复 |
| #115 目录和窄屏交互，沿用选稿与弹窗边界 | 作者在当前操作区域可以核对移动去向并完成或取消操作 | 同名树、键盘双向焦点、退出、长标题与断线状态，桌面及窄屏实际渲染 |

### 选稿与写入归属

实施前，核对 [React 的状态与组件身份](https://react.dev/learn/preserving-and-resetting-state)和[异步结果处理](https://react.dev/reference/react/useEffect)。用两份同版稿对照新建回执早于或晚于选稿的结果。检查欢迎页和侧栏入口、弹窗旧读取、写入前的稿件身份、非当前稿的保存通知及断线后的原文取回。

- 编码交接。两处新建入口的旧实现等 `POST /tree` 完成后才登记选稿，弹窗内的历史选择又能跟随新稿复用。回执先到时恢复甲得到甲 3、乙 2，两个入口迟到时均写成甲 2、乙 3。改为点击时登记意图，弹窗持有打开时的文稿、路径与版本条件，恢复、导入和冲突处理都在写前核对。旧版非当前稿回执后标题未刷新，断线前未发出和已丢回执的两稿均无法切回。改为按项目和节点持有缓冲，独立监听版本推进。首批浏览器对照 6/6。

- 首轮审查。将历史响应的文章标识换成另一标识，保留节点和版号，旧实现仍给出恢复按钮。现在先检查文章和版本，发写前再检查弹窗、会话与版本条件，错误身份无恢复请求。仅连接异常允许取回本页未送达输入。404 留在乙，401 清除工作台，断线复制原文后以原操作重试均只得到甲 2、乙 1。

- 第二轮审查。单独放行无弹窗的旧新建回执、在文件对照中放行旧回执，甲仍为目标，导入仅甲变成 3。重放两页冲突、窄屏跨层移动、退出与移动后导入六步，均通过。原登录时序 9/9。
- 交接。在隔离目录运行 `node authoring/test/preview.mjs`，用 `/sample?case=` 分别传入 `early`、`welcome`、`sidebar`、`selection`、`import-target`、`receipt`、`offline`、`lost`、`forbidden`、`foreign`、`expired`，Chrome 11/11。见[合成入口](../../authoring/test/workspace-check.mjs)和[恢复前置条件](../../authoring/test/assets.test.mjs)。`node --test authoring/test/{assets,auth,http,import,lock,save,text,tree}.test.mjs` 41/41，D-187 私有副本的 HTTPS 2/2，工作台入口严格类型检查通过。Linux 正文使用未入库的替身，完整 CodeMirror 待 Windows 复验。未改变路由合同、数据库或授权边界。

### 组词与会话

实施前，按 [compositionend 的语义](https://developer.mozilla.org/en-US/docs/Web/API/Element/compositionend_event)核对同一保存队列的正文、标题和摘要。旧版仅阻止组词期间发送，临时拼音仍写入待保存值。跨页退出再登录，标题和摘要均从第 1 版变成含拼音的第 2 版，已有完整输入的稿也多出拼音。先取消组词的对照仍为第 1 版。另用队列核对已经发出的请求、已结束的输入和丢回执重试，旧版新增 6 例有 5 例失败。

- 编码交接。将组词中的可见值与完整输入分开，重试仍使用上次请求的快照。完成组词后才进入稳定队列，取消不额外保存。首次队列与邻接层 47/47。浏览器前两项读回均正确，但标题用例后的页面跳转触发离开警告，阻断后两项。

- 首轮审查。离页监听只跟随编辑通知序号更新，锁定时丢弃组词却没有撤销警告。改为跟随是否仍有未保存内容。关闭摘要时同样区分结束与中断，避免编辑器卸载后一直等待组词。Chrome 5/5，组词中触发警告，重登保存后能正常离页。新增尚未发送的操作、连续组词和冲突对照。沙箱拒绝回环监听，改在授权回环环境运行 `node --test authoring/test/{compose,text,save}.test.mjs`，21/21。

- 第二轮审查。服务端收到首笔，重登后再交回旧响应，页面停在第 1 版，库中已有第 2 版。为重登时仍在途的同一笔请求保留一次重试机会，只重放原操作。模拟再次断线时总共两次尝试并提示重试。网络正常时同一操作的重放不增版，后续完整输入单独生成第 3 版，正文和标题均无临时拼音。
- 交接。运行 `node --test authoring/test/{assets,auth,compose,http,import,lock,save,text,tree}.test.mjs` 52/52，隔离 HTTPS 2/2，工作台入口类型检查通过。运行 `node authoring/test/preview.mjs` 后分别打开 `/sample?case=` 下的 `ime-cancel`、`ime-title`、`ime-summary`、`ime-stable`、`ime-close`、`ime-flight`、`ime-body`，Chrome 7/7。另测四个切稿和会话用例、双页冲突、退出、移动后导入与九个登录时序，通过。浏览器合成事件只验证应用接收输入后的行为，正文以粘贴作为输入，Linux 正文替身不验证 CodeMirror 或系统输入法。

### 即时正文与原文字节

实施前，核对 [CodeMirror 全选和行操作](https://github.com/codemirror/commands/blob/main/src/commands.ts)、[事务过滤顺序](https://github.com/codemirror/state/blob/main/src/transaction.ts)、[撤销与重做](https://github.com/codemirror/commands/blob/main/src/history.ts)以及 [YAML 多行标量](https://yaml.org/spec/1.2.2/#733-plain-style)。旧版把完整选区直接交给原文映射。按原命令区间重放，退格合并了卷首末行，整篇替换只剩 `r`。Linux 能核实原文层和上游命令逻辑，完整编辑器行为按 Windows 旧版记录另验。单独 CR 后插入换行，正文与合并框均少一行，末尾再写报 `RangeError`，LF 和 CRLF 对照正常。现有解码器读出两行标题或摘要，字段框只保留首行，写后得到 `CONTENT_FRONTMATTER_PARSE`。三组独立反例均在旧版失败。

- 编码交接。在即时模式按卷首末行的真实边界处理文档事务。只碰卷首的删除或跨界调序不生效，单次跨界替换仅作用于正文。切换模式、回放历史后对最终选区再作映射，源码继续使用同一文档和历史。原文拼接时若两个独立换行会变为 CRLF，保留两侧原字节并补一个 CR。换行与字段 9/9，真实解码器 1/1。最初测试把卷首末尾 CR 和后续 LF 直接拼作预期值，自身少了一行，改为独立核对可见行数和未编辑的前后缀。

- 首轮审查。实际解码器识别到行首的同名文字也可能属于前一字段的跨行引号或嵌套集合。原控件还将末尾全角空格当作可删除空白。改为先确认单行字段所处层级、分隔行及后续行，只剥离 YAML 行末的 ASCII 空白。26 种写法各用 LF、CRLF 和 CR 对照。修复前 LF 和 CRLF 各有 6 种可编辑值不符，纯 CR 的分隔行无法解码。复测开放的 32 组均与解码结果一致，其余退回源码检查。

- 第二轮审查。单行中间文字删空，也可能把 CR 与 LF 接在一起。将删空整行纳入换行历史，并使逆操作携带重做记录。组词期间不把临时字段同步进编辑器历史。枚举 1,365 份短文本、121,475 次单区间操作和 24,295 次两侧替换，用独立拆行结果核对合并框、正向编辑和反向还原。空正文、反向选择、从源码切回、跨界粘贴与重做另纳入 [CodeMirror 用例](../../authoring/test/editor.test.mjs)。
- 交接。`node --test authoring/test/{assets,auth,boundaries,compose,http,import,lock,save,text,tree}.test.mjs` 58/58，D-187 的服务与解码器 3/3。Chrome 的 `/sample?case=fields` 读回原始第 2 版，另外三个组词场景、`/layout` 四种宽度和同库 `images → tree → paired → tree` 通过，末步宽 390。入口严格类型检查使用正文替身。两个编辑器模块的 TypeScript 单文件转译没有诊断，未加载缺失的 CodeMirror，不能据此认定完整类型、浏览器命令或真实撤销通过。Windows 需运行 `node node_modules/typescript/bin/tsc -p authoring`、`node --test authoring/test/editor.test.mjs` 和真实页面回放。

### 配图对照与合并选择

实施前，按[文件导入](authoring-import.md)和[稿件素材归属](authoring-drafts.md#原文与树分开读取)核对现有接口，查阅浏览器的[本地文件地址](https://developer.mozilla.org/en-US/docs/Web/API/URL/createObjectURL_static)、[释放时机](https://developer.mozilla.org/en-US/docs/Web/API/URL/revokeObjectURL_static)和[文件修改时间](https://developer.mozilla.org/en-US/docs/Web/API/File/lastModified)。同一文件名 `offset.png`，打开时为蓝色，待导入为橙色，另一页改为绿色。旧版五项均在预览失败，导入确认和两类冲突各零张图，历史每次两张。实际普通合并默认保留蓝图，导入默认橙图，勾选最新均为绿图。保留这四种选择，确认前不上传，不从服务读取暂存图片。

- 编码交接。旧对照仅历史提供可读取的图片地址，导入确认还会清空所选文件的配图。现在每侧明确标注来源，区分私稿版本、未保存的本页编辑和本机文件。版本时间取已有历史，文件修改时间仅供参考。本地文件先按上传入口同一组格式检查，再创建临时预览地址。按实际字节标出同名替换或相同，按合并时真正选取的绑定提示结果。Chrome 五项旧反例均通过。

- 首轮审查。桌面截图里原文长短不同使三侧图片错开。改为按列对齐，窄屏逐列阅读。暂存后的文件预览归属于该次导入，切换稿件、取消或重新选择时释放旧地址。延迟橙图读取后另选绿图，晚到结果未覆盖；改选原蓝图提示字节相同；伪装成 PNG 的 SVG 未预览或上传。显式沿用不上传，合并时删去引用后不保留绑定，历史仍可读。扩展 8/8，上传与历史专项 9/9。

- 第二轮审查。故意让合并写入成功后丢掉响应。待重试稿能显示所选字节，却没有明确配图源，且仍把输入文件时间当作本次编辑时间。将选择来源与本次写入一同保留，文件和第 3 版两条路径分别核对相同条件、操作标识和载荷，均只上传一次，最后为第 4 版。退出后工作台和本地地址同时失效。保存前未读取临时图片，直接用真实服务请求未绑定资源得到 404。未修改 CSP 或扩展格式。
- 交接。`node --test authoring/test/{assets,auth,boundaries,compose,http,import,lock,save,text,tree}.test.mjs` 59/59，隔离服务和解码器 3/3，工作台入口类型通过。`node authoring/test/preview.mjs` 的 `/sample?case=photo-` 后分别接 `page`、`page-latest`、`import`、`import-latest`、`import-cancel`、`import-reuse`、`import-swap`、`import-remove`、`import-retry`、`import-retry-latest`、`import-lock`，11/11。320、390、820 各另测一个场景，并重放同库图片、移动后导入、两页冲突、窄屏树操作。检查 1366、820、320 像素截图和布局，实际 PNG 像素、最终完整字节、时间来源和可访问性均按合成数据核对。页面外部请求 0。正文中的引用提取仍为 Linux 替身，真实解析器待 Windows 复验。

## 登录与同库页面复验

按[本轮授权](../architecture/open-decisions.md#2026-12-30-写作空间登录与同库页面复验)，保留 dev@5814cba 的回归条件。无法主动压缩上下文，以下按问题域记录实施前、两轮审查与交接，不计为实际压缩。

### #111 快速登录

实施前，核对 [React Effect 的执行时机](https://react.dev/reference/react/useEffect)与 [requestSubmit](https://developer.mozilla.org/en-US/docs/Web/API/HTMLFormElement/requestSubmit)。检查表单刚挂载、会话查询已发出和已有登录三种起点。成功登录不能被过期的启动查询撤销，退出或返回时仍要复核有效会话。故障注入只改变合成验证页的请求顺序。

- 编码交接。旧版观察到先交表单，再启动查询，查询的 401 触发锁定，随后登录与独立查询都返回 200，页面却提示会话已更换。若先发查询、登录后才交回 401，旧版正常。将同一查询换成断线或无法解码的响应，均会误退。[布局 Effect](https://react.dev/reference/react/useLayoutEffect) 在浏览器绘制前注册监听并发起初查，无需等待其完成。提交和查询共用视图序号，过期结果不再切换视图。
- 首轮审查。8 个合成场景的第一版有 7 个通过。隐藏期间由同源另一页登录，返回复核已成功，原查询的 401 仍会在请求层先行锁定。将会话视图序号检查前移到锁定及凭据更新之前。退出与更换登录仍使旧请求失效，单纯隐藏不作废文稿写入。复测 8/8，另跑两页退出与丢失保存回执后的冲突处理，通过。
- 第二轮审查。对提交入口单独连续触发两次 `requestSubmit()`，仅禁用按钮仍发出两次请求，收到 429 和 200 后无法进入。增加同步的提交中标记，完成或失败均释放。复测只发一次并进入，首次合成失败会明确提示，重试成功。另将登录的 200 延迟到 [pagehide](https://developer.mozilla.org/en-US/docs/Web/API/Window/pagehide_event) 后，确认复核前没有挂载私稿或读取项目。
- 交接。运行 `node authoring/test/preview.mjs`，在前台打开 [时序回归](../../authoring/test/session-check.mjs) 的 `/login-check?fast`，登录成功后同页打开 `?signed`。其余用例分别从未登录状态开始。保留旧客户端作对照，`fast`、`network`、`json`、`hide`、`return`、`double` 均失败，`signed`、`late`、`retry` 通过。新客户端 Chrome 9/9。另在应用脚本之后先上报宽度，再每 40 毫秒查找表单，一出现就提交，连续三次看到初查、提交、初查 401、提交 200，均进入且独立查询为 200。
- Linux Node 24.18.0 执行 `node --test authoring/test/{auth,http,save}.test.mjs` 15/15。D-187 原锁隔离副本的 `node --test authoring/test/service.test.mjs` 2/2，工作台入口与引用模块严格类型检查通过。仅正文编辑器为本地替身，未入库。页面外部请求 0。真实后退与重登通过，持久化返回事件为合成，未证实往返缓存命中。完整 CodeMirror 构建、类型与页面由 Windows 同步后另验。

### #113 和 #115 同库页面

实施前，保留登录修复后的同一客户端，只改变页面脚本。按 [querySelector 的首个匹配规则](https://developer.mozilla.org/en-US/docs/Web/API/Document/querySelector)和 [dataset](https://developer.mozilla.org/en-US/docs/Web/API/HTMLElement/dataset)，以本次创建或选中的节点标识确认对象，另查标题、正文版本、恢复位置与焦点。每组在同一浏览器和内存库连续操作，沿用原有断言与时限。

- 编码交接。旧脚本按嵌套列表末项打开另一篇稿，`tree → paired` 在 `same-base` 失败。只改双页定位及版本复核后通过，同名叶子在前的 `images → tree` 仍卡在 `closed-parent`。旧版重复 `tree → tree` 在第二次 `drag-moved` 失败。树操作改为跟踪本次五个节点，另验标题和选中状态，三组重放均通过。保留原有 160 次、每次 75 毫秒的等待上限。
- 首轮审查。从最初选稿开始追踪正文版本，双页退出同样打开该稿。新稿调序逐一核对相邻根节点，按键盘移动后的确切目录版本恢复，读回整棵树与版本增量。保留历史图片的先后顺序断言。独立副本只将第二页改回选择首稿，先跑 `images` 再跑 `paired`，两稿都是第 4 版，仍在 `same-base` 拒绝误选。复原后逐字节核对脚本。
- 第二轮审查。核对树移动后选稿、恢复、再次打开及窄屏焦点。为移动后导入的重试及冲突结果同样绑定原稿与预期版号。连续运行 `images → paired → paired → tree → tree → paired → logout → import → tree`，其中包含 820 和 390 像素窗口，退出后正常重登，9/9。最终读回 25 篇稿、目录第 54 版。未清库、删稿或延长等待。
- 交接。运行 `node authoring/test/preview.mjs` 后，打开 [连续回归入口](../../authoring/test/layout.mjs) `/layout?mixed`。Chrome 同库的 `images → tree → paired → tree` 四步均通过，末次宽 390 像素。单页连续重放读回稿件总数依次为 1、6、8、13，目录最终为第 29 版。双页合并并恢复后切回原稿为第 7 版，正文仍含粘贴内容。原 `/layout` 的 1366、820、390、320 像素也均通过。旧脚本、单项修改、两轮复测和故意误选共 5 组客户端构建摘要相同，定位修复仅涉及[合成页面脚本](../../authoring/test/page-check.mjs)和回归入口。
- Linux 执行 `node --test authoring/test/{assets,auth,http,import,lock,save,text,tree}.test.mjs`，Node 24.18.0 和 24.16.0 各 40/40。页面使用实际服务、SQLite、React 与 Chrome，外部请求 0。仅在 D-187 隔离副本替换正文编辑器，模拟简单行展示、粘贴与图片引用。合成拖放、键盘和输入不覆盖物理设备、输入法或 CodeMirror 实现，Windows 快进后复验。

## Linux 分项交接

沿用[同步决定](../architecture/open-decisions.md#2026-12-30-写作空间第一阶段-linux-接手)。当前会话无法主动触发上下文压缩。逐项记录实施前、两轮审查与交接摘要，未将这些摘要计为实际压缩。下文的原始交接记录保留当时边界。

### #111 登录和私有视图

实施前，按[单作者入口](authoring-import.md#单作者入口)复核真实请求和停服恢复。依照 [pageshow](https://developer.mozilla.org/en-US/docs/Web/API/Window/pageshow_event) 与 [BroadcastChannel](https://developer.mozilla.org/en-US/docs/Web/API/BroadcastChannel) 的行为，在同源两页之间只传退出信号。页面离开时遮住私稿，返回后复核会话。已退出的页面不再采用先前发出的任何查询结果。未送达输入只留在内存并暂停，登录后再核对。基线在第二页延迟会话响应、第一页退出后释放响应，第二页曾重新挂载工作台。

- 首轮审查检查命令与加载边界。原先无 webpack 的副本在初始化前就报 `ERR_MODULE_NOT_FOUND`。将浏览器构建延至启动服务后，合成账号可在工作区外初始化、停服重置、重开原库。旧会话读文、读图及写入均为 401，重新登录后原图字节相同，历史仍两版。初始化输出为空。保留必须停服恢复的约束。
- 第二轮审查交换查询、登录、退出和回执的完成顺序。发现首次查询也能迟于新登录，已区分失效请求，阻止旧结果开关新视图。退出时取消计时，冻结未送达稿，丢弃已存副本。重登沿用原稿条件。运行 `node --test authoring/test/{auth,http}.test.mjs` 8/8。供 #113 继承的缓冲测试位于 [auth.test.mjs](../../authoring/test/auth.test.mjs)。
- Linux 私有副本复用 D-187 原锁依赖，仅用文本框替身替换缺失的编辑器模块。类型检查和 `node --test authoring/test/service.test.mjs` 2/2 通过。Chrome 1366 与 390 像素独立标签页，延迟第二页查询，第一页退出后放行，旧版重新挂载私有视图，修复后保持登录页。核对后退和重登，页面外部请求 0。持久化恢复事件为合成输入，未证实实际命中往返缓存。完整构建待复验 [页面回归](../../authoring/test/page-check.mjs) 的 `/sample?logout`，该路线使用同源内嵌页。

### #112 Markdown 保真

实施前，公开样稿副本以 UTF-16 区间编辑，未编辑区比较 UTF-8 字节。跨段替换再反向插入原文时，编辑器只传回 LF，丢失原位置的 CR 与 CRLF。随 [CodeMirror 撤销事件](https://github.com/codemirror/commands/blob/main/src/history.ts) 保存跨行变化前的换行序列。页面切换保留同一编辑状态。组合结束可能是[完成或取消](https://developer.mozilla.org/en-US/docs/Web/API/Element/compositionend_event)，最后一次输入稳定前维持组词保护。

- 首轮核对 D-187 的 `decodeFrontMatter`，布尔、数组、数字和日期不能按可编辑标题处理。复杂字段保留源码，日期导致的非普通对象可作为未完成私稿原样保存。合成 HTTPS 复核 2/2。跨段替换再撤销的 81 组换行和插入组合逐字一致。单次长文替换含断言 14 毫秒，仅为本机算法样本。
- 次轮复核组词结束、取消、再次开始与切换。标题按组词前原文定位，防止取消后改写引号。属性变更避开拆分表情的代理对。运行 `node --test authoring/test/{text,save,auth}.test.mjs` 11/11。Chrome 1366、820、390 像素使用合成事件和正文替身，标题取消保持第 1 版，组词时拒绝切稿，完成后到第 2 版，切回文字正确。#113 沿用每稿的组词与暂停状态。
- [编辑器撤销用例](../../authoring/test/editor.test.mjs)与 [line-history.ts](../../authoring/client/line-history.ts) 需已有 CodeMirror 环境。Linux 隔离副本 `node node_modules/typescript/bin/tsc -p authoring` 因缺少模块及其上下文类型未通过。未完成真实编辑器跨段选择、粘贴、撤销、中文输入法、长文光标和延迟验收。

### #113 条件保存

实施前，继承 #111 会话失效暂停与 #112 完成组词后才发送的约束。按[保存合同](authoring-drafts.md#同一请求的两种结果)及 [If-Match 强比较](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/If-Match)复核。基线在保存通知中再次触发 flush 会发送两次，且可将第 18 版错误地倒退到第 12 版并显示已保存。

- 首轮审查把在途登记移到通知之前。逆序完成乙和甲时，乙只到 19，甲在收到 19 后用新条件写到 20。错误节点、回退、跳版、弱条件或变化标记不一致均保留原操作。五秒连续输入和一秒停笔用可控时钟验证。
- 次轮从请求入口核对写入与回放。两路回环请求从 18 写入，200 和 412 各一次，重开后两版合计、一条操作记录。同操作异载荷 409。阻止迟到读取改变弹窗目标，发现版本摘要领先已存稿时重取正文。运行 `node --test authoring/test/{auth,text,save}.test.mjs` 15/15。
- Chrome 两个标签页配合编辑器替身，提交后在页面丢弃响应，再发 online 事件，第二次请求路径、条件、操作 ID、正文逐项相同。另一页保留三方对照，明确合并后才写第 3 版。独立替换响应操作 ID 时拒绝确认，重试回到已提交版本。未切断物理网络。#114 沿用同一短事务与去重顺序。

### #114 版本与配图

实施前，沿用 #113 的原子回执和条件保存，按 [SQLite 事务错误规则](https://www.sqlite.org/lang_transaction.html)在独立库复核空间不足和中断。旧版正文图片漏加接口前缀，同一资源实测 404 与 200。历史对照只显示相同文件名，无法分辨两个版本。正文和历史均须从该版的节点映射构造受控地址，不解析稿内 URL 下载图片。

- 首轮使用同一独立库反例。旧实现只检查图片映射，移除测试库中的字节后仍恢复成功。现按项目与摘要确认字节存在，拒绝后指针、历史及回执不变。保存、恢复分别注入回执前中断和写连接的页数上限，实际收到 SQLite 错误码 13。关闭重开后检查正文、图片、回执与原来一致。恢复容量后原样重发，19 取甲、20 取乙、21 恢复甲，再次重发仍是 21。见[配图测试](../../authoring/test/assets.test.mjs)。
- 次轮从原生 HTTPS 复核。未完成卷首可以存为私稿，不能核实受管字段却曾允许直接恢复，实测 200。现对历史原文在事务外解码，事务内再核对，不确定时 422，保留原文可供复制。正常恢复保留当前源码名及身份。客户端拒绝错操作、错版及错节点，清除读取失败后的旧选择。运行 `node --test authoring/test/{assets,save,auth}.test.mjs` 18/18，隔离副本的 `node --test authoring/test/service.test.mjs` 2/2。
- 390 像素 Chrome 在正文替身环境运行 [页面回归](../../authoring/test/page-check.mjs) 的 `/sample?images`。同名图两次导入，对照像素色表首字节为 0、255，恢复后为 0、0，页面外部请求 0。工作台入口及其导入模块在替身下类型检查通过。未验证实际编辑器图形组件、物理断电、整盘占满或异机灾备。#116 可沿用相同素材映射和回执约束。

### #115 项目树与焦点

实施前，只依赖已完成本轮复核的 #111。保留原生按钮、折叠与文档选择的分工，参考 [WAI 焦点与选中语义](https://www.w3.org/WAI/ARIA/apg/patterns/treeview/)及[浏览器拖放事件](https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API)。移动整个子树后打开目标路径，重新定位发起操作的按钮，保留同一篇正文的编辑缓冲。旧版在 1366 像素拖入已折叠父文后，当前稿从目录消失。在 390 像素尝试快捷键跨层时未移动。用同一树快照和延迟的正文写入作为对照。

- 首轮从同一内容重放。原树为甲（甲一）、乙（乙一）、丙。Shift 拖放与 Alt + → 均得到甲（甲一、乙（乙一））、丙，命令一致，树各增一版，五个节点的正文、版本及地址不动。Alt + ← 移回父文之后。折叠父级自动展开，焦点回到移动的标题，发送中的乙稿仍在原输入框，放行后仅乙到第 2 版。运行 `node --test authoring/test/{tree,save}.test.mjs` 10/10。
- 次轮从易变的目录摘要反查操作起点。旧菜单在摘要刷新后曾用新条件覆盖另一页别名，实读可见。固定菜单、拖放和目录历史的起点，过期提示重新核对。后台读稿不再关闭窄屏抽屉。清空别名后显示正文标题，再改标题只增正文版。检查跨项目、自环、后代、错误锚点和遗漏后建节点均不写入。运行 `node --test authoring/test/{tree,save,auth}.test.mjs` 15/15，见[目录回归](../../authoring/test/tree.test.mjs)。
- Linux D-187 隔离副本，合成正文替身下工作台入口类型检查通过。[页面回归](../../authoring/test/page-check.mjs)的 `/sample?tree` 在 Chrome 1366、820、390 像素通过。独立两页并发树写收到 200、412，刷新后顺序相同。32 条历史分两页，恢复第 2 版得到第 34 版。冲突及退出复测通过，外部请求 0。拖放与按键为合成事件，未验证物理触屏和真实编辑器光标。#116 按节点与正文条件选稿，不依赖树位置。

### #116 手动导入

实施前，使用 #114 的按版资源和 #115 的固定节点身份，沿用[手动导入合同](authoring-import.md#手动导入一篇文章)。依照 [File API](https://developer.mozilla.org/en-US/docs/Web/API/File_API/Using_files_from_web_applications) 只读选定文件，用 [TextDecoder](https://developer.mozilla.org/en-US/docs/Web/API/TextDecoder/TextDecoder) 严格核对 UTF-8。旧版把合法目录中的 SVG 报成路径越界，目标卷首没有行尾时拼接后分界消失。另一页已改标题时本页导入旧正文，旧版没有发送写请求就提示一致。导入仍以服务器[强条件的结果](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Status/412)决定是否冲突。

- 首轮沿[选稿和资源检查](../../authoring/import.mjs)复核实际移动目标稿。旧稿甲 18 与乙各有自己的同名图，先选甲再将甲移到乙下。导入第 19 版，重开后原操作回放及相同图文重导均不增版，恢复 18 得到 20。逐字节核对旧图和新图，乙与移动后的整棵树不变。卷首不完整、组合后分界变化、错误身份和无效 UTF-8 均停止。公开稿第 66 行的 `ai-scaffold-layers.svg` 明确报格式不支持，服务端拒绝 SVG。
- 次轮从[浏览器确认入口](../../authoring/client/import-dialog.tsx)复核。即使输入等于打开时的版本也发送条件写。双页先改标题的旧例由零次请求误报一致改为一次 412，保留原稿、文件和最新稿。只有作者选择后才按最新条件合并或采用文件正文，保留最新标题和源码名。合并框原先会把未编辑段落的 CRLF 和 CR 都改成 LF，现只替换可见变化区间。回环中丢弃成功响应，再发同一操作时不重复上传。见[导入反例](../../authoring/test/import.test.mjs)和[字节对照](../../authoring/test/text.test.mjs)。
- Linux 合成验证在[页面回归](../../authoring/test/page-check.mjs)的 `/sample?import` 串起登录、新建、无写入取消、移动所选稿、上传、丢包重试、重复导入、两次冲突与不同选择、恢复含图的第 2 版为第 7 版、退出。旧正文和旧图均返回 401。Chrome 1366、820、390 和 320 像素均通过，页面外部请求 0。同四档截图核对导入和目录弹窗，焦点在弹窗内，无横向溢出。

### 本轮组合复验与边界

1. 在独立目录复制 `authoring/`、`scripts/content/`、`scripts/quality/`、根清单与锁及[公开文章](../../site-content/writing/ai-coding-scaffold-engineering-loop/index.md)所在目录。确认无可解析的 webpack、React、TypeScript、CodeMirror 或 Docusaurus 工具模块。运行 `node --test authoring/test/{assets,auth,http,import,lock,save,text,tree}.test.mjs`。Linux Node 24.16.0 与 24.18.0 各 40/40，零跳过，含锁对照两项。首次精简副本缺仓库的锁校验脚本，补齐原文件后重跑。
2. 在相同正式锁的 D-187 依赖副本中，主站 `node scripts/quality/run-isolated-npm.mjs run-script test` 264/264。仓库提交执行原有质量入口与提交信息检查，远端 CI 按推送 SHA 另核。主站通过不代表私有写作依赖已经准入。
3. Linux 上使用原生 HTTP/HTTPS、真实 SQLite 与 React，单独用文本框和简单图片提取替身代替缺包的正文模块，复查了 Chrome 页面、工作台入口类型及两项服务测试。该替身未入库。完整 `node node_modules/typescript/bin/tsc -p authoring` 仍因五个 CodeMirror 包缺失及其上下文类型未通过。具备已授权构建环境后应运行下方[复验命令](#复验)和[合成页面](../../authoring/test/preview.mjs)的 `/layout` 及 `/sample` 下的 `?paired`、`?logout`、`?images`、`?tree`、`?import`。尚需复验真实解析器、编辑器、输入法、设备、浏览器缓存命中和候选依赖图。
4. 本轮未改依赖锁、准入、主站内容和生产环境，未接触真实账号或私稿。主站保留 3.10.2。依赖版本、例外、真实主机及启用仍需单独评审，不据此关单或发布。

## 开发与交接

以下记录对应 Linux 接手前的隔离实验。当前实施和验证结果见[Linux 分项交接](#linux-分项交接)。

工作台代码在 [authoring](../../authoring/) 下，独立于公开站点。当前根锁不能直接运行工作台。[最新增量锁](#原生-http-与-https-对照)未安装，构建实验只用隔离环境中已有的包。未进行最终准入、真实账号初始化、私稿迁移、分支写入或部署。下表记录分项核查，不能代替完整验收。

| 任务 | 首轮复核 | 次轮复核与下游约束 |
| --- | --- | --- |
| #111 | [会话](../../authoring/session.mjs)和[请求入口](../../authoring/api.mjs)核对来源、作者和请求目标。登录后换号，退出吊销 | 回环 HTTP 验证过期、拒绝旧链接、限流、错误追踪。后续写请求仍在事务中复查会话 |
| #112 | [编辑器](../../authoring/client/editor.tsx)保留 Markdown，变更区间按 UTF-16 位置映射回[原文](../../authoring/text.mjs) | 用公开文章加表情、混合换行和四反引号围栏对照。拒绝拆开代理对、重复标题。保留未修改引号 |
| #113 | [保存队列](../../authoring/save.mjs)用原载荷重试。[SQLite](../../authoring/store.mjs)短事务内按操作与条件写入 | 回执写入中断时历史和指针一起回滚。重启后重复请求返回同版。真实服务同时发两次写请求得到一次成功和一次 412 |
| #114 | [配图](../../authoring/assets.mjs)按节点与实际摘要绑定。暂存图不能直接读取 | 用两张同名不同字节的图恢复并重新读取。中断、错归属、过期及恢复重试不产生半版 |
| #115 | [树](../../authoring/tree.mjs)摘下子树再查锚点。新建同时写身份、初版及位置 | 补自环、跨项目、失效锚点和后建节点用例。树移动不改变正文条件。撤回全树时须列明后建节点的安放位置 |
| #116 | [导入](../../authoring/import.mjs)只选正文与指定配图，卷首单列。沿用已有条件写 | 另一页先改正文时阻断，仅移动时允许导入。真实编辑器解析公开文章得到四处图片引用，围栏和行内代码的示例不作为图片 |

## 依赖准入前可以继续的工作

[主站保留 3.10.2](../architecture/open-decisions.md#2026-12-30-主站依赖上游路线评审)期间，按[任务依赖](authoring-plan.md#建议工作顺序)补齐私有写作验收。先做 #111 和 #112。#111 后可单独推进 #115。#111、#112 的相关行为具备后，依次验证 #113、#114。最后用 #114 和 #115 的结果验 #116。

| 任务 | 只用 Node 和合成数据可继续做 | 需复用现有隔离构建环境或实际设备 |
| --- | --- | --- |
| #111 单作者登录 | 恢复合成账号后，用旧会话重试访问文章和配图。核对拒绝结果和日志脱敏 | 两个标签页中一页退出，另一页及浏览器后退均不显示私稿。重新登录再核对当前稿 |
| #112 即时编辑 | 用公开样稿逐字节比较未编辑区，补跨段替换、混合换行和撤销后的原文对照 | 即时与源码模式往返，实测中文组词、取消、粘贴、撤销和切文档。记录不同屏宽下长文输入延迟与光标位置 |
| #113 条件保存 | 让甲、乙两稿的保存回执逆序返回，核对继续输入的文字和各自版本 | 用独立标签页并发保存，提交后断开连接，再连时核对回执、冲突对照及新版本数 |
| #114 历史与配图 | 把普通保存空间不足的复查固化为回归用例，与恢复失败对照。重开后核对历史、回执、引用和图像字节 | 从历史恢复同名旧图，在当前稿和历史视图分别读回对应图片 |
| #115 项目树 | 复核并发移动和恢复后的整棵树。取消别名后更改正文标题，目录应跟随且树版本不变 | 从相同快照用拖放和键盘跨层移动，对照子树、焦点和未保存输入 |
| #116 手动导入 | 固化移动目标稿后导入、同名图隔离和相同图文重导。让格式错误准确指出文件和原因 | 取消导入不写入。另一页先保存时保留原稿、文件和最新稿，明确选择后再按新条件保存 |

在无 `node_modules` 的 Linux 副本上，Node 24.18.0 运行以下命令通过 19 项，其中 17 项为功能测试，2 项为锁文件对比。复跑需保留仓库里的公开文章样本、脚本与清单。依赖实际构建的 `editor.test.mjs` 和 `service.test.mjs` 不在这组测试中。

```sh
node --test authoring/test/auth.test.mjs authoring/test/text.test.mjs authoring/test/save.test.mjs authoring/test/assets.test.mjs authoring/test/tree.test.mjs authoring/test/import.test.mjs authoring/test/http.test.mjs authoring/test/lock.test.mjs
```

交接前另做三次临时对照，未计入上面的用例数。本轮已固化以下反例，详见 [#114](#114-版本与配图) 和 [#116](#116-手动导入)。

- **普通保存空间不足。** 用 SQLite 连接页数上限让第 19 版换图保存失败。重启后仍能读到旧图，暂存新图不可读，历史不变且没有成功回执。解除限制并重试两次，只新增第 20 版。
- **移动目标稿再导入。** 接手前的用例移动乙后向甲导入。另将甲移到乙下，再用移动前甲的正文条件保存图文，成功一次。重开后重导相同图文不增版，乙和移动后的目录不变。再次用旧条件保存得到 412。这里只核对导入函数和存储层。
- **文章能保留的引用与导入允许的格式。** [脚手架文章](../../site-content/writing/ai-coding-scaffold-engineering-loop/index.md)经正文处理后逐字一致。四条合法的 `./assets/*.svg` 引用在[选图](../../authoring/import.mjs)时被拒，提示却要求更正相对路径。应区分格式与路径错误，保留当前上传格式限制。

上述结果只覆盖分项行为。原有[构建实验](#请求退出与验证范围)仍有 8 处 webpack 传递依赖与候选不同。候选安装、正式构建与双端点验收需先解决准入阻断。真实主机、账号和稿件另审。

## 复验

以下前两条命令在[无 Fastify 的实验目录](#原生-http-与-https-对照)运行。HTTPS 测试使用本机已有的 OpenSSL 3 生成一次性证书，不需要真实账号或证书文件。第三条只读两个清单与锁文件，无需安装。`BASELINE` 指向仅定向更新 http-cache-semantics 和 semver 的目录，`CANDIDATE` 指向保留 webpack 并移除 Fastify 的增量图。对比工具检查旧位置删除、换版、完整性变化、依赖解析改道、指定直接依赖及 esbuild、Fastify 和 abstract-logging 残留。直接用主站原锁作基线，会按预期报告 9 处定向换版。

```sh
node node_modules/typescript/bin/tsc -p authoring
node --test authoring/test/*.test.mjs
node authoring/compare-lock.mjs "$BASELINE" "$CANDIDATE"
```

[服务测试](../../authoring/test/service.test.mjs)使用内存数据库和随机生成的合成账号。[服务入口](../../authoring/server.mjs)在工作线程内持有单作者会话和 SQLite。工作台使用同源请求，开发验证限定本机。正式启用前另审主机、TLS、保留及恢复策略。会话为内存状态，重启失效。恢复账号需要先停服务。历史与素材共用一块盘，不能替代异机备份。

当前 JSON 请求上限 1 MiB。配图按文件单发，使用文件名、长度和媒体类型校验，单张上限 8 MiB。接收 PNG、JPEG、GIF、WebP，按容器头尾和声明核对，未做完整像素解码。新上传暂不支持 SVG。未被引用的暂存图尚未设置定时回收，待确定保留策略。公开页面、Git 发布和批量迁移不属于本阶段。

外部写作沿用[项目目录直接改稿和网页手动导入](authoring-import.md)。按[写作方式修订](../architecture/open-decisions.md#2026-12-29-写作方式修订)，已取消代理写作接入，后续阶段也没有这项任务。

## 首次运行记录（替换前）

- Windows 源码单向进入隔离 Linux 副本。基线 dev 为 `9c501d5`。写作端在七项直接依赖的全图重解副本上运行，Node 24.18.0 严格类型检查和 17 项专项通过。用连接级页数上限让 SQLite 在恢复时返回 `SQLITE_FULL`，重开后当前稿和历史均不变，没有成功回执。解除限制后原操作成功一次。测试未填满宿主磁盘。
- 导入曾把带引号的 `slug` 当作没有声明路径。选文件阶段现在只识别普通键名和项目使用的分行字段，遇到无法核对的身份写法就暂停。用脚手架公开文章核对同篇导入保留原文，改换项目会被拒绝。文件里的身份与日期不会写入目标稿。
- 原锁静态准入核对 1224 个精确身份。主端点运行 `node scripts/quality/run-isolated-npm.mjs run-script quality`，700 通过、1 跳过。Linux 联调线程在相同基线 Node 24.16.0 上仅补跑 `tests/build/supply-chain-recovery.test.mjs` 中的最低端点恢复用例，1 通过，0 跳过。不能据此认定新候选已通过双端点验收。
- 内置浏览器通过[样稿自测页](../../authoring/test/preview.mjs)回传结果。Windows 无头 Chrome 另跑桌面和 390 像素窄屏。检查标题组词期间暂停保存、导入正文、标题与代码块渲染、切换源码、正文粘贴自动保存、抽屉收起和焦点返回。复测中，折叠围栏时连同换行一起隐藏会让代码首行失去样式，保留行界后即时模式和源码模式都通过。
- 桌面用同源的两个独立编辑器同时打开第 4 版。第二个先写到第 5 版，第一个进入三份原文对照，明确合并生成第 6 版，恢复第 4 版生成第 7 版。再新建一篇，键盘换序、拖放还原、从树历史恢复，重新打开原文仍是第 7 版。浏览器用合成事件驱动，未覆盖系统输入法候选窗口、原生多标签切换和真实触屏拖动。

在已准备的隔离候选目录执行 `node authoring/test/preview.mjs` 后，本机 `http://localhost:8935/sample` 可跑[页面用例](../../authoring/test/page-check.mjs)。该进程仅使用内存数据库、一次性合成账号和生成的示例文件。只用于本机测试，不得填入真实数据或开放网络监听。关闭进程即丢弃全部样本。实际服务使用另一独立入口，不注册测试路由。

可在同一测试服务打开 `/sample?paired` 复跑两页冲突与目录操作，`/mobile` 复验 390 像素截图，`/layout` 依次检查 1366、820、390、320 像素宽度。以服务收到对应宽度的 `passed` 为准。用 `/layout?mixed` 连续复验同库重名和嵌套，另见[登录时序复验](#111-快速登录)。仅测试页允许本站嵌套，正式入口仍禁止嵌套。

## 原生 HTTP 与 HTTPS 对照

[第三项授权](../architecture/open-decisions.md#2026-12-30-作者端-http-隔离验证)保留 webpack 和 TypeScript。仅在上一轮增量锁副本中移除 Fastify 的直接开发依赖声明，同步根记录，核对非根记录未动，再通过仓库 `resolve-lock` 重新解析。正式清单、主站原锁和准入记录未动。

| 对照项 | webpack + Fastify | webpack + 原生服务 |
| --- | ---: | ---: |
| 安装位置 | 1406 | 1366 |
| 精确包身份 | 1284 | 1246 |
| 相对主站原锁新增的位置 | 62 | 22 |
| 相对主站原锁新增或替换的身份 | 63 | 25 |
| 增量中缺少包内许可正文的身份 | 1 | 0 |
| 全图审计阻断项 | 34 | 34 |

锁文件 SHA-256 为 `bcee28923a07f12442b9e71d764d4b66afe49016aebcd26c8cd69ce7cbb81c1c`。Fastify 能走到的 50 处安装位置中，40 处消失，另 10 处仍有其他消费者。消失的 40 处对应 38 个精确身份，含 `abstract-logging@2.0.1`。其余 1366 处记录逐字段相同。与两包定向锁相比，新增位置全部来自 CodeMirror，没有旧包换版或解析改道。相对主站原锁仍有此前隔离验证的 9 处定向换版。

相对主站原锁的 25 个增量身份全部通过包内许可检查，未增加安装脚本标记。另用仓库[完整候选预审](../../scripts/quality/lib/supply-chain/candidate-review.mjs)核对全部 1246 个身份，预审成功生成受限报告与输入回执，前后锁文件摘要相同。沿用原有的补充证据，未放宽许可规则。

预审完成后仍有两项阻断。静态核对返回 `SUPPLY_CHAIN_ADMISSION_CLOSURE`，正式准入集合仍对应主站原锁。全图审计返回 `SUPPLY_CHAIN_AUDIT_BLOCKED`，直接命中的仍是[主站四个包](authoring-dependency-review.md#四个包为什么还在)。不能安装候选、生成正式准入记录或放行制品。

### 请求、退出与验证范围

[原生收发层](../../authoring/http.mjs)只绑定本机回环地址。`serve` 使用 HTTPS，明文 HTTP 仅用于合成样稿与回环测试。两者共用来源、请求头和请求体检查。JSON 上限 1 MiB，配图上限 8 MiB。先检查声明长度，再按实际收到的字节计数。最多同时接收和处理 32 个请求。请求头和整个请求的接收时限分别为 15 秒和 60 秒。工作线程继续使用[原有会话和请求合同](../../authoring/api.mjs)，不改变保存、图片、历史和树的事务。

在[打包实验](#构建实验的范围)同一组现有依赖上另建目录，去掉 Fastify 入口。旧服务在导入时返回 `ERR_MODULE_NOT_FOUND`。新服务无需 Fastify、abstract-logging 和 esbuild。实验中核对了 10 个直接入口的版本和安装记录完整性，均与候选匹配。webpack 传递依赖仍有 8 处记录差异。Node 24.18.0 下类型检查和 23 项专项通过，未经新图冻结安装或最低端点复验。

- 首轮审查时，先调用 `listen(0)` 再立即关闭，关闭完成后请求首页仍得到 200。原因是回环地址尚未绑定就跳过了关闭。[服务入口](../../authoring/server.mjs)现等待绑定结束后再关监听并终止工作线程。同一用例得到 `ECONNREFUSED`。正常停服给在途请求 5 秒完成，超时后关闭剩余 HTTP 连接。
- 次轮通过[真实回环请求](../../authoring/test/http.test.mjs)核对定长和分块上限、上传中断、来源、重复条件、容量恢复及退出。缩短测试的接收窗口，未传完的请求由 Node 返回 408，业务处理次数为零。[HTTPS 测试](../../authoring/test/service.test.mjs)只在内存传入临时证书和密钥，未信任证书的客户端连接失败。验证登录、同版竞争一次成功一次 412、逐字节取图和退出。中断工作线程时，在途与后续请求均为 503，错误编号与响应头相符。
- Windows 无头 Chrome 用真实计时完成双编辑器冲突、合并、恢复、目录变更、重新打开与四种布局。仅使用合成样稿。未访问真实私稿、修改公开站点或部署。

## 作者端打包对照

[本轮授权](../architecture/open-decisions.md#2026-12-30-作者端打包隔离验证)只涉及作者端构建。保持 TypeScript 6.0.3 不变，在上轮增量图的隔离副本中以 webpack 5.108.4 替换 esbuild 0.28.2 的直接开发依赖声明。所有非根记录先逐项核对相同，再交给原有 `resolve-lock` 解析。主站的正式依赖和 Fastify 方案都没有改动。

| 对照项 | esbuild 增量图 | webpack 增量图 |
| --- | ---: | ---: |
| 物理安装位置 | 1433 | 1406 |
| 精确包身份 | 1311 | 1284 |
| 相对原锁新增的位置 | 89 | 62 |
| 相对原锁新增或替换的精确身份 | 90 | 63 |
| 增量中缺少包内许可正文的身份 | 27 | 1 |
| 全图审计阻断项 | 34 | 34 |

新候选锁 SHA-256 为 `3393fb524085caa03711a3e35c8aa1a4420eefa642880d8959570a29517cbb87`。与 esbuild 对照图相比，移除的 27 处恰好是 esbuild 和平台包，唯一消失的旧引用是根清单指向 esbuild 的边。其余 1406 处安装记录全部字段相同。若以上轮两包定向锁为基线，新增 62 处，无换版、删除、同版本换字节或旧消费者改道。相对主站原锁仍有原先 9 处定向换版。

逐个检查 63 个增量身份，只有 `abstract-logging@2.0.1` 缺少许可正文，无新增安装脚本标记。完整候选预审返回 `SUPPLY_CHAIN_TARBALL_LICENSE`，静态核验返回 `SUPPLY_CHAIN_ADMISSION_CLOSURE`，审计返回 `SUPPLY_CHAIN_AUDIT_BLOCKED`。不能安装该候选，未生成准入回执。相关上游约束见[依赖评审](authoring-dependency-review.md)。

### 构建实验的范围

单独建立无 esbuild 的实验目录，只引用本机已经存在的两套环境。校验实际入口的版本和安装记录中的完整性。webpack、TypeScript 与 React 取自主站环境，CodeMirror 与 Fastify 取自上轮写作实验环境。上轮写作环境里的 webpack 为 5.114.5，本次没有用它打包。实验所用 webpack 的 70 个可达位置与新候选有 8 处记录差异，Fastify 的 50 处中有 11 处差异，含嵌套安装位置差异。TypeScript、React 和五个 CodeMirror 入口的可达位置未发现完整性差异。这些实验不能证明新锁已通过冻结安装或双端点验收。

旧编辑器测试在移除 esbuild 后报 `ERR_MODULE_NOT_FOUND`。[编译入口](../../authoring/build-client.mjs)和[编辑器测试](../../authoring/test/editor.test.mjs)现共用同一套 webpack 配置。[本地加载器](../../authoring/typescript-loader.cjs)读取作者端 tsconfig，只转译作者端 TS 和 TSX。完整类型检查仍使用 `tsc -p authoring`。编译器在发送资源到磁盘前停止，从内存中取唯一的 `app.js`，成功和失败均关闭编译器。禁用 source map 和压缩，不写主站目录。

### 两轮复核

1. 首轮查实际提供的脚本。默认模块串接在注释中写入了实验目录的相对路径。关闭串接后，连续两次编译和服务返回的 `/app.js` 逐字节相同，未发现本机路径、测试页或服务端会话标识。脚本为 2,132,960 字节，本机 gzip 对照为 492,205 字节，服务未启用 gzip。这两次编译分别耗时约 5.0 秒和 1.8 秒，发生在启动阶段，不在每次请求时重编。
2. 次轮查[只读锁对照](../../authoring/compare-lock.mjs)。只核对安装版本会漏掉删除 TypeScript 直接声明或把范围放宽成 `*` 的情况。保留根级 6.0.3 不变，两种反例现在都被识别。原声明 `~6.0.2` 与锁定版同时保留的真实候选通过差异检查。该工具不替代仓库准入。

Node 24.18.0 下严格类型检查和 18 项专项测试通过。缺失入口后可重新成功编译，两次都关闭编译器，未写入构建目录。Windows 无头 Chrome 的桌面和手机截图分别与替换前完全相同。启用 [Chrome 虚拟时间](https://developer.chrome.com/docs/automation-and-testing/headless-cli)时，文件身份校验、导入预览和冲突等待出现过超时，不能以加速结果判定交互稳定。关闭加速后，在同一服务上用真实计时连跑两轮。每轮的 1366、820、390、320 像素布局和双编辑器冲突、合并、恢复、目录操作全部通过。未改页面逻辑、断言或等待阈值，仍未确定加速时每次超时的具体原因。

## 主站锁与准入

本节保留替换前的原锁、全图重解和 esbuild 增量图实验。新实验见[作者端打包对照](#作者端打包对照)。四个包的父路径和逐包许可取证见[集中评审](authoring-dependency-review.md)。

原锁对应 D-187。只在隔离副本追加[最初的七个精确版本](../architecture/open-decisions.md#2026-12-30-写作空间第一阶段实施)，通过仓库的 resolve-lock 生成全图对照。原图 1344 个物理节点，候选 1430 个。新增 96、移除 10、同路径换版本 309、同版本完整性变化 0。该对照触发差异检查，未替换根锁。

本轮官方 npm 全图审计在原锁发现 36 个达到阻断等级的依赖项，重解后 33 个。按候选实际安装位置追踪七个包及传递依赖，97 个位置未命中该次审计列出的问题路径。该结果不能替代全图准入。单独抽去主站的最小样本不消费四条既有覆盖，被现有门禁拒绝，未用作通过证据。

97 个路径中有 85 个新增、12 个与原锁位置重合。在重合位置上有 9 个换了版本，包括 ajv-formats、fast-uri 和 cookie 跨主版本变化。余下 300 处换版不在这七个包的可达路径内。下面的增量实验避开了这 309 处换版。

### 增量对照

| 隔离输入 | 物理位置 | 精确身份 | 审计阻断项 | 相对上一步的变化 |
| --- | ---: | ---: | ---: | --- |
| 主站原锁 | 1344 | 1224 | 36 | 参照 |
| 两个包名定向更新 | 1344 | 1224 | 34 | 9 个位置换版，3 个新身份 |
| 追加七个直接依赖 | 1433 | 1311 | 34 | 新增 89 个位置，87 个新身份 |

在隔离拷贝中仅把两个包名加入本次更新名单，运行 `node scripts/quality/run-isolated-npm.mjs update-lock http-cache-semantics semver`。7 处 semver 6.3.1 升至 6.3.2，根级 semver 7.8.5 升至 7.8.6，http-cache-semantics 4.2.0 升至 4.3.0。三份包均通过单包检查，未出现其他版本。之后恢复原更新名单。

另建隔离输入样本，清单和锁根部的直接依赖声明同步追加七项，核对所有非根记录与定向锁逐项相等。通过原有校验后运行 `resolve-lock`。输出相对定向锁的旧记录没有任何字段变化，逐一检查原消费者的依赖、可选依赖和 peer 依赖，解析位置变化为零。此检查覆盖了同名新增包遮蔽旧依赖的情况。增量锁 SHA-256 为 `4bbf6ccb790947fa33b20970d925fd54f58f382a2c41d0b41f96dd09df473fbd`。

增量图相对原锁新增或替换的 90 个包身份中，27 个缺少许可证正文，分别是 26 个 esbuild 平台包及 abstract-logging。新身份中仅 esbuild 带安装脚本标记，未执行。静态准入集合与增量图不符，完整审计仍阻断。定向锁和增量锁均未安装，不能将全图副本上的功能测试计作增量图验收。

| 原锁直接命中包 | 当前约束与下一步 |
| --- | --- |
| http-cache-semantics、semver | 已在获批的隔离候选中消除直接命中。保留 semver 两条主版本线，正式准入仍待评审 |
| css-what、domutils、parse5 | css-what 受限于 6.x，domutils 同时有 2.x 和 3.x，parse5 有 7.x 使用方。新主版本不能直接覆盖。应先检查上游兼容和站点构建结果 |
| html-minifier-terser | 两条路径分别受 Docusaurus bundler 和 html-webpack-plugin 约束。当前审计返回全版本范围，不能把改为最新版本当作修复 |

最初的全图重解中，380 个新增或换完整性的身份有 39 个缺少门禁要求的许可证文件。增量图将这一数字缩至 27。后续已核对平台包清单、附带运行文件和日志包的固定提交，详见[许可取证](authoring-dependency-review.md#许可证证据能补到哪一步)。正式候选预审仍因缺少许可正文而阻断。原有准入记录、NOTICE 和 SBOM 保持不动。
