import test from "node:test";
import assert from "node:assert/strict";
import {
  SIMILARITY_BONUS,
  SIMILARITY_BONUS_MIN_TEXT,
  SIMILARITY_FLOOR,
  SIMILARITY_MAX_PAIRS,
  mergedAway,
  pairKey,
  scoreTopicPairs,
  suggestTopicMerges,
  topicWords
} from "../shared/topicSimilarity.js";

const NOW = Date.parse("2026-12-11T15:00:00Z");
const DAY = 86_400_000;
let nextId = 1;
// A topic as the Topic Radar payload sends it, with one snapshot `daysAgo` days old.
const topic = (title, { symbols = [], analysis = "", referenceName, daysAgo = 1, events = [], confirmed = [], relations = [], predecessors = [], id = nextId++ } = {}) => ({
  id,
  title,
  symbols,
  snapshots: [
    {
      id: id * 10,
      recordedAt: new Date(NOW - daysAgo * DAY).toISOString(),
      analysis,
      detail: { events, confirmed, relations, predecessors, ...(referenceName ? { referenceName } : {}) }
    }
  ]
});
const FED_A = "Futures now price a December rate cut after the soft payrolls report. Treasury yields fell and several Fed speakers sounded open to easing.";
const FED_B = "After the weak payrolls report, markets raised the odds of a rate cut in December. Fed officials signalled openness to easing and yields dropped.";
const CHIPS = "The commerce department is weighing tighter export licences for advanced accelerators sold to data centres abroad.";

test("words: filler words, bare numbers and lane prefixes are dropped; Chinese terms come out as words or character pairs", () => {
  // English words are cut to a crude stem, the same way in every text.
  assert.deepEqual(topicWords("News: The Fed's rate-cut odds rose to 80% in 2026"), ["fed", "rat", "cut", "od", "ros"]);
  assert.deepEqual(topicWords("yields yield priced pricing companies company"), ["yield", "yield", "pric", "pric", "company", "company"]);
  const chinese = topicWords("美联储降息预期升温，市场押注利率路径");
  // The built-in splitter breaks 美联储 into single characters; they are rejoined as overlapping pairs.
  for (const word of ["美联", "联储", "降息", "预期", "市场", "利率"]) assert.ok(chinese.includes(word), `${word} in ${chinese.join(" ")}`);
  assert.ok(!chinese.includes("美") && !chinese.includes("的"));
  assert.deepEqual(topicWords(""), []);
  assert.deepEqual(topicWords(null), []);
});

test("scoring: the same story under two titles scores above the floor, an unrelated topic does not", () => {
  const a = topic("News: Fed December cut odds", { analysis: FED_A });
  const b = topic("Social: Fed cut odds after payrolls", { analysis: FED_B });
  const c = topic("News: Chip export controls", { analysis: CHIPS });
  const pairs = scoreTopicPairs([a, b, c], { now: NOW });
  assert.equal(pairs.length, 3);
  assert.equal(pairs[0].key, pairKey(a.id, b.id));
  assert.ok(pairs[0].score >= SIMILARITY_FLOOR, `same story scored ${pairs[0].score}`);
  assert.equal(pairs[0].bonus, 0);
  assert.equal(pairs[0].score, pairs[0].text);
  for (const pair of pairs.slice(1)) assert.ok(pair.score < SIMILARITY_FLOOR, `${pair.key} scored ${pair.score}`);
  assert.deepEqual(suggestTopicMerges([a, b, c], { now: NOW }).map((pair) => pair.key), [pairKey(a.id, b.id)]);
});

test("scoring: topics that name different tickers are never paired; a shared ticker, event day and evidence link add to the score only when the text is alike", () => {
  const same = { analysis: FED_A };
  const tsla = topic("Social: Robotaxi launch", { ...same, symbols: ["TSLA"] });
  const nvda = topic("Social: Robotaxi launch chatter", { ...same, symbols: ["NVDA"] });
  assert.deepEqual(scoreTopicPairs([tsla, nvda], { now: NOW }), []);
  // A ticker named only in a link counts too, and one topic without tickers can still be paired.
  const linked = topic("Social: Robotaxi launch talk", { ...same, relations: [{ target: "TSLA", targetType: "ticker" }] });
  const bare = topic("News: Robotaxi launch", same);
  assert.deepEqual(scoreTopicPairs([tsla, linked], { now: NOW })[0].shared.tickers, ["TSLA"]);
  assert.equal(scoreTopicPairs([tsla, bare], { now: NOW }).length, 1);

  const evidence = [{ text: "Statement", url: "https://www.Example.com/pr/launch/?utm=1" }];
  const x = topic("社交：机器人出租车上线", { symbols: ["TSLA"], analysis: "首批付费乘客已经上车，讨论集中在扩张速度。", events: [{ date: "2026-12-18", label: "上线" }], confirmed: evidence });
  const y = topic("News: Paid rides begin", { symbols: ["TSLA"], analysis: "The first paying riders were picked up.", events: [{ date: "2026-12-18", label: "Launch" }], confirmed: [{ text: "PR", url: "https://example.com/pr/launch" }] });
  const [pair] = scoreTopicPairs([x, y], { now: NOW });
  // No word in common: the shared signals are still reported, but they add nothing without a likeness in the text.
  assert.equal(pair.text, 0);
  assert.equal(pair.bonus, 0);
  assert.equal(pair.score, 0);
  assert.deepEqual(pair.shared, { tickers: ["TSLA"], eventDates: ["2026-12-18"], links: ["example.com/pr/launch"] });

  // The same three signals on a pair whose text is alike are added in full.
  const signals = { symbols: ["TSLA"], events: [{ date: "2026-12-18", label: "Launch" }], confirmed: evidence };
  const alike = (extra) => scoreTopicPairs([topic("Social: Paid robotaxi rides begin", { analysis: FED_A, ...extra }), topic("News: Paid robotaxi rides start", { analysis: FED_B, ...extra })], { now: NOW })[0];
  const plain = alike({});
  const backed = alike(signals);
  assert.ok(plain.text >= SIMILARITY_BONUS_MIN_TEXT, `text similarity was ${plain.text}`);
  assert.equal(plain.bonus, 0);
  assert.equal(backed.bonus, Number((SIMILARITY_BONUS.link + SIMILARITY_BONUS.event + SIMILARITY_BONUS.ticker).toFixed(2)));
  assert.equal(backed.score, Math.min(1, Number((backed.text + backed.bonus).toFixed(2))));
  assert.ok(backed.score > plain.score);
});

