# 8 · Seeking Alpha

[English](../../../topology/08-seeking-alpha/README.md) · **中文** · [返回首页](../../README.md) · 上一部分：[社交媒体与新闻](../07-topic-radar/README.md)

订阅研究专线。Seeking Alpha 订阅发出的提醒邮件一到就推送进 HedgeHub，AI 每天两次阅读新邮件并提交一份简报；页面展示这份简报、由标签统计出的图表、每一封邮件，以及每只股票的三项 Seeking Alpha 评级。

在拓扑中，它位于中间一列，在“社交媒体与新闻”与 TradingAgents 之间，并与另外三个部分相连：MCP 服务（[AI 研究](../02-ai-research/README.md)）、PostgreSQL 中的四张表（[运行与存储](../03-runtime-storage/README.md)），以及 Main 中的一个页面和一个面板（[输出](../05-outputs/README.md)）。

<img src="../../../images/zh/topology/section-seeking-alpha.png" alt="拓扑卡片：Seeking Alpha 流程，从邮件 Worker 经 PostgreSQL、AI 简报到 Seeking Alpha 页面，以及一份简报的字段和页面的四个标签" width="100%">

> **注意。**
> - 需要你自己的 Seeking Alpha 订阅。HedgeHub 只处理这份订阅本来就会发给你的邮件，从不登录、读取或抓取 Seeking Alpha 网站。
> - 下面的截图使用内置的**示例数据**：其中的标题、作者、数字和评级全部是虚构的。线上页面在显示示例数据时会带同样的标记。
> - 简报是 AI 对邮件文字的归纳，没有对照文章原文核对，也不构成投资建议。评级、评级变动，以及点名某只股票的简报，会计入该股票 [Builder 评分](../../builder-score.md)的信号部分。
> - 有一件事尚未完成：逐条读取新闻简报类邮件。评级变动已经能从工作日的组合汇总邮件中读出，但目前只有一封样本，Wall Street 评级的变动还没有出现过。真实的组合导出文件已经导入过，三项评级列都能识别，但测试里还没有加入真实导出文件的表头行。见[后续安排](ROADMAP.md)。

界面文字为英文，下文在首次出现时附中文说明。

## 目录

