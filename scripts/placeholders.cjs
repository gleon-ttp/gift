// Genera i 5 segnaposto e le icone. Uso: node scripts/placeholders.cjs  (richiede playwright)
// ATTENZIONE: sovrascrive public/assets/memories/foto-N.jpg. Non rilanciarlo dopo aver caricato le foto vere.
const { chromium } = require('playwright');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const pub = path.join(__dirname, '../public');
const tones = [['#f6bf98', '#c4100f'], ['#a9d3e4', '#2b5f8c'], ['#d8e2a4', '#5c7a34'], ['#f3d9a4', '#b9782a'], ['#f2804f', '#4a2f5c']];
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1200, height: 900 } });
  for (const [i, [sky, ink]] of tones.entries()) {
    await p.setContent(`<body style="margin:0;width:1200px;height:900px;background:${sky};color:${ink};font:700 40px sans-serif;position:relative;overflow:hidden">
      <svg viewBox="0 0 1200 900" style="position:absolute"><circle cx="${230 + i * 185}" cy="${430 - [40, 190, 260, 170, 20][i]}" r="85" fill="#fff" opacity=".75"/>
      <path d="M0 560Q300 440 620 540T1200 480V900H0Z" fill="${ink}" opacity=".35"/><path d="M0 690Q400 560 760 660T1200 620V900H0Z" fill="${ink}"/>
      <path d="M520 900Q640 760 600 655L622 657Q700 760 760 900Z" fill="${sky}"/></svg>
      <div style="position:absolute;left:60px;top:50px;font-size:210px;line-height:.9">${i + 1}</div>
      <div style="position:absolute;left:66px;top:262px">foto-${i + 1}.jpg</div></body>`);
    await p.screenshot({ path: `${pub}/assets/memories/foto-${i + 1}.jpg`, type: 'jpeg', quality: 82 });
  }
  for (const s of [180, 512]) {
    await p.setViewportSize({ width: s, height: s });
    await p.setContent(`<body style="margin:0;background:#c4100f">${readFileSync(`${pub}/icon.svg`, 'utf8')}`);
    await p.screenshot({ path: `${pub}/icon-${s}.png` });
  }
  await b.close();
})();
