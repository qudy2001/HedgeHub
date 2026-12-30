// Standalone section images for the README, built from the system map without changing it.
// Each run loads the map HTML read-only, clones the cards of one section into a new landscape
// layout in the page's memory, and screenshots that. Nothing is written back to the map file.
//
//   npm install playwright-core            (uses the Chrome already installed)
//   node capture-sections.mjs <map.html> <output dir> [section ...]
import { chromium } from 'playwright-core';
const [,, file, outDir, ...only] = process.argv;

// cols: each column is a list of element ids copied in that order. w: column width in px.
const SECTIONS = {
  'section-data-sources': { head: '#c-src', color: '--blue', hi: ['c-src'], w: 640,
    cols: [['s-market', 's-social'], ['s-poly', 's-tv'], ['s-macro', 's-human']] },
  'section-ai-daily-desk': { head: '#c-core', color: '--violet', hi: ['ai'], w: 1120, cols: [['ai']] },
  'section-topic-radar': { head: '@cardhead', color: '--pink', hi: ['radar'], w: 1120, cols: [['radar']] },
  'section-seeking-alpha': { head: '@cardhead', color: '--teal', hi: ['salpha'], w: 1120, cols: [['salpha']] },
  'section-tradingagents': { color: '--cyan', hi: ['tahub'], w: 2060, cols: [['tahub']], special: 'ta' },
  'section-runtime-storage': { color: '--coral', hi: ['hub', 'store'], w: 1040, cols: [['hub'], ['@storehead', 'store']] },
  'section-logic': { head: '#c-logic', color: '--amber', hi: ['c-logic'], w: 780,
    cols: [['l-builder', 'l-income', 'l-intel'], ['l-iv', 'l-hedge'], ['l-price', 'l-flow']] },
  'section-outputs': { head: '#c-out', color: '--coral', hi: ['o-main', 'o-flex', 'o-legacy', 'o-paper', 'o-admin', 'o-api'], w: 560,
    cols: [['o-main', 'o-paper'], ['o-flex', 'o-admin'], ['o-legacy', 'o-api']] },
  'section-greeks': { head: '@greekhead', color: '--blue', hi: ['o-greeks'], w: 1800, cols: [['o-greeks']], special: 'gk' },
  'section-quant-engine': { head: '#c-math', color: '--pink', hi: ['c-math'], w: 870,
    cols: [['m-vol', 'm-entropy'], ['m-beta', 'm-logit'], ['m-cov', 'm-nlp'], ['m-moments', 'm-bt']] },
};

