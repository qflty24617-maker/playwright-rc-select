// In-page scanner. Everything here is self-contained on purpose: this function is
// serialized and executed inside the browser, so it must not close over imports.

/**
 * Scan the newest visible dropdown for a matching option and tag it.
 *
 * @param {object} spec
 * @param {string} spec.prefixCls     'ant-select' | 'rocket-select' | any rc-select build
 * @param {string} spec.mode          foldEquals | foldIncludes | code | firstEnabled | regex
 * @param {string} [spec.needle]      target label
 * @param {string} [spec.exclude]     regex of labels to skip
 * @param {string} [spec.source]      regex source for mode=regex
 * @param {string} [spec.flags]       regex flags for mode=regex
 * @param {string} [spec.hitAttr]     DOM attribute used to tag the winner
 * @returns {{found:boolean,text?:string,index?:number,options?:string[],scrolled?:boolean,reason?:string,count?:number}}
 */
export function scanOptions(spec) {
  const cls = spec.prefixCls || 'ant-select';
  const hitAttr = spec.hitAttr || 'data-rcs-hit';

  const fold = (v) =>
    String(v == null ? '' : v)
      .replace(/İ/g, 'I')
      .replace(/ı/g, 'i')
      .replace(/Ş/g, 'S')
      .replace(/ş/g, 's')
      .replace(/Ğ/g, 'G')
      .replace(/ğ/g, 'g')
      .replace(/Ü/g, 'U')
      .replace(/ü/g, 'u')
      .replace(/Ö/g, 'O')
      .replace(/ö/g, 'o')
      .replace(/Ç/g, 'C')
      .replace(/ç/g, 'c')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '');

  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
  };

  // Clear tags from a previous round.
  document.querySelectorAll(`[${hitAttr}="1"]`).forEach((el) => el.removeAttribute(hitAttr));

  // The trap: the element referenced by input[aria-controls] is often a 0x0 placeholder
  // with zero options. The real panel is a sibling portal at the end of <body>.
  // Pick the LAST dropdown that is visible, not hidden-flagged, and actually has options.
  const dropSel = `.${cls}-dropdown`;
  const optionSel = `.${cls}-item-option`;
  const candidates = Array.prototype.slice
    .call(document.querySelectorAll(dropSel))
    .filter(
      (d) =>
        !(String(d.className || '').includes('hidden')) &&
        visible(d) &&
        d.querySelectorAll(optionSel).length > 0
    );
  const root = candidates[candidates.length - 1] || null;
  if (!root) return { found: false, reason: 'no-visible-dropdown' };

  let options = Array.prototype.slice.call(root.querySelectorAll(optionSel));
  if (!options.length) {
    options = Array.prototype.slice
      .call(root.querySelectorAll('[role=option]'))
      .filter((o) => !o.querySelector('[role=option]'));
  }

  const labelOf = (o) => {
    const content = o.querySelector(`.${cls}-item-option-content`);
    return String((content && content.innerText) || o.innerText || o.getAttribute('title') || '')
      .replace(/\s+/g, ' ')
      .trim();
  };
  const isDisabled = (o) =>
    String(o.className || '').includes('disabled') || o.getAttribute('aria-disabled') === 'true';

  const labels = options.map(labelOf);
  const excludeRe = spec.exclude ? new RegExp(spec.exclude, 'i') : null;
  const needle = fold(spec.needle);
  const codeRe =
    spec.mode === 'code' && needle ? new RegExp(`^${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9])`) : null;
  const userRe = spec.mode === 'regex' ? new RegExp(spec.source, spec.flags || '') : null;

  const accepts = (o, label) => {
    if (isDisabled(o)) return false;
    if (excludeRe && excludeRe.test(label)) return false;
    const f = fold(label);
    switch (spec.mode || 'foldEquals') {
      case 'firstEnabled':
        return true;
      case 'foldEquals':
        return f === needle;
      case 'foldIncludes':
        return f.includes(needle);
      case 'code':
        return f === needle || (codeRe ? codeRe.test(f) : false);
      case 'regex':
        return userRe ? userRe.test(label) : false;
      default:
        return false;
    }
  };

  // foldIncludes prefers an exact hit before a substring hit.
  let hitIdx = -1;
  for (let i = 0; i < options.length; i++) {
    const label = labels[i];
    if (!accepts(options[i], label)) continue;
    if ((spec.mode || 'foldEquals') === 'foldIncludes' && fold(label) === needle) {
      hitIdx = i;
      break;
    }
    if (hitIdx === -1) hitIdx = i;
  }

  if (hitIdx >= 0) {
    const el = options[hitIdx];
    const r = el.getBoundingClientRect();
    const vh = window.innerHeight || 0;
    const vw = window.innerWidth || 0;
    const cx = Math.max(0, Math.min(vw - 1, r.x + r.width / 2));
    const cy = Math.max(0, Math.min(vh - 1, r.y + r.height / 2));
    // Inside the viewport is not enough: the virtual list holder clips rows outside
    // its own scroll window, so a rect can look fine and still be unclickable. Hit
    // test the centre pixel — whatever sits on top is what a real click would hit.
    const top = document.elementFromPoint(cx, cy);
    // `top.contains(el)` must NOT be part of this test: <body> contains every option,
    // so it would mark a clipped row as clickable and the click lands on blank page.
    const clickable = !!top && (top === el || el.contains(top));
    // Only report coordinates when the option is genuinely on screen and exposed.
    // Measuring after a scroll is unreliable (`scroll-behavior: smooth` keeps moving
    // for a few frames and the click lands one row off), so off-screen options are
    // clicked through Playwright's locator, which waits for the page to settle.
    const onScreen =
      r.width > 0 &&
      r.height > 0 &&
      r.top >= 0 &&
      r.left >= 0 &&
      r.bottom <= vh &&
      r.right <= vw &&
      clickable;

    el.setAttribute(hitAttr, '1');
    return {
      found: true,
      text: labels[hitIdx],
      index: hitIdx,
      onScreen,
      rect: { x: r.x, y: r.y, w: r.width, h: r.height },
      options: labels.slice(0, 100),
    };
  }

  // Not rendered yet? rc-select virtualises long lists (rc-virtual-list-holder).
  // Scroll one viewport and let the caller rescan.
  let holder = root.querySelector('.rc-virtual-list-holder');
  if (!holder) {
    let el = root;
    for (let k = 0; k < 8 && el; k++, el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 4) {
        holder = el;
        break;
      }
    }
  }
  let scrolled = false;
  if (holder) {
    const before = holder.scrollTop;
    holder.scrollTop = before + Math.max(160, holder.clientHeight * 0.85);
    scrolled = holder.scrollTop !== before;
  }
  return { found: false, scrolled, count: options.length, options: labels.slice(0, 100) };
}

