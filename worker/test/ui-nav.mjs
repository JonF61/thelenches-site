// worker/test/ui-nav.mjs: open a panel screen in the browser checks. Since 17 Dec (Jon) Stats,
// Inbox and Holly are single menu entries whose screens are tabs along their top.
export const GROUP = {
  Inbox: 'Inbox', Suggestions: 'Inbox',
  Autonomy: 'Holly', Lessons: 'Holly', Newsletter: 'Stats', Website: 'Stats',
};
const re = (label) => new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\s|\\d|!|$)'); // textContent runs the count on: "Inbox3"

// A grouped screen's tab (visible once its group is open).
export const tabOf = (page, label) => page.locator('.group-tabs button', { hasText: re(label) });

// Submissions and Replies were merged into the one Inbox screen (18 Dec 2026, Jon).
const MERGED = { Submissions: 'Inbox', Replies: 'Inbox' };

export async function openScreen(page, asked) {
  const label = MERGED[asked] || asked;
  const g = GROUP[label];
  const btn = page.locator('nav.side button', { hasText: re(g || label) });
  // Phones: the menu may sit behind a menu button.
  if (!(await btn.isVisible())) await page.locator('button[aria-label*="enu"]').first().click().catch(() => {});
  await btn.click();
  if (!g) return;
  const tab = tabOf(page, label);
  await tab.waitFor();
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
}