test("scoring: paraphrased text under unrelated titles falls just short of the floor until the reference names agree", () => {
  const texts = [FED_A, FED_B];
  const score = (names) =>
    scoreTopicPairs(
      ["News: Fed December cut odds", "Social: FOMC rate path repricing"].map((title, index) => topic(title, { analysis: texts[index], referenceName: names?.[index] })),
      { now: NOW }
    )[0].score;
  const bare = score();
  assert.ok(bare > 0.25 && bare < SIMILARITY_FLOOR, `without reference names: ${bare}`);
  assert.ok(score(["Fed December rate cut odds", "Fed rate cut odds in December"]) >= 0.5);
});

test("scoring: a Chinese and an English topic meet through the English reference name", () => {
  const zh = topic("社交：美联储12月降息预期", { analysis: "市场押注美联储在12月降息，美债收益率回落。", referenceName: "Fed December rate cut odds" });
  const en = topic("News: Fed December cut odds", { analysis: FED_A, referenceName: "Fed December rate cut odds" });
  const without = scoreTopicPairs([topic("社交：美联储12月降息预期", { analysis: "市场押注美联储在12月降息，美债收益率回落。" }), topic("News: Fed December cut odds", { analysis: FED_A })], { now: NOW })[0];
  const [pair] = scoreTopicPairs([zh, en], { now: NOW });
  assert.equal(without.text, 0);
  assert.ok(pair.text >= SIMILARITY_FLOOR, `with a shared reference name the pair scored ${pair.text}`);
  assert.equal(pair.a.referenceName, "Fed December rate cut odds");
});

test("suggestions: decided pairs, merged-away topics, known predecessors and stale topics are left out; at most five are offered", () => {
  const a = topic("News: Fed December cut odds", { analysis: FED_A });
  const b = topic("Social: Fed cut odds after payrolls", { analysis: FED_B });
  const key = pairKey(a.id, b.id);
  const decision = (kind, into = null) => ({ topicAId: Math.min(a.id, b.id), topicBId: Math.max(a.id, b.id), decision: kind, intoTopicId: into });
  assert.deepEqual(suggestTopicMerges([a, b], { now: NOW }).map((pair) => pair.key), [key]);
  assert.deepEqual(suggestTopicMerges([a, b], { now: NOW, decisions: [decision("separate")] }), []);
  assert.deepEqual(suggestTopicMerges([a, b], { now: NOW, decisions: [decision("merged", a.id)] }), []);
  assert.deepEqual([...mergedAway([decision("merged", a.id), decision("separate")]).keys()], [b.id]);

  // A topic folded into a third one is no longer offered against anything.
  const c = topic("Social: Fed December cut odds again", { analysis: FED_B });
  const gone = [{ topicAId: Math.min(b.id, c.id), topicBId: Math.max(b.id, c.id), decision: "merged", intoTopicId: c.id }];
  assert.ok(suggestTopicMerges([a, b, c], { now: NOW, decisions: gone }).every((pair) => pair.a.id !== b.id && pair.b.id !== b.id));

  const child = topic("Social: Fed December cut odds, part two", { analysis: FED_B, predecessors: [{ title: a.title, relation: "split", topicId: a.id }] });
  assert.deepEqual(scoreTopicPairs([a, child], { now: NOW }), []);
  const old = topic("Social: Fed cut odds after payrolls, old", { analysis: FED_B, daysAgo: 45 });
  assert.deepEqual(scoreTopicPairs([a, old], { now: NOW }), []);

  const many = Array.from({ length: 6 }, (_, index) => topic(`News: Fed December cut odds ${"abcdef"[index]}`, { analysis: FED_A }));
  assert.equal(scoreTopicPairs(many, { now: NOW }).length, 15);
  assert.equal(suggestTopicMerges(many, { now: NOW }).length, SIMILARITY_MAX_PAIRS);
  assert.equal(suggestTopicMerges(many, { now: NOW, max: 2, floor: 0.9 }).length, 2);
});
