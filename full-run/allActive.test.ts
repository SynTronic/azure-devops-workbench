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
      await window.getByRole('tab', { name: 'Azure DevOps' }).click();
      await window.getByRole('button', { name: 'Sign in' }).click();
      // VS Code itself asks whether the extension may use the account.
      await window.getByRole('button', { name: 'Allow' }).click();

      const pullRequests = window
        .getByRole('tree', { name: 'Pull Requests' })
        .getByRole('treeitem', { level: 2 });
      await pullRequests.first().waitFor();
      expect(await pullRequests.allInnerTexts()).toEqual([
        expect.stringMatching(/^Try a new menu\s*Draft · !2 by Jonas Field$/),
        expect.stringMatching(/^Add a search box\s*!1 by Mira Holt$/),
      ]);
    },
  );
});
