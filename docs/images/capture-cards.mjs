// Overview images and single-card images, taken straight from the system map. The re-arranged section images
// come from capture-sections.mjs. The map file is only read.
//
//   npm install playwright-core            (uses the Chrome already installed)
//   node capture-cards.mjs <map.html> <output dir> [image ...]
import { chromium } from 'playwright-core';
const [,, file, outDir, ...only] = process.argv;

const PAD = 20; // px of board kept around a card
// image name: [element id, device scale factor]
const CARDS = {
  'source-market': ['s-market', 2], 'source-polymarket': ['s-poly', 2], 'source-tradingview': ['s-tv', 2],
  'source-macro': ['s-macro', 2], 'source-social': ['s-social', 2], 'source-manual': ['s-human', 2],
  'ai-daily-desk': ['ai', 1.5], runtime: ['hub', 1.5], storage: ['store', 1.5],
  'logic-builder': ['l-builder', 1.5], 'logic-covered-income': ['l-income', 1.5], 'logic-scanner-intelligence': ['l-intel', 1.5],
  'logic-iv': ['l-iv', 1.5], 'logic-hedge-choices': ['l-hedge', 1.5], 'logic-distributions': ['l-flow', 1.5], 'logic-pricing': ['l-price', 1.5],
  'quant-volatility': ['m-vol', 1.5], 'quant-beta': ['m-beta', 1.5], 'quant-covariance': ['m-cov', 1.5], 'quant-skew-kurtosis': ['m-moments', 1.5],
  'quant-entropy-gini': ['m-entropy', 1.5], 'quant-sigmoid': ['m-logit', 1.5], 'quant-text-similarity': ['m-nlp', 1.5], 'quant-backtest': ['m-bt', 1.5],
};
const OVERVIEW_SCALE = 0.6;

const CSS = `
html,body{height:auto!important;overflow:visible!important}
#view{position:relative!important;inset:auto!important;overflow:visible!important;width:max-content}
#board{position:relative!important;transform:none!important}
#bar{display:none!important}
`;
const browser = await chromium.launch({ channel: 'chrome' });
async function open(scale) {
  const page = await browser.newPage({ viewport: { width: 3800, height: 2000 }, deviceScaleFactor: scale });
  await page.goto('file://' + file);
  await page.addStyleTag({ content: CSS });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.evaluate(() => { board.style.transform = 'none'; draw(); });
  return page;
}
const wanted = (name) => !only.length || only.includes(name);

if (wanted('overview') || wanted('overview-full')) {
  const page = await open(OVERVIEW_SCALE);
  const size = await page.evaluate(() => ({ w: board.offsetWidth, h: board.offsetHeight, scroll: board.scrollWidth, quant: document.getElementById('c-math').offsetTop }));
  if (size.scroll > size.w) throw new Error(`The board is ${size.w}px wide but its content needs ${size.scroll}px: the right edge would be cut off.`);
  const shot = (name, height) => page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true, clip: { x: 0, y: 0, width: size.w, height } });
  if (wanted('overview-full')) await shot('overview-full', size.h);
  if (wanted('overview')) {
    // without the quant engine band and the wire that leads to it
    await page.evaluate(() => { document.getElementById('c-math').style.visibility = 'hidden'; const i = LINKS.findIndex((l) => l[0] === 'c-math'); if (i >= 0) LINKS.splice(i, 1); draw(); });
    await shot('overview', size.quant - 40);
  }
  await page.close();
}
for (const scale of [1.5, 2]) {
  const names = Object.keys(CARDS).filter((n) => CARDS[n][1] === scale && wanted(n));
  if (!names.length) continue;
  const page = await open(scale);
  await page.evaluate(() => { wires.style.display = 'none'; });
  for (const name of names) {
    const b = await page.locator('#' + CARDS[name][0]).boundingBox();
    // neighbours closer than the padding would show at the edge
    await page.evaluate((id) => { for (const c of document.querySelectorAll('.card,#tahub,#hub,.colhead,.colsub')) { const me = document.getElementById(id); c.style.visibility = c === me || me.contains(c) ? 'visible' : 'hidden'; } }, CARDS[name][0]);
    await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true, clip: { x: b.x - PAD, y: b.y - PAD, width: b.width + PAD * 2, height: b.height + PAD * 2 } });
  }
  await page.close();
}
await browser.close();
