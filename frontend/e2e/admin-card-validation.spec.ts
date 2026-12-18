/**
 * E2E check for card validation feedback (#1173).
 *
 * Submits an invalid year alongside valid text and verifies that focus moves
 * to the invalid field, that the error is linked to it, and that the valid
 * input is kept.
 */
import { test, expect } from './fixtures';

test.describe('Admin card validation', () => {
  test('invalid year focuses the year field and keeps valid input', async ({ walletPage: page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: /connect.*wallet|sign.*in/i }).first().click();
    await page.goto('/admin');

    const addBtn = page.getByRole('button', { name: /add card|new card|create card/i }).first();
    const isAdmin = await addBtn.isVisible({ timeout: 10_000 }).catch(() => false);
    test.skip(!isAdmin, 'Connected wallet is not an admin — skipping validation check');

    await addBtn.click();
    await page.getByLabel(/artist/i).fill('Valid Artist');
    await page.getByLabel(/title/i).fill('Valid Title');
    await page.getByLabel(/lyrics/i).fill('Valid lyrics');
    await page.getByLabel(/year/i).fill('1800');

    await page.getByRole('button', { name: /add card|save/i }).last().click();

    const year = page.getByLabel(/year/i);
    await expect(year).toBeFocused();
    await expect(year).toHaveAttribute('aria-invalid', 'true');
    await expect(year).toHaveAttribute('aria-describedby', 'card-year-error');
    await expect(page.locator('#card-year-error')).toContainText(/Year must be between/);

    await expect(page.getByLabel(/artist/i)).toHaveValue('Valid Artist');
    await expect(page.getByLabel(/title/i)).toHaveValue('Valid Title');
    await expect(page.getByLabel(/lyrics/i)).toHaveValue('Valid lyrics');
  });
});
