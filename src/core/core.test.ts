import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type FakeAzureDevOps, startFakeAzureDevOps } from '../../fake/index';
import {
  type Core,
  createCore,
  describeEmptiness,
  describeFailures,
  Failure,
  Freshness,
  LastLoaded,
  recognizeRepositories,
} from './index';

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

describe('a repository is recognized however it was cloned', () => {
  test.each([
    ['HTTPS', 'https://dev.azure.com/contoso/Fabrikam/_git/website'],
    ['HTTPS as the website offers it', 'https://contoso@dev.azure.com/contoso/Fabrikam/_git/website'],
    ['SSH', 'git@ssh.dev.azure.com:v3/contoso/Fabrikam/website'],
    ['SSH with a slash before the path', 'git@ssh.dev.azure.com:/v3/contoso/Fabrikam/website'],
    // Microsoft advises an alias in the SSH settings to whoever has a key for each organization.
    ['SSH through an alias of the host', 'git@devops_contoso:v3/contoso/Fabrikam/website'],
    ['SSH with all refs', 'git@ssh.dev.azure.com:v3/contoso/Fabrikam/_full/website'],
    ['SSH written as a web address', 'ssh://git@ssh.dev.azure.com/v3/contoso/Fabrikam/website'],
    ['old HTTPS', 'https://contoso.visualstudio.com/Fabrikam/_git/website'],
    [
      'old HTTPS with a collection',
      'https://contoso.visualstudio.com/DefaultCollection/Fabrikam/_git/website',
    ],
    ['old SSH', 'contoso@vs-ssh.visualstudio.com:v3/contoso/Fabrikam/website'],
    ['older SSH', 'ssh://contoso@vs-ssh.visualstudio.com:22/Fabrikam/_ssh/website'],
    ['oldest SSH', 'ssh://contoso@contoso.visualstudio.com:22/DefaultCollection/Fabrikam/_git/website'],
    ['all refs', 'https://dev.azure.com/contoso/Fabrikam/_git/_full/website'],
    ['limited refs', 'https://dev.azure.com/contoso/Fabrikam/_git/_optimized/website'],
  ])('%s', (_, address) => {
    expect(recognizeRepositories([[address]])).toEqual({ repositories: [website] });
  });
});

test.each([
  ['HTTPS', 'https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/caf%C3%A9%20%26%20shop%20%231'],
  ['SSH', 'git@ssh.dev.azure.com:v3/contoso/Fabrikam%20Fiber/caf%C3%A9%20%26%20shop%20%231'],
])(
  'names with spaces and other encoded characters lead to their Pull Requests over %s',
  async (_, address) => {
    azureDevOps
      .addRepository('contoso', 'Fabrikam Fiber', 'café & shop #1')
      .addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });

    const { repositories } = recognizeRepositories([[address]]);

    expect(repositories).toEqual([
      { organization: 'contoso', project: 'Fabrikam Fiber', name: 'café & shop #1' },
    ]);
    expect(await Promise.all(repositories.map((each) => core.allActive(each)))).toMatchObject([
      [{ title: 'Add a search box' }],
    ]);
  },
);

test.each([
  'https://dev.azure.com/contoso/_git/website',
  'https://contoso.visualstudio.com/_git/website',
  'https://contoso.visualstudio.com/DefaultCollection/_git/website',
])('an address without a project leads to the project named like the repository: %s', (address) => {
  expect(recognizeRepositories([[address]])).toEqual({
    repositories: [{ organization: 'contoso', project: 'website', name: 'website' }],
  });
});

test('a repository is recognized by whichever of its remotes leads to Azure DevOps', () => {
  const remotes = [
    '../backup.git',
    'https://dev.azure.com/contoso/100%/_git/website',
    'https://github.com/contoso/website.git',
    'https://dev.azure.com/contoso/Fabrikam/_git/website',
  ];
  expect(recognizeRepositories([remotes])).toEqual({ repositories: [website] });
});

