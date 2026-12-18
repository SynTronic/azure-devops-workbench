import type { Repository } from './repositories';

export interface PullRequest {
  id: number;
  title: string;
  createdBy: string;
  isDraft: boolean;
}

/**
 * The lists of one repository as they are at one moment: what they share is loaded once, when the first list needs it.
 * To reload them, ask for new ones.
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

/** Asks Azure DevOps, or its identity service, for what is at the path within the organization. */
export type Get = <T>(organization: string, path: string, service?: 'identity') => Promise<T>;

/** How many Pull Requests to ask for at once. The reference names no limit. */
const answerSize = 100;
const overlap = 10;

/** How many groups to ask about at once, so that the address of the request does not grow too long. */
const groupsAtOnce = 50;

export function createPullRequestLists(
  { organization, project, name }: Repository,
  get: Get,
): PullRequestLists {
  const loadActive = once(async () => {
    const path = `${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(name)}/pullrequests?searchCriteria.status=active&api-version=7.1`;
    // What is created or completed meanwhile moves the others. So each answer begins a little before the end of the last
    // one, and what comes again is kept once. When nothing comes again, some may have been skipped: start over.
    const active = new Map<number, PullRequestResponse>();
    for (;;) {
      const { value } = await get<{ value: PullRequestResponse[] }>(
        organization,
        `${path}&$top=${answerSize}&$skip=${Math.max(0, active.size - overlap)}`,
      );
      if (active.size > 0 && !value.some(({ pullRequestId }) => active.has(pullRequestId))) {
        active.clear();
        continue;
      }
      for (const each of value) active.set(each.pullRequestId, each);
      if (value.length < answerSize) return [...active.values()];
    }
  });

  /** Who is signed in, by the identifier that also names people on Pull Requests. */
  const loadMe = once(async () => {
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
        const memberOf = new Set(identities.find(({ id }) => id === me)?.memberOf);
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
      const withoutMyVote = active.filter(
        ({ isDraft, reviewers }) => !isDraft && !reviewers.some(({ id, vote }) => id === me && vote !== 0),
      );
      const groups = withoutMyVote.flatMap(({ reviewers }) =>
        reviewers.filter(({ isContainer }) => isContainer),
      );
      const myGroups = await myGroupsAmong(me, [...new Set(groups.map(({ id }) => id))]);
      return withoutMyVote
        .filter(({ reviewers }) => reviewers.some(({ id }) => id === me || myGroups.has(id)))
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
  reviewers: { id: string; vote: number; isContainer?: boolean }[];
}

/** https://learn.microsoft.com/en-us/rest/api/azure/devops/ims/identities/read-identities?view=azure-devops-rest-7.1 */
interface IdentityResponse {
  id: string;
  descriptor: string;
  /** The descriptors of the groups it belongs to. */
  memberOf: string[];
}

function toPullRequest({ pullRequestId, title, createdBy, isDraft }: PullRequestResponse): PullRequest {
  return { id: pullRequestId, title, createdBy: createdBy.displayName, isDraft };
}

/** Loads once for all who ask; after a failure the next one to ask loads again. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () => {
    loading ??= load().catch((error) => {
      loading = undefined;
      throw error;
    });
    return loading;
  };
}