/**
 * Read what a select currently shows: selector text plus rendered tags.
 * Used for read-back verification — never trust "the click did not throw".
 */
export function readSelection(spec) {
  const cls = spec.prefixCls || 'ant-select';
  const root = spec.rootId ? document.getElementById(spec.rootId) : null;
  if (!root) return { text: '', tags: [] };
  const selector = root.querySelector(`.${cls}-selector`);
  const tags = Array.prototype.slice
    .call(root.querySelectorAll(`.${cls}-selection-item`))
    .map((el) => String(el.innerText || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const text = String((selector && selector.innerText) || root.innerText || '')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, tags };
}

/** Is this select open? aria-expanded is authoritative; the -open class is a fallback. */
export function isOpen(spec) {
  const cls = spec.prefixCls || 'ant-select';
  const root = document.getElementById(spec.rootId);
  if (!root) return false;
  const input = root.querySelector('input[role=combobox]');
  if (input && input.getAttribute('aria-expanded') === 'true') return true;
  return String(root.className || '').includes(`${cls}-open`);
}

/** Text of the keyboard-highlighted option, if any. */
export function activeOptionText(spec) {
  const cls = spec.prefixCls || 'ant-select';
  const nodes = document.querySelectorAll(
    `.${cls}-dropdown:not(.${cls}-dropdown-hidden) .${cls}-item-option-active`
  );
  const last = nodes[nodes.length - 1];
  if (last) return String(last.innerText || last.getAttribute('title') || '').replace(/\s+/g, ' ').trim();
  const ae = document.activeElement;
  return ae ? String(ae.innerText || ae.getAttribute('title') || '').trim() : '';
}