test('of several open repositories, those from Azure DevOps Services are recognized, each once', () => {
  expect(
    recognizeRepositories([
      ['https://dev.azure.com/contoso/Fabrikam/_git/website'],
      ['https://github.com/contoso/tools.git'],
      ['git@ssh.dev.azure.com:v3/contoso/Fabrikam/api'],
      // A second clone of the first; Azure DevOps does not tell letter cases apart.
      ['git@ssh.dev.azure.com:v3/Contoso/fabrikam/Website'],
    ]),
  ).toEqual({ repositories: [website, { ...website, name: 'api' }] });
});

describe('when no open repository is from Azure DevOps Services, the reason is told', () => {
  test('no repository is open', () => {
    expect(recognizeRepositories([])).toEqual({
      repositories: [],
      explanation:
        'No repository is open. Open one cloned from Azure DevOps Services (dev.azure.com) to see its Pull Requests.',
    });
  });

  test.each([
    'https://github.com/contoso/website.git',
    'git@github.com:contoso/website.git',
    'https://dev.azure.com.contoso.example/contoso/Fabrikam/website',
    'https://dev.azure.com/contoso/Fabrikam/website',
    '/srv/git/website.git',
    'file:///srv/_git/website',
    'C:/projects/_git/website',
    'git@code.contoso.example:v3/contoso/Fabrikam/website',
  ])('it is from elsewhere: %s', (address) => {
    expect(recognizeRepositories([[], [address]])).toEqual({
      repositories: [],
      explanation:
        'What is open was not cloned from Azure DevOps Services. Open a repository cloned from there (dev.azure.com) to see its Pull Requests.',
    });
  });

  test.each([
    'https://tfs.contoso.example/tfs/DefaultCollection/Fabrikam/_git/website',
    'ssh://tfs.contoso.example:22/DefaultCollection/Fabrikam/_ssh/website',
  ])('it is from an Azure DevOps Server: %s', (address) => {
    expect(recognizeRepositories([['https://github.com/contoso/tools.git'], [address]])).toEqual({
      repositories: [],
      explanation:
        'What is open was cloned from an Azure DevOps Server, which is not supported. Open a repository cloned from Azure DevOps Services (dev.azure.com) to see its Pull Requests.',
    });
  });
});

describe('failures of the open repositories are told together', () => {
  const api = { ...website, name: 'api' };
  const tools = { ...website, name: 'tools' };

  test('with one repository open, its failure needs no name', () => {
    expect(describeFailures([website], new Map([[website, 'No answer.']]))).toBe('No answer.');
  });

  test('with several open, each failure names its repositories, and the same failure is told once', () => {
    const failures = new Map([
      [tools, 'No answer.'],
      [api, 'Not found.'],
      [website, 'No answer.'],
    ]);
    expect(describeFailures([website, api, tools], failures)).toBe(
      'Fabrikam/website, Fabrikam/tools: No answer. Fabrikam/api: Not found.',
    );
  });

  test('without a failure there is nothing to tell', () => {
    expect(describeFailures([website, api], new Map())).toBeUndefined();
  });
});

describe('when Azure DevOps turns the sign-in away, the person is asked to sign in again', () => {
  beforeEach(() => {
    azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  });

  test('the failure names the organization, whom to ask, and the reason Azure DevOps gave', async () => {
    azureDevOps.refuseSignIn({
      with: 'status',
      reason: "TF400813: The user 'mira@contoso.example' is not authorized to access this resource.",
    });

    const failure = await failureOf(core.allActive(website));

    expect(failure.remedy).toBe('signIn');
    expect(failure.message).toBe(
      "Azure DevOps did not accept your sign-in for the organization “contoso”. It may have expired: sign in again. If that does not help, your account may have no access to the organization, or the organization may not allow signing in from VS Code. Ask its administrator. Azure DevOps answered: TF400813: The user 'mira@contoso.example' is not authorized to access this resource.",
    );
  });

  test('the sign-in page in place of the data is the same failure', async () => {
    azureDevOps.refuseSignIn({ with: 'sign-in page' });

    const failure = await failureOf(core.allActive(website));

    expect(failure.remedy).toBe('signIn');
    expect(failure.message).toBe(
      'Azure DevOps did not accept your sign-in for the organization “contoso”. It may have expired: sign in again. If that does not help, your account may have no access to the organization, or the organization may not allow signing in from VS Code. Ask its administrator.',
    );
  });
});

