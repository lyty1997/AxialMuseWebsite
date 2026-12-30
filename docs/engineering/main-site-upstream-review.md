# 主站剩余四个依赖怎么处理

**已选 B · 2026-12-30 · 具体版本与迁移方案另审**　[决策记录](../architecture/open-decisions.md#2026-12-30-主站依赖上游路线评审) · [原始依赖链与许可取证](authoring-dependency-review.md) · [现行准入策略](../contracts/dependency-policy.json)

## 选择与依据

**现在保留主站 3.10.2 和原锁，优先跟进 Docusaurus 4 的稳定发布。** 上轮建议等两个 HTML 压缩器的消费者分别升级。现在有了更直接的路径。Docusaurus 4 已在上游移除两处引用，还移除了带入老版 DOM 工具的错误展示链和 Cheerio。剩下最值得跟进的是 SVG 处理和 Node 双端点。已有发布中，尚未找到符合本站全部约束的版本组合。

| 可选范围 | 能解决什么 | 代价与停止条件 |
| --- | --- | --- |
| A · 保留 3.x，跟进正式回移 | 若上游把有关改动回移到 3.x，可保留现有 Node 和预设适配方式 | 当前没有齐备的发布。只修压缩器或选择器之一就不能放行。不存在可承诺的完成日期 |
| B · 以稳定版 4.x 为下一轮候选，已选 | 优先保留 classic。若仍只剩 SVGR 路径，另评估按需组合官方插件，保留 docs、主题和现有内容模型 | 需要新运行时、同版框架组件、React 和构建适配。先满足[启动条件](#何时值得开下一轮隔离验证)，再提交精确版本。当前预发布版仅用于查证 |
| C · 单独推进 3.x 的 MDX 路径 | 提前检验解析器换代对文章原文、HTML 与位置映射的影响 | 需单独批准定向更新范围。Cheerio 仍带入 parse5 7，六处旧命中都可达。当前对照已证明能切换这一支，单独推进收益有限 |

A 与 B 的区别在于后续是否接受评估框架主版本迁移。C 只适合需要提前验证 MDX 时单列。三项都不包含风险豁免。保留现状期间，当前候选仍不能进入正式准入。

## 从实际锁追到消费者

在 [dev 基线](https://github.com/lyty1997/AxialMuseWebsite/commit/9c501d58ca3c031a3ae6ec7bfe85373ac70db014) 的主站原锁和[原生服务隔离锁](authoring-stage-one.md#原生-http-与-https-对照)中，只有根声明的 core 和 preset-classic 能走到这六处。二者各自都能到达全部六处。沿用已授权隔离锁运行 `audit`，前后 SHA-256 均为 `bcee28923a07f12442b9e71d764d4b66afe49016aebcd26c8cd69ce7cbb81c1c`。结果仍为 `SUPPLY_CHAIN_AUDIT_BLOCKED`。34 项含[上游依赖引起的传递影响](https://docs.npmjs.com/cli/v11/commands/npm-audit/#calculating-meta-vulnerabilities-and-remediations)，直接命中四个包名，共 18 条公告。

| 命中版本 | 当前消费者为什么不能直接升级 | 必须看到的变化 |
| --- | --- | --- |
| `html-minifier-terser` 7.2.0、6.1.0 | bundler 接受 7.x，html-webpack-plugin 接受 6.x。本次全图审计返回 `*`。[公告](https://github.com/advisories/GHSA-8hjf-fpv2-qp3w)同样覆盖 8.0.0 | 两个消费者都移除引用，或都接收完整审计认可的修复版。另一个包 `html-minifier` 的修复号不适用 |
| `parse5` 7.3.0 | MDX 经 hast-util-raw 引入。Cheerio 还直接引用它并经过 tree adapter 再引用一次 | 两支均移除旧版或落到 [8.1.1 起的修复范围](https://github.com/advisories/GHSA-wp8c-jm64-5g84)。原有两图已证明 MDX 单支可更新 |
| `css-what` 6.2.2 | SVGO、cheerio-select 和两代 css-select 都要求 6.x | 各条路径都允许 [8.1.0 起的修复版](https://github.com/advisories/GHSA-4x64-245j-54h4)，或不再引入 |
| `domutils` 3.2.2、2.8.0 | 除 HTML、SVG 和 CSS 处理，html-webpack-plugin 的错误展示也带入 2.x。旧版 cheerio-select 实际调用新版不再导出的 `isTag` | 逐条消除旧消费者或核对 [4.1.0 起的修复版](https://github.com/advisories/GHSA-42h4-gpjh-8xhf)及其适配器，不能全局覆盖 |

**反例。** 按锁中安装位置向上查找实际解析目标，遍历根依赖、开发依赖以及各包的普通、可选和 peer 依赖。只在遍历中排除指定节点，其余边保持不变。下表统计原先六处中仍可到达的位置。它不能预测新锁或新的审计总数。

| 假定不再经过的节点 | 仍可达 | 原因 |
| --- | ---: | --- |
| 仅 preset-classic，或仅 blog 插件，或仅 SVGO | 各 6 | 每次都有其他消费者保留原路径 |
| 仅 bundler | 5 | 只断开 7.2.0 压缩器。SVG 组件仍经过 SVGR |
| 仅 html-webpack-plugin | 4 | 断开 6.1.0 压缩器和 renderkid 下的 domutils 2.8.0 |
| html-webpack-plugin、SVGO、blog 插件、旧 hast-util-raw | 1 | bundler 仍直接引用 7.2.0 |
| 再排除 bundler | 0 | 五组旧入口全部断开。主站仍需由兼容实现承担构建职责 |

另做极限对照。只从根入口同时去掉 core 和 preset-classic，主站原锁可达位置从 1344 降到 414，隔离锁从 1366 降到 436。两者都不再到达六处命中，但四项已批准的 overrides 也全部失去消费者。[锁检查](../../scripts/quality/lib/supply-chain/lockfile.mjs)会拒绝这种状态。单独加回 3.10.2 的 docs 插件或经典主题，又会经 core 回到全部六处。重写静态生成器还要替换路由、侧栏、草稿投影和制品检查，成本高于跟进同框架的上游改动。

## 为什么优先跟进 4.x

### 发布清单与上游变更

读取 [core](https://registry.npmjs.org/@docusaurus%2fcore)、[bundler](https://registry.npmjs.org/@docusaurus%2fbundler) 和 [HTML 插件](https://registry.npmjs.org/html-webpack-plugin)的 npm 发行清单。26 个 3.x 稳定版的 core 都要求 html-webpack-plugin 5.x，已发布的 21 个 5.x 稳定版全部同时依赖旧压缩器和 pretty-error。降级也保留这两条路径。

4.x 对照固定为 `4.0.0-canary-7317-b6e584a`。检查了 159 份 core 预发布清单。仅 9 份的 Node 下限允许本站两个端点，全部仍带 html-webpack-plugin。其余 150 份要求至少 24.21 或更高版本。另按版本号对齐 bundler、blog 和 classic 预设，153 份有同版记录，其余 6 份均已因 Node 下限排除。未执行预发布代码。

| 已合并的上游改动 | 对本站的实际意义 |
| --- | --- |
| [core 移除 html-webpack-plugin](https://github.com/meta/docusaurus/pull/12502) 和 [bundler 移除旧 HTML 压缩器](https://github.com/meta/docusaurus/pull/12611) | [core 清单](https://registry.npmjs.org/@docusaurus%2fcore/4.0.0-canary-7317-b6e584a)与 [bundler 清单](https://registry.npmjs.org/@docusaurus%2fbundler/4.0.0-canary-7317-b6e584a)已不声明这两条旧依赖。经 html-webpack-plugin 到 pretty-error、renderkid 的路径也随之消失 |
| [blog 用 parse5 替换 Cheerio](https://github.com/meta/docusaurus/pull/13198)，[升级到 8.1.1](https://github.com/meta/docusaurus/pull/13363) | [blog 清单](https://registry.npmjs.org/@docusaurus%2fplugin-content-blog/4.0.0-canary-7317-b6e584a)已声明 `^8.1.1`。本站还须独立核对 MDX。上游的[另一项更新](https://github.com/meta/docusaurus/pull/13376)只改了它自己的锁，不会替本站更新 npm 锁 |
| [Lightning CSS 替换 cssnano](https://github.com/meta/docusaurus/pull/12604) | 旧 bundler 经 postcss-svgo 引入的路径可消失。另一路来自 SVG 组件插件 |

还要区分可选 peer 声明和实际安装。比如对照版 bundler 允许的 [minimizer-webpack-plugin 5.16.3](https://registry.npmjs.org/minimizer-webpack-plugin/5.16.3) 把 html-minifier-terser、cssnano 和 svgo 列为可选 peer。仅搜索包名会高估风险，只看直接依赖又可能漏掉其他消费者。新图必须重新核对完整安装位置、审计和许可。

### SVG 是保留 classic 的关键

[预设清单](https://registry.npmjs.org/@docusaurus%2fpreset-classic/4.0.0-canary-7317-b6e584a)仍直接声明 [plugin-svgr](https://registry.npmjs.org/@docusaurus%2fplugin-svgr/4.0.0-canary-7317-b6e584a)。设置 `svgr: false` 只会跳过[插件注册](https://github.com/meta/docusaurus/blob/b6e584a/packages/docusaurus-preset-classic/src/index.ts)，不会删除依赖。后续路径是 [@svgr/webpack 8.1.0](https://registry.npmjs.org/@svgr%2fwebpack/8.1.0) → [@svgr/plugin-svgo 8.1.0](https://registry.npmjs.org/@svgr%2fplugin-svgo/8.1.0) → SVGO `^3.0.2`。

即使 [SVGO #2357](https://github.com/svg/svgo/pull/2357) 合并并在 4.x 发布，[@svgr/plugin-svgo 的三个 8.x 版本](https://registry.npmjs.org/@svgr%2fplugin-svgo)都只允许 SVGO 3.x。还需 SVGO 把修复回移到 3.x，或 SVGR 发布能接收修复版的组合。[Docusaurus #13241](https://github.com/meta/docusaurus/pull/13241) 的提案仍保留 @svgr/plugin-svgo，也不能独立解决。

若 4.x 稳定版仍有这条路径，备选是**移除 classic 预设的依赖声明，保留经典主题**。按[官方插件组合方式](https://docusaurus.io/docs/using-plugins)，由现有本地预设只装配同版 docs、pages、theme-classic、CSS 层和生产 sitemap。继续关闭 blog、统计和搜索。保留唯一 docs 实例及[内容适配器](../../src/build/content/docs-adapter.ts)。需重审[预设工厂](../../src/build/content/docusaurus-preset-factory.ts)对 classic 返回结构、模块入口和 options 身份的精确检查，不能直接删除断言。若其他组件仍声明 SVGR，该方案立即停止。

本站 `src` 尚未发现把 SVG 文件导入为 React 组件的用法，但[脚手架文章](../../site-content/writing/ai-coding-scaffold-engineering-loop/index.md)有四张 SVG，[项目页](../../site-content/projects/vibecoding-project-scaffold/index.md)也有一张。[SVGR](https://docusaurus.io/docs/api/plugins/%40docusaurus/plugin-svgr)负责组件转换。移除后须分别核验 Markdown 图片、主题图标、资源散列、预览和生产页面，不能根据源码扫描认定可删。

**可以复用到哪一步。** 对照提交的 [utils](https://github.com/meta/docusaurus/blob/b6e584a/packages/docusaurus-utils/src/index.ts) 仍导出 `DEFAULT_PARSE_FRONT_MATTER` 和 `loadFreshModule`。[官方 docs 插件](https://github.com/meta/docusaurus/blob/b6e584a/packages/docusaurus-plugin-content-docs/src/index.ts)保留 `pluginContentDocs`、`loadContent`、`contentLoaded` 等入口。本站适配器还逐字段校验版本、页面和路由，函数同名不足以证明兼容。优先以现有文章对照卷首、URL、侧栏、草稿可见性，再检查静态文件和部署封装。

## 何时值得开下一轮隔离验证

| 需要单独评审的变化 | 已核对的约束与建议 |
| --- | --- |
| Node 与 npm 双端点 | 现行主端点 `24.18.0 / 11.16.0`，最低端点 `24.16.0 / 11.13.0`。上游已[要求 Node ≥26.15.1](https://github.com/meta/docusaurus/pull/13330)。[官方发行索引](https://nodejs.org/dist/index.json)中 26.x 仅 `26.15.1 / 11.21.3` 满足。先等同主版本有第二个满足条件的正式版本，再核对发行摘要、两个 npm、CI 与恢复用例 |
| 框架与前端 | 对照版要求 React 和 React DOM `^19.3.1`，当前解析均为 `19.2.7`。webpack `^5.111.0` 不含作者端 `5.108.4`。不得静默换版或认定两者必然复用。TypeScript `6.0.3` 满足该版 tsconfig 的 `>=6.0` 要求。稳定发布后重新核对同版组件及完整传递图 |
| 主站配置与适配 | 上游已[移除 @docusaurus/faster](https://github.com/meta/docusaurus/pull/12614)，[拒绝 future.faster](https://github.com/meta/docusaurus/pull/12626)。本站[现有配置](../../docusaurus.config.ts)仍启用该字段和 `future.v4`。两个字段都须重新核对。主站升级不等于取消作者端 webpack。还要核验[卷首解析入口](../../scripts/content/frontmatter.mjs)、单一 docs 适配、主题、静态产物和发布封装 |
| 仅选 C 时 | 核对 `hast-util-raw@9.2.2`、`parse5@8.1.1`、`entities@9.0.0`，三者均不在当前[定向更新名单](../../scripts/quality/lib/supply-chain/contracts.mjs)。上轮全图对照只能证明这一支存在兼容组合，不能保证只变三个身份 |

[运行时识别](../../scripts/quality/lib/supply-chain/config.mjs)要求两个版本同主版本，按版本先匹配主端点。同版同时填两个角色不能得到独立的最低端点证据，另取 Node 27 也不满足当前约束。[双端点 CI](../../scripts/quality/lib/supply-chain/dual-endpoint-ci.mjs)还固定版本和分发包摘要。升级运行时必须另审这些绑定，保留双端点的实际验证强度。

**不申请例外。** 根清单只接受受控 registry semver 和当前四项精确覆盖。给旧包改名、切换来源、安装后打补丁、仅关闭功能、过滤开发依赖或跳过安装脚本，都无法同时证明旧身份退出全图并通过原有门禁。若新图使某项已批覆盖失去消费者，应另列删除该绑定的评审，仍要求剩余覆盖逐项被消费。不可添加无实际用途的依赖凑数。

**后续顺序。** 先核对正式发布及两个运行端点，提交精确清单和允许变化的边界。获准后才在隔离副本解析锁，对比原图和作者端候选，复核六处旧位置、其他新增身份、覆盖、来源、完整性和脚本。随后走[完整预审与全图审计](authoring-dependency-review.md#下一次候选的验收顺序)。任何新增例外、超范围换版或 moderate 及以上命中均停止。最终准入另审，通过后再双端点冻结安装与构建验收。旧的 1246 身份预审回执不能沿用到新图。
