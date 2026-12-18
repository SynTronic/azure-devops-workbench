import { Failure } from './failure';
import type { Repository } from './repositories';

export interface PullRequest {
  id: number;
  title: string;
  createdBy: string;
  isDraft: boolean;
}

/**
 * The lists of one repository. What they share is loaded once for those asked for together; a list asked for later, such
 * as one that was collapsed, is loaded anew.
 */
export interface PullRequestLists {
  /** Takes the names of the local branches, such as `main`. */
  localPullRequestBranches(localBranches: readonly string[]): Promise<PullRequest[]>;
  waitingForMyReview(): Promise<PullRequest[]>;
  createdByMe(): Promise<PullRequest[]>;
  allActive(): Promise<PullRequest[]>;
}

export type PullRequestList = keyof PullRequestLists;

/** In the order they are shown in. */
export const pullRequestLists: readonly PullRequestList[] = [
  'localPullRequestBranches',
  'waitingForMyReview',
  'createdByMe',
  'allActive',
];

const words: Record<PullRequestList, { title: string; emptiness: string }> = {
  localPullRequestBranches: {
    title: 'Local Pull Request Branches',
    emptiness: 'No active Pull Requests from your local branches',
  },
  waitingForMyReview: {
    title: 'Waiting For My Review',
    emptiness: 'No Pull Requests are waiting for your review',
  },
  createdByMe: { title: 'Created By Me', emptiness: 'No active Pull Requests created by you' },
  allActive: { title: 'All Active', emptiness: 'No active Pull Requests' },
};

export function titleOf(list: PullRequestList): string {
  return words[list].title;
}

/** Tells that the list is empty, or nothing when it is not. */
export function describeEmptiness(
  list: PullRequestList,
  pullRequests: readonly PullRequest[],
): string | undefined {
  return pullRequests.length === 0 ? words[list].emptiness : undefined;
}

export interface FailedList {
  repository: Repository;
  list: PullRequestList;
  message: string;
}

/** Tells what went wrong with the lists of the open repositories, or nothing when all went well. */
export function describeFailures(
  open: readonly Repository[],
  failures: readonly FailedList[],
): string | undefined {
  const messages = new Map<string, string[]>();
  for (const repository of open) {
    const ofRepository = failures.filter((each) => each.repository === repository);
    for (const message of new Set(ofRepository.map((each) => each.message))) {
      const failed = pullRequestLists.filter((list) =>
        ofRepository.some((each) => each.list === list && each.message === message),
      );
      // When all of them failed, it is the repository that did.
      const lists = failed.length < pullRequestLists.length ? failed.map(titleOf).join(', ') : '';
      const name = open.length > 1 ? `${repository.project}/${repository.name}` : '';
      const place = name && lists ? `${name} (${lists})` : name || lists;
      messages.set(message, [...(messages.get(message) ?? []), place]);
    }
  }
  if (messages.size === 0) return undefined;
  return [...messages]
    .map(([message, places]) => (places.join('') ? `${places.join(', ')}: ${message}` : message))
    .join(' ');
}

/** Asks Azure DevOps, or its identity service, for what is at the path within the organization. */
export type Get = <T>(organization: string, path: string, service?: 'identity') => Promise<T>;

/** How many Pull Requests to ask for at once. The reference names no limit. */
const answerSize = 100;
const overlap = 10;
const attempts = 3;

/** How many groups to ask about at once, so that the address of the request does not grow too long. */
const groupsAtOnce = 50;