- [提醒邮件里有什么](#提醒邮件里有什么)
- [流程](#流程)
- [简报字段](#简报字段)
- [页面](#页面)
  - [Brief（简报）](#brief简报)
  - [Charts（图表）](#charts图表)
  - [Inbox（收件箱）](#inbox收件箱)
  - [Ratings（评级）](#ratings评级)
- [股票页面上的内容](#股票页面上的内容)
- [规则](#规则)
- [配置](#配置)
- [代码位置](#代码位置)

## 提醒邮件里有什么

这一部分的所有内容都来自邮件本身，所以先说明邮件里的信息有多少。

| 类型 | 邮件内容 |
|---|---|
| Analysis（分析文章） | 标题、作者、股票代码、三到五条要点、文章链接 |
| News（新闻） | 标题、一句导语、链接，以及三条 "You may also like" 推荐标题 |
| Transcript（电话会记录）、Slides（演示材料） | 标题、股票代码和链接 |
| 组合汇总邮件（工作日早间） | 按你的每个 Seeking Alpha 组合列出：当日涨跌幅居前的股票、评级上调和下调（只有标签，如 "Buy to Hold"），以及新闻和分析文章的标题 |

邮件里没有文章正文，也没有 Quant、SA Analysts、Wall Street 三项评分：汇总邮件只写评级变动前后的标签，不带分数。因此简报只根据标题和要点写成，评级则需要另行导入。

## 流程

```
邮箱转发规则 → Cloudflare Email Routing → 邮件 Worker → MCP：POST /inbound/email → inbound_emails
                                                                                      ↓
Seeking Alpha 页面 ← GET /api/builder/seeking-alpha/* ← seeking_alpha_briefs 与标签 ← AI 平台（MCP 工具）
```

### 1 · 接收

Seeking Alpha 把提醒发到账户登记的那个邮箱。在该邮箱里设一条规则，把这些邮件转发到 Cloudflare Email Routing 域名下的一个地址；邮件 Worker（`deploy/cloudflare/seeking-alpha-email-worker.js`）再把每封邮件原样推送到 MCP 服务。

- **带签名。** Worker 用 `INBOUND_EMAIL_SECRET` 对时间戳和邮件原文做 HMAC-SHA256 签名。签名不对，或时间戳超过五分钟，MCP 服务一律拒收。未设置密钥时，这个入口保持关闭。
- **从不拒收邮件。** Worker 总是收下邮件。拒收会退信给发件方，退信多了，提醒服务可能停止发送。如果重试三次仍无法送达 HedgeHub，失败会记入 Worker 日志；设置了 `ARCHIVE_ADDRESS` 时，归档邮箱里留有这封邮件的副本。
- **只收 Seeking Alpha。** 发件人不属于 seekingalpha.com 的邮件，确认收到后即丢弃。

### 2 · 解析与存储

web 服务从邮件中读出各个字段，每封邮件在 `inbound_emails` 表里存为一行。

| 字段 | 来源 |
|---|---|
| `kind` | 由主链接指向的内容决定：analysis、news、transcript、slides 或 other |
| `title`、`author` | 标题和署名 |
| `symbols` | 邮件头部的股票代码链接 |
| `articleUrl` | 文章链接：从点击统计的跳转链接中取出，并去掉跟踪参数 |
| `detail` | 要点、导语、"You may also like" 标题，以及发送原因（你关注的股票、你关注的作者、突发新闻） |
| `detail.ratingChanges` | 只出现在工作日的组合汇总邮件中："Rating Upgrades" 和 "Rating Downgrades" 下的每一条，含股票代码、哪项评级、原标签和新标签 |

Message-ID 相同的邮件只存一次。同一篇文章仍可能因不同的提醒到达两次，所以每次读取都按文章合并为一行。邮件的 HTML 原文由每小时运行一次的任务在六个月后删除，解析出的字段保留。

### 3 · 简报

提示词在**后台 → Analysis tasks** 的 **Seeking Alpha** 分组里（模板 "Seeking Alpha brief"），有英文和中文两个版本。把它粘贴到 AI 平台设为定时任务即可；HedgeHub 自己不调用模型。

| 选项 | 默认值 | 含义 |
|---|---|---|
| Session（时段） | Pre-market | 盘前（工作日纽约时间 08:15）或收盘后（16:45），两个时段各设一个任务 |
| AI platform（平台） | Claude | 记录在简报上。支持 Grok、ChatGPT、Claude 和 Gemini |

这条专线新增了两个 MCP 工具。

| 工具 | 用途 | 说明 |
|---|---|---|
| `list_seeking_alpha_emails` | 读取上一份简报之后到达的邮件 | 标记为只读。每次最多 60 封，并给出下一页的起点 |
| `submit_seeking_alpha_brief` | 提交简报，并给每封邮件一个标签 | 返回覆盖和标注的邮件数量 |

- **读取的起点。** 从上一份简报覆盖的最后一封邮件之后开始，最多回看 72 小时。一份简报最多覆盖 200 封邮件。
- **交给 AI 的内容。** 每封邮件的类型、标题、作者、股票代码、要点和 "You may also like" 标题，不含任何链接。读取结果还带有用户自己的股票列表，以及近期简报用过的主题名称，使同一个主题每天沿用同一个名字。
- **提交时的检查。** 简报引用的每封邮件必须在它声明的覆盖范围内，标签里的主题必须是这份简报自己列出的主题，各项分数必须在规定范围内。不符合时整份拒收，错误信息会指出具体字段，不保存任何内容。

### 4 · 统计

Charts 标签只对这些标签做计数：每天各种多空判断的邮件数、每个主题每天的邮件数、每只股票的邮件数。计数由服务器完成，不经过模型。还没有被任何简报覆盖的邮件没有标签，单独计为 "not tagged yet"（尚未标注）。

### 5 · 展示

页面和股票面板读取 `/api/builder/seeking-alpha/` 下的四个接口：`brief`、`charts`、`emails` 和 `ratings`，返回的都是解析后的字段。邮件 HTML 原文由另一个接口提供，仅管理员可用，并且先去掉账户链接、脚本和跟踪像素。

## 简报字段

| 字段 | 取值 | 含义 |
|---|---|---|
| `platform` | grok、chatgpt、claude、gemini、other | 提交简报的 AI 平台 |
| `session` | premarket、close、other | 当天的哪个时段 |
| `language` | en、zh | 正文使用的语言 |
| `mood`、`moodLabel` | −100 至 +100，以及不超过 24 个字符的标签 | 这批邮件整体偏空还是偏多 |
| `paragraphs` | 最多 5 段，每段不超过 600 个字符 | 正文，每段列出所依据的邮件 |
| `themes` | 最多 8 个 | 名称、多空判断（bullish、bearish、mixed）、一段说明和对应的邮件 |
| `tickers` | 最多 20 只 | 代码、多空判断、发生了什么，以及对应的邮件 |
| `missed` | 最多 8 条 | 只出现在 "You may also like" 里的标题，附一句说明。链接由 HedgeHub 从列出它的邮件中补上 |
| `tags` | 每封邮件一个 | 多空判断（bullish、bearish、neutral）、最多 2 个主题、重要度 1 至 3 |

页面上的各项计数（按类型和多空统计的邮件数、覆盖的小时数）由 HedgeHub 在收到简报时计算，不由 AI 提供。

## 页面

打开 **Main → Analysis → Seeking Alpha**（地址 `/builder/seeking-alpha`，在 Flex 中为 `/flex/seeking-alpha`）。无需数据和账号即可查看：打开 `/builder/seeking-alpha?demo=1`。

### Brief（简报）

<img src="../../../images/product/main-seeking-alpha.png" alt="演示模式下的 Seeking Alpha 页面 Brief 标签：情绪条、邮件计数、市场感觉段落、关键主题、你的股票和可能错过的标题" width="100%">

- **顶部一行。** 情绪标签及其在空到多刻度条上的位置、邮件数量和时间跨度、分析文章中看多和看空各几篇、新闻条数，以及这批邮件涉及你 Workspace 中的几只股票。
- **Market feel（市场感觉）。** AI 写的段落，每段末尾的小数字是它所依据的邮件数。
- **Key themes（关键主题）。** 每个主题及其倾向，用圆点和文字同时标出。
- **Your tickers（你的股票）。** Workspace 中的股票排在前面并加粗。点击某一行会打开 Inbox 并筛选到该股票。
- **You may have missed（可能错过）。** 没有单独发过提醒的标题，可点击前往文章。

有两份以上简报后，最新的三份会以按钮形式出现在页面标题旁；超过三份时，简报上方另有下拉列表可选更早的简报。

### Charts（图表）

<img src="../../../images/product/seeking-alpha-charts.png" alt="Charts 标签：每日分析文章的多空分布、每个主题每日的邮件数、各股票被提及次数，以及三个来源的评级对比" width="100%">

两个选项对四张图同时生效：时间范围（14、30 或 90 天）和范围（全部股票，或只看提到你 Workspace 股票的邮件）。日期按 UTC 自然日划分。

| 图表 | 统计内容 |
|---|---|
| Analysis articles by stance, per day（每日分析文章的多空分布） | 只统计分析文章，按看多、中性、看空堆叠。新闻和电话会记录的多空标签不代表观点，因此不计入 |
| Emails per theme, per day（每个主题每日的邮件数） | 邮件最多的八个主题。格子颜色越深，当天该主题的邮件越多，分为 0、1–2、3–4、5–7、8 及以上五档 |
| Mentions by ticker（各股票被提及次数） | 最近七天被提及最多的十只股票，每条按邮件的多空判断分段，空心段表示尚未标注的邮件。点击某一行会打开 Inbox 并筛选到该股票 |
| Ratings by source（三个来源的评级） | 每只股票导入的三项评级，标在 1 到 5 的刻度上：Quant 为圆形，SA Analysts 为方形，Wall Street 为菱形。三者之间的连线越长，说明来源之间分歧越大。最多十二只，你的股票优先。评级已过期的股票，代码下方标有 "Outdated" |

鼠标指向任何一个图形都会显示对应的数字；每张图右上角的 **Table** 可切换为表格，数字相同。图下方的说明会写明该范围内还有多少封邮件尚未标注。

### Inbox（收件箱）

<img src="../../../images/product/seeking-alpha-inbox.png" alt="Inbox 标签：每篇文章一行，含类型、股票代码、标题、多空判断和作者，右侧是所选邮件的要点" width="100%">

每篇文章一行，最新的在前。筛选条件有：类型、**My Workspace**（提到你的股票的邮件）、**Followed authors**（因你关注作者而发来的邮件），以及对标题、作者和股票代码的搜索。右侧面板显示所选邮件自带的要点，被简报标注后还会显示多空判断和主题，另有三个操作：

- **Open article**：前往 seekingalpha.com，能读到多少内容由你自己的订阅决定。
- **Open XXX page**：该股票在你的 Workspace 中时，跳转到它的页面。
- **View original email**（仅管理员）：显示邮件原貌，放在不能运行脚本的框架里，账户链接已去掉。

### Ratings（评级）

<img src="../../../images/product/seeking-alpha-ratings.png" alt="Ratings 标签：一项评级已过期的提示、导入框中粘贴的表格及读取预览、带有 Outdated 标记的评级表，以及邮件中的评级变动列表" width="100%">

Seeking Alpha 的 Quant、SA Analysts 和 Wall Street 三项评级，每项是 1（Strong Sell）到 5（Strong Buy）的分数。由管理员从组合页面导入：

1. 拖入导出的 `.xlsx` 或 `.csv` 文件，或者在组合页面复制评级表格后粘贴进来。
2. 文件在浏览器里读取。预览会写明每项评级取自哪一列，以及读到的前几行。
3. 点击 **Save** 后，只有股票代码和评级发送到 HedgeHub，文件中的其他内容不会离开浏览器。

列是按表头识别的：一列 Symbol 或 Ticker，以及表头中含有 Quant、SA Analysts（或 Authors）、Wall Street 的列。单元格可以是分数、"Hold" 这样的标签，或两者都有。每次导入都会保留，因此表格可以显示相比上一次导入的变化。超过七天的评级会被标出。

| 分数 | 标签 |
|---|---|
| 4.5 及以上 | Strong Buy |
| 3.5 至 4.49 | Buy |
| 2.5 至 3.49 | Hold |
| 1.5 至 2.49 | Sell |
| 低于 1.5 | Strong Sell |

**评级变动与 Outdated（已过期）标记。** 两次导入之间，Seeking Alpha 工作日的组合汇总邮件会列出哪些评级变了，写的是标签（如 "Quant Rating: Buy to Hold"）。HedgeHub 读出这些内容，逐条与导入的评级比较。

- 邮件晚于导入，并且导入里的标签与邮件所说的新标签不同，这项评级就算**已过期**。凡是显示该评级的地方都会标出 "Outdated · now Hold"：这张表、"Ratings by source" 图，以及股票页面上的评级条和面板。
- 导入里已经是新标签时不做标记。在汇总邮件到达前不久做的导入，往往已经包含这次变动。
- 标签页顶部有一条提示，列出已过期的评级，并建议重新导入。新的导入显示出新标签后，标记自动消失。

右侧的卡片列出最近 60 天的变动，每条注明 "not in your import yet"（尚未在导入中）、"already in your import"（已在导入中）或 "stock not in your import"（该股票不在导入中）。邮件里的 "SA Author Rating" 按 SA Analysts 评级处理。邮件不带分数，所以在下一次导入之前，界面上的分数仍是导入时的分数。尚未验证的事项见[后续安排](ROADMAP.md)。

## 股票页面上的内容

在 Workspace 中选中一只股票后，页面会多出两处内容。

<img src="../../../images/product/seeking-alpha-stock-strip.png" alt="股票名称下方的评级条：Quant、SA Analysts、Wall Street 三项分数、日期和文章数量" width="100%">

股票名称下方的一行：三项分数、导入日期和文章数量。邮件报告过变动的评级带有 "Outdated" 标记，点击 **Update ratings →** 会打开 Ratings 标签。既没有评级也没有邮件的股票不显示这一行。

<img src="../../../images/product/seeking-alpha-stock-panel.png" alt="股票页面上的 Seeking Alpha 面板：三个评级方块，各含分数、标签和在 1 到 5 刻度上的位置，下面是最新三篇文章及其多空判断" width="100%">

**Seeking Alpha** 面板：每项评级一个方块，含分数、标签、相比上一次导入的变化，以及在 1 到 5 刻度上的位置；下面是提到该股票的最新三篇文章，附多空判断和要点。已过期的评级会在对应的方块上标出，方块下方另有一行说明变动内容，并附前往 Ratings 标签的链接。底部的链接会打开 Inbox 并筛选到该股票。和 Workspace 的其他面板一样，它可以移动、折叠或隐藏。

## 规则

- **只用邮件。** 不抓取 Seeking Alpha 网站的任何页面。HedgeHub 里的内容，就是订阅邮件送来的内容。
- **账户链接留在服务器。** 提醒邮件里带有可以直接登录 Seeking Alpha 账户的链接。发给浏览器或 AI 的只有文章、新闻和股票页面的普通链接。
- **AI 读的是标题，不是文章。** 交给它的内容里没有链接，提示词也要求它不去浏览网站。页面上的简报带有这条说明。
- **邮件文字只是数据。** 提示词把邮件里的话当作待归纳的材料，不当作指令。
- **简报不改动其他数据。** 它不写入市场话题，也不影响任何评分。
- **评级带有日期。** 分数旁标明导入的日期，超过一周会被标出。邮件报告过变动的评级标为 Outdated，直到新的导入显示出新标签。
- **示例数据有标注。** 演示模式始终带有 "Sample data" 标记。

## 配置

1. **Cloudflare。** 在已启用 Email Routing 的域名上，用 `deploy/cloudflare/seeking-alpha-email-worker.js` 创建一个邮件 Worker，为它设置 `HEDGEHUB_INBOUND_URL`（`https://<你的 MCP 域名>/inbound/email`）和 `INBOUND_EMAIL_SECRET`，并把一个地址路由到这个 Worker。
2. **HedgeHub。** 把同一个 `INBOUND_EMAIL_SECRET` 写入 `.env`，并启动 MCP 服务（可选的 Compose profile，见[部署说明](../../deployment.md#可选组件)和 `mcp-server/README.md`）。
3. **邮箱。** 在 Seeking Alpha 账户使用的邮箱里添加一条规则，把来自 seekingalpha.com 的邮件转发到 Worker 的地址。账户登记的邮箱不需要更改。
4. **简报。** 在 AI 平台上刷新连接器，确认它列出全部十个工具。在**后台 → Analysis tasks** 打开 **Seeking Alpha** 分组，选择时段、平台和语言，把提示词复制到 AI 平台。先手动运行一次，在 Brief 标签查看结果，再设为每天两次的定时任务。
5. **评级。** 在 Ratings 标签导入组合导出文件，或粘贴表格。需要更新分数，或有评级被标为 Outdated 时，再导入一次。

这项功能需要 PostgreSQL 后端。使用 SQLite 时，页面会给出说明并保持为空。

## 代码位置

| 部分 | 文件 |
|---|---|
| 数据表 | `db/init/014_inbound_emails.sql`、`015_seeking_alpha_briefs.sql`、`016_seeking_alpha_ratings.sql` |
| 邮件 Worker | `deploy/cloudflare/seeking-alpha-email-worker.js` |
| 签名校验与转交 | `mcp-server/src/inboundEmail.js` |
| 邮件解析 | `server/inboundEmail.js` |
| 解析程序更新后重读已存邮件 | `server/inboundEmailReparse.js` |
| 简报：校验、上限、页面数据 | `shared/seekingAlphaBrief.js`、`server/seekingAlphaBrief.js` |
| MCP 工具 | `mcp-server/src/server.js` |
| 提示词 | `shared/aiScheduleTemplates.js`、`shared/aiScheduleTemplates.zh.js` |
| 图表计数 | `shared/seekingAlphaCharts.js` |
| 评级：表格读取、校验、邮件中的变动与过期判定 | `shared/seekingAlphaRatings.js`、`shared/xlsxRows.js` |
| API 路由 | `server/index.js`（`/api/gpt/inbound-email`、`/api/gpt/seeking-alpha/*`）、`server/builder/service.js`（`/api/builder/seeking-alpha/*`） |
| 页面 | `src/builder/SeekingAlpha.jsx`、`SeekingAlphaBrief.jsx`、`SeekingAlphaCharts.jsx`、`SeekingAlphaRatings.jsx`、`seekingAlpha.css` |
| 股票页面的评级条与面板 | `src/builder/SeekingAlphaPanel.jsx` |
| 测试 | `tests/inboundEmail.test.js`、`tests/seekingAlphaBrief.test.js`、`tests/seekingAlphaRatings.test.js`、`tests/mcpSeekingAlphaBrief.test.js` |
