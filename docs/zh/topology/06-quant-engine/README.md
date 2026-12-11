# 6 · 量化引擎

[English](../../../topology/06-quant-engine/README.md) · **中文** · [返回首页](../../README.md) · 上一部分：[输出](../05-outputs/README.md) · 下一部分：[新闻话题跟踪](../07-topic-radar/README.md)

拓扑最下方的一栏。八项指标，每项衡量一类风险。

> **注意。** 拓扑把这一栏画成了做完之后的样子。目前代码里有**波动率与夏普比率**和**市场 beta 与特异收益**，文本相似度部分完成。其余卡片尚在计划中，示例面板里的数字是示意值，不是产品的实际输出。每一项的工作内容见[后续安排](ROADMAP.md)。

<img src="../../../images/zh/topology/section-quant-engine.png" alt="拓扑：量化引擎的八张卡片" width="100%">

| # | 指标 | 用途 | 状态 |
|---|---|---|---|
| 1 | [波动率与夏普比率](#波动率与夏普比率) | 衡量股价波动的大小，以及回测承担的风险换来了多少收益 | **已完成** |
| 2 | [市场 beta 与特异收益](#市场-beta-与特异收益) | 区分一只股票的风险来自大盘还是来自它自己 | **已完成** |
| 3 | [协方差矩阵与组合方差](#协方差矩阵与组合方差) | 计算一笔新交易给组合增加多少风险 | 计划中 |
| 4 | [偏度与峰度](#偏度与峰度) | 判断大跌的可能性是否高于模型的假设 | 计划中 |
| 5 | [熵与基尼系数](#熵与基尼系数) | 衡量未平仓量或持仓是否挤在少数几个位置 | 计划中 |
| 6 | [Sigmoid 与交叉熵](#sigmoid-与交叉熵) | 把分数换算成实际对应的概率 | 计划中 |
| 7 | [文本相似度](#文本相似度) | 判断两个 AI 话题说的是不是同一件事 | 部分完成 |
| 8 | [回测最佳实践](#回测最佳实践) | 检验回测结果是否可信 | 部分完成 |

## 波动率与夏普比率

**状态：已完成。**

<img src="../../../images/zh/topology/quant-volatility.png" alt="拓扑卡片：波动率与夏普比率" width="870">

波动率是 20 个交易日对数收益率的样本标准差，按 252 个交易日年化：

$$\sigma=\sqrt{\frac{252}{n-1}\sum_{i=1}^{n}(r_i-\bar r)^2},\qquad r_i=\ln\frac{P_i}{P_{i-1}}$$

用于模型定价、IV 与 HV 的对比和回测；回测结果同时给出夏普比率和最大回撤。

- 代码位置：`shared/builderEngine.js` 的 `realizedVol`（20 个交易日）；`server/scannerIntelligence.js` 的 `hv20`、`hv60`、`hv252`。

在产品里：

<img src="../../../images/product/main-technicals-options.png" alt="期权分析面板：已实现波动率历史、IV 和 HV" width="100%">

## 市场 beta 与特异收益

**状态：已完成。** [后续安排第 1 项](ROADMAP.md#1-市场-beta-与特异收益)。

<img src="../../../images/zh/topology/quant-beta.png" alt="拓扑卡片：市场 beta 与特异收益（示例数字）" width="870">

把每只股票的收益拆成市场部分和个股部分。市场部分占比高时，用指数对冲就能以更低成本覆盖大部分风险；个股部分占比高时，需要对冲个股本身。

在 Builder 里对应 **Market vs specific risk**（市场与特异风险）面板：最近 252 个交易日相对 SPY 的 beta、市场部分和特异部分各占方差的比例、特异波动率和总波动率，以及结论（R² 不低于 0.6 为市场主导，不高于 0.3 为个股主导，介于两者之间为混合）。代码：`shared/quantStats.js` 的 `marketBetaSplit`。

## 协方差矩阵与组合方差

**状态：计划中。** [后续安排第 3 项](ROADMAP.md#3-协方差矩阵与组合方差)。

<img src="../../../images/zh/topology/quant-covariance.png" alt="拓扑卡片：协方差矩阵与组合方差（示例数字）" width="870">

持仓之间的联动由价格历史实测得出，而不是按行业标签推断；给出加入新交易前后的组合波动率。

## 偏度与峰度

**状态：计划中。** [后续安排第 4 项](ROADMAP.md#4-偏度与峰度)。

<img src="../../../images/zh/topology/quant-skew-kurtosis.png" alt="拓扑卡片：偏度与峰度（示例数字）" width="870">

量化收益分布的不对称程度和尾部厚度，正态分布分别为 0 和 3。下行尾部偏重的股票会被标记。

## 熵与基尼系数

**状态：计划中。** [后续安排第 2 项](ROADMAP.md#2-熵与基尼系数)。

<img src="../../../images/zh/topology/quant-entropy-gini.png" alt="拓扑卡片：熵与基尼系数（示例数字）" width="870">

把未平仓量在各行权价上的分布，或持仓权重的分布，换算成一个 0 到 100 的集中度。

## Sigmoid 与交叉熵

**状态：计划中。** [后续安排第 5 项](ROADMAP.md#5-sigmoid-与交叉熵)。这一项需要先积累几个月带结果的快照。

<img src="../../../images/zh/topology/quant-sigmoid.png" alt="拓扑卡片：Sigmoid 与交叉熵（示例数字）" width="870">

把 0 到 100 的 Builder 分数换算成经实际结果检验的概率，并用同一把尺子给 Polymarket 概率、期权隐含概率和各 AI 平台的预测打分。

## 文本相似度

**状态：部分完成。** 新闻话题跟踪的疑似重复已按此方法找出；每日研究台话题和追踪项匹配尚未实现。[后续安排第 6 项](ROADMAP.md#6-文本相似度)。

<img src="../../../images/zh/topology/quant-text-similarity.png" alt="拓扑卡片：文本相似度（示例数字）" width="870">

不同 AI 平台用不同标题报道同一件事时，按相似度提示合并话题，并把新话题归到对应的追踪项。

## 回测最佳实践

**状态：部分完成。** 回测结果已带 `ENGINE_VERSION`。留出测试期、配置尝试次数和引擎改动日期尚在计划中：[后续安排第 7 项](ROADMAP.md#7-回测纪律)。

<img src="../../../images/zh/topology/quant-backtest.png" alt="拓扑卡片：回测最佳实践（示例数字）" width="870">

回测页面目前的样子：

<img src="../../../images/product/main-backtests.png" alt="回测结果页面" width="100%">
