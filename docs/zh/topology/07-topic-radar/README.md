# 7 · 新闻话题跟踪

[English](../../../topology/07-topic-radar/README.md) · **中文** · [返回首页](../../README.md) · 上一部分：[量化引擎](../06-quant-engine/README.md) · 下一部分：[Seeking Alpha](../08-seeking-alpha/README.md)

针对社交媒体和新闻话题的深度分析线。由 AI 平台逐个研究话题，每次运行通过 MCP 服务为每个话题提交一份结构化快照；HedgeHub 把累积下来的快照画成四个视图：热度随时间的变化、情绪与动量的位置、话题与标的之间的关联，以及每个话题的版本历史。

在拓扑中，它位于中间一列，每日研究台和 TradingAgents 之间，并与另外三个部分相连：MCP 服务（[AI 研究](../02-ai-research/README.md)）、PostgreSQL 中的一张表（[运行环境与存储](../03-runtime-storage/README.md)）以及 Main 里的一个页面（[输出](../05-outputs/README.md)）。

<img src="../../../images/zh/topology/section-topic-radar.png" alt="拓扑卡片：新闻话题跟踪流程，从 AI 平台经 MCP 服务、PostgreSQL 到新闻话题跟踪页面，以及一份快照的字段和四个视图" width="100%">

> **注意。**
> - 拓扑在这一部分展示的内容都已完成。少数设计过但暂无数据来源的补充功能列在[后续安排](ROADMAP.md)里。
> - 下面的截图使用内置的**示例数据**：其中的话题、账号、数字和来源全部是虚构的。线上页面在显示示例数据时会带同样的标记。
> - 所有读数都是 AI 的评估。除非这次运行实际统计了帖子或文章数量，热度即为估算值；预测一律标明是预测；页面上的任何数据都不参与持仓评分。

## 目录

