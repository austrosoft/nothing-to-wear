/**
 * The keyboard inset, checked without a keyboard.
 *
 * No browser available here has one, which is exactly how a wrong `--kb`
 * survived on his phone for two days while every local measurement said fine.
 * So the decision — trust this number, or refuse it — is a pure function, and
 * this drives it with the numbers real browsers actually report.
 *
 * The case that matters is CHROME FOR iOS, where `innerHeight`, `vv.height`
 * and `vv.offsetTop` disagree and the difference came out at ~80% of the
 * viewport. Everything positioned by `--kb` flew: the Done pill sits at
 * `bottom: var(--kb)` and landed at the TOP of the screen beside a header.
 *
 * Run: node testing/keyboard-inset.mjs   (no server, no key, no browser)
 */
import { keyboardInset, IMPLAUSIBLE_KEYBOARD_FRACTION } from "../src/lib/keyboard.ts";

const fails = [];
const check = (n, ok, d = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${n}${d ? " — " + d : ""}`);
  if (!ok) fails.push(n);
};

// iPhone 15 Pro Max, Safari, keyboard up: the case this feature was built for.
const safari = keyboardInset(932, 596, 0);
check("a real keyboard is measured and trusted", safari.inset === 336 && safari.trusted, `${safari.inset}px`);

// No keyboard.
const closed = keyboardInset(932, 932, 0);
check("no keyboard is zero", closed.inset === 0, `${closed.inset}px`);

// Sub-pixel noise while scrolling: a keyboard is not 8px tall.
const noise = keyboardInset(932, 924, 0);
check("scroll noise is not a keyboard", noise.inset === 0, `raw ${noise.raw}px -> ${noise.inset}px`);

/*
 * THE BUG. His screenshot: the Done pill drawn at the top of the screen beside
 * the "Name" header, which needs --kb to be most of the viewport.
 */
const criOS = keyboardInset(932, 190, 0);
check(
  "an implausible inset is refused, not clamped",
  criOS.inset === 0 && !criOS.trusted,
  `raw ${criOS.raw}px of 932 -> ${criOS.inset}px`,
);
check(
  "and the raw number survives for whoever debugs it next",
  criOS.raw === 742,
  `${criOS.raw}px`,
);

/*
 * THE NEGATIVE CONTROL, and the reason the bound is 0.7 rather than something
 * tighter. A landscape keyboard really is over half the screen, and refusing
 * THAT would break the case the property exists to serve.
 */
const landscape = keyboardInset(430, 170, 0);
check(
  "a landscape keyboard is still believed",
  landscape.trusted && landscape.inset === 260,
  `${landscape.inset}px of 430 = ${Math.round((260 / 430) * 100)}%`,
);
check(
  "the bound sits between the two",
  260 / 430 < IMPLAUSIBLE_KEYBOARD_FRACTION && 742 / 932 > IMPLAUSIBLE_KEYBOARD_FRACTION,
  `${Math.round((260 / 430) * 100)}% < ${IMPLAUSIBLE_KEYBOARD_FRACTION * 100}% < ${Math.round((742 / 932) * 100)}%`,
);

// offsetTop is subtracted: a pinch-zoomed page must not read as a keyboard.
const zoomed = keyboardInset(932, 600, 332);
check("a scrolled visual viewport is not a keyboard", zoomed.inset === 0, `${zoomed.inset}px`);

console.log(fails.length ? `\n${fails.length} failed: ${fails.join(", ")}` : "\nall good");
process.exit(fails.length ? 1 : 0);
