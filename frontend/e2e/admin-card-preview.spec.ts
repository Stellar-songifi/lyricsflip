/**
 * E2E check for the admin card editor preview (#1172).
 *
 * Enters a long multiline lyric and verifies the preview keeps the same line
 * breaks that the player sees during play.
 */
import { test, expect } from './fixtures';

const MULTILINE_LYRIC = [
  'First line of a long lyric that keeps going for a while',
  'Second line sits on its own row',
  '',
  'Third line after a blank line',
].join('\n');

test.describe('Admin card preview', () => {
  test('preview preserves line breaks of a long multiline lyric', async ({ walletPage: page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /connect.*wallet|sign.*in/i }).first().click();
    await page.goto('/admin');

    const addBtn = page.getByRole('button', { name: /add card|new card|create card/i }).first();
    const isAdmin = await addBtn.isVisible({ timeout: 10_000 }).catch(() => false);
    test.skip(!isAdmin, 'Connected wallet is not an admin — skipping preview check');

    await addBtn.click();
    await page.getByLabel(/lyrics/i).fill(MULTILINE_LYRIC);

    const preview = page.getByLabel('Card preview').getByText(/First line of a long lyric/);
    await expect(preview).toBeVisible();
    // The preview text node keeps its newlines (rendered with whitespace-pre-line).
    await expect(preview).toHaveCSS('white-space', 'pre-line');
    await expect(preview).toHaveText(MULTILINE_LYRIC);
  });
});