export function createPullRequestLists(
  { organization, project, name }: Repository,
  get: Get,
): PullRequestLists {
  const loadActive = shared(async () => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const active = await loadActiveInOneGo();
      if (active) return active;
    }
    throw new Failure(
      'The active Pull Requests changed too quickly to list them all. Try again in a moment.',
      'retry',
    );
  });

  /**
   * What is created or completed meanwhile moves the others. So each answer begins a little before the end of the last
   * one, and what comes again is kept once. Gives nothing when nothing comes again: some may have been skipped.
   */
  async function loadActiveInOneGo(): Promise<PullRequestResponse[] | undefined> {
    const path = `${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(name)}/pullrequests?searchCriteria.status=active&api-version=7.1`;
    const active = new Map<number, PullRequestResponse>();
    for (let skip = 0; ; skip += answerSize - overlap) {
      const { value } = await get<{ value: PullRequestResponse[] }>(
        organization,
        `${path}&$top=${answerSize}&$skip=${skip}`,
      );
      if (skip > 0 && !value.some(({ pullRequestId }) => active.has(pullRequestId))) return undefined;
      for (const each of value) active.set(each.pullRequestId, each);
      if (value.length < answerSize) return [...active.values()];
    }
  }

  /** Who is signed in, by the identifier that also names people on Pull Requests. */
  const loadMe = shared(async () => {
    const { authenticatedUser } = await get<{ authenticatedUser: { id: string } }>(
      organization,
      '_apis/connectionData?api-version=7.1-preview.1',
    );
    return authenticatedUser.id;
  });

  /** Those of the groups the person belongs to, directly or through another group. */
  async function myGroupsAmong(me: string, groups: readonly string[]): Promise<Set<string>> {
    const parts = Array.from({ length: Math.ceil(groups.length / groupsAtOnce) }, (_, index) =>
      groups.slice(index * groupsAtOnce, (index + 1) * groupsAtOnce),
    );
    const found = await Promise.all(
      parts.map(async (part) => {
        const { value } = await get<{ value: (IdentityResponse | null)[] }>(
          organization,
          `_apis/identities?identityIds=${[me, ...part].join(',')}&queryMembership=expandedUp&api-version=7.1`,
          'identity',
        );
        // A group that no longer exists may have no identity.
        const identities = value.filter((each) => each !== null);
        const myIdentity = identities.find(({ id }) => id === me);
        if (!myIdentity?.memberOf) {
          throw new Failure(
            'Azure DevOps did not tell which groups you belong to, so it is not known which Pull Requests are waiting for your review.',
            'retry',
          );
        }
        const memberOf = new Set(myIdentity.memberOf);
        return identities.filter(({ descriptor }) => memberOf.has(descriptor)).map(({ id }) => id);
      }),
    );
    return new Set(found.flat());
  }

  return {
    async localPullRequestBranches(localBranches) {
      const local = new Set(localBranches.map((branch) => `refs/heads/${branch}`));
      // A branch of a fork may have the name of a local one by chance.
      return (await loadActive())
        .filter(({ sourceRefName, forkSource }) => !forkSource && local.has(sourceRefName))
        .map(toPullRequest);
    },

    async waitingForMyReview() {
      const [active, me] = await Promise.all([loadActive(), loadMe()]);
      const unanswered = active.filter(({ isDraft, reviewers }) => {
        const asReviewer = reviewers.find(({ id }) => id === me);
        return !isDraft && !asReviewer?.vote && !asReviewer?.hasDeclined;
      });
      // With a group as the Reviewer, the author waits for the others in it.
      const groupsFor = ({ createdBy, reviewers }: PullRequestResponse) =>
        createdBy.id === me ? [] : reviewers.filter(({ isContainer }) => isContainer).map(({ id }) => id);
      const myGroups = await myGroupsAmong(me, [...new Set(unanswered.flatMap(groupsFor))]);
      return unanswered
        .filter(
          (each) =>
            each.reviewers.some(({ id }) => id === me) || groupsFor(each).some((id) => myGroups.has(id)),
        )
        .map(toPullRequest);
    },

    async createdByMe() {
      const [active, me] = await Promise.all([loadActive(), loadMe()]);
      return active.filter(({ createdBy }) => createdBy.id === me).map(toPullRequest);
    },

    async allActive() {
      return (await loadActive()).map(toPullRequest);
    },
  };
}

/** https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/get-pull-requests?view=azure-devops-rest-7.1 */
interface PullRequestResponse {
  pullRequestId: number;
  title: string;
  createdBy: { id: string; displayName: string };
  isDraft: boolean;
  sourceRefName: string;
  /** Present when the source branch is in a fork. */
  forkSource?: object;
  /**
   * The Vote is 0 as long as there is none. A container is a group: the reference calls this field deprecated in favour
   * of a descriptor, which its samples of this answer do not have.
   */
  reviewers: { id: string; vote: number; hasDeclined?: boolean; isContainer?: boolean }[];
}

/** https://learn.microsoft.com/en-us/rest/api/azure/devops/ims/identities/read-identities?view=azure-devops-rest-7.1 */
interface IdentityResponse {
  id: string;
  descriptor: string;
  /** The descriptors of the groups it belongs to. */
  memberOf?: string[];
}

function toPullRequest({ pullRequestId, title, createdBy, isDraft }: PullRequestResponse): PullRequest {
  return { id: pullRequestId, title, createdBy: createdBy.displayName, isDraft };
}

/** Loads once for all who ask while it is loading. */
function shared<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () => {
    loading ??= load().finally(() => {
      loading = undefined;
    });
    return loading;
  };
}
