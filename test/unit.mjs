// Offline unit tests — no browser needed.
import { fold, cjkOnly, withoutParens, buildMatcher, bestIndex, selectionContains } from '../src/fold.mjs';

let pass = 0;
const failures = [];

function eq(actual, expected, name) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a === b) {
    pass++;
  } else {
    failures.push(`${name}\n    expected ${b}\n    actual   ${a}`);
  }
}
function ok(cond, name) {
  eq(!!cond, true, name);
}

// --- fold -------------------------------------------------------------------
eq(fold('PE'), 'pe', 'fold: case');
eq(fold('İthalatçı Beyanı'), 'ithalatcibeyani', 'fold: Turkish İ / ç / ı');
eq(fold('Şeffaf Ambalaj'), 'seffafambalaj', 'fold: Ş and ğ-free word');
eq(fold('合成锆石（合成立方氧化锆）Synthetic Zircon'), '合成锆石合成立方氧化锆syntheticzircon', 'fold: CJK kept, parens dropped');
eq(fold('  PE（聚乙烯）  '), 'pe聚乙烯', 'fold: whitespace and full-width parens');

// The bug this library exists to avoid: naive toLowerCase on "İ" yields "i̇"
// (i + combining dot) which never equals "i".
ok(fold('İ') !== 'i̇', 'fold: Turkish İ does not degrade to i+combining dot');
eq(fold('İ'), 'i', 'fold: Turkish İ folds to plain i');

// --- helpers ----------------------------------------------------------------
eq(cjkOnly('合成锆石（合成立方氧化锆）Synthetic'), '合成锆石合成立方氧化锆', 'cjkOnly');
eq(withoutParens('合成锆石（合成立方氧化锆）'), '合成锆石', 'withoutParens');

// --- exact matching ---------------------------------------------------------
const exact = buildMatcher({ mode: 'foldEquals', needle: '二月生日石' });
ok(exact('二月生日石'), 'foldEquals: exact hit');
ok(!exact('十二月生日石'), 'foldEquals: 十二月生日石 must NOT match 二月生日石');
ok(!exact('PE（已停用）'), 'foldEquals: partial label does not match');

const inc = buildMatcher({ mode: 'foldIncludes', needle: '二月生日石' });
ok(inc('十二月生日石'), 'foldIncludes: substring does match (documented behaviour)');
eq(
  bestIndex(['十二月生日石', '二月生日石'], { mode: 'foldIncludes', needle: '二月生日石' }),
  1,
  'bestIndex: exact hit wins over earlier substring hit'
);

// --- exclude ----------------------------------------------------------------
const first = buildMatcher({ mode: 'firstEnabled', exclude: '全选|select\\s*all' });
ok(!first('全选'), 'exclude: 全选 rejected');
ok(first('PE'), 'exclude: first real row accepted');

// An invalid regex must throw, not silently disable the exclusion.
let threw = false;
try {
  buildMatcher({ mode: 'foldEquals', needle: 'x', exclude: '(' });
} catch {
  threw = true;
}
ok(threw, 'exclude: invalid regex throws instead of silently disabling');

// --- code mode --------------------------------------------------------------
const code = buildMatcher({ mode: 'code', needle: '460' });
ok(code('460 塑料'), 'code: prefix with space');
ok(code('460'), 'code: bare code');
ok(!code('4600 其它'), 'code: 4600 must not match code 460');

// --- regex mode -------------------------------------------------------------
const rx = buildMatcher({ mode: 'regex', source: '^选项\\s*12\\d$' });
ok(rx('选项 120'), 'regex: matched');
ok(!rx('选项 130'), 'regex: not matched');

// --- selection read-back ----------------------------------------------------
ok(selectionContains('PE', 'PE'), 'readback: single value');
ok(selectionContains(['PE', 'PP'], 'PP'), 'readback: tag list');
ok(selectionContains('PE,PP,PET', 'PET'), 'readback: comma summary');
ok(!selectionContains('PE（聚乙烯）', 'PP'), 'readback: no false positive');
ok(selectionContains('PE（聚乙烯）', 'PE'), 'readback: folded label contains value');
ok(!selectionContains('PET', 'PE'), 'readback: PET must not satisfy a check for PE');
ok(!selectionContains('', 'PE'), 'readback: empty reads as not selected');

// --- argument validation ----------------------------------------------------
let badMode = false;
try {
  buildMatcher({ mode: 'nope', needle: 'x' });
} catch {
  badMode = true;
}
ok(badMode, 'mode: unknown mode throws');
let noNeedle = false;
try {
  buildMatcher({ mode: 'foldEquals' });
} catch {
  noNeedle = true;
}
ok(noNeedle, 'mode: missing needle throws for text modes');

// --- report -----------------------------------------------------------------
const total = pass + failures.length;
if (failures.length) {
  console.error(`\n${failures.length} failed / ${total}\n`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
} else {
  console.log(`${pass} passed`);
}