export interface Repository {
  organization: string;
  project: string;
  name: string;
}

export interface PullRequest {
  id: number;
  title: string;
  createdBy: string;
  isDraft: boolean;
}

/** Every query rejects with a {@link Failure} when Azure DevOps turns it down. */
export interface Core {
  allActive(repository: Repository): Promise<PullRequest[]>;
}

export interface CoreOptions {
  /** Where Azure DevOps answers, without a trailing slash. */
  address: string;
  getAccessToken: () => Promise<string>;
}

/** Why a query or an action did not succeed. Its message is written for the person using the extension. */
export class Failure extends Error {
  constructor(
    readonly kind: 'signInRefused' | 'other',
    message: string,
  ) {
    super(message);
  }
}

export function createCore({ address, getAccessToken }: CoreOptions): Core {
  return {
    async allActive({ organization, project, name }) {
      const [encodedOrganization, encodedProject, encodedName] = [organization, project, name].map(
        encodeURIComponent,
      );
      const response = await fetch(
        `${address}/${encodedOrganization}/${encodedProject}/_apis/git/repositories/${encodedName}/pullrequests?searchCriteria.status=active&api-version=7.1`,
        { headers: { Authorization: `Bearer ${await getAccessToken()}` } },
      );
      const { value } = await read<{ value: PullRequestResponse[] }>(response, organization);
      return value.map(({ pullRequestId, title, createdBy, isDraft }) => ({
        id: pullRequestId,
        title,
        createdBy: createdBy.displayName,
        isDraft,
      }));
    },
  };
}

/** Finds the Azure DevOps repository that one of the git remote addresses leads to. */
export function recognizeRepository(remoteAddresses: readonly string[]): Repository | undefined {
  for (const address of remoteAddresses) {
    try {
      const { hostname, pathname } = new URL(address);
      if (hostname !== 'dev.azure.com') continue;
      const [organization, project, git, name] = pathname.slice(1).split('/').map(decodeURIComponent);
      if (organization && project && git === '_git' && name) return { organization, project, name };
    } catch {
      // Not a web address, or one encoded wrongly: another remote may still lead to Azure DevOps.
    }
  }
  return undefined;
}

interface PullRequestResponse {
  pullRequestId: number;
  title: string;
  createdBy: { displayName: string };
  isDraft: boolean;
}

async function read<T>(response: Response, organization: string): Promise<T> {
  const isJson = response.headers.get('Content-Type')?.includes('application/json') ?? false;

  // Azure DevOps may also answer a sign-in it does not accept with its sign-in page, under a successful status.
  if (response.status === 401 || (response.ok && !isJson)) {
    const refusal = `Azure DevOps did not accept your sign-in for the organization “${organization}”. Your account may have no access to it, or the organization may not allow signing in from VS Code. Ask its administrator.`;
    const reason = reasonInHeader(response);
    throw new Failure('signInRefused', reason ? `${refusal} Azure DevOps answered: ${reason}` : refusal);
  }
  if (!response.ok) {
    const reason = isJson
      ? ((await response.json()) as { message: string }).message
      : (reasonInHeader(response) ?? `status ${response.status}`);
    throw new Failure('other', `Azure DevOps answered: ${reason}`);
  }
  return (await response.json()) as T;
}

/** Azure DevOps puts its reason into this header encoded the way a form is, also where the body is a page. */
function reasonInHeader(response: Response): string | undefined {
  const header = response.headers.get('X-TFS-ServiceError');
  return header ? (new URLSearchParams(`reason=${header}`).get('reason') ?? undefined) : undefined;
}
