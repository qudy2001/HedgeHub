# 5 · 输出

[English](../../../topology/05-outputs/README.md) · **中文** · [返回首页](../../README.md) · 上一部分：[计算逻辑](../04-logic/README.md) · 下一部分：[量化引擎](../06-quant-engine/README.md)

拓扑最右边的一列：给人用的页面，和给其他程序用的接口。

拓扑在这一部分展示的内容都已完成。产品界面目前只有英文。

<img src="../../../images/zh/topology/section-outputs.png" alt="拓扑卡片：Main、Flex、Legacy、模拟交易、管理后台和对外接口" width="100%">

| 输出 | 地址 | 说明 |
|---|---|---|
| [Main](#main) | `/builder` | 对冲评分工作区，也是首页 |
| [Flex](#flex) | `/flex` | 同样的数据，以股票栏为主的布局 |
| [Legacy](#legacy) | `/legacy` | 宏观热力图、早期扫描器、入场研究 |
| [模拟交易](#模拟交易) | 在 Legacy 内，以及 Main 的 Portfolio | 候选转模拟订单 |
| [管理后台](#管理后台) | `/admin/*` | 分析任务、催化剂、用户 |
| [对外接口](#对外接口) | | MCP 工具、策略查询 API、CSV 导出 |

通过右上角的控件在 Main、Flex 和 Legacy 之间切换。三套界面来自同一次构建。

## Main

盈亏热力图、排名结果表、券商风格的期权链。未平仓量和成交量分布图，带异常成交量标记。追踪页（含置顶的 AI 话题）、回测、AI 研究报告。[社交媒体与新闻](../07-topic-radar/README.md)页面展示社交媒体和新闻话题随时间的演变。[Seeking Alpha](../08-seeking-alpha/README.md) 页面包含 AI 对提醒邮件写的简报、图表、收件箱和评级，并在每只股票的页面上增加评级条和面板。Polymarket 页面列出与一只股票有关的全部未结算 Polymarket 投注，每只股票页面上的 Polymarket odds 面板显示股价类投注给出的概率，见[与一只股票有关的投注](../01-data-sources/README.md#与一只股票有关的投注)。

侧栏里的其他页面：

- **Market scan**（`/builder/market-scan`）：盘中每小时扫描全美股市场，标出异常的成交量和价格表现。实时扫描需要老虎行情。
- **Probabilities**（`/builder/probabilities`）：Polymarket、期权价格和 HedgeHub 模型对每个股价问题给出的概率，每个交易日记录两次，事后与真实答案对照。不是信号。
- **Economy**（`/builder/economy`）：宏观热力图，只有实时数据。
- **Portfolio**（`/builder/portfolio`）：模拟持仓和组合风险。
- **Snapshots**（`/builder/snapshots`）：手动保存的页面。保存的扫描也可以回放，可回放整个工作区或单个面板。

<img src="../../../images/product/main-market-scan.png" alt="Market scan 页面，演示模式下的示例数据" width="100%">

<img src="../../../images/product/main-workspace.png" alt="Main 工作区" width="100%">

回测在历史股价上重复执行每日规则，期权价格由模型明确给出，并报告每只股票的期末权益、最大回撤、胜率和夏普比率：

<img src="../../../images/product/main-backtests.png" alt="回测结果" width="100%">

Main 支持手机和 iPad，可添加到主屏幕：

<img src="../../../images/product/mobile-main.png" alt="手机上的 Main" width="300">

## Flex

监控股票侧栏，卡片可点选；AI 估值面板和公司动态摘要。分为 Overview、Stock & options、Distributions、Events 四个标签页。

<img src="../../../images/product/flex-stock-options.png" alt="Flex 的 Stock & options 标签页：AI 估值、技术面和期权分析" width="100%">

<img src="../../../images/product/flex-distributions.png" alt="Flex 的 Distributions 标签页" width="100%">

## Legacy

- 宏观热力图，含实时 M2。
- 扫描器：Covered Income、Delta Hedge、Vol Crush、TradingView Finder。
- 入场研究，共六个视图，可保存快照。见 [entry-research.md](../../../entry-research.md)（英文）。

Legacy 没有演示模式，需要登录并接入实时数据。下面的截图来自实时会话。

<img src="../../../images/product/legacy-macro-heatmap.png" alt="Legacy 宏观热力图：全球风险市场，股票、债券、商品、外汇和加密货币按规模排布" width="100%">

<img src="../../../images/product/legacy-money-supply.png" alt="Legacy 宏观热力图：货币供应与官方储备，含各地区 M2、M1 和央行资产负债表" width="100%">

<img src="../../../images/product/legacy-tradingview-finder.png" alt="Legacy TradingView Finder：扫描筛选项、当前市场状态和排序后的期权策略" width="100%">

## 模拟交易

扫描器的候选可以转成模拟交易。持仓实时推送到浏览器。当前版本关闭了与 IBKR 和 TWS 的同步。

## 管理后台

- 分析任务（12 个定时模板，以及每日研究台、“社交媒体与新闻”、Seeking Alpha 简报和股票风险评估的提示词）、风险评估清单和每日研究台状态面板。
- 催化剂日历和用户管理。

每日研究台状态面板显示每个 AI 平台在自己分工里最近写了什么、什么时候写的：

<img src="../../../images/product/admin-daily-desk-status.png" alt="管理后台每日研究台状态：Gemini、Grok、Claude、ChatGPT 四条分工及各自的专题、权重和立场" width="100%">

定时模板会生成一段提示词，粘贴到各平台的定时任务里即可：

<img src="../../../images/product/admin-schedule-templates.png" alt="管理后台 AI 定时模板：模板列表、可填字段和待粘贴的提示词" width="100%">

## 对外接口

- **MCP 工具**：十个工具让 AI 平台读写话题、任务、分析快照、Seeking Alpha 简报和风险评估，见 [AI 研究](../02-ai-research/README.md#每日研究台四个-ai-平台)、[社交媒体与新闻](../07-topic-radar/README.md#2--提交)和 [Seeking Alpha](../08-seeking-alpha/README.md#3--简报)。
- **策略查询 API**，每个用户有自己的 API 密钥，接口定义见 [gpt-strategy-query-openapi.json](../../../gpt-strategy-query-openapi.json)。
- 结果表可**导出 CSV**。

## 希腊字母对应表

<img src="../../../images/zh/topology/section-greeks.png" alt="拓扑卡片：希腊字母对应表和公式" width="100%">

| 希腊字母 | 衡量的内容 | 在 HedgeHub 里 |
|---|---|---|
| Δ Delta | 股价变动 1 美元，期权价格变动多少 | 决定对冲的数量：一张 delta 为 −0.40 的合约大约抵消 40 股。Delta Hedge 选项和情景盈亏都从它算起 |
| Γ Gamma | delta 本身变化得有多快 | 情景盈亏的第二项，也是 Delta Hedge 扫描在跨式流动性之外关注的指标 |
| 𝒱 Vega | 隐含波动率变动时，期权价格变动多少 | IV 排名的用处就在这里：排名高时卖出 vega，IV 回落就能获利 |
| Θ Theta | 期权每天损失多少时间价值 | 是备兑收益和现金担保看跌的收入来源，也是保护性看跌的持有成本 |
| ρ Rho | 利率变动时，期权价格变动多少 | 只有数据源提供时才作为期权链的一列显示；情景计算不使用它 |

它们之间的关系就是用希腊字母改写的 Black-Scholes 方程：时间损耗是为 gamma 付出的代价。
