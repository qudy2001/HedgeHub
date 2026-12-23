# 量化引擎 · 后续安排

[English](../../../topology/06-quant-engine/ROADMAP.md) · **中文** · [返回量化引擎](README.md)

拓扑底部"量化引擎"一栏展示的是这些功能做完后的样子。"波动率与夏普比率"和第 1 项（市场 beta 与特异收益）已经完成，第 2 项（熵与基尼系数）已在分布图上实现，第 3 项（协方差与组合方差）已在模拟订单上实现，第 4 项（偏度与峰度）已作为 Builder 面板实现，第 5 项（Sigmoid 与交叉熵）正在记录结果；其余各项还没有代码，示例面板里的数字是示意值。各项都没有确定日期。每一项都可以单独开发和上线；第 3 项复用第 1 项的结果。

期权定价与 IV 排名的公式已经在代码里，这里不再重复。

## 优先级一览

| 顺序 | 内容 | 接入位置 | 需要的新数据 | 工作量 | 状态 |
|---|---|---|---|---|---|
| 1 | 市场 beta 与特异收益 | Builder 个股页；以后接入 Builder 评分、Delta Hedge、追踪清单 | 无，SPY 日线从同样的数据源取得 | 小 | **已完成**（Builder 面板） |
| 2 | 熵与基尼系数（集中度） | 未平仓量和成交量分布图、组合影响 | 无 | 小 | 部分完成（分布图） |
| 3 | 协方差矩阵与组合方差 | Builder、扫描结果、模拟交易 | 无 | 中 | **已完成**（模拟订单） |
| 4 | 偏度与峰度 | 扫描器智能层、Builder 风险标记 | 无 | 小 | **已完成**（Builder 面板） |
| 5 | Sigmoid 与交叉熵（概率校准） | Builder 评分、Probability Mismatch、每日研究台状态 | 几个月带结果的快照 | 大 | 正在记录结果 |
| 6 | 文本相似度（话题去重） | 市场话题、追踪清单 | 无；中文需要分词库 | 中 | 部分完成（社交媒体与新闻） |
| 7 | 回测纪律 | 回测页面 | 无 | 中 | 暂缓 |

第 1 项最先做，因为它最贴近"对冲"本身，而且只需要日线。概率校准（第 5 项）现在还无法拟合，但第一步"记录结果"应尽早开始，因为数据要积累几个月。

## 已在使用

**波动率与夏普比率。**

$$\sigma=\sqrt{\frac{252}{n-1}\sum_{i=1}^{n}(r_i-\bar r)^2},\qquad r_i=\ln\frac{P_i}{P_{i-1}}$$

- 位置：`shared/builderEngine.js` 的 `realizedVol`（20 个交易日），`server/scannerIntelligence.js` 的 `hv20`、`hv60`、`hv252`。
- 回测结果已包含夏普比率和最大回撤。

## 1. 市场 beta 与特异收益

**状态：已完成。** 在 Builder 里显示为 **Market vs specific risk**（市场与特异风险）面板，位于 Options analytics 下方。

$$r_i=\alpha_i+\beta_i r_m+s_i,\qquad \beta_i=\frac{\mathrm{Cov}(r_i,r_m)}{\mathrm{Var}(r_m)}$$

$$\mathrm{Var}(r_i)=\beta_i^2\mathrm{Var}(r_m)+\mathrm{Var}(s_i),\qquad R^2=\frac{\beta_i^2\mathrm{Var}(r_m)}{\mathrm{Var}(r_i)}$$

- **做法。** 取股票最近 252 个交易日的对数收益，只用两边都有数据的日期，对 SPY 做普通最小二乘回归。输出 beta 及其标准误、R²（市场部分占方差的比例），以及年化的总波动率、市场波动率和特异波动率。方差一律用 n − 1，所以市场部分加特异部分正好等于总方差。
- **数据。** 股票日线就是 Builder 已经加载的那份。SPY 日收盘价来自 `GET /api/builder/benchmark`，从同样的数据源（Tiger、Yahoo、Stooq）获取，在服务器内存里保留六小时。日线是按需获取的，并不存进数据库；这一项没有新增任何存储。
- **结论。** R² 不低于 0.6：市场主导，指数对冲即可覆盖大部分风险，每 1 美元股票做空 β 美元 SPY，约可消除 R² 比例的方差。R² 不高于 0.3：个股主导，需要对冲个股本身。介于两者之间：混合。共同交易日少于 60 天时不显示拆分结果。
- **代码。** `shared/quantStats.js` 的 `marketBetaSplit`、`server/builder/benchmark.js`、`src/builder/BuilderApp.jsx` 里的 `risk-split` 面板。测试：`tests/quantStats.test.js`、`tests/builderBenchmark.test.js`。
- **尚未实现。** 把拆分结果接入 Builder 评分、Delta Hedge 和追踪清单；并排显示数据源的 `beta1y` 作对照；大盘平静而个股特异收益很大的日子提示检查催化剂。这个提示需要的当日特异收益及其 z 值已经算好。

