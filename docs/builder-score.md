# Builder score and loss estimates (studio-v2)

**English** · [中文](zh/builder-score.md) · [Back to README](../README.md)

How a row of the Main (Builder) results table is scored, and what the loss numbers beside its max loss mean. This is version `studio-v2`. The previous formula (`studio-v1`) is still computed for every row and shown as "Old score", so the two can be compared against real outcomes.

A row is one option structure on one stock: Collar, Protective put, Covered call, Cash-secured put, Put credit spread, Put debit spread or Stock only. The score is a strategy-quality score from 0 to 100. It is not a probability of profit.

## What changed from v1, and why

| | v1 | v2 |
|---|---|---|
| Loss shown | Theoretical max loss only | Max loss, plus bad case, extreme case and the chance of reaching the max loss |
| Protection | Loss if the stock falls 10%, 20% or 30%, the same for every stock | Average loss in the stock's own worst 5% of cases, against a tail tolerance the user sets |
| Upside | Profit if the stock rises 10% | Probability-weighted gain, against holding the shares alone |
| Social, news, Seeking Alpha, capital flow | Not in the score, except as tracking items that marked every row down alike | One signal view per stock, turned into points by each row's share exposure |
| Market closed | A 20-point range, no single score | One score from the last real quotes, liquidity capped |

Two things were wrong with v1 on real data. The theoretical max loss of a stock-holding structure needs the stock to go to 0, so it said the same about a broad index fund and a small volatile stock. And tracking items made from AI market topics applied to every row: every hedge row in the outcome ledger carried a catalyst adjustment between −5 and −15, whatever the stock or structure, so a bearish market view marked a protective put down as much as a cash-secured put.

## Loss numbers

| Label | Meaning |
|---|---|
| **Max loss (theoretical)** | The lowest point of the payoff at expiry. Always shown. |
| **Bad case (1 in 20)** | 1 time in 20 the result at expiry is worse than this |
| **Extreme case (1 in 100)** | 1 time in 100 the result at expiry is worse than this |
| **Chance of max loss** | Share of cases that end within 5% of the max loss |

For a structure with a capped loss (collar, spreads) the chance of the max loss is often 20% to 50%: that max loss is an ordinary outcome. For a stock-holding structure it is shown as "<0.1%", never 0.

### Where the expiry prices come from

A mix, taking the more cautious side at each step:

1. **Shape from the stock's own history.** Every past window of daily closes as long as the time to expiry (about 1,200 bars give about 1,170 overlapping 24-day windows). Fat tails, the lopsided downside and past earnings gaps are in the set as they happened.
2. **Size from today.** The set is rescaled to the larger of the at-the-money implied volatility of that expiry and the last year's realised volatility. Implied volatility already includes a coming earnings date.
3. **Skew, by half.** The fall side is widened by half of what the option market charges for a 90% put over an at-the-money one, by 25% at most. Counting the skew in full overstates index falls, because option prices include a risk premium.
4. **No expected gain.** The average expiry price is today's price. Signals never change these numbers.

The position's payoff is then worked out at every price in the set, Polymarket and calendar legs included.

