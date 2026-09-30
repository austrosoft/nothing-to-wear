/**
 * Sign a Playwright page in, because the app has accounts now.
 *
 * Every browser test in here used to open `/closet` and find a closet. With
 * real sessions they find the login screen instead, so each one starts by
 * making an account — a fresh one per run, so tests never share state and a
 * failure is never last run's leftovers.
 *
 * Signing up rather than signing in as a fixture user on purpose: a fixture
 * account would have to be seeded, would accumulate the litter of every test
 * that ever ran, and would make "B's closet is empty" impossible to assert.
 *
 * Signup is invite-gated now, so the dev server these tests drive must be
 * started with CLOTHER_INVITE_CODE set. The default below is what every test
 * header tells you to use; the real code lives only in the environment and is
 * never in this repository.
 */
export const TEST_INVITE = process.env.CLOTHER_INVITE_CODE ?? "test-invite";

/**
 * `stylist`: since 30 Sep a new account lands on the NEW stylist (migration
 * 020, signup). Most tests here are about classic, so by default the fresh
 * account taps the switch back — the same tap a person makes, recorded the
 * same way. Pass `{ stylist: "default" }` to keep what signup gave it.
 */
export async function signIn(page, base, label = "test", { stylist = "classic" } = {}) {
  const stamp = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  await page.goto(`${base}/signup`, { waitUntil: "domcontentloaded" });
  await page.locator("#name").waitFor({ state: "visible", timeout: 30000 });
  await page.locator("#invite").fill(TEST_INVITE);
  await page.locator("#name").fill(`ZZ ${label}`);
  await page.locator("#email").fill(`zz-${stamp}@example.com`);
  await page.locator("#password").fill(`password-${stamp}`);
  /*
   * Required at signup now — it changes every suggestion, so it is asked
   * before the first request rather than in settings afterwards. The input is
   * sr-only inside its label, so the label is what a thumb hits.
   */
  await page.getByText("Womenswear", { exact: true }).click();

  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/signup"), { timeout: 30000 }),
    page.getByRole("button", { name: /make my closet/i }).click(),
  ]);

  if (stylist === "classic") {
    await page.request.post(`${base}/api/stylist-version`, { data: { version: "classic", source: "account" } });
  }
  return { email: `zz-${stamp}@example.com`, password: `password-${stamp}` };
}