## 2. 熵与基尼系数

**状态：部分完成。** 已在未平仓量和成交量分布图上实现。

$$H=-\sum_{i=1}^{n}p_i\log_2 p_i,\qquad G=\sum_{k=1}^{K}p_k(1-p_k)$$

$$\text{score}=100\left(1-\frac{H}{\log_2 n}\right),\qquad N_{\text{eff}}=2^{H}$$

- **做法。** p 为每个行权价占未平仓量（或成交量）的比例，看涨和看跌合在一起，所选期限内的所有到期日都计入。行权价逐个计算，不受图上分组影响。n 为有数据的行权价个数。面板显示分数、有效行权价个数，以及前三大行权价和它们合计的比例；熵和基尼不纯度在悬停提示里。
- **代码。** `shared/quantStats.js` 的 `concentration`，由 `shared/optionDistribution.js` 的 `distribution` 调用；汇总行在 `src/builder/OptionDistribution.jsx`。测试在 `tests/quantStats.test.js`。
- **实际期权链（2026 年 12 月 11 日）。** 未平仓量的分数大约 10 到 30，成交量大约 20 到 40，所以更适合在股票之间或同一只股票的不同时间之间比较。几乎所有流动性好的期权链基尼值都在 0.9 以上，所以只放在悬停提示里。
- **尚未实现。** 把同样的指标用在按行业划分的组合权重上，取代"低、中、高"的重叠标签。
- **以后。** 有了结果数据后，可用信息增益检验评分四项中哪一项最能区分好坏。

## 3. 协方差矩阵与组合方差

$$\mathrm{Var}=\mathbf{x}^{T}\Sigma\,\mathbf{x},\qquad \Sigma_{ij}=252\cdot\mathrm{Cov}(r_i,r_j)$$

x 为每只股票的 delta 等效美元敞口，Σ 为日对数收益的年化样本协方差。

- **已完成（2026 年 12 月 11 日）。** 在所有股票共同拥有的最近 252 个交易日上计算协方差和相关系数（至少 60 天；历史最短的股票会被剔除并列出）。给出组合的年、日 1σ（美元）、净敞口和总敞口、通过各股票对 SPY 的 beta 得到的市场方差占比，以及每只股票的风险贡献 x_i(Σx)_i / Var，合计为 1。
- **持仓。** 模拟交易里未平仓的订单。股票腿按原样计；期权腿按 Black-Scholes delta × 合约数 × 乘数折算；Polymarket 腿不计入并标出；已过到期日的期权腿不计入并标出。
- **交易影响。** 把选中的 Builder 结果的 delta 敞口加进持仓，给出前后的日 1σ；每条扫描结果的同一变化放在可排序的 Portfolio risk / day 列。
- **在 Main 下单。** Profit & loss 面板的 **+ Portfolio**，或 Portfolio risk 面板的 **Add to portfolio**，确认后把选中的结果按显示的价格存成模拟订单（股票、期权和 Polymarket 腿）。
- **Main 里的 Portfolio 页面**（`/builder/portfolio`）：未平仓订单的成本、现值、盈亏、按价格显示到期收益的色条、delta 股数、风险占比和平仓按钮，组合风险，以及最近 20 张已平仓订单。Legacy 的模拟交易页面在未平仓订单上方显示组合风险。
- **代码。** `shared/quantStats.js` 的 `covarianceMatrix`、`portfolioRisk`、`tradeImpact`、`rowExposure`；`server/builder/portfolioRisk.js` 的 `paperHoldings`、`buildPortfolioRisk`；`GET /api/builder/portfolio-risk`；`shared/paperFromRow.js` 的 `paperOrderFromRow`；`src/components/PortfolioRiskView.jsx`、`src/builder/PaperPage.jsx`。测试在 `tests/quantStats.test.js`、`tests/paperFromRow.test.js`、`tests/builderBenchmark.test.js`。
- **尚未实现。** 考虑 gamma 的大幅波动情景；把 Polymarket 腿算作敞口；用实测相关性取代 `server/scannerIntelligence.js` 里手写的"相关性分组"；把监控股票（不只是模拟订单）当作组合。

## 4. 偏度与峰度

$$\gamma=E\left[\left(\frac{r-\mu}{\sigma}\right)^{3}\right],\qquad \kappa=E\left[\left(\frac{r-\mu}{\sigma}\right)^{4}\right]$$