const CSS = `
html,body{height:auto!important;overflow:visible!important}
#view{position:relative!important;inset:auto!important;overflow:visible!important;width:max-content}
#board{position:relative!important;transform:none!important}
#bar{display:none!important}
#solo{position:absolute;left:0;top:0;width:max-content;padding:44px 48px 52px;background-color:var(--bg);
  background-image:radial-gradient(#1c2535 1.2px,transparent 1.2px);background-size:26px 26px}
#solo .sxt{display:flex;justify-content:space-between;align-items:flex-start;gap:40px;margin-bottom:22px}
#solo .sxt .colsub{margin-bottom:0}
#solo .sxc{display:flex;gap:34px;align-items:flex-start}
#solo .sxc>div{display:flex;flex-direction:column;gap:34px;flex:none}
#solo .mini{position:relative;flex:none;border:1px solid var(--line);border-radius:8px;background:#0d121b}
#solo .mini i{position:absolute;border-radius:2px;background:#2a3447}
#solo .mini i.on{background:var(--hc)}
#solo .mini.float{position:absolute;right:30px;top:28px}
#solo .sxhead .mini.float{right:0;top:0}
#solo #tahub,#solo #hub{position:relative}
#solo .hflow{display:flex;align-items:stretch;gap:0;margin-top:18px}
#solo .hflow .stg{flex:1 1 0;min-width:0;display:flex;flex-direction:column;gap:12px}
#solo .hflow .stg .stage{min-height:34px;margin:0}
#solo .hflow .stg .frow{display:flex;flex-direction:column;gap:12px;width:auto;margin:0}
#solo .hflow .arr{flex:none;width:46px;display:grid;place-items:start center;color:var(--cyan);font-size:30px;padding-top:120px}
#solo .gkgrid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px 44px;margin-top:10px}
#solo .gkgrid .gk{border-top:0;padding-top:14px}
`;

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 3700, height: 2000 }, deviceScaleFactor: Number(process.env.DSF || 1.25) });
for (const [name, cfg] of Object.entries(SECTIONS)) {
  if (only.length && !only.includes(name)) continue;
  await page.goto('file://' + file);
  await page.addStyleTag({ content: CSS });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.evaluate((cfg) => {
    const $ = (id) => document.getElementById(id);
    const board = $('board');
    const B = board.getBoundingClientRect();
    // mini map: where this section sits on the full board
    const K = 1 / 44;
    const mini = document.createElement('div');
    mini.className = 'mini';
    mini.style.cssText = `width:${B.width * K}px;height:${B.height * K}px;--hc:var(${cfg.color})`;
    const regions = ['c-src', 'ai', 'radar', 'salpha', 'tahub', 'hub', 'store', 'c-logic', 'o-main', 'o-flex', 'o-legacy', 'o-paper', 'o-admin', 'o-api', 'o-greeks', 'c-math'];
    for (const id of regions) {
      const r = $(id).getBoundingClientRect();
      const i = document.createElement('i');
      i.style.cssText = `left:${(r.left - B.left) * K}px;top:${(r.top - B.top) * K}px;width:${r.width * K}px;height:${r.height * K}px`;
      if (cfg.hi.includes(id)) i.className = 'on';
      mini.appendChild(i);
    }
    const heads = [...document.querySelectorAll('.colhead')];
    const headOf = (el) => { const h = heads.filter((x) => x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).pop(); const n = h.nextElementSibling; return n && n.classList.contains('colsub') ? [h, n] : [h]; };
    const copy = (id) => {
      if (id === '@storehead') { const d = document.createElement('div'); for (const e of headOf($('store'))) d.appendChild(e.cloneNode(true)); d.style.cssText = 'margin-bottom:-12px;position:relative;min-height:240px'; d.className = 'sxhead'; return d; }
      return $(id).cloneNode(true);
    };
    const solo = document.createElement('div');
    solo.id = 'solo';
    if (cfg.head) {
      const top = document.createElement('div'); top.className = 'sxt';
      const left = document.createElement('div');
      if (cfg.head === '@cardhead') {
        // the card's own tag and title become the section heading
        const card = $(cfg.hi[0]);
        const h = document.createElement('h2'); h.className = 'colhead'; h.style.color = `var(${cfg.color})`; h.textContent = card.querySelector('h3').textContent;
        const sub = document.createElement('p'); sub.className = 'colsub'; sub.textContent = card.querySelector('.tag').textContent;
        left.append(h, sub);
      } else {
        const src = cfg.head === '@greekhead' ? headOf($('o-greeks')) : [...document.querySelector(cfg.head).children].slice(0, 2);
        for (const e of src) left.appendChild(e.cloneNode(true));
      }
      top.append(left, mini); solo.appendChild(top);
    }
    const cols = document.createElement('div'); cols.className = 'sxc';
    for (const ids of cfg.cols) {
      const c = document.createElement('div'); c.style.width = cfg.w + 'px';
      for (const id of ids) c.appendChild(copy(id));
      cols.appendChild(c);
    }
    solo.appendChild(cols);
    if (cfg.head === '@cardhead') solo.querySelectorAll(`#${cfg.hi[0]} > .tag, #${cfg.hi[0]} > h3`).forEach((e) => e.remove());
    if (!cfg.head) { mini.classList.add('float'); (solo.querySelector('.sxhead') || cols.firstElementChild.firstElementChild).appendChild(mini); }
    if (cfg.special === 'ta') {
      // stages run left to right instead of top to bottom
      const flow = solo.querySelector('.flow');
      const h = document.createElement('div'); h.className = 'hflow';
      let stg = null;
      for (const el of [...flow.children]) {
        if (el.tagName.toLowerCase() === 'svg') continue;
        if (el.classList.contains('stage')) {
          if (stg) { const a = document.createElement('div'); a.className = 'arr'; a.textContent = '→'; h.appendChild(a); }
          stg = document.createElement('div'); stg.className = 'stg'; h.appendChild(stg);
        }
        stg.appendChild(el);
      }
      flow.replaceWith(h);
    }
    if (cfg.special === 'gk') {
      const card = solo.querySelector('#o-greeks');
      const g = document.createElement('div'); g.className = 'gkgrid';
      card.querySelector('.gk').before(g);
      for (const el of [...card.querySelectorAll('.gk')]) g.appendChild(el);
    }
    document.getElementById('view').style.display = 'none';
    document.body.appendChild(solo);
  }, cfg);
  await page.waitForTimeout(300);
  await page.locator('#solo').screenshot({ path: `${outDir}/${name}.png` });
  const b = await page.locator('#solo').boundingBox();
  console.log(name, Math.round(b.width), Math.round(b.height));
}
await browser.close();
