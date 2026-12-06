import { test } from '../../fixtures';
import { expectTapTargets } from '../../helpers/tap-target';

/** Tap targets on the admin app's phone login. */
test.describe('admin tap targets on a phone @smoke', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('login: the sign-in button is at least 44px tall', async ({ page }) => {
    await page.goto('/login');
    await expectTapTargets(page.getByRole('button', { name: /^sign in$/i }), 'Sign In');
  });
});
