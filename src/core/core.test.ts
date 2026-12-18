import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type FakeAzureDevOps, type FakeRepository, startFakeAzureDevOps } from '../../fake/index';
import {
  type Core,
  createCore,
  describeEmptiness,
  describeFailures,
  describeGitFailure,
  Failure,
  Freshness,
  isCloneOf,
  LastLoaded,
  type PullRequestList,
  pullRequestLists,
  recognizeRepositories,
} from './index';

const website = { organization: 'contoso', project: 'Fabrikam', name: 'website' };

let azureDevOps: FakeAzureDevOps;
let core: Core;

beforeEach(async () => {
  azureDevOps = await startFakeAzureDevOps();
  const token = azureDevOps.issueToken('Mira Holt');
  core = createCore({ ...azureDevOps.addresses, getAccessToken: async () => token });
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

  expect(await core.listsOf(website).allActive()).toEqual([
    { id: 2, title: 'Try a new menu', createdBy: 'Jonas Field', isDraft: true },
    { id: 1, title: 'Add a search box', createdBy: 'Mira Holt', isDraft: false },
  ]);
});

describe('Waiting For My Review', () => {
  let repository: FakeRepository;
  const waiting = async () =>
    (await core.listsOf(website).waitingForMyReview()).map(({ title }) => title).reverse();

  beforeEach(() => {
    repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
    azureDevOps.addGroup('Website Team', ['Mira Holt', 'Jonas Field']);
    azureDevOps.addGroup('Everyone Who Reviews', ['Website Team']);
    azureDevOps.addGroup('Payments Team', ['Jonas Field']);
  });

  test('holds what has the signed-in person, or a group they belong to, as a Reviewer', async () => {
    const add = (title: string, ...reviewers: string[]) =>
      repository.addPullRequest({
        title,
        createdBy: 'Ada Brook',
        reviewers: Object.fromEntries(reviewers.map((reviewer) => [reviewer, 0])),
      });
    add('For me', 'Mira Holt');
    add('For my group', 'Website Team');
    add('For a group my group is in', 'Everyone Who Reviews');
    add('For one of two groups', 'Payments Team', 'Website Team');
    add('For someone else', 'Jonas Field');
    add('For another group', 'Payments Team');
    add('For nobody');

    expect(await waiting()).toEqual([
      'For me',
      'For my group',
      'For a group my group is in',
      'For one of two groups',
    ]);
  });

  test('leaves out what the person has voted on, whatever the Vote', async () => {
    for (const vote of [10, 5, 0, -5, -10]) {
      repository.addPullRequest({
        title: `My Vote is ${vote}`,
        createdBy: 'Ada Brook',
        reviewers: { 'Mira Holt': vote, 'Website Team': vote },
      });
    }

    expect(await waiting()).toEqual(['My Vote is 0']);
  });

  test('keeps what only others in the group have voted on', async () => {
    repository.addPullRequest({
      title: 'Approved by Jonas',
      createdBy: 'Ada Brook',
      reviewers: { 'Jonas Field': 10, 'Website Team': 10 },
    });

    expect(await waiting()).toEqual(['Approved by Jonas']);
  });

  test('leaves out drafts and what is no longer active', async () => {
    const reviewers = { 'Mira Holt': 0, 'Website Team': 0 };
    repository.addPullRequest({ title: 'Draft', createdBy: 'Ada Brook', isDraft: true, reviewers });
    repository.addPullRequest({ title: 'Done', createdBy: 'Ada Brook', status: 'completed', reviewers });

    expect(await waiting()).toEqual([]);
  });

  test('finds my group among very many', async () => {
    const reviewers = Object.fromEntries(
      Array.from({ length: 500 }, (_, index) => {
        azureDevOps.addGroup(`Team ${index}`, index === 499 ? ['Mira Holt'] : ['Jonas Field']);
        return [`Team ${index}`, 0];
      }),
    );
    repository.addPullRequest({ title: 'For all teams', createdBy: 'Ada Brook', reviewers });

    expect(await waiting()).toEqual(['For all teams']);
  });

  test('is not disturbed by a Reviewer group that no longer exists', async () => {
    azureDevOps.addGroup('Former Team', ['Mira Holt']);
    repository.addPullRequest({
      title: 'For a former group',
      createdBy: 'Ada Brook',
      reviewers: { 'Former Team': 0 },
    });
    repository.addPullRequest({
      title: 'For my group',
      createdBy: 'Ada Brook',
      reviewers: { 'Website Team': 0 },
    });
    azureDevOps.hideIdentity('Former Team');

    expect(await waiting()).toEqual(['For my group']);
  });

  test('when Azure DevOps does not tell the groups of the person, it fails rather than miss some', async () => {
    repository.addPullRequest({
      title: 'For my group',
      createdBy: 'Ada Brook',
      reviewers: { 'Website Team': 0 },
    });
    azureDevOps.hideIdentity('Mira Holt');

    const failure = await failureOf(waiting());

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toBe(
      'Azure DevOps did not tell which groups you belong to, so it is not known which Pull Requests are waiting for your review.',
    );
  });

  test('leaves out what the person has declined to review, also when their group is a Reviewer', async () => {
    repository.addPullRequest({
      title: 'Declined',
      createdBy: 'Ada Brook',
      reviewers: { 'Mira Holt': 'declined', 'Website Team': 0 },
    });
    repository.addPullRequest({
      title: 'Declined by Jonas',
      createdBy: 'Ada Brook',
      reviewers: { 'Jonas Field': 'declined', 'Website Team': 0 },
    });

    expect(await waiting()).toEqual(['Declined by Jonas']);
  });

  test('holds a Pull Request of the person only when they are a Reviewer themselves', async () => {
    repository.addPullRequest({
      title: 'Mine, for my group',
      createdBy: 'Mira Holt',
      reviewers: { 'Website Team': 0 },
    });
    repository.addPullRequest({
      title: 'Mine, for me',
      createdBy: 'Mira Holt',
      reviewers: { 'Mira Holt': 0, 'Website Team': 0 },
    });

    expect(await waiting()).toEqual(['Mine, for me']);
  });

  test('when groups cannot be asked about, it fails rather than miss some, and the other lists do not', async () => {
    repository.addPullRequest({
      title: 'For my group',
      createdBy: 'Ada Brook',
      reviewers: { 'Website Team': 0 },
    });
    repository.addPullRequest({ title: 'Mine', createdBy: 'Mira Holt' });
    const token = azureDevOps.issueToken('Mira Holt');
    const lists = createCore({
      ...azureDevOps.addresses,
      identityAddress: 'http://127.0.0.1:1',
      getAccessToken: async () => token,
    }).listsOf(website);

    expect((await failureOf(lists.waitingForMyReview())).remedy).toBe('retry');
    expect(await lists.createdByMe()).toHaveLength(1);
    expect(await lists.allActive()).toHaveLength(2);
  });
});

