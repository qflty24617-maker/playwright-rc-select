// The part that actually drives a real page: open, pick, verify.
import { scanOptions, readSelection, isOpen, activeOptionText } from './scan.mjs';
import { selectionContains } from './fold.mjs';

const DEFAULTS = {
  prefixCls: 'ant-select',
  hitAttr: 'data-rcs-hit',
  sleepStep: 130,
  openTimeout: 4000,
  scanRounds: 30,
  verifyTimeout: 6000,
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let rootSeq = 0;

/**
 * Wrap a select on the page.
 *
 * @example
 * const sel = new RcSelect(page);
 * await sel.choose(page.locator('.ant-select').first(), { mode: 'foldEquals', needle: 'PE' });
 */
export class RcSelect {
  constructor(page, options = {}) {
    this.page = page;
    this.opts = { ...DEFAULTS, ...options };
  }

  /**
   * Give the root element a stable id so in-page readers can find it again
   * without relying on CSS classes that React may re-render.
   */
  async _rootId(locator) {
    const cls = this.opts.prefixCls;
    const handle = (await locator.elementHandle()) || null;
    if (!handle) throw new Error('select locator does not resolve to an element');
    let id = await handle.evaluate(
      (el, prefix) => {
        if (!el.id) {
          el.id = `${prefix}_root_${Math.random().toString(36).slice(2, 10)}`;
        }
        if (!(el.className || '').includes(`${prefix}-`)) {
          el.setAttribute('data-rcs-warn', 'root-locator-may-be-wrong');
        }
        return el.id;
      },
      cls
    );
    return id;
  }

  async isOpen(locator) {
    const rootId = await this._rootId(locator);
    return this.page.evaluate(isOpen, { prefixCls: this.opts.prefixCls, rootId });
  }

  /**
   * Open the dropdown. Four escalating strategies — measured on real pages:
   *   1. raw mouse click on the selector's centre (survives overflow containers)
   *   2. Playwright locator click (does actionability checks)
   *   3. synthetic mouse event sequence (some builds listen on mousedown only)
   *   4. focus + ArrowDown (pure keyboard)
   *
   * @returns {Promise<'mouse'|'pwclick'|'dom'|'key'|null>}
   */
  async open(locator, { timeout = this.opts.openTimeout } = {}) {
    const cls = this.opts.prefixCls;
    const step = this.opts.sleepStep;
    const selector = locator.locator(`.${cls}-selector`).first();
    const target = (await selector.count()) > 0 ? selector : locator;
    const rootId = await this._rootId(locator);

    // Idempotent on purpose: clicking an already-open select toggles it CLOSED.
    // Pages routinely leave a panel open from a previous step, so blind clicking
    // turns "open" into "close" and every later action silently misfires.
    if (await this.page.evaluate(isOpen, { prefixCls: cls, rootId })) return 'already-open';

    const settled = async () => {
      for (let i = 0; i < 12; i++) {
        await sleep(step);
        if (await this.page.evaluate(isOpen, { prefixCls: cls, rootId })) return true;
      }
      return false;
    };

    await locator.scrollIntoViewIfNeeded({ timeout }).catch(() => {});
    await sleep(180);

    // 1) raw coordinates
    try {
      const box = await target.boundingBox({ timeout: 3000 });
      if (box && box.width > 0 && box.height > 0) {
        await this.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        if (await settled()) return 'mouse';
      }
    } catch {}

    // 2) locator click
    try {
      await target.click({ timeout });
      if (await settled()) return 'pwclick';
    } catch {}

    // 3) synthetic event sequence
    try {
      await target.evaluate((el) => {
        const o = { bubbles: true, cancelable: true, view: window, button: 0 };
        el.dispatchEvent(new PointerEvent('pointerdown', o));
        el.dispatchEvent(new MouseEvent('mousedown', o));
        el.dispatchEvent(new PointerEvent('pointerup', o));
        el.dispatchEvent(new MouseEvent('mouseup', o));
        el.dispatchEvent(new MouseEvent('click', o));
      });
      if (await settled()) return 'dom';
    } catch {}

    // 4) keyboard
    try {
      const input = locator.locator(`input.${cls}-selection-search-input`).first();
      const box = (await input.count()) > 0 ? input : locator.locator('input').first();
      await box.focus({ timeout: 2000 });
      await this.page.keyboard.press('ArrowDown');
      if (await settled()) return 'key';
    } catch {}

    return null;
  }

  /**
   * Find the matching option (scrolling virtual lists if needed) and click it.
   * @returns {Promise<{ok:boolean, text?:string, via?:string, options?:string[]}>}
   */
  async pick(spec = {}) {
    const scanSpec = {
      prefixCls: this.opts.prefixCls,
      hitAttr: this.opts.hitAttr,
      mode: spec.mode || 'foldEquals',
      needle: spec.needle,
      exclude: spec.exclude,
      source: spec.source,
      flags: spec.flags,
    };

    let last = null;
    let found = null;
    for (let round = 0; round < (spec.rounds || this.opts.scanRounds); round++) {
      last = await this.page.evaluate(scanOptions, scanSpec);
      if (last.found) {
        found = last;
        break;
      }
      if (last.reason === 'no-visible-dropdown') {
        await sleep(220);
        continue;
      }
      if (!last.scrolled) {
        // Nothing moved — one more look, then give up instead of spinning.
        await sleep(220);
        const again = await this.page.evaluate(scanOptions, scanSpec);
        if (again.found) {
          found = again;
          break;
        }
        return { ok: false, options: (again.options || []).slice(0, 40) };
      }
      await sleep(190);
    }
    if (!found) return { ok: false, options: (last && last.options || []).slice(0, 40) };

    // Option A: already on screen — click the pixels. No scrolling, no element handle
    // to go stale, and it survives React rebuilding the list.
    const r = found.rect;
    if (found.onScreen && r && r.w > 0 && r.h > 0) {
      try {
        await this.page.mouse.click(r.x + r.w / 2, r.y + r.h / 2);
        return { ok: true, text: found.text, via: 'mouse' };
      } catch {}
    }

    // Option B: off screen — let Playwright drive the click. Its actionability checks
    // wait until the element stops moving, which is exactly what a smooth scroll
    // breaks when you try to do it by hand.
    const cls = this.opts.prefixCls;
    const panel = this.page.locator(`.${cls}-dropdown:not(.${cls}-dropdown-hidden)`).last();
    const byText = panel.locator(`.${cls}-item-option`).filter({ hasText: found.text }).first();
    try {
      await byText.click({ timeout: 4000 });
      const settledText = (await this.page.evaluate(activeOptionText, { prefixCls: cls })) || '';
      return { ok: true, text: found.text, via: settledText ? 'locator' : 'locator' };
    } catch {}

    // Option C: last resort — the tagged node if it still exists, then a force click.
    const marked = this.page.locator(`[${this.opts.hitAttr}="1"]`).last();
    if (await marked.count()) {
      await marked.click({ timeout: 2000, force: true }).catch(() => {});
      return { ok: true, text: found.text, via: 'force' };
    }
    return { ok: false, text: found.text, via: 'click-failed', options: (found.options || []).slice(0, 40) };
  }

  /**
   * Keyboard fallback: focus, ArrowDown to open, walk `active` options, Enter on a hit.
   * Works when coordinates are unusable (scrolled-off tables, tiny panels).
   */
  async pickByKeyboard(locator, spec = {}) {
    const cls = this.opts.prefixCls;
    const input = locator.locator(`input.${cls}-selection-search-input`).first();
    const box = (await input.count()) > 0 ? input : locator.locator('input').first();
    await box.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    await box.focus({ timeout: 2000 });
    await sleep(200);

    await this.page.keyboard.press('ArrowDown');
    await sleep(350);

    const needle = String(spec.needle || '').toLowerCase().replace(/\s+/g, '');
    const excludeRe = spec.exclude ? new RegExp(spec.exclude, 'i') : null;
    let lastText = '';
    let same = 0;

    for (let i = 0; i < (spec.steps || 30); i++) {
      const text = await this.page.evaluate(activeOptionText, { prefixCls: cls });
      const hit =
        text &&
        !(excludeRe && excludeRe.test(text)) &&
        String(text).toLowerCase().replace(/\s+/g, '').includes(needle);

      if (hit) {
        await this.page.keyboard.press('Enter');
        await sleep(200);
        return { ok: true, text, via: 'keyboard' };
      }
      if (text && text === lastText) {
        if (++same >= 2) break; // bottom of the list
      } else {
        same = 0;
      }
      lastText = text;
      await this.page.keyboard.press('ArrowDown');
      await sleep(150);
    }
    return { ok: false, saw: lastText };
  }

  /** What does the select show right now? */
  async read(locator) {
    const rootId = await this._rootId(locator);
    return this.page.evaluate(readSelection, { prefixCls: this.opts.prefixCls, rootId });
  }

  /**
   * Close an open panel with Tab.
   *
   * Deliberately NOT Escape: rc-select panels live inside drawers/modals, and Escape
   * bubbles up and closes the whole drawer — losing everything else on the form.
   */
  async closeWithTab() {
    await this.page.keyboard.press('Tab');
    await sleep(120);
  }

  /**
   * The one call most callers want: open, pick, read it back, retry via keyboard.
   *
   * @returns {Promise<{ok:boolean, text?:string, via?:string, readBack?:object, options?:string[]}>}
   */
  async choose(locator, spec = {}) {
    const opened = await this.open(locator);
    if (!opened) {
      const kb = await this.pickByKeyboard(locator, spec);
      if (kb.ok && spec.verify !== false) {
        const back = await this.read(locator);
        if (selectionContains([back.text, ...back.tags], spec.needle || kb.text)) {
          return { ok: true, text: kb.text, via: 'keyboard', readBack: back };
        }
      }
      return { ok: false, via: 'open-failed', readBack: await this.read(locator) };
    }

    const picked = await this.pick(spec);
    if (!picked.ok) {
      const kb = await this.pickByKeyboard(locator, spec).catch(() => ({ ok: false }));
      // Do not leave a half-open panel behind for the next field.
      if (await this.isOpen(locator).catch(() => false)) await this.closeWithTab();
      return { ok: false, text: kb.text, via: kb.ok ? 'keyboard-both' : 'not-found', options: picked.options };
    }

    if (spec.multi) await this.closeWithTab();

    if (spec.verify === false) return { ...picked, readBack: null };

    const back = await this.read(locator);
    // Modes without a needle (firstEnabled, regex) must verify against the label we
    // actually clicked — verifying against `undefined` fails a click that worked and
    // sends the keyboard fallback hunting for a different row.
    const expect = spec.needle || picked.text;
    if (selectionContains([back.text, ...back.tags], expect)) {
      return { ...picked, readBack: back };
    }

    // Click landed but the value did not change — the classic "silent fake success".
    // Retry once through the keyboard before reporting failure.
    const kb = await this.pickByKeyboard(locator, spec).catch(() => ({ ok: false }));
    const back2 = await this.read(locator);
    const ok = selectionContains([back2.text, ...back2.tags], expect);
    return {
      ok,
      text: kb.text || picked.text,
      via: ok ? 'keyboard-retry' : 'verify-failed',
      readBack: back2,
    };
  }
}

export default RcSelect;