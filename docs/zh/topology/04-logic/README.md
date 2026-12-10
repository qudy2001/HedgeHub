# 4 · 计算逻辑

[English](../../../topology/04-logic/README.md) · **中文** · [返回首页](../../README.md) · 上一部分：[运行环境与存储](../03-runtime-storage/README.md) · 下一部分：[输出](../05-outputs/README.md)

拓扑的第三列：原始数据如何变成排好序的对冲候选方案。共七张卡片，每张是一种计算方法。

<img src="../../../images/zh/topology/section-logic.png" alt="计算逻辑" width="100%">

| 卡片 | 用在哪里 | 状态 |
|---|---|---|
| [Builder 扫描与评分](#builder-扫描与评分) | Main、Flex | 已完成 |
| [备兑收益评分](#备兑收益评分) | Legacy 扫描器 | 已完成 |
| [扫描器智能层](#扫描器智能层) | 所有扫描器 | 已完成 |
| [IV 排名与隐含波动率](#iv-排名与隐含波动率) | 全局 | 已完成 |
| [对冲策略清单](#对冲策略清单) | Main、Flex | 六种已完成，两种在计划中：[后续安排](ROADMAP.md) |
| [未平仓量、成交量和资金流](#未平仓量成交量和资金流) | Main、Flex | 已完成 |
| [期权定价与希腊字母](#期权定价与希腊字母) | 全局 | 已完成，有明确说明的局限 |

## Builder 扫描与评分

<img src="../../../images/zh/topology/logic-builder.png" alt="拓扑卡片：Builder 扫描与评分公式" width="780">

```
每小时自动扫描或手动排队 → 实时期权链：买入用卖价，卖出用买价 → 生成 7 种策略 → 评分 → 存快照
```

总分是四项之和，0 到 100：

```
N = 股价 × 手数 × 100      worst = 股价跌 10%、20%、30% 时的最低盈亏

保护    = 35 × clamp(1 + worst ÷ 0.30N)
成本    = 25 × clamp(1 − (净支出 + 手续费) ÷ 0.05N)
上行    = 20 × clamp(股价涨 10% 时的盈亏 ÷ 0.10N)
流动性  = 20 × clamp(1 − 最宽买卖价差 % ÷ 20%)

+ 卖出腿与支撑/阻力位的匹配   −10 到 +8（以 ATR14 衡量缓冲）
+ 追踪的催化剂               每项 ±5，合计上限 ±15
```

- **策略模板：** 领口、保护性看跌、备兑看涨、现金担保看跌、看跌信用价差、看跌借记价差、仅持股。
- **不做静默替代。** 没有真实买卖价和 IV 就不生成候选，不会悄悄用模型价格顶替。
- **缺口如实显示。** 缺少流动性数据时显示 20 分的分数区间，并且不参与精确排名。

分数是用于排序的启发式打分，不是盈利概率。

<img src="../../../images/product/main-results.png" alt="期权扫描结果表：策略、各条腿和评分" width="100%">

延伸阅读（英文）：[scoring-system.md](../../../scoring-system.md)、[strategy-studio.md](../../../strategy-studio.md)。

## 备兑收益评分

<img src="../../../images/zh/topology/logic-covered-income.png" alt="拓扑卡片：备兑收益评分权重" width="780">

```
总分 = 0.25 × 年化收益
     + 0.20 × 支撑与阻力
     + 0.20 × 预期波动安全度
     + 0.15 × IV 溢价程度
     + 0.10 × 流动性
     + 0.10 × 估值
     − 扣分项                    限制在 0 到 100
```

用于 Legacy 界面的 Covered Income 扫描器。

## 扫描器智能层

<img src="../../../images/zh/topology/logic-scanner-intelligence.png" alt="拓扑卡片：扫描器智能层流程" width="780">

所有扫描器通用：

```
规范化配置 → 发现并定价 → 补充指标 → 保存运行与排名历史 → 精简表格 → 详情抽屉
```

- **波动率：** `iv30`、`ivRank52w`、`hv20/60/252`、`ivHvSpread`、`termStructureSlope`、`putCallSkew`。
- **排名依据：** 单位购买力的期望收益、流动性、与市场环境的匹配、持仓重叠、明确的风险标记。
- **市场环境标签：** 高 IV 或低 IV，期限结构倒挂或正向，趋势或均值回归。

延伸阅读（英文）：[scanner-architecture.md](../../../scanner-architecture.md)、[volatility-regime.md](../../../volatility-regime.md)。

## IV 排名与隐含波动率

<img src="../../../images/zh/topology/logic-iv.png" alt="拓扑卡片：隐含波动率、IV 排名、IV 百分位和预期波动公式" width="780">

- **隐含波动率**是让模型价格等于市场价格的那个 σ。HedgeHub 用二分法在 1% 到 500% 之间求解；价格超出无套利边界时不返回结果。
- **IV 排名**把今天的 30 天 IV 放进它 52 周的区间里。0 表示期权是全年最便宜，100 表示最贵。例：IV 45%，年内最低 30%，最高 70%，排名为 37.5。
- **IV 百分位**数的是天数。一次尖峰会把区间拉宽，让排名连续几个月偏低；百分位不受这种扭曲，所以两个都显示。
- **IV 减 HV** 比较期权的要价与股票实际的波动。差值为正，说明权利金偏贵。
- **预期波动**是期权隐含的、到期前一个标准差的价格范围。

**怎么用。** 排名高，有利于卖出权利金：IV 溢价程度占备兑收益评分的 15%，也决定 TradingView Finder 里的环境匹配度。排名低，买保护性看跌和领口策略更便宜。

**数据从哪来。** 老虎的 30 天 IV 历史，后台刷新后写入 `tiger_iv_history` 和 `iv_rank_daily`。区间为零时排名取 50。没有 IV 历史时，排名退回到用 HV20、HV60、HV252 构造的粗略替代值。

## 对冲策略清单

<img src="../../../images/zh/topology/logic-hedge-choices.png" alt="拓扑卡片：对冲策略清单" width="780">

| 选项 | 做什么 | 状态 |
|---|---|---|
| Vanilla | 标准的上市看涨和看跌期权。会在结果表里生成行 | 已完成 |
| Polymarket Hedge | 门槛对冲：二元市场加期权 | 已完成 |
| Probability Mismatch | 期权隐含概率与市场概率之间的差距，按可执行性排序 | 已完成 |
| Volume Crash | 财报前后的波动率回落 | 已完成 |
| Delta Hedge | 跨式流动性与 gamma | 已完成 |
| Cash-Covered Put | 备兑收益扫描器。会在结果表里生成行 | 已完成 |
| Macro Breakout | | 计划中，界面上显示为禁用 |
| Calendar Spread | | 计划中，界面上显示为禁用 |

<img src="../../../images/product/main-payoff-hedges.png" alt="Polymarket Hedge 的盈亏热力图、对冲选项面板（Macro Breakout 和 Calendar Spread 标为 Planned）和扫描结果（实时数据）" width="100%">

两种计划中的选项见[后续安排](ROADMAP.md)。

## 未平仓量、成交量和资金流

<img src="../../../images/zh/topology/logic-distributions.png" alt="拓扑卡片：未平仓量、成交量和资金流的规则" width="780">

一份合约需同时满足三个条件，才标记为异常成交量：

```
成交量 ≥ 500 张
成交量 ≥ 1.25 × 未平仓量
成交量 × 最新价 × 合约乘数 ≥ 10 万美元
```

- **只显示规模，不显示方向。** 期权链只给总量，分不出是买入还是卖出。
- **股票成交量图层**把每根 K 线的全部成交量归入其收盘价所在的行权价区间。
- **资金流按订单大小分条**，显示在成交量面板下方。

<img src="../../../images/product/main-distributions.png" alt="未平仓量和成交量分布面板，含股票成交量图层和资金流分条（实时数据）" width="100%">

## 期权定价与希腊字母

<img src="../../../images/zh/topology/logic-pricing.png" alt="拓扑卡片：Black-Scholes 定价、希腊字母、情景盈亏和期望收益" width="780">

- **Black-Scholes** 欧式看涨和看跌期权的解析解，q 是连续股息率。默认 r = 4.25%，未提供时 q = 0。
- **希腊字母**衡量敏感度，见[希腊字母对应表](../05-outputs/README.md#希腊字母对应表)。
- **情景盈亏**用希腊字母展开：股价变动、波动率变动和时间流逝三部分。
- **单位购买力的期望收益**是在到期价格的对数正态分布上对盈亏取平均；波动率用各条腿的 IV，没有 IV 时用已实现波动率。
- **蒙特卡洛**情景分析在浏览器的后台线程里运行。
- **回测**按前一日收盘做决定、次日开盘成交，计入手续费和滑点，每只股票独立资金，期权为合成价格。

模型价格只是估算，绝不代替市场报价。不模拟提前行权和离散股息，见[后续安排](ROADMAP.md#已知局限)。