describe('Local Pull Request Branches', () => {
  test('lists the active Pull Requests whose source branch is among the local ones', async () => {
    const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
    const add = (title: string, sourceBranch: string, more = {}) =>
      repository.addPullRequest({ title, createdBy: 'Jonas Field', sourceBranch, ...more });
    add('Add a search box', 'feature/search');
    add('Try a new menu', 'feature/menu', { isDraft: true });
    add('Not here', 'feature/elsewhere');
    add('Only its name begins the same', 'feature/search-2');
    add('Old news', 'feature/search', { status: 'completed' });
    // It comes from a branch of another repository that happens to have the same name.
    add('From a fork', 'feature/search', { isFromFork: true });

    const { localPullRequestBranches } = core.listsOf(website);

    expect(await localPullRequestBranches(['main', 'feature/search', 'feature/menu'])).toMatchObject([
      { title: 'Try a new menu' },
      { title: 'Add a search box' },
    ]);
    expect(await localPullRequestBranches([])).toEqual([]);
  });

  test('takes the branches of every open clone of the repository, and of no other', () => {
    expect(isCloneOf(website, ['https://dev.azure.com/contoso/Fabrikam/_git/website'])).toBe(true);
    expect(isCloneOf(website, ['git@ssh.dev.azure.com:v3/Contoso/fabrikam/Website'])).toBe(true);
    expect(isCloneOf(website, ['https://dev.azure.com/contoso/Fabrikam/_git/api'])).toBe(false);
    expect(isCloneOf(website, ['https://github.com/contoso/website.git'])).toBe(false);
  });

  test('when Git does not tell the branches, its reason is told and it can be retried', () => {
    const failure = describeGitFailure(new Error('The repository is locked.'));

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toBe(
      'Git did not list your local branches. It answered: The repository is locked.',
    );
  });
});

