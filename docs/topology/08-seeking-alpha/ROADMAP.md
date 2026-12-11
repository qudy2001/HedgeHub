# Seeking Alpha · roadmap

**English** · [中文](../../zh/topology/08-seeking-alpha/ROADMAP.md) · [Back to Seeking Alpha](README.md)

What was designed for this section and is not built, and what is still unverified. Nothing here has a committed date.

## 1. Rating-change alert emails

**Today.** Ratings only change in HedgeHub when someone imports the portfolio export again. Seeking Alpha also sends an alert when a rating on a followed stock changes, but none had arrived when this section was built, so its format is unknown and no reader was written. The "Rating changes from alert emails" card on the Ratings tab is in place and stays empty.

**Idea.** Read those emails into a list of changes (stock, source, old label, new label, date), show them on the card and on the stock's panel, and mark a stock whose imported score is older than its latest change.

**To decide before building.**

- The email's real format. A reader is written from received emails, never from a guess.
- An alert email is expected to carry a label ("Hold to Buy") and no score. Whether a label change should replace the imported score on screen, or sit next to it.

## 2. Newsletters and digests

**Today.** The parser knows four kinds of alert: analysis, news, transcript and slides. Anything else from Seeking Alpha is stored as "other" with its subject line, and the brief receives only that headline.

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
