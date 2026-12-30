<div align="center">

# HedgeHub

**期权与对冲工作台：实时期权链、对冲方案评分、AI 研究和预测市场概率，全部跑在一套自托管的服务上。**

[English](../../README.md) · **中文**

![Node](https://img.shields.io/badge/Node-Express-3c873a)
![React](https://img.shields.io/badge/React-18-61dafb)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20%2B%20TimescaleDB-336791)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ed)
![MCP](https://img.shields.io/badge/MCP-server-a78bfa)

<img src="../images/product/main-workspace.png" alt="HedgeHub Main 工作区：AI 追踪、AI 估值、关键价位和 Seeking Alpha 评级" width="100%">

<sub>演示模式下的 Main 工作区。产品截图大多用内置的示例数据，只有盈亏热力图、未平仓量、成交量和资金流面板，以及 Legacy 和管理后台页面用的是实时数据。产品界面目前只有英文，所以产品截图是英文的；拓扑截图有中英文两套。</sub>

</div>

## 主要功能

- **用真实报价给对冲方案评分。** 从实时期权链生成 7 种策略（领口、保护性看跌、备兑看涨等），买入按卖价、卖出按买价，再打出 0 到 100 分。基础分看保护、成本、上行和流动性四项，研究与资金流信号、你自己写的催化剂、支撑位和已知日期的事件再据此加减分。
- **说明坏结果有多坏。** 每一行除最大亏损外，还列出较差情形（20 次中 1 次）和极端情形（100 次中 1 次），由股票自身的历史走势和当前波动率得出。
- **扫描整个美股市场。** 盘中每小时检查约 2,350 只股票和 ETF，找出异常的成交量和价格表现。
- **显示期权市场的持仓位置。** 按行权价和到期日展示未平仓量、成交量、异常成交量标记，以及按订单大小划分的资金流。
- **运行一个 AI 研究台。** 四个 AI 平台各负责一条研究线，通过 MCP 服务把市场话题写回系统。TradingAgents 的 12 个角色协作给出评级、目标价和依据。
- **持续跟踪话题的演变。** “社交媒体与新闻”页面在每次运行时为每个社交媒体和新闻话题保存一份结构化的 AI 分析快照，并画出热度、情绪、话题与标的之间的关联，以及每个话题的版本历史。
- **阅读你的订阅研究。** Seeking Alpha 订阅的提醒邮件一到就推送进系统。AI 每天两次把它们写成一份简报，页面另有图表、可搜索的收件箱，以及每只股票的三项 Seeking Alpha 评级。
- **把期权价格和事件概率放在一起比较。** Polymarket 的市场会匹配到股票的价格门槛，用于门槛对冲和概率错配检查。每只股票的页面会显示 Polymarket 按日期给出的股价概率，另有 Polymarket 页面列出与这只股票有关的全部未结算投注。
- **留下可以检验的记录。** 每个交易日两次，记下 Polymarket、期权价格和自有模型对每个股价问题给出的概率，事后补上真实答案。评过分的方案到期后也同样与实际结果对照。
- **允许人工核对和修改。** AI 写的内容都可以由人核对、修改，核对修改之后才会进入其他 AI 流程，作为分析的依据。

不需要账号和数据源也能试用：启动应用后打开 `/builder?demo=1`。

## 系统拓扑

整个系统画在一张图上。数据从左往右流动：数据源、AI 研究与运行环境、计算逻辑、输出。量化引擎一栏在最下方。

<a href="../images/zh/topology/overview-full.png"><img src="../images/zh/topology/overview.png" alt="HedgeHub 系统拓扑：数据源、AI 研究、运行环境与存储、计算逻辑、输出" width="100%"></a>

<sub>点击图片查看包含量化引擎一栏的完整拓扑。可缩放的交互版本是 [docs/hedgehub-system-map.zh.html](../hedgehub-system-map.zh.html)（下载后用浏览器打开）。</sub>

下面把拓扑的每个部分单独展示，并按页面宽度重新排版；每个部分另有单独的页面，包含讲解和产品截图。每张图右上角的小地图标出这一部分在完整拓扑中的位置。点击图片可查看原图。

| # | 部分 | 内容 | 状态 |
|---|---|---|---|
| 1 | [数据源](topology/01-data-sources/README.md) | 老虎证券、Yahoo、Stooq、CoinGecko、Polymarket、TradingView、全球 M2、社交数据、人工输入 | 已完成。世界其他地区的 M2 是部分合计：[后续安排](topology/01-data-sources/ROADMAP.md) |
| 2 | [AI 研究](topology/02-ai-research/README.md) | 四个 AI 平台的每日研究台、股票风险评估、MCP 服务、TradingAgents 12 角色流程 | 已完成 |
| 3 | [运行环境与存储](topology/03-runtime-storage/README.md) | Docker Compose 服务、后台任务、PostgreSQL + TimescaleDB、SQLite 文件 | 已完成 |
| 4 | [计算逻辑](topology/04-logic/README.md) | Builder 评分与亏损数字、备兑收益评分、扫描器智能层、IV 排名、对冲策略清单、分布图、定价 | 已完成。两种对冲策略尚在计划中：[后续安排](topology/04-logic/ROADMAP.md) |
| 5 | [输出](topology/05-outputs/README.md) | Main（含 Market scan、Polymarket 和 Probabilities 页面）、Flex、Legacy 三套界面，模拟交易，管理后台，MCP 与 API，希腊字母对应表 | 已完成 |
| 6 | [量化引擎](topology/06-quant-engine/README.md) | 波动率与夏普比率、beta、协方差、偏度与峰度、熵、概率校准、文本相似度、回测实践 | 波动率与夏普比率、市场 beta 与特异收益、协方差与组合方差、偏度与峰度已完成，熵与基尼系数、文本相似度部分完成，其余尚在计划中：[后续安排](topology/06-quant-engine/ROADMAP.md) |
| 7 | [社交媒体与新闻](topology/07-topic-radar/README.md) | 通过 MCP 服务提交的深度分析快照，以及展示它们的页面：主题热度流图、情绪排行、变动排行、情绪与动量分布图、标的 × 话题关联、最强关联、聚焦网络、生命周期时间线 | 已完成。仍在考虑的补充功能见[后续安排](topology/07-topic-radar/ROADMAP.md) |
| 8 | [Seeking Alpha](topology/08-seeking-alpha/README.md) | 由 Cloudflare 邮件 Worker 推送进来的提醒邮件、每天两次的 AI 简报，以及页面：简报、图表、收件箱和导入的评级 | 已完成。新闻简报类邮件暂未逐条读取，见[后续安排](topology/08-seeking-alpha/ROADMAP.md) |

### 数据源

六组外部数据：行情、预测市场、策略与日历、宏观、社交数据和人工输入。 [详细讲解 →](topology/01-data-sources/README.md)

<img src="../images/zh/topology/section-data-sources.png" alt="数据源" width="100%">

### AI 研究 · 每日研究台

四个 AI 平台各负责一条研究线，通过 MCP 服务把市场话题写回系统。 [详细讲解 →](topology/02-ai-research/README.md)

<img src="../images/zh/topology/section-ai-daily-desk.png" alt="AI 研究 · 每日研究台" width="100%">

### 社交媒体与新闻

独立的深度分析线。AI 每次运行为每个话题提交一份结构化快照，页面用八个视图展示整个序列。 [详细讲解 →](topology/07-topic-radar/README.md)

<img src="../images/zh/topology/section-topic-radar.png" alt="社交媒体与新闻" width="100%">

### Seeking Alpha

订阅研究专线。提醒邮件一到就推送进来，AI 每天两次提交简报，评级从组合导出文件导入。全程不抓取 Seeking Alpha 网站。 [详细讲解 →](topology/08-seeking-alpha/README.md)

<img src="../images/zh/topology/section-seeking-alpha.png" alt="Seeking Alpha" width="100%">

### AI 研究 · TradingAgents

12 个角色、5 个阶段，从证据收集到最终评级。 [详细讲解 →](topology/02-ai-research/README.md#tradingagents)

<img src="../images/zh/topology/section-tradingagents.png" alt="AI 研究 · TradingAgents" width="100%">

### 运行环境与存储

Docker Compose 服务和后台任务，以及它们读写的数据库和文件。 [详细讲解 →](topology/03-runtime-storage/README.md)

<img src="../images/zh/topology/section-runtime-storage.png" alt="运行环境与存储" width="100%">

### 计算逻辑

把原始数据变成排好序的对冲候选：评分、波动率、对冲策略、分布图和定价。 [详细讲解 →](topology/04-logic/README.md)

<img src="../images/zh/topology/section-logic.png" alt="计算逻辑" width="100%">

### 输出

三套界面、模拟交易、管理后台，以及 MCP 与 API 接口。 [详细讲解 →](topology/05-outputs/README.md)

<img src="../images/zh/topology/section-outputs.png" alt="输出" width="100%">

### 希腊字母

每个希腊字母衡量的内容，以及它在 HedgeHub 里的用处。 [详细讲解 →](topology/05-outputs/README.md#希腊字母对应表)

<img src="../images/zh/topology/section-greeks.png" alt="希腊字母" width="100%">

### 量化引擎

八项风险指标。波动率与夏普比率、市场 beta 与特异收益、协方差与组合方差、偏度与峰度已完成，熵与基尼系数、文本相似度部分完成；其余尚在计划中，示例面板里是示意数字。 [详细讲解 →](topology/06-quant-engine/README.md)

<img src="../images/zh/topology/section-quant-engine.png" alt="量化引擎" width="100%">

## 产品一览

### 盈亏热力图与对冲选项

选中一个候选方案，查看它在不同股价和日期下的模型盈亏，旁边是产生这些方案的对冲选项。图中是 SPY 的一个 Polymarket Hedge：预测市场仓位加一条期权腿，下方是扫描结果。

<img src="../images/product/main-payoff-hedges.png" alt="Polymarket 加期权的盈亏热力图、对冲选项面板和期权扫描结果" width="100%">

**每个格子里的百分比**，是股价从今天起到这一列的日期为止、中途碰到这一行价格的概率。

- 今天股价所在的那一行永远是 100%，因为价格已经在那儿了。
- 离今天的股价越远，数字越小。
- 同一行从左往右，数字只会变大：时间越长，股价越有机会走到那个位置。

举例：12 月 23 日那一列里写着 `US$1,427 35%` 的格子，意思是如果 12 月 23 日股价在 US$690.35，模型算出的盈利是 US$1,427；而到那天为止股价碰到 US$690.35 的概率约为 35%。这些百分比是用隐含波动率模拟股价走势算出来的，属于估算。

### 未平仓量、成交量和资金流

<img src="../images/product/main-distributions.png" alt="按行权价区间展示的未平仓量和成交量分布，带异常成交量标记、股票成交量图层和资金净流入分条" width="100%">

**左图：未平仓量分布。** 每根柱子是一个行权价区间。

| 颜色 | 含义 |
|---|---|
| 🟩 绿色，零线上方 | 看涨期权（Call）的未平仓量 |
| 🟥 红色，零线下方 | 看跌期权（Put）的未平仓量 |
| 🟪 紫色圆点和紫色段 | 异常成交量：这个位置的成交远超平常，通常是机构或大户（鲸鱼）在动 |

**右图：成交量分布。** 同样的行权价区间，显示当日成交量。

| 颜色 | 含义 |
|---|---|
| 🟩 绿色，零线上方 | 看涨期权成交量 |
| 🟥 红色，零线下方 | 看跌期权成交量 |
| 🟪 紫色圆点和紫色段 | 异常成交量，含义同左图 |
| 淡紫色柱（对应右侧刻度） | 股票成交量：股价在这个价位附近时成交了多少股 |
| 🟦 蓝色，下方两条分条 | 资金净流入 |
| 🟧 橙色，下方两条分条 | 资金净流出 |

上面一条是全部订单的资金净流向，下面一条只看大单（买入减卖出）。

### AI 催化剂追踪

AI 研究台写入的市场话题，以及按看多、中性、看空归类的追踪项。追踪项可以人工核对和修改，核对之后才会给评分加分或减分。

<img src="../images/product/main-ai-tracker.png" alt="AI 催化剂追踪页面：市场话题和追踪项" width="100%">

### 社交媒体与新闻

展示每个社交媒体和新闻话题的关注度和情绪偏向、话题之间以及话题与标的之间的关联，还有各自经历的变化。读数是 AI 的评估。点名某只股票的新快照会计入该股票评分的信号部分。截图使用内置的示例数据。 [各视图的计算方法 →](topology/07-topic-radar/README.md#页面)

<img src="../images/product/main-topic-radar.png" alt="社交媒体与新闻页面与主题热度流图，演示模式下的示例数据" width="100%">

### Seeking Alpha

AI 在开盘前和收盘后各写一份简报，归纳你的 Seeking Alpha 提醒邮件：这批邮件的整体情绪、共同的主题、对你的股票说了什么，以及容易错过的标题。另外三个标签分别是由 AI 标签统计出的图表、全部邮件，以及 Quant、SA Analysts、Wall Street 三项评级。简报只是对邮件文字的归纳。评级、评级变动，以及点名某只股票的简报，会计入该股票评分的信号部分。截图使用内置的示例数据。 [各标签的内容 →](topology/08-seeking-alpha/README.md#页面)

<img src="../images/product/main-seeking-alpha.png" alt="Seeking Alpha 页面的 Brief 标签，演示模式下的示例数据" width="100%">

### Polymarket

展示 Polymarket 的投注对股价的看法：股票在某个日期收盘高于各个价位的概率，从这条曲线读出的收盘价中位数和 10%–90% 区间，以及在此之前触及各个价位的概率。旁边另画一条用单一隐含波动率从期权价格算出的参考线。每只股票的页面上有同样的面板；Polymarket 页面还列出与这只股票有关的全部未结算投注，分为股价、财报和公司三类。概率是市场上的成交价格，不是预测，也不参与持仓评分。截图使用内置的示例数据。 [读取哪些投注、怎么读 →](topology/01-data-sources/README.md#预测市场)

<img src="../images/product/main-polymarket.png" alt="Polymarket 页面：股价概率和与股票有关的未结算投注，演示模式下的示例数据" width="100%">

### Market scan（全市场扫描）

美股盘中每小时读取一次达到规模门槛的全部股票，标出异常交易：放量但价格不动、放量突破、缩量窄幅、缩量回调等。这些形态只说明交易异常，不说明价格接下来的方向。点一下就能把股票加入监控列表。实时扫描需要老虎证券账户。截图使用内置的示例数据。

<img src="../images/product/main-market-scan.png" alt="Market scan 页面：按活跃度评分列出股票及其成交量和价格形态，演示模式下的示例数据" width="100%">

### Probabilities（概率记录）

对 Polymarket 上与关注股票有关的每个股价问题，并排列出三个答案：Polymarket 的、期权价格隐含的，以及 HedgeHub 自有模型的。每个交易日在结果揭晓之前记录两次，事后补上真实答案。这里的内容不是信号，而是用来判断三者之中谁更可信的记录。截图使用内置的示例数据。

<img src="../images/product/main-probabilities.png" alt="Probabilities 页面：对比一只股票的 Polymarket、期权和模型概率，演示模式下的示例数据" width="100%">

### Flex 界面

同样的数据，布局更紧凑：左侧是股票栏，扫描页会解释每个候选方案为什么排在这个位置。

<img src="../images/product/flex-scanner.png" alt="Flex 扫描页：期权扫描结果和评分拆解" width="100%">

### 回测

<img src="../images/product/main-backtests.png" alt="每只股票的回测结果：权益曲线、回撤、胜率和夏普比率" width="100%">

### 手机和平板

Main 界面支持手机和 iPad，可以添加到主屏幕。

<img src="../images/product/mobile-main.png" alt="手机上的 Main 工作区" width="300">

## 前提条件与参考价格

**只想试用的话，装好 Docker 或 Node.js 22 就够了。** 演示模式用的是内置的示例数据；不接任何账号时，报价会走 Yahoo、Stooq、CoinGecko 和 Polymarket，这些都是免费的。

下面各项都是可选的。每一项对应系统的一部分功能，可以一项一项地加。

| 订阅或账号 | 开启的功能 | 参考价格 |
|---|---|---|
| 老虎证券账户，开通 OpenAPI 并购买 API 行情权限 | 实时期权链、IV 历史、K 线和资金流 | 开户和 API 免费。API 行情要单独购买，和 App 里的行情权限不通用：美股期权 Level 1 约 1.99 美元/月；美股股票行情 Nasdaq Basic 为 35 美元/30 天（90 天 105 美元，365 天 385 美元）。见[老虎的行情费用说明](https://docs.itigerup.com/docs/fee) |
| ChatGPT Plus | 每日研究台：美股大势研判 | 约 20 美元/月 |
| SuperGrok | 每日研究台：社交情绪，以及“社交媒体与新闻”页面的深度分析 | 约 30 美元/月 |
| Seeking Alpha 订阅 | Seeking Alpha 页面：简报、图表、收件箱和评级 | 以 seekingalpha.com 公布的价格为准 |
| Claude Pro | 每日研究台：深度研究 | 约 20 美元/月，按年付约 17 美元/月 |
| Google AI Pro（Gemini） | 每日研究台：新闻与日历 | 约 19.99 美元/月 |
| 一个大模型的 API 密钥 | TradingAgents 股票研究 | 按用量计费，取决于所选模型。用 Ollama 跑本地模型则免费 |
| Cloudflare 账号和一个域名 | 让 AI 平台访问 MCP 服务的隧道，以及接收 Seeking Alpha 提醒的邮件 Worker | 隧道免费。域名大约 10 美元/年 |
| X API | 社交数据，默认关闭 | 按用量计费，没有月费：每读取一条帖子 0.005 美元。HedgeHub 每次查询最多读 100 条，约 0.5 美元；一天查 10 次，一个月大约 150 美元。见 [X API 价格](https://docs.x.com/x-api/getting-started/pricing) |

- 四个 AI 订阅互相独立，各自负责每日研究台的一条研究线，可以先开一个。四个都开大约 90 美元/月。
- 哪一档订阅可以跑定时任务、可以接入自定义 MCP 服务，由各 AI 平台自己规定，而且经常调整。请以各平台的订阅说明为准，并且先手动运行一次提示词，再设为定时任务。
- 价格是 2026 年 12 月查到的美国标价，不含税，仅供参考，各地区价格不同。

## 快速开始

```bash
npm install
npm run dev
```

- 前端：`http://localhost:5173`
- 后端：`http://localhost:8787`
- 示例数据，无需登录：`http://localhost:5173/builder?demo=1`

Docker：

```bash
cp .env.compose.example .env
docker compose pull
docker compose up -d
```

老虎行情桥接、TradingAgents 和 MCP 服务都是可选的 Compose profile。不启用时，报价会回落到 Yahoo 和 Polymarket，AI 面板会显示"未配置"。完整步骤、数据库模式、镜像发布和 Nginx 示例见[部署指南](deployment.md)。

回归测试：`npm test`。

## 三套界面

通过右上角的 **Main | Flex | Legacy** 切换。三套界面来自同一次构建，由同一个进程提供。

| 界面 | 地址 | 主要用途 |
|---|---|---|
| Main | `/builder`（也是 `/`） | 对冲评分、盈亏热力图、分布图、全市场扫描、概率记录、AI 追踪、回测、模拟持仓 |
| Flex | `/flex` | 同样的数据，以股票栏为主的紧凑布局 |
| Legacy | `/legacy` | 宏观热力图、早期扫描器、入场研究、模拟交易 |

管理页面在 `/admin/*`。

**Legacy：宏观热力图**

<img src="../images/product/legacy-macro-heatmap.png" alt="Legacy 全球风险市场宏观热力图" width="100%">

**管理后台：每日研究台状态**

<img src="../images/product/admin-daily-desk-status.png" alt="管理后台每日研究台状态，四个 AI 平台的分工" width="100%">

## 文档

除部署指南外，这些技术文档目前只有英文。

| 主题 | 文档 |
|---|---|
| 部署、数据库模式、镜像发布 | [部署指南（中文）](deployment.md) |
| Strategy Studio 配置与数据说明 | [strategy-studio.md](../strategy-studio.md) |
| 数据库结构与迁移 | [database.md](../database.md) |
| 扫描器架构 | [scanner-architecture.md](../scanner-architecture.md) |
| 评分体系（Legacy） | [scoring-system.md](../scoring-system.md) |
| Builder 评分与亏损估算 | [builder-score.md](builder-score.md) |
| 波动率环境 | [volatility-regime.md](../volatility-regime.md) |
| 入场研究与老虎数据 | [entry-research.md](../entry-research.md) |
| 界面架构 | [ui-architecture.md](../ui-architecture.md) |
| GPT 策略查询 API（OpenAPI） | [gpt-strategy-query-openapi.json](../gpt-strategy-query-openapi.json) |

## 尚未完成的部分

拓扑上有几处已经设计好但还没做完，每处都有一份后续安排：

- [数据源后续安排](topology/01-data-sources/ROADMAP.md)：更及时的印尼数据，以及把更多经济体纳入世界其他地区的 M2。
- [计算逻辑后续安排](topology/04-logic/ROADMAP.md)：Macro Breakout 和 Calendar Spread 两种对冲策略，以及定价模型的局限。
- [量化引擎后续安排](topology/06-quant-engine/ROADMAP.md)：熵与基尼系数、概率校准、文本相似度和回测规范。
- [社交媒体与新闻后续安排](topology/07-topic-radar/ROADMAP.md)：疑似重复提示的调整、领先与滞后箭头、时间线上的价格线，以及预测权重的校准。
- [Seeking Alpha 后续安排](topology/08-seeking-alpha/ROADMAP.md)：新闻简报类邮件，以及从邮件读取评级变动一事中尚未验证的部分。真实的组合导出文件已经导入过，三项评级列都能识别；还需要把真实导出文件的表头行加入测试。

## 免责声明

HedgeHub 是个人研究工具。评分是启发式打分，不是盈利概率。模型价格是估算值，不能代替市场报价。HedgeHub 提供的任何内容都不构成投资建议。