test('Created By Me lists the active Pull Requests of the signed-in person, drafts included', async () => {
  const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  repository.addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
  repository.addPullRequest({ title: 'Fix the footer', createdBy: 'Jonas Field' });
  repository.addPullRequest({ title: 'Try a new menu', createdBy: 'Mira Holt', isDraft: true });
  repository.addPullRequest({ title: 'Old news', createdBy: 'Mira Holt', status: 'completed' });

  expect(await core.listsOf(website).createdByMe()).toEqual([
    { id: 3, title: 'Try a new menu', createdBy: 'Mira Holt', isDraft: true },
    { id: 1, title: 'Add a search box', createdBy: 'Mira Holt', isDraft: false },
  ]);
});

describe('the lists of a repository', () => {
  test('asked for together, they are loaded once', async () => {
    azureDevOps
      .addRepository('contoso', 'Fabrikam', 'website')
      .addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });
    const token = azureDevOps.issueToken('Mira Holt');
    let requests = 0;
    const lists = createCore({
      ...azureDevOps.addresses,
      getAccessToken: async () => {
        requests += 1;
        return token;
      },
    }).listsOf(website);

    await Promise.all([
      lists.localPullRequestBranches(['main']),
      lists.waitingForMyReview(),
      lists.createdByMe(),
      lists.allActive(),
    ]);

    // One for the Pull Requests, one for who is signed in.
    expect(requests).toBe(2);
  });

  test('one asked for later, such as one that was collapsed, holds what is there by then', async () => {
    const repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
    const lists = core.listsOf(website);
    expect(await lists.createdByMe()).toEqual([]);

    repository.addPullRequest({ title: 'Add a search box', createdBy: 'Mira Holt' });

    expect(await lists.allActive()).toMatchObject([{ title: 'Add a search box' }]);
  });
});

