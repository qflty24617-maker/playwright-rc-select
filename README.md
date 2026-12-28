# playwright-rc-select

**Reliable automation for Ant Design / rc-select dropdowns — the ones that break every naive Playwright script.**

[![CI](https://github.com/qflty24617-maker/playwright-rc-select/actions/workflows/ci.yml/badge.svg)](https://github.com/qflty24617-maker/playwright-rc-select/actions/workflows/ci.yml) 

[中文说明](#中文说明) · MIT · zero runtime dependencies (Playwright is a peer)

---

If you have ever written this and watched it silently select the wrong row:

```js
await page.click('.ant-select-selector');
await page.click('.ant-select-item-option:has-text("PE")');   // picks "PET", "PE（停用）" or nothing
```

...this library is the missing 300 lines.

## Why naive code fails

Every one of these is reproduced in `demo/index.html` so you can run the failures yourself.

| Trap | What actually happens |
| --- | --- |
| **0×0 placeholder listbox** | `input[aria-controls]` points at an empty 0×0 `<div role="listbox">`. Its `aria-expanded` says "open"; the real panel is a different node. Anything keyed off `aria-controls` reads zero options. |
| **Portal panel** | The dropdown is portalled to the end of `<body>`, not nested in the select. `select > .dropdown` never matches anything. |
| **Virtual scrolling** | 150 options, 9 DOM nodes. Option #120 does not exist until you scroll the holder, and the node you grabbed is destroyed on the next render. |
| **Turkish text** | `İthalatçı Beyanı` ≠ `ithalatci beyani` under `toLowerCase()`: `İ` lowercases to `i̇` (with a combining dot), and `ı` is a different letter from `i`. Spreadsheet values are ASCII, the page is not. |
| **"Select all" / disabled decoys** | The first enabled option is often `全选` / `Select all`, and `PE` sits right below a disabled `PE（已停用）` that shares its prefix. |
| **Toggle trap** | Clicking an already-open select **closes** it. Pages routinely leave a panel open from the previous field, so "open then click" turns into "close then click blank". |

## Install

```bash
npm i -D playwright-rc-select
npx playwright install chromium
```

Works with `ant-select`, `rocket-select`, or any rc-select build — pass `prefixCls`.

## Usage

```js
import { chromium } from 'playwright';
import { RcSelect } from 'playwright-rc-select';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('https://example.com/form');

const sel = new RcSelect(page);            // new RcSelect(page, { prefixCls: 'rocket-select' })
const country = page.locator('#country');

// Exact match with Unicode folding — ASCII input, accented page.
const r = await sel.choose(country, { mode: 'foldEquals', needle: 'ITHALATCI BEYANI' });
if (!r.ok) throw new Error(`could not select: ${JSON.stringify(r)}`);

// First real option, skipping "select all" and disabled rows.
await sel.choose(page.locator('#status'), {
  mode: 'firstEnabled',
  exclude: '全选|select\\s*all',
});

// Multi select: stays open between picks, Tab closes it.
await sel.choose(page.locator('#materials'), { mode: 'foldEquals', needle: 'PP', multi: true });
```

`choose()` is the safe default: it opens, picks, reads the field back, and returns
`{ ok, text, via, readBack }`. `ok: true` means **the field really shows the value** —
not that a click did not throw. A click that lands but changes nothing is reported as
`via: 'verify-failed'`, after one keyboard retry.

### API

| Method | Purpose |
| --- | --- |
| `open(locator)` | Open idempotently. Returns `'mouse' \| 'pwclick' \| 'dom' \| 'key' \| 'already-open' \| null`. |
| `pick(spec)` | Find one option in the already-open panel and click it. |
| `choose(locator, spec)` | `open` + `pick` + read-back verification (+ keyboard retry). |
| `pickByKeyboard(locator, spec)` | Arrow-walk the `-item-option-active` row and press Enter. |
| `read(locator)` | `{ text, tags }` currently shown by the field. |
| `isOpen(locator)` | `aria-expanded`, with the `-open` class as fallback. |
| `closeWithTab()` | Close the panel with **Tab**, not Escape — Escape also closes the parent drawer/modal. |

### Match modes

| Mode | Behavior |
| --- | --- |
| `foldEquals` | Fold both sides (Turkish letters, NFD accents, case, punctuation, spaces) and compare exactly. |
| `foldIncludes` | Substring, but an exact hit always wins over a substring hit. |
| `code` | Prefix match on a token boundary — `PE` matches `PE` and `PE (polyethylene)`, never `PET`. |
| `firstEnabled` | First option that is not disabled and not excluded. |
| `regex` | Your own regex, tested against the raw label. |

`exclude` is a regex applied to the label; an invalid pattern **throws** instead of
being silently ignored.

## How it clicks

1. **Scan** inside the page: take the *last* dropdown that is visible, not
   `.hidden`, and actually contains options. This is what beats the 0×0 listbox.
2. **Hit-test the centre pixel** with `elementFromPoint`. A row can have a perfect
   `getBoundingClientRect()` and still be clipped by the virtual-list holder — clicking
   it hits blank page.
3. **On screen and exposed** → click the pixels. No element handle, no marker to go
   stale when React rebuilds the list.
4. **Off screen** → hand it to `locator.click()`, which waits for the element to stop
   moving. Measuring coordinates right after a scroll is how you get off-by-one-row
   selections when the page uses `scroll-behavior: smooth`.
5. **Not rendered yet** → scroll the virtual holder one viewport and rescan, up to
   `scanRounds` times.

## Demo

**Live, no install:** https://qflty24617-maker.github.io/playwright-rc-select/

```bash
npm run demo     # http://localhost:4321/demo/index.html
```

A fixture that reproduces all six traps with the same data: 150 rows rendered 9 at a
time, portalled panel, decoy listbox, Turkish labels, `全选` + disabled `PE（已停用）`.

## Tests

```bash
npm test          # 31 offline unit tests (folding, matchers, read-back parsing)
npm run test:e2e  # 24 assertions against the demo in a real browser
```

The e2e suite falls back to your installed Chrome when Playwright's own browsers have
not been downloaded yet.

## Scope / non-goals

- Not a form framework. One widget: rc-select dropdowns.
- No selectors for any specific site. Nothing here is tied to a particular platform.
- Does not fill inputs, upload files, or submit forms.

## License

MIT

---

## 中文说明

Ant Design / rc-select 下拉框是自动化脚本最容易出错的地方。这个库把实际踩过的坑
固化成一套可复用的选择逻辑：

- `input[aria-controls]` 常指向一个 0×0 的空 listbox，`aria-expanded` 说"已展开"，
  但真实面板是挂在 `<body>` 末尾的另一份 DOM；
- 150 个选项只渲染 9 个，目标行根本不在 DOM 里；
- 土耳其语 `İthalatçı Beyanı` 与表格里复制的 `ITHALATCI BEYANI` 在 `toLowerCase()`
  下并不相等；
- 第一个"可用"项常是「全选」，`PE` 上面还压着一个禁用的 `PE（已停用）`；
- 下拉已打开时再点一次会把面板关掉。

核心做法：页内取"最后一个可见且真有选项"的面板 → 用 `elementFromPoint` 验证中心像素
真的能点到 → 在屏幕内就按坐标点（不依赖会被重渲染冲掉的元素句柄）→ 在屏幕外交给
`locator.click()` 等元素稳定 → 虚拟列表未渲染就滚一屏重扫。点击后一律回读字段值，
回读不通过就键盘兜底重试，仍失败则明确返回 `verify-failed`，绝不假装成功。

```js
const sel = new RcSelect(page);                  // 或 { prefixCls: 'rocket-select' }
const r = await sel.choose(page.locator('#country'), {
  mode: 'foldEquals',
  needle: 'ITHALATCI BEYANI',                    // ASCII 输入，页面是带音标的土耳其语
});
if (!r.ok) throw new Error(JSON.stringify(r));   // ok 表示字段真的显示了该值
```

## 联系 / Contact

深圳 · 自动化开发：爬虫、RPA、表单与上架脚本、桌面工具，可定制。

- Telegram: [@jack_studio_cn](https://t.me/jack_studio_cn)
- GitHub: [@qflty24617-maker](https://github.com/qflty24617-maker)

Issues and PRs welcome. 如果这套逻辑帮你省下了踩坑的时间，欢迎开个 issue 讲讲你的场景。