describe('whether the person is signed in', () => {
  const coreWith = (getAccessToken: () => Promise<string | undefined>) =>
    createCore({ address: azureDevOps.address, getAccessToken });

  test('is told by whether there is an access token', async () => {
    expect(await core.isSignedIn()).toBe(true);
    expect(await coreWith(async () => undefined).isSignedIn()).toBe(false);
  });

  // VS Code renews the sign-in over the network, and without one it gives no token and no reason.
  test('without a connection it cannot be told, and the lost connection is explained instead', async () => {
    azureDevOps.loseConnection('before an answer');

    const failure = await failureOf(coreWith(async () => undefined).isSignedIn());

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toMatch(/^Azure DevOps could not be reached/);
  });

  test('a sign-in that VS Code never tells about is given up on, and can be retried', async () => {
    const silent = createCore({
      address: azureDevOps.address,
      getAccessToken: () => new Promise(() => {}),
      timeout: 50,
    });

    const failure = await failureOf(silent.isSignedIn());

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toBe('VS Code did not tell in time whether you are signed in. Try again.');
  });

  test('a sign-in that has ended since is a failure that asks to sign in again', async () => {
    const failure = await failureOf(coreWith(async () => undefined).allActive(website));

    expect(failure.remedy).toBe('signIn');
    expect(failure.message).toBe('You are no longer signed in to Azure DevOps. Sign in again.');
  });

  test('a sign-in that cannot be read is the same failure for every query', async () => {
    const unreadable = coreWith(async () => {
      throw new Error('The keychain is locked.');
    });

    for (const query of [unreadable.isSignedIn(), unreadable.allActive(website)]) {
      const failure = await failureOf(query);
      expect(failure.remedy).toBe('signIn');
      expect(failure.message).toBe(
        'VS Code could not tell whether you are signed in. It answered: The keychain is locked.',
      );
    }
  });
});

test('any other refusal is told in the words of Azure DevOps, and can be retried', async () => {
  const failure = await failureOf(
    core.allActive({ organization: 'contoso', project: 'Fabrikam', name: 'missing' }),
  );

  expect(failure.remedy).toBe('retry');
  expect(failure.message).toBe(
    'Azure DevOps answered: TF401019: The Git repository with name or identifier missing does not exist or you do not have permissions for the operation you are attempting.',
  );
});

test('a refusal for lack of permission says that it was refused, and offers nothing that would not help', async () => {
  azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  azureDevOps.denyPermission("TF401027: You need the Git 'GenericRead' permission to perform this action.");

  const failure = await failureOf(core.allActive(website));

  expect(failure.remedy).toBeUndefined();
  expect(failure.message).toBe(
    "Azure DevOps refused this: your account does not have the permission for it. Azure DevOps answered: TF401027: You need the Git 'GenericRead' permission to perform this action.",
  );
});

describe('a lost connection is explained and can be retried', () => {
  beforeEach(() => {
    azureDevOps
      .addRepository('contoso', 'Fabrikam', 'website')
      .addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
  });

  test.each(['before an answer', 'within an answer'] as const)('lost %s', async (when) => {
    azureDevOps.loseConnection(when);

    const failure = await failureOf(core.allActive(website));

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toMatch(
      /^Azure DevOps could not be reached, or its answer did not arrive\. Check your connection and try again\. The reason: .+$/,
    );

    azureDevOps.restoreConnection();
    expect(await core.allActive(website)).toMatchObject([{ title: 'Add a search box' }]);
  });

  test('no answer comes', async () => {
    azureDevOps.loseConnection('silently');
    const impatient = createCore({
      address: azureDevOps.address,
      getAccessToken: async () => azureDevOps.issueToken(),
      timeout: 50,
    });

    const failure = await failureOf(impatient.allActive(website));

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toMatch(/^Azure DevOps could not be reached, .* The reason: .*timeout/);
  });
});

