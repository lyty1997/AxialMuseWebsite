# 写作空间依赖评审

**已评审 · 2026-12-30**　[第一阶段](authoring-stage-one.md) · [本轮授权](../architecture/open-decisions.md#2026-12-30-写作空间依赖复核) · [准入策略](../contracts/dependency-policy.json)

## 需要决定的三件事

**后续进展**　②和③已保留。①的[新一轮评审](main-site-upstream-review.md)核对了 Docusaurus 4 移除旧依赖的进展、SVGR 及运行时限制。下表保留最初选择和隔离验证结果。

**最新隔离锁仍不能合入主站。** 三次增量审计均有 34 项阻断。写作端最初增加 27 个缺少许可正文的包，替换打包工具后剩 1 个，改用 Node 原生服务后增量中的缺口归零。未对任何包给予豁免。

| 评审项 | 建议 | 另外的选择与代价 |
| --- | --- | --- |
| ① 主站版本 | **保留原锁，等两条 HTML 压缩路径都有修复，再与选择器、DOM 和解析器的候选一同验证。** 不做跨主版本全局覆盖。原锁也有审计阻断，不能据此放行新制品 | 若要先核对 MDX，只在隔离副本验证 `hast-util-raw@9.2.2`、`parse5@8.1.1`、`entities@9.0.0` 这条路径。需要更新名单的专项授权。仍要保留旧解析器，不能解除全图阻断 |
| ② 作者端打包 | **已在隔离环境复用根锁已有的 `webpack@5.108.4` 和 `typescript@6.0.3`。** 仅在候选清单中把 webpack 明列为直接开发依赖。实测减少 27 个物理位置和 26 份补充许可审查 | 若改回 `esbuild@0.28.2`，仍须逐项复核平台证据、Go 相关文件和分发义务。禁止安装脚本。不能只批 Linux 一个包 |
| ③ 作者端 HTTP 服务 | **已在隔离环境验证 Node 原生 HTTP/HTTPS。** 移除 Fastify 和其独占依赖共 40 个安装位置，含 `abstract-logging@2.0.1` | 回到原方案需重新解决日志包许可正文缺失问题。原生入口要自行维护请求体、超时、错误和退出处理 |

维护者已保留[② 打包方案](authoring-stage-one.md#作者端打包对照)，随后批准[③ 原生服务隔离验证](../architecture/open-decisions.md#2026-12-30-作者端-http-隔离验证)。①维持现状。最新锁与实际请求结果见[原生服务对照](authoring-stage-one.md#原生-http-与-https-对照)。下文保留替换前的上游取证。

## 四个包为什么还在

[开发基线](https://github.com/lyty1997/AxialMuseWebsite/commit/9c501d58ca3c031a3ae6ec7bfe85373ac70db014)的根锁和上轮增量图里，以下六处安装记录、直接消费者及其声明范围逐项一致。用项目隔离入口重跑增量图的 `audit`，返回 `SUPPLY_CHAIN_AUDIT_BLOCKED`。34 是 npm 报告中达到门槛的依赖项数，包含[经依赖关系传递的影响](https://docs.npmjs.com/cli/v11/commands/npm-audit/#calculating-meta-vulnerabilities-and-remediations)。直接命中四个包名，共 18 条公告。根清单中被标记的是 `@docusaurus/core` 和 `@docusaurus/preset-classic`。

| 包与安装位置 | 当前消费者的约束 | 上游核对结果 |
| --- | --- | --- |
| `css-what@6.2.2` | `cheerio-select@2.1.0`、`css-select@5.2.2` 和 `svgo@3.3.5` 要求 `^6.1.0`，`css-select@4.3.0` 要求 `^6.0.1` | 3 条公告。核对 [8.1.0 修复范围](https://github.com/advisories/GHSA-4x64-245j-54h4)及[该版清单](https://registry.npmjs.org/css-what/8.1.0)，四条范围都不能选中它 |
| `domutils@3.2.2`、`renderkid` 下的 `2.8.0` | Cheerio、cheerio-select、css-select 5 和 htmlparser2 8 使用 `^3.0.1`。css-select 4 和 htmlparser2 6 分别要求 `^2.8.0` 和 `^2.5.2` | 6 条公告，范围并集覆盖至 4.0.2。[4.1.0 起有修复](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)。当前 [4.1.2](https://registry.npmjs.org/domutils/4.1.2) 缺少旧调用方使用的导出 |
| `parse5@7.3.0` | Cheerio、`parse5-htmlparser2-tree-adapter@7.1.0` 和 `hast-util-raw@9.1.0` 都声明 `^7.0.0` | [修复从 8.1.1 开始](https://github.com/advisories/GHSA-wp8c-jm64-5g84)。只有 MDX 路径能借父包的兼容更新转向 8.x |
| `html-minifier-terser@7.2.0`、`html-webpack-plugin` 下的 `6.1.0` | [Docusaurus bundler 3.10.2](https://registry.npmjs.org/@docusaurus%2fbundler/3.10.2) 要求 `^7.2.0`，`html-webpack-plugin@5.6.7` 要求 `^6.0.2` | 8 条公告，范围并集覆盖本次能查到的全部稳定版，包括 [8.0.0](https://registry.npmjs.org/html-minifier-terser/8.0.0)。[同一公告](https://github.com/advisories/GHSA-8hjf-fpv2-qp3w)中有修复版本的 `html-minifier` 是另一个包 |

### 先看最容易误判的 parse5

`audit` 为 parse5 返回了 `fixAvailable: true`。两份已有的隔离图正好可以验证这条提示的边界。

| 消费路径 | 增量锁 | 旧的全图重解对照 |
| --- | --- | --- |
| `@docusaurus/mdx-loader → rehype-raw` | `hast-util-raw@9.1.0 → parse5@7.3.0` | [hast-util-raw 9.2.2](https://registry.npmjs.org/hast-util-raw/9.2.2) 接受 `^8.1.0`，解析为 `parse5@8.1.1 → entities@9.0.0` |
| `@docusaurus/plugin-content-blog → cheerio` | 直接和经 tree adapter 两条边都落在 `7.3.0` | 两条边仍落在 `7.3.0` |

[站点配置](../../docusaurus.config.ts)已关闭 blog。预设和主题仍依赖 `@docusaurus/plugin-content-blog`，它[固定 Cheerio 1.0.0-rc.12](https://registry.npmjs.org/@docusaurus%2fplugin-content-blog/3.10.2)。即使放开这个固定值，[Cheerio 1.2.0](https://registry.npmjs.org/cheerio/1.2.0) 仍要求 parse5 7.x、tree adapter 7.x 和 domutils 3.x。[adapter 8.0.2](https://registry.npmjs.org/parse5-htmlparser2-tree-adapter/8.0.2) 虽接受 8.1.1，也要求 domhandler 6.x。仅更新 adapter 还留有 Cheerio 的直连边。

两图有其他差异，不能把阻断总数的变化全归给 parse5。另在同一增量图固定其余节点，仅从遍历中排除 `hast-util-raw` 或 `plugin-content-blog`，仍能走到旧 parse5。两者同时排除才断开路径。这是锁图可达性对照，没有删包或模拟审计通过。

### 选择器和 DOM 必须一起看

`plugin-content-blog` 依赖 Cheerio，SVG 和 CSS 处理经 SVGO 使用选择器，Webpack 的错误展示经 `pretty-error → renderkid` 另带旧版选择器和 HTML 解析器。即使从遍历中排除 `plugin-content-blog`，全部六个命中位置仍然可达。

- [cheerio-select 2.1.0 的过滤逻辑](https://github.com/cheeriojs/cheerio-select/blob/ef063a6ca4c3f0d02d2fc3505e750b6fb81c448d/src/index.ts#L272)直接用 `DomUtils.isTag`。对照 [domutils 3.2.2 的导出](https://github.com/fb55/domutils/blob/0ab8bcf1ecfc70dfc93291a4cb2496578ac25e9c/src/index.ts)与 [4.1.2 入口](https://github.com/fb55/domutils/blob/048166abeb3ffdaf8c7b4f24cfc9aef70336a62b/src/index.ts)及其七个再导出模块，4.1.2 已不再提供这个函数。强制换版会使旧过滤逻辑拿不到回调。[css-select 4](https://github.com/fb55/css-select/blob/e74c487da1a944950600f7790bd05163dd46af5e/src/index.ts) 和 [5](https://github.com/fb55/css-select/blob/93caad96c807da1d48f08166ef14cf26916b9364/src/index.ts) 也都使用 DomUtils 作为默认适配器。这是静态接口不兼容，未运行未经批准的版本。
- [css-select 7.0.0](https://registry.npmjs.org/css-select/7.0.0) 的范围能同时容纳 css-what 8.1.0 和 domutils 4.1.2。但 [cheerio-select 2.1.0](https://registry.npmjs.org/cheerio-select/2.1.0) 要求 css-select 5，[renderkid 3.0.0](https://registry.npmjs.org/renderkid/3.0.0) 仍要求 4，[SVGO 4.1.0](https://registry.npmjs.org/svgo/4.1.0) 也只接受 6 并直连 css-what 7。这些是核对用版本，不建议把它们作为一批升级。

### 切换压缩器也不会改锁

主站已设置 `faster: true`。[静态生成参数](https://github.com/facebook/docusaurus/blob/f37f9035584917a97a260b91fc2842cba4f8b94f/packages/docusaurus/src/ssg/ssgParams.ts#L64)选择 HTML 压缩实现，[bundler 源码](https://github.com/facebook/docusaurus/blob/f37f9035584917a97a260b91fc2842cba4f8b94f/packages/docusaurus-bundler/src/minifyHtml.ts#L8)仍在模块顶层导入该包。[html-webpack-plugin 的另一处调用](https://github.com/jantimon/html-webpack-plugin/blob/fdef1b4e7847413e67f7826120073ea282bfe927/index.js#L929)也独立存在。旧重解图里该插件已到 [5.6.8](https://registry.npmjs.org/html-webpack-plugin/5.6.8)，仍解析到 6.1.0。

在同一图中分别排除 bundler、html-webpack-plugin，另一条路径仍引入 HTML 压缩器。跳过 HTML 压缩、改用 SWC 或只查生产依赖都不能满足当前全图门禁。上游任一分支出现修复时，要分别查两条声明和最终安装位置。

## 许可证证据能补到哪一步

沿用[受控下载](../../scripts/quality/lib/supply-chain/tarball-download.mjs)和[包内检查](../../scripts/quality/lib/supply-chain/tarball.mjs)，本轮只读复核 27 个缺正文的包，另取 esbuild 主包作对照。逐项核对锁定 URL、SHA-512 SRI、包名、版本、许可声明和 npm 的 `gitHead`。主包正常，其余 27 个原样返回 `SUPPLY_CHAIN_TARBALL_LICENSE`。**找到了外部来源，门禁结果没有改变。**

### esbuild 0.28.2 的 26 个平台包

[构建脚本](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/scripts/esbuild.js#L77-L86)把平台清单写入主包的可选依赖。实测主包清单与锁中的 26 项完全一致。26 个平台包在 npm 上的 `gitHead` 都指向 `609683d892977362a0f99026cb74b96263d728a9`。每项 tarball 的 `package/package.json` 与同一固定提交下 `npm/<包名>/package.json` 的 SHA-256 相同，平台和 CPU 声明相符。例见 [Linux x64](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/npm/@esbuild/linux-x64/package.json) 和 [Windows x64](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/npm/@esbuild/win32-x64/package.json)。

[仓库根许可](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/LICENSE.md)、[主包许可](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/npm/esbuild/LICENSE.md)与主包 tarball 的许可原文一致。它们可用于评审精确的上游 MIT 文本来源。不能把主包的文件登记成平台包自带文件。也没有据此认定二进制可复现或签名已验证。

**三个平台还有附带文件。** `android-arm`、`android-x64`、`openharmony-arm64` 各有六个文件，其余 23 个包各有三个。[构建脚本](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/scripts/esbuild.js#L198-L201)从 Go 工具链读取两份运行脚本，再[写入平台包](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/scripts/esbuild.js#L267-L268)。按 [go.version](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/go.version) 固定到 Go 1.26.5，三组文件逐个与上游原文比对，六次摘要全部一致。

| 核对对象 | 原始文件 SHA-256 |
| --- | --- |
| esbuild MIT 正文 | `b40ec5baec7bb34fa5b1c09521fa3cd52d5fad7adafed74932a2010d3612a681` |
| [wasm_exec.js](https://github.com/golang/go/blob/c19862e5f8415b4f24b189d065ed739517c548ba/lib/wasm/wasm_exec.js) | `0c949f4996f9a89698e4b5c586de32249c3b69b7baadb64d220073cc04acba14` |
| [wasm_exec_node.js](https://github.com/golang/go/blob/c19862e5f8415b4f24b189d065ed739517c548ba/lib/wasm/wasm_exec_node.js) | `86b8ce546ecaa462544f3736adc4c19264eedd257c2ec427c9abc6debc1ee184` |
| [Go 许可](https://github.com/golang/go/blob/c19862e5f8415b4f24b189d065ed739517c548ba/LICENSE) | `911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad` |
| [x/sys 许可](https://github.com/golang/sys/blob/c0bba94af5f85fbad9f6dc2e04ed5b8fac9696cf/LICENSE) | `2d36597f7117c38b006835ae7f537487207d8ec407aa9d9980794b2030cbc067` |

若保留 esbuild，应将这三包的附带文件与 [Go 许可要求](https://go.dev/LICENSE)一起交付复核。[go.mod](https://github.com/evanw/esbuild/blob/609683d892977362a0f99026cb74b96263d728a9/go.mod)另列 `golang.org/x/sys`，已定位对应许可。模块声明本身不能证明每个平台二进制实际链接了哪些文件。未核完分发范围前，不能仅凭一份 MIT 文本覆盖全部平台。现行[证据格式](main-site-coding-spec.md#code-015-供应链证据与发布封装)中，固定上游正文和额外附带文件的处理不同。不能改用历史 SWC 包的专用规则。没有修改许可结论或生成 NOTICE。

**替换方案的成本。** [当前锁](../../package-lock.json)已有 webpack 5.108.4，原锁与增量图的完整性值相同。按安装位置向下遍历，含自身共 70 处，未到达上述四个包。正式清单仍未直接声明 webpack。[隔离方案](authoring-stage-one.md#构建实验的范围)需要维护一个 TypeScript 加载器，分别执行转译和类型检查。服务启动时通过 [webpack 的 Node 接口](https://webpack.js.org/api/node/)在内存中生成脚本，主站审计结果不受影响。

### abstract-logging 2.0.1

[Fastify 5.12.10](https://github.com/fastify/fastify/blob/b6effe0d948fc048c6e24fb98e9c3be5655e73e8/lib/logger-factory.js#L87-L89) 在没有自定义 logger、日志关闭时加载它。替换前的工作台入口正好使用这个配置。打开日志既不会移除锁中的包，又会改变数据处理边界。

核对 [2.0.1 的固定提交](https://github.com/jsumners/abstract-logging/tree/80dfaef91ee87008f4ed2b6e78921d383bccd406)，完整树只有 `package.json`、`Readme.md`、`index.js`、`test.js`。四份文件和发布包逐个比对相同。[清单](https://github.com/jsumners/abstract-logging/blob/80dfaef91ee87008f4ed2b6e78921d383bccd406/package.json)声明 MIT，[README](https://github.com/jsumners/abstract-logging/blob/80dfaef91ee87008f4ed2b6e78921d383bccd406/Readme.md)只有站外链接。README 的 SHA-256 为 `e1a86711fb5055c0e66901276b7d2c843554bf5f1dab218c069c8b9d17148e81`。

该包于 2020-10-17 发布。许可站点在[发布前的版本说明](https://github.com/remy/mit-license/blob/606de148f96ec6033fe529c052eb49378fa6d311/README.md)里已说明默认显示当前年份。此次通过 HTTPS 读取时显示 2026 年。不能把今天的网页或自行填年份的模板当成发布时随包提供的原文。

- 保留 Fastify 时，优先取得能指向该版本的固定版权与许可原文，或者等父包从依赖声明中移除它。后续补发的文本须能证明适用于 2.0.1。
- [原生入口](../../authoring/http.mjs)继续复用[请求处理](../../authoring/api.mjs)、会话和存储。[回环测试](../../authoring/test/http.test.mjs)覆盖请求体上限、中途断开、超时、来源、缓存头与并发上限。[服务测试](../../authoring/test/service.test.mjs)覆盖 HTTPS、工作线程失败和停服。
- 若要求精确例外，需另行确认名称、版本、来源、完整性、证据缺口、风险承担及撤销条件。现有 D-082 和 D-185 均不包含该身份。没有新增例外或修改历史记录。

## 复核与停止条件

### 替换前的基线和对照

- 正式锁 SHA-256 为 `058bdf1e975d3398f65194ed7e01de1fb1960ddb22c7cddd285cfe728f0aa21d`。增量图 SHA-256 为 `4bbf6ccb790947fa33b20970d925fd54f58f382a2c41d0b41f96dd09df473fbd`。本轮只读使用这两份已有锁。
- 增量图从七个写作依赖能走到 99 个位置，10 个与主站共用。新增位置按来源分别是 CodeMirror 22、Fastify 40、esbuild 27。固定其余边，从根的遍历去掉七项后，剩下的 1344 个位置与原锁相同。定向更新的 9 处版本差异仍在。这里的路径数量不等于包身份数量，也不保证替换后 npm 仍按同样的结构解析。
- 对照用的全图重解副本只用于检查已出现过的组合。上述 27 个缺正文身份与增量图的 URL 和完整性相同。没有新装依赖、执行其安装脚本或在新版本上运行站点。

### 如何复查

在受控副本用 `node scripts/quality/run-isolated-npm.mjs audit` 核对全图。用 `node scripts/quality/check-supply-chain.mjs` 查看身份闭包。增量图仍因准入记录与锁不一一对应返回 `SUPPLY_CHAIN_ADMISSION_CLOSURE`。本轮重新执行 `node scripts/quality/review-supply-chain-candidates.mjs`，再次得到 `SUPPLY_CHAIN_TARBALL_LICENSE`。执行前后的增量锁摘要相同。未产生通过回执。

为复核平台名单，按锁中安装位置升序排列，逐行以制表符连接包名、版本、`resolved`、`integrity`，每行含末尾 LF，计算 UTF-8 字节的 SHA-256。26 个 `@esbuild/` 平台身份的集合摘要为 `8a1c39b93c1679fdc4086c158b6435d4609410fe6d92c5bf04f604b9763ad86c`。只取 `abstract-logging` 的结果为 `78c5fb7e2a4ae644135490a99cb5f0431c2de07c6d75e5a59a64b8d6c32d4751`。摘要只用于识别此次样本，正式证据仍须逐个绑定锁定身份。

原锁对照通过静态检查，覆盖 1224 个身份。另在 Node 24.18.0 运行 `tests/build/` 下供应链策略、审计及报告、候选审查、D-185、tarball、最终准入与 NOTICE 八个测试文件，143 项通过。这里只验证检查机制，不能放行增量图。

### 下一次候选的验收顺序

1. 只解析明确获批的清单和版本。实际安装位置、新身份、来源、完整性或脚本标记超出范围就停止。不得对各条父链做无差别覆盖。
2. 逐包检查原件、许可、附带文件及生命周期脚本。正式的[补充证据检查](../../scripts/quality/lib/supply-chain/license-evidence.mjs)必须能拒绝错版本、错来源、正文漂移及缺项。旧许可批准不继承。任何需要新增的证据类型或例外先评审。
3. 审计包含开发依赖和全部平台，沿用 moderate 及以上阻断、禁止 `audit fix`。完整候选报告、准入记录、NOTICE、SBOM、审计和回执须按[现行流程](main-site-coding-spec.md#code-010-依赖安全与数据)绑定同一图。最终准入另行确认。
4. 准入后才可按既有流程冻结安装，核验两个 Node 端点。验收覆盖 MDX 内嵌 HTML 与位置映射、Cheerio 片段解析、SVG 选择器、CSS 压缩、Webpack 错误输出、静态 HTML 和制品差异。作者端另验编辑、冲突、配图与恢复，确认公开制品不含私稿或工作台。主站原锁上的质量检查不能代替上述验收。
