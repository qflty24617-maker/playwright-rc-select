// Text folding + option matching for rc-select style dropdowns.
// Pure functions, no browser required — this file is fully unit-testable.

/**
 * Fold an option label into a comparable key.
 *
 * Why not just toLowerCase(): real dropdowns mix locales. Turkish "İ" lowercases
 * to "i" only with a Turkish locale, JS gives "i̇" (i + combining dot), which then
 * fails an equality test against "i". Same story for Ş/Ğ/Ü/Ö/Ç and for accented
 * Latin. So: map the Turkish specials by hand, NFD-decompose, strip combining
 * marks, then lowercase and drop everything that is not a letter/digit/CJK.
 */
export function fold(value) {
  return String(value == null ? '' : value)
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
}

/** CJK characters only — used to compare the Chinese half of a bilingual label. */
export function cjkOnly(value) {
  return (String(value == null ? '' : value).match(/[\u4e00-\u9fff]/g) || []).join('');
}

/** Drop parenthetical qualifiers, e.g. "合成锆石（合成立方氧化锆）" -> "合成锆石". */
export function withoutParens(value) {
  return String(value == null ? '' : value).replace(/[（(【\[][^）)】\]]*[）)】\]]/g, '');
}

const MODES = new Set(['foldEquals', 'foldIncludes', 'code', 'firstEnabled', 'regex']);

/**
 * Build a predicate over an option label.
 *
 * @param {object} spec
 * @param {'foldEquals'|'foldIncludes'|'code'|'firstEnabled'|'regex'} spec.mode
 * @param {string} [spec.needle]  target text (folded for comparison)
 * @param {string} [spec.exclude] regex of labels to never pick, e.g. "全选|select all"
 * @param {string} [spec.source]  regex source when mode === 'regex'
 * @param {string} [spec.flags]   regex flags when mode === 'regex'
 */
export function buildMatcher(spec = {}) {
  const mode = spec.mode || 'foldEquals';
  if (!MODES.has(mode)) throw new Error(`unknown match mode: ${mode}`);

  const needle = fold(spec.needle);
  if (mode !== 'firstEnabled' && mode !== 'regex' && !needle) {
    throw new Error(`mode ${mode} needs a non-empty needle`);
  }

  let exclude = null;
  if (spec.exclude) {
    // An invalid user regex should not silently fall through to "no exclusion" —
    // that is exactly how people end up selecting the "select all" row.
    exclude = new RegExp(spec.exclude, 'i');
  }

  const codeRe = mode === 'code' ? new RegExp(`^${escapeRe(needle)}(?![a-z0-9])`) : null;
  const userRe = mode === 'regex' ? new RegExp(spec.source, spec.flags || '') : null;

  return function matches(label) {
    const raw = String(label == null ? '' : label);
    if (exclude && exclude.test(raw)) return false;

    const folded = fold(raw);
    switch (mode) {
      case 'firstEnabled':
        return true;
      case 'foldEquals':
        return folded === needle;
      case 'foldIncludes':
        // Prefer an exact hit; the caller does that by testing equality first.
        return folded.includes(needle);
      case 'code':
        return folded === needle || codeRe.test(folded);
      case 'regex':
        return userRe.test(raw);
      default:
        return false;
    }
  };
}

/**
 * Score every candidate label and return the best index, or -1.
 * `foldEquals` beats `foldIncludes` because "二月" must not win over "十二月".
 */
export function bestIndex(labels, spec = {}) {
  const matches = buildMatcher(spec);
  const mode = spec.mode || 'foldEquals';
  const needle = fold(spec.needle);

  let partial = -1;
  for (let i = 0; i < labels.length; i++) {
    const label = labels[i];
    if (!matches(label)) continue;
    if (mode === 'foldIncludes' && fold(label) === needle) return i;
    if (partial === -1) partial = i;
  }
  return partial;
}

/**
 * True when a read-back value should be considered "the selection now contains want".
 *
 * Real selects echo their value in three shapes, all of which must work:
 *   - a tag list                       ['PE', 'PP']
 *   - a comma-joined summary           'PE,PP,PET'
 *   - a value plus a parenthetical     'PE（聚乙烯）'
 *
 * The parenthetical case is matched by shape, not by prefix folding: prefix matching
 * would let 'PET' satisfy a check for 'PE', which is exactly the kind of silent
 * false positive this library is supposed to prevent.
 */
export function selectionContains(readBack, want, { mode = 'foldEquals' } = {}) {
  const wantText = String(want == null ? '' : want);
  const wantFolded = fold(wantText);
  if (!wantFolded) return false;

  const parenRe = new RegExp(`^\\s*${escapeRe(wantText)}\\s*[（(【\\[]`);
  const contain = mode === 'foldIncludes';

  const test = (text) => {
    const raw = String(text == null ? '' : text);
    if (parenRe.test(raw)) return true;
    const folded = fold(raw);
    if (!folded) return false;
    if (folded === wantFolded) return true;
    return contain && folded.includes(wantFolded);
  };

  const list = Array.isArray(readBack) ? readBack : [readBack];
  for (const raw of list) {
    if (test(raw)) return true;
    // Multi-value summaries are joined by punctuation, never by spaces
    // (labels themselves contain spaces), so split on punctuation only.
    const parts = String(raw == null ? '' : raw)
      .split(/[,，;；|\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1 && parts.some(test)) return true;
  }
  return false;
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}