describe('a list longer than one answer', () => {
  let repository: FakeRepository;

  beforeEach(() => {
    repository = azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
    for (let count = 0; count < 250; count += 1) {
      repository.addPullRequest({ title: 'Update a package', createdBy: 'Jonas Field' });
    }
  });

  test('is complete', async () => {
    const ids = (await core.listsOf(website).allActive()).map(({ id }) => id);

    expect(ids).toEqual(Array.from({ length: 250 }, (_, index) => 250 - index));
  });

  describe('while others work on the repository', () => {
    /** The numbers All Active holds when something happens before each of its answers but the first. */
    const idsWhen = async (happens: () => void) => {
      const token = azureDevOps.issueToken('Mira Holt');
      let requests = 0;
      const core = createCore({
        ...azureDevOps.addresses,
        getAccessToken: async () => {
          requests += 1;
          if (requests > 1) happens();
          return token;
        },
      });
      return (await core.listsOf(website).allActive()).map(({ id }) => id);
    };

    test('holds each Pull Request once when a new one moves the rest', async () => {
      const ids = await idsWhen(() =>
        repository.addPullRequest({ title: 'Just in', createdBy: 'Jonas Field' }),
      );

      expect(ids).toEqual(Array.from({ length: 250 }, (_, index) => 250 - index));
    });

    test.each([3, 60])('misses none that is still active when %i are completed', async (count) => {
      const completed = Array.from({ length: count }, (_, index) => 250 - index);

      const ids = await idsWhen(() => {
        for (const id of completed) repository.completePullRequest(id);
      });

      expect(ids).toEqual(
        expect.arrayContaining(Array.from({ length: 250 - count }, (_, index) => index + 1)),
      );
      expect(new Set(ids).size).toBe(ids.length);
    });

    describe('all the time', () => {
      const completeNewest = (count: number) => {
        for (const id of newestFirst.splice(0, count)) repository.completePullRequest(id);
      };
      let newestFirst: number[];

      beforeEach(() => {
        for (let count = 0; count < 200; count += 1) {
          repository.addPullRequest({ title: 'Update a package', createdBy: 'Jonas Field' });
        }
        newestFirst = Array.from({ length: 450 }, (_, index) => 450 - index);
      });

      test('misses none that is still active when a few are completed before each answer', async () => {
        const ids = await idsWhen(() => completeNewest(8));

        expect(ids).toEqual(expect.arrayContaining(newestFirst));
      });

      test('gives up and can be retried when too many are', async () => {
        const failure = await failureOf(idsWhen(() => completeNewest(20)));

        expect(failure.remedy).toBe('retry');
        expect(failure.message).toBe(
          'The active Pull Requests changed too quickly to list them all. Try again in a moment.',
        );
      });
    });
  });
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
    expect(await Promise.all(repositories.map((each) => core.listsOf(each).allActive()))).toMatchObject([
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
  const failed = (
    repository: typeof website,
    message: string,
    lists: readonly PullRequestList[] = pullRequestLists,
  ) => lists.map((list) => ({ repository, list, message }));

  test('with one repository open, a failure of all its lists needs no name', () => {
    expect(describeFailures([website], failed(website, 'No answer.'))).toBe('No answer.');
  });

  test('a failure of some of its lists names them', () => {
    expect(
      describeFailures(
        [website],
        failed(website, 'No answer.', ['createdByMe', 'waitingForMyReview', 'createdByMe']),
      ),
    ).toBe('Waiting For My Review, Created By Me: No answer.');
  });

  test('with several open, each failure names its repositories, and the same failure is told once', () => {
    const failures = [
      ...failed(tools, 'No answer.', ['waitingForMyReview']),
      ...failed(api, 'Not found.'),
      ...failed(website, 'No answer.'),
    ];
    expect(describeFailures([website, api, tools], failures)).toBe(
      'Fabrikam/website, Fabrikam/tools (Waiting For My Review): No answer. Fabrikam/api: Not found.',
    );
  });

  test('without a failure there is nothing to tell', () => {
    expect(describeFailures([website, api], [])).toBeUndefined();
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

    const failure = await failureOf(core.listsOf(website).allActive());

    expect(failure.remedy).toBe('signIn');
    expect(failure.message).toBe(
      "Azure DevOps did not accept your sign-in for the organization “contoso”. It may have expired: sign in again. If that does not help, your account may have no access to the organization, or the organization may not allow signing in from VS Code. Ask its administrator. Azure DevOps answered: TF400813: The user 'mira@contoso.example' is not authorized to access this resource.",
    );
  });

  test('the sign-in page in place of the data is the same failure', async () => {
    azureDevOps.refuseSignIn({ with: 'sign-in page' });

    const failure = await failureOf(core.listsOf(website).allActive());

    expect(failure.remedy).toBe('signIn');
    expect(failure.message).toBe(
      'Azure DevOps did not accept your sign-in for the organization “contoso”. It may have expired: sign in again. If that does not help, your account may have no access to the organization, or the organization may not allow signing in from VS Code. Ask its administrator.',
    );
  });
});

describe('whether the person is signed in', () => {
  const coreWith = (getAccessToken: () => Promise<string | undefined>) =>
    createCore({ ...azureDevOps.addresses, getAccessToken });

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
      ...azureDevOps.addresses,
      getAccessToken: () => new Promise(() => {}),
      timeout: 50,
    });

    const failure = await failureOf(silent.isSignedIn());

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toBe('VS Code did not tell in time whether you are signed in. Try again.');
  });

  test('a sign-in that has ended since is a failure that asks to sign in again', async () => {
    const failure = await failureOf(
      coreWith(async () => undefined)
        .listsOf(website)
        .allActive(),
    );

    expect(failure.remedy).toBe('signIn');
    expect(failure.message).toBe('You are no longer signed in to Azure DevOps. Sign in again.');
  });

  test('a sign-in that cannot be read is the same failure for every query', async () => {
    const unreadable = coreWith(async () => {
      throw new Error('The keychain is locked.');
    });

    for (const query of [unreadable.isSignedIn(), unreadable.listsOf(website).allActive()]) {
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
    core.listsOf({ organization: 'contoso', project: 'Fabrikam', name: 'missing' }).allActive(),
  );

  expect(failure.remedy).toBe('retry');
  expect(failure.message).toBe(
    'Azure DevOps answered: TF401019: The Git repository with name or identifier missing does not exist or you do not have permissions for the operation you are attempting.',
  );
});

