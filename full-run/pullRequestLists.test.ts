import type { Locator, Page } from 'playwright-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { type FakeAzureDevOps, startFakeAzureDevOps } from '../fake/index';
import { inWindow } from './window';

let azureDevOps: FakeAzureDevOps;

beforeEach(async () => {
  azureDevOps = await startFakeAzureDevOps();
});

afterEach(() => azureDevOps.stop());

test('after signing in, the sidebar holds the lists of the open repository, and follows its current branch', async () => {
  azureDevOps.addGroup('Website Team', ['Mira Holt']);
  const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  repository.addPullRequest({
    title: 'Add a search box',
    createdBy: 'Jonas Field',
    sourceBranch: 'feature/search',
    reviewers: { 'Website Team': 0 },
  });
  repository.addPullRequest({ title: 'Try a new menu', createdBy: 'Mira Holt', isDraft: true });
  const search = expect.stringMatching(/^Add a search box\s*!1 by Jonas Field$/);
  const menu = expect.stringMatching(/^Try a new menu\s*Draft · !2 by Mira Holt$/);

  await inWindow(
    { azureDevOps, remoteAddress: 'https://dev.azure.com/contoso/Fabrikam/_git/website' },
    async (window, git) => {
      const items = await signIn(window);
      const withoutLocal = [
        'Waiting For My Review',
        search,
        'Created By Me',
        menu,
        'All Active',
        menu,
        search,
      ];
      const expectItems = (expected: unknown[]) =>
        expect.poll(() => items.allInnerTexts(), { timeout: 30_000 }).toEqual(expected);

      await expectItems([
        'Local Pull Request Branches',
        'No active Pull Requests from your local branches',
        ...withoutLocal,
      ]);

      git('switch', '--quiet', '--create', 'feature/search');
      await expectItems(['Local Pull Request Branches', search, ...withoutLocal]);
    },
  );
});

test('the Refresh button fills an empty list, and a lost connection is explained until a retry succeeds', async () => {
  const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');

  await inWindow(
    { azureDevOps, remoteAddress: 'https://dev.azure.com/contoso/Fabrikam/_git/website' },
    async (window) => {
      const items = await signIn(window);
      await items.filter({ hasText: /^No active Pull Requests$/ }).waitFor();

      repository.addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
      // VS Code shows the buttons of a view while the pointer or the keyboard is in it.
      await items.first().hover();
      const refresh = window.getByRole('button', { name: 'Refresh', exact: true });
      await refresh.click();
      await items.filter({ hasText: 'Add a search box' }).first().waitFor();

      azureDevOps.loseConnection('before an answer');
      await refresh.click();
      const retry = items.filter({ hasText: 'Try again' }).first();
      await retry.waitFor();
      const explanation = window.getByText('Azure DevOps could not be reached');
      await explanation.waitFor();

      azureDevOps.restoreConnection();
      await retry.click();
      await items.filter({ hasText: 'Add a search box' }).first().waitFor();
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
