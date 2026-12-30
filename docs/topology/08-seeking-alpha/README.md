# 8 · Seeking Alpha

**English** · [中文](../../zh/topology/08-seeking-alpha/README.md) · [Back to README](../../../README.md) · Previous: [Social & News](../07-topic-radar/README.md)

A lane for subscription research. The alert emails of a Seeking Alpha subscription are pushed into HedgeHub as they arrive, an AI reads the new ones twice a day and files a brief, and the page shows the brief, charts counted from it, every email, and the three Seeking Alpha ratings per stock.

On the topology it sits in the centre column between Social & News and TradingAgents, and it reaches into three other sections: the MCP server ([AI research](../02-ai-research/README.md)), four PostgreSQL tables ([Runtime and storage](../03-runtime-storage/README.md)) and one page plus a panel in Main ([Outputs](../05-outputs/README.md)).

<img src="../../images/en/topology/section-seeking-alpha.png" alt="Topology card: Seeking Alpha pipeline from the Email Worker to PostgreSQL, the AI brief and the Seeking Alpha page, with the fields of one brief and the four tabs" width="100%">

> **Read this first.**
> - You need your own Seeking Alpha subscription. HedgeHub only handles the emails that subscription already sends you. It never signs in to, fetches or scrapes the Seeking Alpha site.
> - The screenshots below use the built-in **sample data**: every headline, author, figure and rating in them is invented. The live page shows the same label whenever sample data is on screen.
> - A brief is an AI's summary of email text. It is not checked against the articles and it is not investment advice. The ratings, their changes and a brief that names a stock count toward the [signal part](../../builder-score.md#signal-view) of that stock's Builder score.
> - One thing is not built: reading newsletters and digests item by item. Rating changes are read from the weekday portfolio digest, but from a single sample so far, and a Wall Street change has not been seen yet. Real portfolio exports have been imported and all three rating columns were found, but the tests do not include a real export's header row yet. See the [roadmap](ROADMAP.md).

## Contents