test('a refusal for lack of permission says that it was refused, and offers nothing that would not help', async () => {
  azureDevOps.addRepository('contoso', 'Fabrikam', 'website');
  azureDevOps.denyPermission("TF401027: You need the Git 'GenericRead' permission to perform this action.");

  const failure = await failureOf(core.listsOf(website).allActive());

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

    const failure = await failureOf(core.listsOf(website).allActive());

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toMatch(
      /^Azure DevOps could not be reached, or its answer did not arrive\. Check your connection and try again\. The reason: .+$/,
    );

    azureDevOps.restoreConnection();
    expect(await core.listsOf(website).allActive()).toMatchObject([{ title: 'Add a search box' }]);
  });

  test('a list first asked for after the connection is back does not repeat the failure', async () => {
    const lists = core.listsOf(website);
    azureDevOps.loseConnection('before an answer');
    await failureOf(lists.allActive());

    azureDevOps.restoreConnection();
    expect(await lists.createdByMe()).toMatchObject([{ title: 'Add a search box' }]);
  });

  test('no answer comes', async () => {
    azureDevOps.loseConnection('silently');
    const impatient = createCore({
      ...azureDevOps.addresses,
      getAccessToken: async () => azureDevOps.issueToken('Mira Holt'),
      timeout: 50,
    });

    const failure = await failureOf(impatient.listsOf(website).allActive());

    expect(failure.remedy).toBe('retry');
    expect(failure.message).toMatch(/^Azure DevOps could not be reached, .* The reason: .*timeout/);
  });
});

describe('when a list cannot be reloaded', () => {
  const before = [{ id: 1, title: 'Add a search box', createdBy: 'Mira Holt', isDraft: false }];
  let lastLoaded: LastLoaded;
  const load = (how: 'asked for' | 'on its own', list: 'allActive' | 'createdByMe' = 'allActive') => {
    const reload = lastLoaded.beginReload({ onItsOwn: how === 'on its own' });
    return lastLoaded.load(reload, website, list, () => core.listsOf(website)[list]());
  };

  const other = [{ ...before[0], title: 'Earlier title' }] as typeof before;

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

  test('a reload that was asked for does not keep it even when only another list is loaded then', async () => {
    await load('asked for', 'createdByMe');
    azureDevOps.loseConnection('before an answer');

    expect((await load('on its own')).pullRequests).toBeUndefined();
  });

  // A list of the tree that is about to be replaced can still be expanded, and an answer can be slow.
  test('what a list from before a reload that was asked for loads is not kept', async () => {
    const earlier = lastLoaded.beginReload({ onItsOwn: true });
    lastLoaded.beginReload({ onItsOwn: false });
    await lastLoaded.load(earlier, website, 'allActive', async () => other);
    azureDevOps.loseConnection('before an answer');

    expect((await load('on its own')).pullRequests).toBeUndefined();
  });

  test.each([
    ['answer', async () => other],
    [
      'failure',
      async () => {
        throw new Failure('You are no longer signed in to Azure DevOps. Sign in again.', 'signIn');
      },
    ],
  ])('a late %s to an earlier reload does not replace what a later one loaded', async (_, query) => {
    const earlier = lastLoaded.beginReload({ onItsOwn: true });
    await load('on its own');
    await lastLoaded.load(earlier, website, 'allActive', query);
    azureDevOps.loseConnection('before an answer');

    expect((await load('on its own')).pullRequests).toEqual(before);
  });

  test('one list is not kept in place of another', async () => {
    azureDevOps.loseConnection('before an answer');

    expect((await load('on its own', 'createdByMe')).pullRequests).toBeUndefined();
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

test.each([
  ['localPullRequestBranches', 'No active Pull Requests from your local branches'],
  ['waitingForMyReview', 'No Pull Requests are waiting for your review'],
  ['createdByMe', 'No active Pull Requests created by you'],
  ['allActive', 'No active Pull Requests'],
] as const)('an empty list says that it is empty: %s', (list, emptiness) => {
  expect(describeEmptiness(list, [])).toBe(emptiness);
  expect(
    describeEmptiness(list, [{ id: 1, title: 'Add a search box', createdBy: 'Mira Holt', isDraft: false }]),
  ).toBeUndefined();
});

async function failureOf(query: Promise<unknown>): Promise<Failure> {
  const outcome = await query.catch((error: unknown) => error);
  if (!(outcome instanceof Failure)) throw new Error('Expected a Failure', { cause: outcome });
  return outcome;
}
