# 1 · 数据源

[English](../../../topology/01-data-sources/README.md) · **中文** · [返回首页](../../README.md) · 下一部分：[AI 研究](../02-ai-research/README.md)

拓扑最左边的一列。HedgeHub 对外部世界的所有了解都从这里进入。六组数据源各通过一条带标注的连线接入运行环境。

<img src="../../../images/zh/topology/section-data-sources.png" alt="数据源" width="100%">

| 数据源 | 接入内容 | 状态 |
|---|---|---|
| [行情数据](#行情数据) | 报价、期权链、K 线、IV 历史、资金流 | 已完成 |
| [预测市场](#预测市场) | Polymarket 事件概率 | 已完成 |
| [策略与日历](#策略与日历) | TradingView 策略筛选器、经济日历和财报日历 | 已完成 |
| [宏观](#宏观) | 全球 M2 货币供应量 | 美国、欧元区、日本、中国已完成，四个地区仍是估算值：[后续安排](ROADMAP.md) |
| [社交数据](#社交数据) | X 和 Reddit 上的讨论 | 已完成，默认关闭 |
| [人工输入](#人工输入) | 监控股票、催化剂、证据审核 | 已完成 |

## 行情数据

<img src="../../../images/zh/topology/source-market.png" alt="拓扑卡片：行情数据源" width="640">

- **数据源。** 美股和期权走老虎 API open platform；加密货币、外汇和指数走其他开放数据源。不设置时默认使用 Yahoo 和 Stooq。
- **Tiger 桥接。** 一个 Python 辅助服务，端口 8788，使用老虎官方 SDK。只读行情，不产生交易。属于可选的 Compose profile。
- **拿到的数据。** 买卖价与挂单量、隐含波动率、未平仓量、成交量、IV 历史、1 分钟到日线的 K 线、按订单大小划分的资金流、基本面、财报日期。
- **数据质量。** 报价有时效性，时间戳在 90 秒以内为最佳质量，数据较旧时界面会标明。

在产品里，这些数据填充了股票技术面和期权分析两个面板：

<img src="../../../images/product/main-technicals-options.png" alt="股票技术面和期权分析面板" width="100%">

## 预测市场

<img src="../../../images/zh/topology/source-polymarket.png" alt="拓扑卡片：Polymarket 事件概率" width="640">

- 市场数据来自 Polymarket 公开的 Gamma API，由解析器匹配到股票的价格门槛。
- 匹配成功后缓存 10 分钟，未匹配缓存 2 分钟，扫描结果缓存 60 秒。
- 供 **Polymarket Hedge** 和 **Probability Mismatch** 两个对冲选项使用。日历价差的每一条腿保留各自的到期日。

匹配到的市场可能很少，取决于 Polymarket 当前上线了什么。

## 策略与日历

<img src="../../../images/zh/topology/source-tradingview.png" alt="拓扑卡片：TradingView 策略筛选器和日历" width="640">

- 期权策略筛选器的结果（平均收益、最大亏损）供 TradingView Finder 扫描器使用。
- 经济日历覆盖所有国家和重要级别；财报日历在老虎没有数据时作为后备。
- 日历每小时刷新一次，存入缓存。图表和行情条组件直接嵌入页面。

## 宏观

<img src="../../../images/zh/topology/source-macro.png" alt="拓扑卡片：全球 M2 货币供应量的来源和换算" width="640">

全球 M2 用官方数据重建，统一换算成美元：

| 地区 | 来源 | 单位与换算 |
|---|---|---|
| 美国 | FRED `M2SL` | 十亿美元 |
| 欧元区 | 欧洲央行 BSI（经 DBnomics） | 百万欧元 × 美元/欧元 |
| 日本 | 日本央行 | 亿日元 ÷ 日元/美元 |
| 中国 | 人民银行（经国家统计局） | 亿元 ÷ 人民币/美元 |
| 汇率 | FRED 每日 H.10 | |

每小时检查，每天刷新。英国、印度、亚洲其他地区和世界其他地区目前仍是估算值，见[后续安排](ROADMAP.md)。

## 社交数据

<img src="../../../images/zh/topology/source-social.png" alt="拓扑卡片：社交讨论数据" width="640">

社交数据的读取功能已经做好，但默认关闭，因为需要匹配的付费 API 权限才能运行。

- **X：** 每次一个请求，最多 100 条帖子，最近 7 天，缓存 1 小时。
- **Reddit：** 最多 100 个帖子，不含评论。

## 人工输入

<img src="../../../images/zh/topology/source-manual.png" alt="拓扑卡片：人工输入" width="640">

- 监控股票、保存的策略和对冲选项。
- 补充催化剂日历，由管理员维护，带来源和复核日期。超过 7 天未复核会被标记。
- 追踪页上的证据审核：AI 写的内容在人工核实之前一律不计分。

监控股票显示在每套界面左侧的股票栏里：

<img src="../../../images/product/flex-overview.png" alt="Flex 概览页和左侧的监控股票栏" width="100%">