describe('when a list cannot be reloaded', () => {
  const before = [{ id: 1, title: 'Add a search box', createdBy: 'Mira Holt', isDraft: false }];
  let lastLoaded: LastLoaded;
  const load = (how: 'asked for' | 'on its own') =>
    lastLoaded.load(website, () => core.allActive(website), { onItsOwn: how === 'on its own' });

  beforeEach(async () => {
    azureDevOps
      .addRepository('contoso', 'Fabrikam', 'website')
      .addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
    lastLoaded = new LastLoaded();
    expect(await load('asked for')).toEqual({ pullRequests: before });
  });

  test('a reload nobody asked for keeps it through a lost connection, and says that it may be out of date', async () => {
    azureDevOps.loseConnection('before an answer');

    for (const _ of ['first return', 'second return']) {
      const { pullRequests, failure } = await load('on its own');
      expect(pullRequests).toEqual(before);
      expect(failure?.remedy).toBe('retry');
      expect(failure?.message).toMatch(
        /^The Pull Requests below were loaded earlier and may be out of date\. Azure DevOps could not be reached, /,
      );
    }

    azureDevOps.restoreConnection();
    expect(await load('on its own')).toEqual({ pullRequests: before });
  });

  test('a reload that was asked for does not keep it, and it does not come back later', async () => {
    azureDevOps.loseConnection('before an answer');

    for (const how of ['asked for', 'on its own'] as const) {
      const { pullRequests, failure } = await load(how);
      expect(pullRequests).toBeUndefined();
      expect(failure?.message).not.toContain('out of date');
    }
  });

  test('a refused sign-in does not keep it', async () => {
    azureDevOps.refuseSignIn({ with: 'sign-in page' });

    const { pullRequests, failure } = await load('on its own');

    expect(pullRequests).toBeUndefined();
    expect(failure?.remedy).toBe('signIn');
  });

  test('once forgotten it is not kept', async () => {
    azureDevOps.loseConnection('before an answer');
    lastLoaded.forget();

    expect((await load('on its own')).pullRequests).toBeUndefined();
  });
});

describe('on return to the window the lists are reloaded without a burst of requests', () => {
  let now = 0;
  let freshness: Freshness;

  beforeEach(() => {
    now = 0;
    freshness = new Freshness(() => now);
  });

  test('only when they were loaded a while ago', async () => {
    await freshness.whileLoading(async () => {});

    now += 9_999;
    expect(freshness.isWorthReloading).toBe(false);
    now += 1;
    expect(freshness.isWorthReloading).toBe(true);
  });

  test('not while any of them is still loading, however long that takes', async () => {
    let fail = (_: Error) => {};
    const loading = freshness.whileLoading(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        }),
    );
    await freshness.whileLoading(async () => {});

    now += 25_000;
    expect(freshness.isWorthReloading).toBe(false);

    fail(new Error('No answer.'));
    await expect(loading).rejects.toThrow('No answer.');
    expect(freshness.isWorthReloading).toBe(false);
    now += 10_000;
    expect(freshness.isWorthReloading).toBe(true);
  });
});

test('an empty list says that it is empty', async () => {
  const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  expect(describeEmptiness(await core.allActive(website))).toBe('No active Pull Requests');

  repository.addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
  expect(describeEmptiness(await core.allActive(website))).toBeUndefined();
});

async function failureOf(query: Promise<unknown>): Promise<Failure> {
  const outcome = await query.catch((error: unknown) => error);
  if (!(outcome instanceof Failure)) throw new Error('Expected a Failure', { cause: outcome });
  return outcome;
}
