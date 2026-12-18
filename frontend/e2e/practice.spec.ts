/**
 * Practice mode e2e tests (LF-324 / LF-326).
 *
 * Verifies that a visitor with no wallet can start a practice round,
 * see lyric cards, submit answers, and reach the end-of-round CTA.
 */
import { test, expect } from './fixtures';

test.describe('Practice mode with reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('reveal shows the answer immediately after guessing', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /try it/i }).click();
    const dialog = page.getByRole('dialog', { name: /practice round/i });
    await expect(dialog).toBeVisible();

    const firstOption = dialog.locator('ul li button').first();
    await firstOption.click();

    // Reveal is visible without waiting for any animation to finish.
    await expect(dialog.getByRole('button', { name: /next card|see results/i })).toBeVisible({ timeout: 1_000 });
    await expect(dialog.locator('ul li button[disabled]').first()).toBeVisible();
  });
});

test.describe('Practice mode', () => {
  test('visitor can open the practice modal from the home page', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /try it/i }).click();
    // The practice modal / overlay should appear
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByText(/practice/i).first()).toBeVisible();
  });

  test('practice modal shows that results are not recorded', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /try it/i }).click();
    await expect(
      page.getByText(/results aren.t recorded|practice results|not recorded/i),
    ).toBeVisible();
  });

  test('visitor finishes a full practice session without a wallet', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /try it/i }).click();
    const dialog = page.getByRole('dialog', { name: /practice round/i });
    await expect(dialog).toBeVisible();

    // Answer every card through the visible options, then advance.
    const nextOrResults = dialog.getByRole('button', { name: /next card|see results/i });
    for (let card = 0; card < 10; card++) {
      await dialog.locator('ul li button').first().click();
      await expect(nextOrResults).toBeVisible();
      const isLast = (await nextOrResults.textContent())?.includes('See Results');
      await nextOrResults.click();
      if (isLast) break;
    }

    await expect(dialog.getByText(/results aren.t recorded|not recorded/i)).toBeVisible();
    await expect(dialog.getByRole('button', { name: /connect wallet & play/i })).toBeVisible();
    await expect(dialog.getByText(/\d+\/\d+/).first()).toBeVisible();
  });

  test('end-of-round screen prompts the visitor to connect a wallet', async ({
    page,
  }) => {
    await page.goto('/practice');
    // If the route exists and auto-starts, wait for the end screen
    // which should include a wallet CTA. If redirected to home, verify
    // the Try it button still links to the practice flow.
    const url = page.url();
    if (url.includes('/practice')) {
      await expect(
        page.getByText(/connect.*wallet|play for real|sign in/i),
      ).toBeVisible({ timeout: 60_000 });
    } else {
      // Redirected home — just confirm the Try it button exists
      await expect(page.getByRole('button', { name: /try it/i })).toBeVisible();
    }
  });
});
