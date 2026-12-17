import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type FakeAzureDevOps, startFakeAzureDevOps } from '../../fake/index';
import { type Core, createCore, Failure, recognizeRepository } from './index';

const website = { organization: 'contoso', project: 'Fabrikam', name: 'website' };

let azureDevOps: FakeAzureDevOps;
let core: Core;

beforeEach(async () => {
  azureDevOps = await startFakeAzureDevOps();
  const token = azureDevOps.issueToken();
  core = createCore({ address: azureDevOps.address, getAccessToken: async () => token });
});

afterEach(() => azureDevOps.stop());

test('All Active lists the active Pull Requests of the repository, and tells drafts apart', async () => {
  const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  repository.addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
  repository.addPullRequest({ title: 'Try a new menu', createdBy: 'Jonas Field', isDraft: true });
  repository.addPullRequest({ title: 'Old news', createdBy: 'Mira Holt', status: 'completed' });
  repository.addPullRequest({ title: 'Wrong turn', createdBy: 'Mira Holt', status: 'abandoned' });
  azureDevOps
    .addRepository('contoso', 'Fabrikam', 'api')
    .addPullRequest({ title: 'Elsewhere', createdBy: 'Mira Holt' });

  expect(await core.allActive(website)).toEqual([
    { id: 2, title: 'Try a new menu', createdBy: 'Jonas Field', isDraft: true },
    { id: 1, title: 'Add a search box', createdBy: 'Mira Holt', isDraft: false },
  ]);
});

test('an HTTPS dev.azure.com address is recognized as the repository it leads to', () => {
  expect(recognizeRepository(['https://dev.azure.com/contoso/Fabrikam/_git/website'])).toEqual(website);
  // The address the website offers for cloning carries the organization as a user name.
  expect(recognizeRepository(['https://contoso@dev.azure.com/contoso/Fabrikam/_git/website'])).toEqual(
    website,
  );
});

test('a repository is recognized by whichever of its remotes leads to Azure DevOps', () => {
  expect(
    recognizeRepository([
      '../backup.git',
      'https://dev.azure.com/contoso/100%/_git/website',
      'https://github.com/contoso/website.git',
      'https://dev.azure.com/contoso/Fabrikam/_git/website',
    ]),
  ).toEqual(website);
});

test('addresses from elsewhere are not recognized', () => {
  expect(recognizeRepository(['https://github.com/contoso/website.git'])).toBeUndefined();
  expect(recognizeRepository([])).toBeUndefined();
});

describe('when Azure DevOps turns the sign-in away', () => {
  beforeEach(() => {
    azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  });

  test('the failure names the organization, whom to ask, and the reason Azure DevOps gave', async () => {
    azureDevOps.refuseSignIn({
      with: 'status',
      reason: "TF400813: The user 'mira@contoso.example' is not authorized to access this resource.",
    });

    const failure = await failureOf(core.allActive(website));

    expect(failure.kind).toBe('signInRefused');
    expect(failure.message).toBe(
      "Azure DevOps did not accept your sign-in for the organization “contoso”. Your account may have no access to it, or the organization may not allow signing in from VS Code. Ask its administrator. Azure DevOps answered: TF400813: The user 'mira@contoso.example' is not authorized to access this resource.",
    );
  });

  test('the sign-in page in place of the data is the same failure', async () => {
    azureDevOps.refuseSignIn({ with: 'sign-in page' });

    const failure = await failureOf(core.allActive(website));

    expect(failure.kind).toBe('signInRefused');
    expect(failure.message).toBe(
      'Azure DevOps did not accept your sign-in for the organization “contoso”. Your account may have no access to it, or the organization may not allow signing in from VS Code. Ask its administrator.',
    );
  });
});

test('any other refusal is told in the words of Azure DevOps', async () => {
  const failure = await failureOf(
    core.allActive({ organization: 'contoso', project: 'Fabrikam', name: 'missing' }),
  );

  expect(failure.kind).toBe('other');
  expect(failure.message).toBe(
    'Azure DevOps answered: TF401019: The Git repository with name or identifier missing does not exist or you do not have permissions for the operation you are attempting.',
  );
});

async function failureOf(query: Promise<unknown>): Promise<Failure> {
  const outcome = await query.catch((error: unknown) => error);
  if (!(outcome instanceof Failure)) throw new Error('Expected a Failure', { cause: outcome });
  return outcome;
}
