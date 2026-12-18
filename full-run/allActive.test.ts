import type { Locator, Page } from 'playwright-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { type FakeAzureDevOps, startFakeAzureDevOps } from '../fake/index';
import { inWindow } from './window';

let azureDevOps: FakeAzureDevOps;

beforeEach(async () => {
  azureDevOps = await startFakeAzureDevOps();
});

afterEach(() => azureDevOps.stop());

test('after signing in, All Active in the sidebar holds the Pull Requests of the open repository', async () => {
  const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  repository.addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
  repository.addPullRequest({ title: 'Try a new menu', createdBy: 'Jonas Field', isDraft: true });

  await inWindow(
    { azureDevOps, remoteAddress: 'https://dev.azure.com/contoso/Fabrikam/_git/website' },
    async (window) => {
      const items = await signIn(window);
      await items.nth(1).waitFor();
      expect(await items.allInnerTexts()).toEqual([
        'All Active',
        expect.stringMatching(/^Try a new menu\s*Draft · !2 by Jonas Field$/),
        expect.stringMatching(/^Add a search box\s*!1 by Mira Holt$/),
      ]);
    },
  );
});

test('the Refresh button fills an empty list, and a lost connection is explained until a retry succeeds', async () => {
  const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');

  await inWindow(
    { azureDevOps, remoteAddress: 'https://dev.azure.com/contoso/Fabrikam/_git/website' },
    async (window) => {
      const items = await signIn(window);
      await items.filter({ hasText: 'No active Pull Requests' }).waitFor();

      repository.addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
      // VS Code shows the buttons of a view while the pointer or the keyboard is in it.
      await items.first().hover();
      const refresh = window.getByRole('button', { name: 'Refresh', exact: true });
      await refresh.click();
      await items.filter({ hasText: 'Add a search box' }).waitFor();

      azureDevOps.loseConnection('before an answer');
      await refresh.click();
      const retry = items.filter({ hasText: 'Try again' });
      await retry.waitFor();
      const explanation = window.getByText('Azure DevOps could not be reached');
      await explanation.waitFor();

      azureDevOps.restoreConnection();
      await retry.click();
      await items.filter({ hasText: 'Add a search box' }).waitFor();
      await explanation.waitFor({ state: 'hidden' });
    },
  );
});

/** Signs in from the sidebar, and gives the items of the tree there. */
async function signIn(window: Page): Promise<Locator> {
  await window.getByRole('tab', { name: 'Azure DevOps' }).click();
  // Exactly so: newer versions of VS Code have a “Sign In” of their own.
  await window.getByRole('button', { name: 'Sign in', exact: true }).click();
  // VS Code itself asks whether the extension may use the account.
  await window.getByRole('button', { name: 'Allow' }).click();
  return window.getByRole('tree', { name: 'Pull Requests' }).getByRole('treeitem');
}
