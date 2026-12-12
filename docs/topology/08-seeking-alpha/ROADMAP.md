# Seeking Alpha · roadmap

**English** · [中文](../../zh/topology/08-seeking-alpha/ROADMAP.md) · [Back to Seeking Alpha](README.md)

What was designed for this section and is not built, and what is still unverified. Nothing here has a committed date.

## 1. Rating changes from emails: what is still open

**Today.** Built. The weekday portfolio digest ("Pre-market summary on your portfolios") lists rating upgrades and downgrades per portfolio, as labels. HedgeHub reads them, lists them on the Ratings tab, and marks an imported rating as Outdated when the email is newer than the import and reports a different label. See [Ratings](README.md#ratings).

**Still unverified.**

- **One sample.** The reader was written from the single digest that had arrived (11 December 2026, three changes). Whether the layout holds from day to day has not been observed.
- **Wall Street changes.** None has appeared in a digest yet. The reader expects the same layout with a rating name containing "Wall Street". A rating name it does not recognise is still listed under its own name, but marks nothing as outdated.
- **"SA Author Rating".** It is treated as the SA Analysts rating. This is an assumption from the names; the email does not say so.
- **Repeats.** If a digest repeats the previous day's change, the repeat is dropped. Whether digests repeat has not been seen.
- **Separate alerts.** No rating-change alert has arrived as an email of its own. If Seeking Alpha sends one, it needs its own reader.

**To decide.**

- The email gives a label and no score, so an outdated rating keeps showing the imported score with the new label next to it. Whether the old score should be hidden instead.
- Whether the AI brief should mention a rating change on a stock in the Workspace.

## 2. Newsletters and digests

**Today.** The parser knows four kinds of alert: analysis, news, transcript and slides. Anything else from Seeking Alpha is stored as "other" with its subject line, and the brief receives only that headline. The one exception is the rating changes in the weekday portfolio digest (item 1).

**Idea.** Read the daily and weekly digests (for example a morning market newsletter) into their separate items, so each item can be tagged and counted like an alert.

**To decide before building.**

- Which newsletters the subscription actually sends, and whether their items repeat articles that already arrived as alerts.
- Whether a digest item counts as an email in the charts, or is kept out so one long newsletter does not swamp a day.

## 3. Portfolio export columns

**Today.** The import finds its columns by header text: a Symbol or Ticker column, and headers naming Quant, SA Analysts (or Authors) and Wall Street. Real portfolio exports have now been imported: nine files on 11 December 2026, 96 rows in all. The header matching found all three rating columns in every file without being changed. A few stocks came in with one of the three scores empty; those have not been compared with the site yet. The preview still names every column it took before anything is saved.

**Left to do.**

- The tests still use hand-made files and pasted tables. Add a real export's header row, with invented values, so a later change to the matching cannot break it unnoticed.
- Compare the stocks that have an empty score with the Seeking Alpha site, to confirm the site shows no rating there either.

**To decide.**

- Whether to import more columns later (for example the factor grades). They are ignored today.

## 4. Still unverified

- **Scheduled runs on each AI platform.** The brief prompt has been run by hand. Whether each platform's scheduler keeps the connector's two new tools available on an unattended run has not been observed over several days.
- **Theme names over time.** The read hands the AI the theme names of recent briefs so a theme keeps one name. How well that holds over weeks, and across the English and Chinese prompts, has not been measured. A renamed theme shows as two rows in the "Emails per theme" chart.
- **Volume.** The limits (60 emails per read, 200 per brief, a 72-hour look-back) were sized for a few dozen alerts a day. A subscription that follows many more stocks may need a third run in the day.