- [与每日研究台的区别](#与每日研究台的区别)
- [流程](#流程)
- [快照字段](#快照字段)
- [页面](#页面)
  - [主题热度流图](#主题热度流图)
  - [情绪与动量象限](#情绪与动量象限)
  - [关联网络图](#关联网络图)
  - [生命周期时间线](#生命周期时间线)
- [规则](#规则)
- [配置](#配置)
- [代码位置](#代码位置)

## 与每日研究台的区别

两条线共用同一个 MCP 服务和同一份市场话题清单，但职责不同，并且有意分开运行。

| | 每日研究台 | 新闻话题跟踪 |
|---|---|---|
| 关注点 | 今天市场上最重要的事 | 单个话题的发展过程，以及它和什么相关 |
| 每次运行写入 | 一个话题：标题、摘要、权重、看多与看空评分 | 已有话题的一份快照：热度、情绪、阶段、版本、证据、关联 |
| 对话题本身的影响 | 更新话题，并重置 30 天归档计时 | 没有。话题的权重、评分和摘要保持原样 |
| 历史 | 最新状态，加一份简短的变更记录 | 每次运行都保留，页面依据整个序列绘制 |
| 提示词 | 四份研究线提示词，每个 AI 平台一份 | 一份提示词，按社交或新闻两种侧重运行 |

话题必须先存在，才能为它提交快照。新闻话题跟踪提示词会用 `upsert_market_topic` 建立少量确有需要的新话题，然后再提交快照。

## 流程

```
新闻话题跟踪提示词 → AI 平台 → MCP：submit_topic_analysis → market_topic_snapshots → GET /api/builder/topic-radar → 新闻话题跟踪页面
```

### 1 · 研究

提示词在**后台 → Analysis tasks** 的 **Topic radar** 分组里（模板名为 "Topic radar: deep analysis snapshots"），提供中英文两个版本。它作为定时任务粘贴到 AI 平台上运行，不经过 HedgeHub 自己的任务队列。

| 设置项 | 默认值 | 含义 |
|---|---|---|
| Focus | Social media (X) | 本次运行的侧重：社交媒体或新闻。两种侧重各建一个定时任务 |
| AI platform | Grok | 记录在每份快照上。支持 Grok、ChatGPT、Claude 和 Gemini |
| Always include these tickers | TSLA, NVDA | 涉及这些股票的话题每次运行都会分析 |
| Topics analysed per run | 6 | 单次运行最多分析的话题数 |
| New topics per run | 2 | 单次运行最多新建的话题数 |
| Linked themes HedgeHub does not have yet | Show as grey nodes only | 关联中出现、但 HedgeHub 尚未收录的主题：只记录，还是同时建为话题并分析。新建的话题计入单次运行的新建上限 |

建议的运行时间是工作日 07:15，在每日研究台的社交和新闻任务之后、美股开盘之前。请先手动运行一次：定时任务能否调用自定义连接器，各 AI 平台的规定不同。

### 2 · 提交

为这条线新增了两个 MCP 工具，原有的四个工具没有变化。

| 工具 | 用途 | 说明 |
|---|---|---|
| `submit_topic_analysis` | 为一个已有话题提交一份快照 | 返回存入的快照及其版本号 |
| `list_topic_analysis` | 读取某个话题此前的快照，最新的在前 | 标记为只读。每条记录附带相对上一次运行的热度变化 |

服务端在存储前逐项校验字段，发现问题时拒绝整份快照并给出明确的原因：话题标题不存在、数值超出量程、阶段取值未知、日期格式有误、链接不是 `http` 或 `https`，或者话题关联了自己。

### 3 · 存储

PostgreSQL 中的一张表 `market_topic_snapshots`。每个话题每次运行一行，只增不改。各项数值读数是独立的列，由数据库约束限定取值范围；证据、关键声音、事件、关联和前身一起存放在一个 JSON 列里。删除话题时，其快照一并删除。

### 4 · 展示

页面只发一次请求 `GET /api/builder/topic-radar`，取回最近 100 天内至少有一份快照的全部话题，每个话题的序列按时间从早到晚排列。只有每个话题最新的那份快照带有完整的分析正文和证据列表；较早的快照只保留图表回放所需的内容（关联、事件、前身）。此后的全部图表计算都在浏览器里依据这一份响应完成。

## 快照字段

| 字段 | 取值 | 含义 |
|---|---|---|
| `platform` | grok、chatgpt、claude、gemini、other | 由哪个 AI 提交 |
| `sourceType` | social、news | 本次运行的侧重 |
| `attention` | 0 至 100 | 话题获得的讨论量或报道量 |
| `attentionBasis` | observed、estimated | 实际统计了帖子或文章数量时为 observed；否则为估算，页面上标注 "est." |
| `netSentiment` | −100 至 +100 | 讨论中看空与看多的净倾向 |
| `manipulationRisk` | low、medium、high | 是否存在协同发帖或推广迹象 |
| `stage` | standing、new、developing、active、fading、resolved | 话题所处的阶段：长期、新增、发酵中、活跃、降温、已结束 |
| `newVersion`、`versionTitle`、`versionReason` | 文本 | AI 判断核心论点已经变化时填写，随后由 HedgeHub 为版本编号 |
| `outlook` | 热度：rising、steady、fading · 情绪：improving、steady、worsening · 把握程度：low、medium、high · 理由 | AI 对未来五个交易日的方向判断 |
| `analysis` | 最多 4,000 字符 | 详细分析正文 |
| `confirmed`、`unconfirmed` | 各最多 6 条 | 证据，每条含内容、来源、日期和链接 |
| `voices` | 最多 6 个 | 推动话题的账号与媒体 |
| `events` | 最多 5 个 | 未来的关键日期 |
| `relations` | 最多 8 条 | 与其他话题或标的的关联：支持或对立，强度 1 至 100，理由，最多 3 个来源 |
| `predecessors` | 最多 5 个 | 本话题合并而来或拆分自的话题 |

## 页面

打开 **Main → Analysis → Topic radar**（地址 `/builder/radar`，在 Flex 中为 `/flex/radar`）。无需数据和账号即可查看：打开 `/builder/radar?demo=1`。界面文字为英文。

<img src="../../../images/product/main-topic-radar.png" alt="演示模式下的新闻话题跟踪页面：侧栏入口、来源与时间窗口选项、概览数字和主题热度流图" width="100%">

两个选项对四个视图同时生效：

- **Source（来源）**：All、Social media 或 News。同一个话题可以分别从社交和新闻两个角度分析，而两者的热度量程并不等同，所以一个话题每次只按一种来源读取。选择 All 时，取其最新快照的来源。
- **Window（时间窗口）**：30 天或 90 天。

概览一行依次是：已分析的话题数、窗口内的运行次数、最近一次运行及其平台、一周内热度上升 10 点以上的话题数，以及被标为高操纵风险的话题数。

在第一次分析运行之前，页面没有内容可画。这时页面会说明如何开始，并提供 **Preview with sample data**（用示例数据预览）。

### 主题热度流图

<img src="../../../images/product/topic-radar-stream.png" alt="主题热度流图：每个话题一条色带，按情绪着色，虚线标出事件" width="100%">

每条色带是一个话题。某一天的带宽，取当天结束时最新一次运行的热度指数；连续四天无人分析的话题归零，而不是无限期沿用旧值。热度最高的八个话题各占一条色带，其余合并为一条。颜色表示话题最新情绪的方向：+15 及以上为看多，−15 及以下为看空，其间为中性。虚线标出随快照提交的关键日期，最多四条，每天至多一条。

### 情绪与动量象限

<img src="../../../images/product/topic-radar-quadrant.png" alt="情绪与动量象限：一个话题的 30 天轨迹、模型区间、AI 方向判断和融合预测" width="100%">

每个气泡是一个话题最近一次运行的读数。

- **横轴**：热度动量，即当前热度指数减去七天前的指数。
- **纵轴**：净情绪。
- **大小**：热度指数。
- **琥珀色虚线环**：高操纵风险。

最近一次运行距今超过八天的话题不在这个视图里显示。

默认状态下，每个气泡只显示它的**模型区间**，即带阴影的锥形。鼠标指向气泡时，会加上它的 30 天轨迹（每次运行一个节点）、AI 的方向判断和融合后的预测。一次预测最多由三部分组成：

| 部分 | 内容 | 条件 |
|---|---|---|
| 趋势模型 | 对话题自身的热度和情绪做阻尼趋势指数平滑，向前推五次运行。锥形取自模型自身一步预测误差的离散程度：外层 80%，内层 50% | 至少三次运行 |
| AI 判断 | AI 对未来五个交易日给出的方向。提示词只要求 AI 给方向，所以变动幅度取这个话题自身五次运行的典型变动 | 最新快照带有方向判断 |
| 融合 | 以上两者的结合 | 有其中任意一项 |

趋势模型维护水平 $\ell$ 和趋势 $b$，以阻尼系数 $\phi$ 向前推 $h$ 次运行，因此每多推一步，新增的幅度都比上一步小：

$$\hat{y}_{t+h} = \ell_t + \left(\phi + \phi^2 + \dots + \phi^h\right) b_t$$

平滑参数取固定值 $\alpha = 0.5$ 、 $\beta = 0.3$ 、 $\phi = 0.85$ ，不做拟合，因为几十个数据点不足以支撑参数拟合。

融合点从模型的终点向 AI 的目标点移动，移动比例由 AI 自述的把握程度决定：

$$\mathrm{blend} = \mathrm{model} + w \cdot (\mathrm{AI} - \mathrm{model}) \qquad w = 0.3,\ 0.5,\ 0.7 \ \text{（把握程度 low、medium、high）}$$

当 AI 的目标点在两个轴上都落在模型的 80% 区间之内时，标注为 "consistent"（一致）；否则为 "diverges"（分歧）。这三个权重是凭判断选定的初始值，尚未依据实际结果校准。

### 关联网络图

<img src="../../../images/product/topic-radar-network.png" alt="关联网络图：打开的关联说明框，右侧为所选话题的明细" width="100%">

节点是按类别着色的空心环，连线为曲线。

| 节点 | 含义 |
|---|---|
| 红色菱形 | 当前选中的话题 |
| 紫色环 | 社交媒体话题 |
| 橙色环 | 新闻话题 |
| 绿色环 | 标的 |
| 灰色虚线环 | 关联中提到、但 HedgeHub 尚未收录的主题 |
| 灰色实线环 | HedgeHub 已有、但在当前视图中没有快照的话题 |

连线的颜色从 −1（对立）渐变到 +1（支持），粗细表示强度；数值等于方向乘以 AI 给出的强度再除以 100。配色有两套可选：蓝到粉，或红到绿。鼠标指向连线会弹出说明框，列出理由、方向、强度、由哪个话题的运行报告、首次观察到的时间、本次读数的时间，以及随关联提交的来源。当两个话题各自报告了指向对方的关联时，画出强度较高的一条，另一条在说明框中注明。

滑块按天回放整个窗口内的网络。节点位置在回放开始前一次算定，所以关联出现和增强时，节点不会移动。

在任一视图中选中一个话题，右侧面板即显示它的明细：最新读数、阶段和版本、AI 的方向判断与预测位置、分析正文、已证实与未证实的证据及来源链接、关键声音、关键日期和版本列表。

### 生命周期时间线

<img src="../../../images/product/topic-radar-timeline.png" alt="生命周期时间线：每个话题一条泳道，版本区段、合并与拆分连带，以及版本说明框" width="100%">

每个话题一条泳道，最早的在上，最多十条。泳道按 AI 开启的版本分段。每一段的颜色取这个版本最后一次运行时的阶段；鼠标指向时显示版本名称、起止时间、阶段、平台、运行次数以及开启这个版本的原因。仍在被分析的话题一直画到今天；不再被分析的话题止于它的最后一次运行。紫色连带把话题与它合并而来或拆分自的话题连在一起，菱形标出关键日期。

## 规则

- **快照不改动话题本身。** 权重、看多与看空评分、摘要和归档计时都不受影响，所以新闻话题跟踪不会改变任何对冲评分。
- **版本由 AI 主导。** AI 为第一版命名，并判断核心论点何时变化到需要开启新版本。HedgeHub 只负责编号并保存原因。
- **关联可以先于话题存在。** 指向 HedgeHub 尚未收录主题的关联会被保存，并以灰色节点显示；同名话题建立后，它自动归入这个话题。
- **估算值有标注。** 除非这次运行实际统计了帖子或文章数量，热度都标为 "est."。每一项预测都标明是预测，而非观察值。
- **示例数据有标注。** 演示模式和预览始终带有 "Sample data" 标记和提示。

## 配置

1. 启动 MCP 服务（可选的 Compose profile）并把它接入 AI 平台，见[部署说明](../../deployment.md#可选组件)和 `mcp-server/README.md`。
2. `MCP_ACCESS_TOKEN` 可以用逗号分隔填入多个密钥，这样每个 AI 平台可以各用一个。升级之后，请在 AI 平台上刷新连接器，确认它列出全部八个工具。
3. 在**后台 → Analysis tasks** 打开 **Topic radar** 分组，选择侧重、平台和语言，把提示词复制到 AI 平台。先手动运行一次并阅读结果，再设为定时任务。
4. 打开 **Main → Analysis → Topic radar**。流图和网络图在第一次运行后即有内容；同一话题累计三次运行后，才会出现模型区间。

这项功能需要 PostgreSQL 后端。使用 SQLite 时，页面会给出说明并保持为空。

## 代码位置

| 部分 | 文件 |
|---|---|
| 数据表 | `db/init/013_market_topic_snapshots.sql` |
| 校验与上限 | `shared/topicSnapshots.js` |
| MCP 工具 | `mcp-server/src/server.js` |
| API 路由 | `server/index.js`（`/api/gpt/market-topics/analysis`）、`server/builder/service.js`（`/api/builder/topic-radar`） |
| 提示词 | `shared/aiScheduleTemplates.js`、`shared/aiScheduleTemplates.zh.js` |
| 图表计算 | `shared/topicRadar.js` |
| 页面 | `src/builder/TopicRadar.jsx`、`src/builder/topicRadar.css` |
| 示例数据 | `shared/topicRadarSample.js` |
| 测试 | `tests/topicSnapshots.test.js`、`tests/topicRadar.test.js`、`tests/topicRadarApi.test.js`、`tests/marketTopicSnapshotsDb.test.js`、`tests/mcpTopicAnalysis.test.js` |