**已完成**（阅读方法见[偏度与峰度](README.md#偏度与峰度)）。

- **测量。** 最近 252 个日对数收益（至少 60 个）的偏度、峰度、超过 3σ 的天数与正态分布预期的对比、最差和最好的一天，以及标准误 √(6/n) 和 √(24/n)。
- **尾部标记。** "Heavy downside tail"、"Upside tail"、"Fat tails both ways" 或 "Close to normal"（规则见 README）。
- **期权市场。** 看跌偏斜 = 约 30 天到期、行权价最接近现价 90% 的看跌期权 IV 减去平值 IV，数据来自 Main 已经加载的期权链；再结合实测尾部判断"看跌期权相对尾部偏便宜 / 偏贵"。这取代了原计划中与 Legacy 扫描器 `putCallSkew` 的对比，因为 Main 不加载那份数据。
- **产品位置。** Main 里的 Tail risk 面板，在 Market vs specific risk 下面，带有对比正态曲线和同期 SPY（紫色柱）的直方图。
- **待定。** 是否据此调整保护评分里 −30% 情景的权重。调整评分公式会改变现有行为，需要先确认。要把看跌偏斜和这只股票自己的历史比较，需要每天保存看跌偏斜，目前还没有这份数据。

## 5. Sigmoid 与交叉熵

$$\hat p=\frac{1}{1+e^{-(wx+b)}},\qquad CE=-\frac{1}{m}\sum_{j=1}^{m}\left[y_j\ln\hat p_j+(1-y_j)\ln(1-\hat p_j)\right]$$

- **现状。** Builder 分数是启发式打分，文档明确说明不是盈利概率。
- **做法。** 用保存的快照和之后的实际结果做逻辑回归，把分数映射成"这个对冲起到作用"的概率；用交叉熵给 Polymarket 概率、期权隐含概率和各 AI 平台的判断打分。
- **前提。** 需要先定义"起到作用"的判定标准，并积累几个月带结果的快照。快照从 2026 年 11 月才开始按每天最多 5 份保存，现在数据不够。
- **第一步：已完成。** 每个有分数的行都记进一个不删除的结果账本，到期后补上实际盈亏。见[结果账本](README.md#结果账本)。至少 100 条对冲行结算后，再做模型和面板。

## 6. 文本相似度

$$\cos\theta=\frac{\mathbf{A}\cdot\mathbf{B}}{\lVert\mathbf{A}\rVert\,\lVert\mathbf{B}\rVert},\qquad J(A,B)=\frac{|A\cap B|}{|A\cup B|}$$

- **现状。** 话题按规范化后的标题完全相同来匹配（`shared/marketTopics.js` 的 `topicTitleKey`），两个平台用不同标题写的同一件事会成为两个话题。
- **做法。** 对标题和摘要的用词计算相似度，超过阈值时提示合并，并提示新话题应归入哪条追踪项。
- **“社交媒体与新闻”页面已实现。** 这个页面里的话题已经按这个方法找出疑似重复的话题对并交给 AI，合并以 AI 为主，管理员也可以合并，得分本身不会触发合并，见[疑似重复与合并](../07-topic-radar/README.md#疑似重复与合并)。中文文本用 Node 自带的分词切分，正式的分词库仍未确定。
- **尚未实现。** 对每日研究台的话题做同样的检查，以及提示新话题应归入哪条追踪项。
- **可选。** 用情感词表（Loughran-McDonald）对 AI 的多空判断给出基于规则的第二意见。这份词表只有英文。

## 7. 回测纪律

- **留出测试期。** 每次回测分成样本内和样本外两段，样本外结果单独显示。
- **记录尝试次数。** 显示一个策略跑过多少种配置。
- **记录模型改动日期。** 结果已带 `ENGINE_VERSION`（当前为 `studio-v1`），还需要记录每个版本的启用日期，作为真实样本外表现的起点。
- **输出。** 回测页面并排显示样本内夏普、样本外夏普、配置数和引擎上次改动日期。

## 暂不建议

| 内容 | 原因 |
|---|---|
| Fama-French 三因子 | 需要新增规模因子和价值因子收益的数据源；可在第 1 项完成后再考虑 |
| 用 20 到 60 个常见因子做多空组合 | 因子收益要在几百个持仓上才显现。[Alpha 组合](../../alpha-books.md)反过来用少数几个常见因子（成长、质量、趋势、分析师观点、低波动）给候选排名，再手工挑出三个各 15 到 30 只股票的组合 |
| 感知机、决策树 | 需要大量带结果的样本，目前没有；逻辑回归是更合适的第一个模型 |
| Word2vec、GloVe、独热编码、t-SNE | 四个 AI 平台和 TradingAgents 读文本、做摘要已经更强 |
