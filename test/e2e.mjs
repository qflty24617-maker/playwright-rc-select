// End-to-end test: drives the fixture page with a real browser.
// Requires: npm i && npx playwright install chromium
import { chromium } from 'playwright';
import { startServer } from '../demo/server.mjs';
import { RcSelect } from '../src/index.mjs';

const results = [];
function check(name, cond, detail = '') {
  results.push({ name, ok: !!cond, detail });
  if (!cond) console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
}

const { server, url } = await startServer(4399);

// Prefer Playwright's own Chromium; fall back to an installed Chrome so the suite
// can also run on a machine where browsers were not downloaded yet.
async function launch() {
  try {
    return await chromium.launch();
  } catch (err) {
    if (/Executable doesn'?t exist/i.test(String(err && err.message))) {
      console.warn('  (playwright browsers missing — falling back to system Chrome)');
      return chromium.launch({ channel: 'chrome' });
    }
    throw err;
  }
}

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
page.setDefaultTimeout(6000);

try {
  await page.goto(url);

  const sel = new RcSelect(page);
  const single = page.locator('#sel-single');
  const multi = page.locator('#sel-multi');
  const rocket = page.locator('#sel-rocket');

  // ---------------------------------------------------------------------------
  // 1. Plain single select, coordinate-based open
  // ---------------------------------------------------------------------------
  const opened = await sel.open(single);
  check('open: a strategy succeeded', !!opened, `via=${opened}`);
  check('open: first strategy is raw mouse click', opened === 'mouse', `via=${opened}`);

  const picked = await sel.pick({ mode: 'foldEquals', needle: 'PE' });
  check('pick: PE found and clicked', picked.ok, JSON.stringify(picked));

  await page.waitForTimeout(200);
  const read1 = await sel.read(single);
  check('read: single select shows PE', /(^|\s)PE(\s|$)/.test(read1.text.trim()) || read1.tags.includes('PE'), JSON.stringify(read1));

  // ---------------------------------------------------------------------------
  // 2. The trap: aria-controls points at a 0x0 empty listbox
  // ---------------------------------------------------------------------------
  const trap = await page.evaluate(() => {
    const box = document.getElementById('vc-empty');
    const r = box.getBoundingClientRect();
    return { w: r.width, h: r.height, options: box.querySelectorAll('[role=option]').length };
  });
  check('trap: placeholder listbox is 0x0 with 0 options', trap.w === 0 && trap.h === 0 && trap.options === 0, JSON.stringify(trap));

  // ---------------------------------------------------------------------------
  // 3. Turkish text: İ / ç / ı must fold
  //    The needle here is plain ASCII on purpose — this is what an operator copies
  //    out of a spreadsheet, while the page renders "İthalatçı Beyanı".
  // ---------------------------------------------------------------------------
  const tr = await sel.choose(single, { mode: 'foldEquals', needle: 'ITHALATCI BEYANI' });
  check('turkish: "ITHALATCI BEYANI" matches "İthalatçı Beyanı"', tr.ok, JSON.stringify(tr));
  check('turkish: read back the accented label', (tr.readBack?.tags || []).some((t) => t.includes('İthalatçı')), JSON.stringify(tr.readBack));

  // ---------------------------------------------------------------------------
  // 4. firstEnabled must skip the disabled row AND the "select all" row
  // ---------------------------------------------------------------------------
  const firstPick = await sel.choose(single, { mode: 'firstEnabled', exclude: '全选|select\\s*all' });
  check('firstEnabled: picked something', firstPick.ok, JSON.stringify(firstPick));
  check('firstEnabled: skipped disabled row', firstPick.text !== 'PE（已停用）', String(firstPick.text));
  check('firstEnabled: skipped 全选', firstPick.text !== '全选', String(firstPick.text));
  check('firstEnabled: landed on PE', firstPick.text === 'PE', String(firstPick.text));

  // ---------------------------------------------------------------------------
  // 5. Exact vs substring: 二月生日石 must not resolve to 十二月生日石
  // ---------------------------------------------------------------------------
  const feb = await sel.choose(single, { mode: 'foldEquals', needle: '二月生日石' });
  check('exact: 二月生日石 selected', feb.ok && feb.text === '二月生日石', JSON.stringify({ t: feb.text }));
  const dec = await sel.choose(single, { mode: 'foldEquals', needle: '十二月生日石' });
  check('exact: 十二月生日石 selected separately', dec.ok && dec.text === '十二月生日石', JSON.stringify({ t: dec.text }));

  // ---------------------------------------------------------------------------
  // 6. Virtual list: a row far outside the initial window
  // ---------------------------------------------------------------------------
  const far = await sel.choose(single, { mode: 'foldEquals', needle: '选项 120' });
  check('virtual list: reached option 120 by scrolling', far.ok && far.text === '选项 120', JSON.stringify({ ok: far.ok, t: far.text, via: far.via }));

  // ---------------------------------------------------------------------------
  // 7. Multi select: the panel must stay open between picks, Tab closes it
  // ---------------------------------------------------------------------------
  const multiOpened = await sel.open(multi);
  check('multi: opened', !!multiOpened, String(multiOpened));
  const m1 = await sel.pick({ mode: 'foldEquals', needle: 'PP' });
  check('multi: first value picked', m1.ok, JSON.stringify(m1));
  check('multi: panel stays open after a pick', (await sel.isOpen(multi)) === true, 'closed too early');
  const m2 = await sel.pick({ mode: 'foldEquals', needle: 'PET' });
  check('multi: second value picked without reopening', m2.ok, JSON.stringify(m2));
  const mr = await sel.read(multi);
  check('multi: both tags rendered', mr.tags.includes('PP') && mr.tags.includes('PET'), JSON.stringify(mr.tags));
  await sel.closeWithTab();
  await page.waitForTimeout(150);
  check('multi: Tab closes the panel', (await sel.isOpen(multi)) === false, 'still open');

  // choose() on a multi select should also verify and leave the panel closed
  const m3 = await sel.choose(multi, { mode: 'foldEquals', needle: '塑料', multi: true });
  check('multi: choose() verifies and closes', m3.ok && (await sel.isOpen(multi)) === false, JSON.stringify({ ok: m3.ok }));

  // ---------------------------------------------------------------------------
  // 8. A different prefixCls (rocket-select) works without code changes
  // ---------------------------------------------------------------------------
  const rock = new RcSelect(page, { prefixCls: 'rocket-select' });
  const r1 = await rock.choose(rocket, { mode: 'foldEquals', needle: '塑料' });
  check('rocket-select: picked 塑料 with prefixCls override', r1.ok, JSON.stringify(r1));

  // ---------------------------------------------------------------------------
  // 9. Keyboard-only path
  // ---------------------------------------------------------------------------
  await page.reload();
  const sel2 = new RcSelect(page);
  const kb = await sel2.pickByKeyboard(page.locator('#sel-single'), { needle: 'PET', exclude: '全选' });
  check('keyboard: PET selected by ArrowDown walk', kb.ok, JSON.stringify(kb));

  // ---------------------------------------------------------------------------
  // 10. Not-found is reported, never silently "succeeded"
  // ---------------------------------------------------------------------------
  const miss = await sel2.choose(page.locator('#sel-single'), { mode: 'foldEquals', needle: '不存在的选项' });
  check('miss: reported as failure', miss.ok === false, JSON.stringify({ ok: miss.ok, via: miss.via }));
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
const total = results.length;
if (failed.length) {
  console.error(`\n${failed.length} failed / ${total}`);
  process.exit(1);
}
console.log(`${total} passed`);