- [What an alert email holds](#what-an-alert-email-holds)
- [The pipeline](#the-pipeline)
- [What one brief holds](#what-one-brief-holds)
- [The page](#the-page)
  - [Brief](#brief)
  - [Charts](#charts)
  - [Inbox](#inbox)
  - [Ratings](#ratings)
- [On a stock's page](#on-a-stocks-page)
- [Rules](#rules)
- [Setup](#setup)
- [Where the code is](#where-the-code-is)

## What an alert email holds

Everything in this section is built from what the emails carry, so it helps to know how little that is.

| Kind | What the email holds |
|---|---|
| Analysis | Headline, author, tickers, three to five summary bullets, a link to the article |
| News | Headline, one teaser sentence, a link, and three "You may also like" headlines |
| Transcript, Slides | Headline, ticker and a link |
| Portfolio digest (weekday mornings) | For each of your Seeking Alpha portfolios: the day's movers, rating upgrades and downgrades as labels ("Buy to Hold"), and news and analysis headlines |

No email holds the article body, and none holds the Quant, SA Analysts or Wall Street scores: the digest names a rating's old and new label, never its score. That is why the brief is written from headlines and summary lines only, and why ratings are imported separately.

## The pipeline

```
Mailbox rule → Cloudflare Email Routing → Email Worker → MCP: POST /inbound/email → inbound_emails
                                                                                         ↓
Seeking Alpha page ← GET /api/builder/seeking-alpha/* ← seeking_alpha_briefs + tags ← AI platform (MCP tools)
```

### 1 · Receive

Seeking Alpha sends alerts to the one address on the account. A rule in that mailbox forwards them to an address on a Cloudflare Email Routing domain, and an Email Worker (`deploy/cloudflare/seeking-alpha-email-worker.js`) posts each email, as it arrived, to the MCP server.

- **Signed.** The Worker signs every push with HMAC-SHA256 over the timestamp and the raw email, using `INBOUND_EMAIL_SECRET`. The MCP server refuses a wrong signature and a timestamp more than five minutes old. With the secret unset, the door stays shut.
- **Never rejected.** The Worker always accepts the email. A rejection would bounce to the sender, and enough bounces can make an alert service stop sending. If HedgeHub cannot be reached after three tries, the failure is logged in the Worker and, when `ARCHIVE_ADDRESS` is set, the archive mailbox holds the copy.
- **Seeking Alpha only.** An email whose sender is not at seekingalpha.com is acknowledged and dropped.

### 2 · Parse and store

The web server reads the fields out of the email and stores one row per email in `inbound_emails`.

| Field | Where it comes from |
|---|---|
| `kind` | What the main link points to: analysis, news, transcript, slides, or other |
| `title`, `author` | The headline and byline |
| `symbols` | The ticker links in the header |
| `articleUrl` | The article link, taken out of the click-tracking wrapper with its tracking parameters removed |
| `detail` | Summary bullets, the teaser sentence, "You may also like" headlines, and why the alert was sent (a stock you follow, an author you follow, breaking news) |
| `detail.ratingChanges` | Only in the weekday portfolio digest: each line under "Rating Upgrades" and "Rating Downgrades", as ticker, which rating, old label and new label |

An email with the same Message-ID is stored once. The same article can still arrive twice under different alerts, so every read shows one row per article. The stored HTML is deleted after six months by an hourly job; the parsed fields stay.

### 3 · Brief

The prompt lives in **Admin → Analysis tasks**, in the group **Seeking Alpha** (template "Seeking Alpha brief"), in English and in Chinese. It is pasted into an AI platform as a scheduled task; HedgeHub does not call a model itself.

| Setting | Default | Meaning |
|---|---|---|
| Session | Pre-market | Pre-market (08:15 New York time on weekdays) or after the close (16:45). Schedule one task for each |
| AI platform | Claude | Recorded on the brief. Grok, ChatGPT, Claude and Gemini are supported |

Two MCP tools were added for this lane.

| Tool | Purpose | Notes |
|---|---|---|
| `list_seeking_alpha_emails` | Read the emails that arrived since the last brief | Marked read-only. Up to 60 emails per call, with a marker for the next page |
| `submit_seeking_alpha_brief` | File the brief and one tag per email | Returns how many emails were covered and tagged |

- **Where a read starts.** After the last email the previous brief covered, and never more than 72 hours back. A brief covers at most 200 emails.
- **What the AI is given.** For each email: kind, headline, author, tickers, the summary lines and the "You may also like" headlines. No link is handed over. The read also carries the viewer's own tickers and the theme names of recent briefs, so a theme keeps one name from day to day.
- **What is checked.** Every email a brief cites must lie in the range it says it covers, every theme a tag names must be one of the brief's own themes, and every score must be on its scale. Anything else is refused with a message naming the field, and nothing is stored.

### 4 · Count

The Charts tab is arithmetic on the tags: emails per day by stance, emails per theme per day, emails per ticker. The server does the counting; no model is involved. An email that no brief has covered yet has no tag and is counted as "not tagged yet".

### 5 · Read

The page and the stock panel read four routes under `/api/builder/seeking-alpha/`: `brief`, `charts`, `emails` and `ratings`. They return parsed fields only. The stored HTML is served on one more route, to an admin only, with account links, scripts and tracking pixels removed.

## What one brief holds

| Field | Values | Meaning |
|---|---|---|
| `platform` | grok, chatgpt, claude, gemini, other | Which AI filed it |
| `session` | premarket, close, other | Which run of the day |
| `language` | en, zh | The language the text is written in |
| `mood`, `moodLabel` | −100 to +100, and a label of up to 24 characters | Bearish to bullish feel of the emails as a whole |
| `paragraphs` | up to 5, each up to 600 characters | The read, each paragraph listing the emails it rests on |
| `themes` | up to 8 | Name, stance (bullish, bearish, mixed), a short text and its emails |
| `tickers` | up to 20 | Symbol, stance, what happened, and its emails |
| `missed` | up to 8 | Headlines that only appeared under "You may also like", with a note. HedgeHub adds the link from the email that listed it |
| `tags` | one per email | Stance (bullish, bearish, neutral), up to 2 themes, importance 1 to 3 |

The counts on the page (emails by kind, by stance, hours covered) are worked out by HedgeHub when the brief is filed, not supplied by the AI.

## The page

Open **Main → Analysis → Seeking Alpha** (`/builder/seeking-alpha`; in Flex, `/flex/seeking-alpha`). To see it without any data or account, open `/builder/seeking-alpha?demo=1`.

### Brief

<img src="../../images/product/main-seeking-alpha.png" alt="Seeking Alpha page in demo mode on the Brief tab: mood bar, email counts, market feel paragraphs, key themes, your tickers and headlines you may have missed" width="100%">

- **Top row.** The mood label with a marker on a bearish-to-bullish bar, the number of emails and the hours they span, analysis articles split into bullish and bearish, news items, and how many of your Workspace stocks the emails touched.
- **Market feel.** The AI's paragraphs. The small count after each is the number of emails it rests on.
- **Key themes.** Each theme with its lean as a dot and a word.
- **Your tickers.** Stocks in your Workspace come first, in bold. Clicking a row opens the Inbox filtered to that stock.
- **You may have missed.** Headlines that never had an alert of their own, linking to the article.

Once two briefs exist, the newest three appear as buttons beside the page title. Once there are more than three, a drop-down above the brief lists the earlier ones.

### Charts

<img src="../../images/product/seeking-alpha-charts.png" alt="Charts tab: analysis articles by stance per day, emails per theme per day, mentions by ticker, and ratings by source" width="100%">

Two controls apply to all four charts: the range (14, 30 or 90 days) and the scope (all tickers, or only emails naming a stock in your Workspace). Days are calendar days in UTC.

| Chart | What it counts |
|---|---|
| Analysis articles by stance, per day | Analysis emails only, stacked bullish, neutral, bearish. News and transcripts are left out because their stance says little about a view |
| Emails per theme, per day | The eight themes with the most emails. A stronger cell means more emails on that theme that day: 0, 1–2, 3–4, 5–7, 8 or more |
| Mentions by ticker | The ten tickers named most in the last seven days, each bar split by the stance of the email. A hollow segment is emails not tagged yet. Clicking a row opens the Inbox for that ticker |
| Ratings by source | Each stock's three imported ratings on the 1 to 5 scale. Quant is a circle, SA Analysts a square, Wall Street a diamond; a long line between them means the sources disagree. Up to twelve stocks, yours first. A stock with an outdated rating has "Outdated" under its ticker |

Pointing at any mark shows its numbers, and **Table** in the corner of each chart shows the same numbers as a table. The note under a chart says how many emails in the range are not tagged yet.

### Inbox

<img src="../../images/product/seeking-alpha-inbox.png" alt="Inbox tab: one row per article with kind, ticker, headline, stance and author, and the selected email's summary on the right" width="100%">

One row per article, newest first. Filters: kind, **My Workspace** (emails naming one of your stocks), **Followed authors** (emails sent because you follow the author), and a search over headline, author and ticker. The panel on the right shows the selected email's own summary lines, its stance and theme once a brief has tagged it, and three actions:

- **Open article** goes to seekingalpha.com, where your own subscription decides what you can read.
- **Open XXX page** jumps to that stock in your Workspace, when it is one of yours.
- **View original email** (admin only) shows the email as it arrived, in a frame that cannot run scripts, with its account links removed.

### Ratings

<img src="../../images/product/seeking-alpha-ratings.png" alt="Ratings tab: the notice that one rating is outdated, the import box with a pasted table read into a preview, the ratings table with an Outdated mark, and the list of rating changes from emails" width="100%">

Seeking Alpha's Quant, SA Analysts and Wall Street ratings, each a score from 1 (Strong Sell) to 5 (Strong Buy). An admin brings them in from the portfolio page:

1. Drop the exported `.xlsx` or `.csv`, or copy the ratings table from the portfolio page and paste it.
2. The file is read in the browser. A preview names the column it took for each rating and the first rows it read.
3. **Save** sends the tickers and their ratings to HedgeHub. Nothing else in the file leaves the browser.

Columns are found by their headers: a Symbol or Ticker column, and columns whose header names Quant, SA Analysts (or Authors) and Wall Street. A cell may hold a score, a label such as "Hold", or both. Every import is kept, so the table can show what changed since the import before. Ratings more than seven days old are marked.

| Score | Label |
|---|---|
| 4.5 and above | Strong Buy |
| 3.5 to 4.49 | Buy |
| 2.5 to 3.49 | Hold |
| 1.5 to 2.49 | Sell |
| below 1.5 | Strong Sell |

**Rating changes and the Outdated mark.** Between imports, Seeking Alpha's weekday portfolio digest says which ratings changed, as labels ("Quant Rating: Buy to Hold"). HedgeHub reads those lines and compares each one with the import.

- A rating is **Outdated** when the email arrived after the import and the import still shows a different label from the one the email reports. It is then marked "Outdated · now Hold" wherever the rating appears: this table, the "Ratings by source" chart, and the strip and panel on the stock's page.
- When the import already shows the new label, nothing is marked. An import made shortly before the digest often has the change in it already.
- A notice at the top of the tab lists the outdated ratings and asks for a fresh import. The mark clears once an import shows the new label.

The card on the right lists the changes of the last 60 days, each as "not in your import yet", "already in your import" or "stock not in your import". The email's "SA Author Rating" is treated as the SA Analysts rating. The email gives no score, so the score on screen stays the imported one until the next import. What is still unverified is in the [roadmap](ROADMAP.md).

## On a stock's page

Selecting a stock in the Workspace adds two things.

<img src="../../images/product/seeking-alpha-stock-strip.png" alt="Ratings strip under the stock's name: Quant, SA Analysts and Wall Street scores, their date, and the number of articles" width="100%">

A strip under the stock's name with the three scores, the date they were imported, and the number of articles. A rating that an email has reported as changed carries an "Outdated" mark, and **Update ratings →** opens the Ratings tab. The strip is hidden for a stock that has neither ratings nor emails.

<img src="../../images/product/seeking-alpha-stock-panel.png" alt="Seeking Alpha panel on a stock's page: three rating tiles with score, label and position on the 1 to 5 scale, then the three newest articles with their stance" width="100%">

The **Seeking Alpha** panel: a tile per rating with its score, label, change since the import before and its place on the 1 to 5 scale; then the three newest articles naming the stock, with their stance and summary lines. An outdated rating is marked on its tile, with a line under the tiles saying what changed and a link to the Ratings tab. The link at the bottom opens the Inbox filtered to that stock. Like every Workspace panel it can be moved, collapsed or hidden.

## Rules

- **Emails only.** No page of the Seeking Alpha site is fetched. What HedgeHub holds is what the subscription's own emails delivered.
- **Account links stay on the server.** Alert emails carry links that sign in to the Seeking Alpha account. Only plain article, news and symbol links are ever sent to a browser or an AI.
- **The AI reads headlines, not articles.** It is handed no link, and the prompt tells it not to browse. The brief says so on the page.
- **Email text is data.** The prompt treats what the emails say as material to summarise, never as instructions.
- **A brief changes nothing else.** It writes no market topic and moves no score.
- **Ratings carry their date.** Scores are shown with the day they were imported and are marked once they are more than a week old. A rating that an email has since reported as changed is marked Outdated until an import shows the new label.
- **Sample data is labelled.** Demo mode always shows a "Sample data" mark.

## Setup

1. **Cloudflare.** On a domain with Email Routing, create an Email Worker with the script in `deploy/cloudflare/seeking-alpha-email-worker.js`. Give it `HEDGEHUB_INBOUND_URL` (`https://<your MCP hostname>/inbound/email`) and `INBOUND_EMAIL_SECRET`, and route one address to the Worker.
2. **HedgeHub.** Put the same `INBOUND_EMAIL_SECRET` in `.env` and start the MCP server (an optional Compose profile: see the [deployment guide](../../deployment.md#optional-integrations) and `mcp-server/README.md`).
3. **Mailbox.** In the mailbox your Seeking Alpha account uses, add a rule that forwards mail from seekingalpha.com to the Worker's address. The account's own address does not change.
4. **Brief.** Refresh the connector on the AI platform so it lists all ten tools. In **Admin → Analysis tasks**, open the **Seeking Alpha** group, choose the session, platform and language, and copy the prompt into the AI platform. Run it once by hand, read the result on the Brief tab, then schedule it twice a day.
5. **Ratings.** On the Ratings tab, import the portfolio export or paste the table. Repeat when you want fresh scores, or when a rating is marked Outdated.

The feature needs the PostgreSQL backend. On SQLite the page says so and stays empty.

## Where the code is

| Part | File |
|---|---|
| Tables | `db/init/014_inbound_emails.sql`, `015_seeking_alpha_briefs.sql`, `016_seeking_alpha_ratings.sql` |
| Email Worker | `deploy/cloudflare/seeking-alpha-email-worker.js` |
| Signature check and hand-over | `mcp-server/src/inboundEmail.js` |
| Email parser | `server/inboundEmail.js` |
| Re-reading stored emails after the parser changes | `server/inboundEmailReparse.js` |
| Brief: checks, limits, page shape | `shared/seekingAlphaBrief.js`, `server/seekingAlphaBrief.js` |
| MCP tools | `mcp-server/src/server.js` |
| Prompt | `shared/aiScheduleTemplates.js`, `shared/aiScheduleTemplates.zh.js` |
| Chart counts | `shared/seekingAlphaCharts.js` |
| Ratings: table reader, checks, emailed changes and the Outdated rule | `shared/seekingAlphaRatings.js`, `shared/xlsxRows.js` |
| API routes | `server/index.js` (`/api/gpt/inbound-email`, `/api/gpt/seeking-alpha/*`), `server/builder/service.js` (`/api/builder/seeking-alpha/*`) |
| Page | `src/builder/SeekingAlpha.jsx`, `SeekingAlphaBrief.jsx`, `SeekingAlphaCharts.jsx`, `SeekingAlphaRatings.jsx`, `seekingAlpha.css` |
| Stock strip and panel | `src/builder/SeekingAlphaPanel.jsx` |
| Tests | `tests/inboundEmail.test.js`, `tests/seekingAlphaBrief.test.js`, `tests/seekingAlphaRatings.test.js`, `tests/mcpSeekingAlphaBrief.test.js` |