A stock with fewer than 250 past windows uses a generic fat-tailed curve (Student's t, 4 degrees of freedom) and says so.

### Limits

- **Few independent samples.** 4.8 years hold about 49 separate 24-day windows. The 1-in-20 figure has some support; the 1-in-100 figure rests on one or two past episodes and is a rough guide.
- **Fat tails remain.** The extreme case of a volatile stock is still a fall of 30% to 45% in a month, and the worst window in the sample is worse.
- **Gaps.** An earnings gap of 20% to 30% can reach the bad case overnight. The numbers are results at expiry: no marks along the way, no early assignment.
- **Going to zero cannot be measured.** Price history only holds companies that survived.
- **Today's volatility is assumed to last.**

### Worked example

TSLA, in-session scan of 11 Dec 2026 15:43 New York time, price $349.55, expiry 15 Jan 2027, 100 shares. Volatility used 49.7% (implied); fall side widened 3.7%; 1,176 windows. Prices at expiry: 1 in 20 below $267.68, 1 in 100 below $240.70; worst window in the sample −43.3%.

| Structure | Max loss | Bad case | Extreme case | Chance of max loss |
|---|---|---|---|---|
| Stock only | −$34,955 | −$8,187 | −$10,885 | <0.1% |
| Covered call (sell $365) | −$33,491 | −$6,722 | −$9,421 | <0.1% |
| Cash-secured put (sell $330) | −$31,756 | −$4,987 | −$7,686 | <0.1% |
| Protective put (buy $330) | −$3,241 | −$3,241 | −$3,241 | 40% |
| Collar ($330 / $365) | −$1,776 | −$1,776 | −$1,776 | 40% |
| Put credit spread ($330 / $315) | −$1,121 | −$1,121 | −$1,121 | 26% |
| Put debit spread ($350 / $330) | −$851 | −$851 | −$851 | 44% |

## Support zone

A price range under the stock, shown beside the loss numbers. Four kinds of evidence each name a level:

| Evidence | Level |
|---|---|
| Price support | The technical support level the scan works out (swing lows, moving averages, ATR band) |
| Put open interest | The two strikes below the price with the most put open interest in the loaded chain |
| Most-traded price range | The 2%-wide price range with the most volume over the last 120 sessions |
| Large-order buying | Where the stock closed on sessions when large orders were net buyers |

Levels above the price or more than 25% below it are not counted. The zone is the narrowest range that holds a level from most kinds of evidence: all of them when one or two kinds named a level, all but one when three or four did. So one far-off level, such as a large put position 20% down, does not stretch it; that level is still listed, marked "outside the zone". On 12 Dec 2026 this gave TSLA a zone of $321.24 to $330.23, under 3% of its price, where the span of every level was 14%; across 13 stocks the zone was 2% to 4% of the price for 11 of them.

The zone is evidence only: it does not shrink the loss numbers. A bad case is a case in which support did not hold, and open interest does not say who is long or short. Whether rows with support underneath really lose less will be checked against the outcome ledger before the zone is allowed to adjust anything.

## The score

```
Score = Protection (0–35) + Cost (0–25) + Upside (0–20) + Liquidity (0–20)
        + Signals (−30..+30) + Catalysts (−15..+15) + support/resistance (−10..+8) + calendar risk (−15..+10)
        kept between 0 and 100
```

| Part | Formula |
|---|---|
| Protection | 35 × (1 − average loss in the worst 5% of cases ÷ tail tolerance) |
| Cost | 25 × (1 − net premium paid plus fees ÷ 5% of the position's value). Unchanged. |
| Upside | 20 × (probability-weighted gain of the row ÷ that of holding the same shares alone) |
| Liquidity | 20 × (1 − widest leg spread ÷ 20%). With real but not live quotes: the same, capped at 14, labelled "Closing quotes". |
| Signals | 36 × lean × the row's share exposure, capped at ±30 |
| Catalysts | Tracking items the user wrote, −5..+5 each. Items made from AI topics add nothing here; the signal view reads those topics. |
| Support/resistance | Unchanged from v1 |
| Calendar risk | From the AI risk assessment's dated events (see below); 0 without a fresh assessment |

"Average loss in the worst 5%" is the left edge of the expiry results: sort every result from worst to best, take the worst 5%, average them. The bad case is the door to that 5%; this is the average of what lies behind it.

### Tail tolerance

The tail tolerance is a share of the position's value: how large an average loss in the worst 5% of cases the user accepts. A hedge turns a fat tail into a thin one, and how thin is a personal choice, so it is a setting (5% to 40%, in the rating dialog). Lower it and hedged structures score higher.

The page suggests a value per row, starting from 30% and tightened for measured risk:

| Risk flag | Change |
|---|---|
| Earnings before expiry | −5 |
| Heavy downside tail in the last year's returns | −5 |
| Fat tails both ways in the last year's returns | −3 |
| Signals lean bearish | up to −10 (in full at a lean of −0.40) |
| AI risk assessment, tail grade 3 / 4 / 5 | −3 / −6 / −10, × conviction (low 0.5, medium 0.75, high 1) × freshness |

The suggestion is never below 10%. The AI line only tightens: grades 1 and 2 add 0. The rating dialog shows the AI line on its own, with the reason, the platform, when it was filed and when it lapses, and what the rules alone would suggest. Without a fresh assessment the line is left out and the suggestion is the rules' value.

### AI risk assessment

An AI files one assessment per stock through the MCP tool `submit_risk_assessment` (the "Stock risk assessment" template in Admin → Analysis tasks, every weekday before the open). It gives a grade, never points.

Which stocks are assessed is set by an admin in the **Risk assessment list** on the same page (type tickers; the panel also lists every ticker users monitor that is not on the list yet, with how many users monitor it, to add one by one or all at once). Each run of the template asks `list_risk_assessments` for the next stocks due for its platform ("Stocks per run", 5 by default): stocks that platform never assessed come first, in the order they were added, then the one it assessed longest ago; a stock it assessed in the last 12 hours is skipped. Each platform keeps its own turn, so two platforms on the same list do not wait for each other. Pick the batch so that every stock comes round within the 3 full-weight days. The list also shows each stock's newest assessment and the tolerance points counted now.

An assessment holds:

- **Tail risk** 1 to 5: the risk of a fall beyond the stock's usual range in the next 45 days (1 calm, 2 normal for the stock, 3 elevated, 4 high, 5 severe), with a conviction and a reason. Earnings before expiry and a heavy downside tail already have rule lines, so the AI grades above 2 only for risk beyond those.
- **Events** (up to 8): date, kind (earnings, macro, company, regulatory, other), direction for the stock (bullish, bearish, two-sided), size against a normal day (small, medium, large), conviction, reason and at least one source.

Every assessment is stored with its time, platform and sources (table `stock_risk_assessments`), and `list_risk_assessments` reads them back. An assessment counts in full for 3 days, at half weight on days 4 to 7, and not at all after; an event whose date has passed no longer counts. When several platforms assess the same stock, the newest assessment of each is used and they are averaged, weighted by conviction × freshness.

### Calendar risk

The calendar slot of the risk adjustment is scored from the AI events that fall before the row's expiry:

| Step | Formula |
|---|---|
| Each event | e = size (small 0.33, medium 0.66, large 1) × conviction (0.5 / 0.75 / 1) × direction (bullish +1, bearish −1, two-sided 0) |
| Macro events | e × HV sensitivity, clamp(HV ÷ 0.30, 0.6, 1.4) |
| Sum | S = Σe (several platforms: averaged by freshness, each scaled by its freshness) |
| Row | net = S × the row's share exposure (delta per share, −1..+1) |
| Points | net < 0: 15 × net, down to −15. net > 0: 10 × net, up to +10 |

So an event only costs points on a row it hurts, and a well-protected row loses little. Help counts less than harm (+10 against −15) because good news also reaches the score through the signal view. Two-sided events, most earnings reports among them, move only the tail grade. Without a fresh assessment the slot scores 0 and says so; the earnings date and the high-importance US macro events before expiry are still listed. Support/resistance and calendar risk together stay within −25..+18.

## Signal view

Each source gives a direction d from −1 (bearish) to +1 (bullish) and a weight w from 0 to 1 that fades with age.

| Source | Direction | Weight | Half-life | Unused after |
|---|---|---|---|---|
| Topic snapshot (social or news) for a topic that names the stock | Net sentiment ÷ 100, ±0.1 / 0.2 / 0.3 for an improving or worsening outlook | Attention ÷ 100 × stage (active 1, developing 0.9, new and standing 0.7, fading 0.4, resolved 0) × manipulation risk (low 1, medium 0.7, high 0.3) × basis (observed 1, estimated 0.85) × how many stocks the topic names (1: 1, 2–3: 0.8, 4 or more: 0.5) | 2 days | 10 days |
| Topic without a fresh snapshot | (bullish − bearish) ÷ 100 | weight ÷ 100 × 0.6 | 3 days | 14 days |
| Seeking Alpha ratings | (score − 3) ÷ 2, weighted Quant 0.5, SA Analysts 0.25, Wall Street 0.25 | 0.6, full for 7 days after the import | 14 days | 45 days |
| Seeking Alpha rating change | ±0.5 per step | 0.8 for Quant, 0.56 for the others | 7 days | 30 days |
| Seeking Alpha brief naming the stock | bullish +0.5, bearish −0.5, mixed 0 | 0.5 | 2 days | 7 days |
| Capital flow | Net flow of the last 5 sessions ÷ their turnover ÷ 2.5%, kept in ±1 | 0.5; 0.6 when large orders agree, 0.4 when they disagree | — | Newest session older than 5 days |
| Market topics (general, commodity, forex topics that name no stock) | As a topic | × the share of the stock's moves the market explains (R²); reversed for a negative beta | As a topic | As a topic |

Sources of one kind form a group whose weight is capped (topics 1.5, Seeking Alpha 1.0, capital flow 0.6, market topics 1.0 × R²), so a dozen small topics cannot outweigh everything else.

```
Lean       = Σ(group weight × group direction) ÷ (1 + Σ group weight)
Confidence = (Σ weight ÷ (1 + Σ weight)) × (|Σ weight × direction| ÷ Σ weight × |direction|)
Direction  = Strong bullish ≥ 0.40, Bullish ≥ 0.15, Bearish ≤ −0.15, Strong bearish ≤ −0.40, else Neutral
```

The 1 in the denominator pulls the lean toward neutral: little evidence leaves it near 0, and **no evidence leaves it at exactly 0**. A stock without signals is scored on risk and price alone and is never marked down for being quiet.

**Signals choose between structures.** The lean is multiplied by each row's share exposure (its delta per share: about 1 for stock, 0.7 for a protective put, 0.3 for a cash-secured put, slightly negative for a put debit spread). A bearish lean marks stock-heavy rows down, protected rows less, and a put debit spread up.

High and rising attention (attention of 70 or more with a rising outlook) adds a note, "expect bigger moves", and no points: the attention index has too little history to test.

## Three reasons

Every v2 score comes with three plain sentences: the loss (the bad case, or that the max loss is likely), the strongest signal (or that there is none), and the largest other part (upside given up, cost, quote quality or support/resistance).

## Checking it against real outcomes

The outcome ledger ([quant engine, sigmoid and cross-entropy](topology/06-quant-engine/README.md#sigmoid-and-cross-entropy)) keeps for every row the v2 score, the score without signals, the v1 score, the loss numbers, the signal view and the tail tolerance (with what the rules alone suggested), the AI line (points, grade, assessment ids and platforms) and the calendar slot (points, net, assessment ids). After expiry:

- **Ranking**: do higher scores end better? Rank correlation of score and return, and the gap between the top and bottom third, for v1 and v2 side by side.
- **Loss numbers**: results worse than the bad case should be about 5% of rows, worse than the extreme case about 1%.
- **Signals**: the score with and without signals, so the ±30 points can be judged on their own. Topic snapshots only exist since 10 Dec 2026, so this can only be checked going forward.
- **Did the hedge do its job**: the `withinTolerance` label says whether the loss at expiry stayed inside the tail tolerance the row was scored with.
- **AI risk assessment**: rows scored with and without an AI line, and calendar points against the move through each event, show whether the AI's grades and directions add anything to the rules.

Rows of one stock and expiry move together, so results are read per stock and expiry, not per row.

Code: `shared/lossEstimate.js`, `shared/signalView.js`, `shared/supportZone.js`, `shared/scoreV2.js`, `shared/builderEngine.js` (`applyCatalysts`), `shared/riskAssessment.js`, `server/riskAssessment.js`, `server/builder/scoreInputs.js`, `src/builder/ScoreV2.jsx`. Tests: `tests/lossEstimate.test.js`, `tests/signalView.test.js`, `tests/supportZone.test.js`, `tests/scoreV2.test.js`, `tests/riskAssessment.test.js`, `tests/riskAssessmentDb.test.js`, `tests/mcpRiskAssessment.test.js`.
