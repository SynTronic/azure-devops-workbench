import type { Repository } from './repositories';

export {
  describeFailures,
  idOf,
  type Recognized,
  type Repository,
  recognizeRepositories,
} from './repositories';

export interface PullRequest {
  id: number;
  title: string;
  createdBy: string;
  isDraft: boolean;
}

/** Every query and action rejects with a {@link Failure}, whatever went wrong. */
export interface Core {
  isSignedIn(): Promise<boolean>;
  allActive(repository: Repository): Promise<PullRequest[]>;
}

export interface CoreOptions {
  /** Where Azure DevOps answers, without a trailing slash. */
  address: string;
  /** Gives nothing when the person is signed out. */
  getAccessToken: () => Promise<string | undefined>;
  /** How many milliseconds an answer may take. */
  timeout?: number;
}

/**
 * Whether lists are worth reloading when the person returns to the window, given when they were last loaded. Switching
 * windows back and forth must not send a burst of requests.
 */
export function isWorthReloading(loadedAt: number, now: number): boolean {
  return now - loadedAt >= 10_000;
}

/** Why a query or an action did not succeed. Its message is written for the person using the extension. */
export class Failure extends Error {
  constructor(
    message: string,
    /** What the person can do about it from here, if anything. */
    readonly remedy?: 'signIn' | 'retry',
  ) {
    super(message);
  }
}

export function createCore({ address, getAccessToken, timeout = 30_000 }: CoreOptions): Core {
  async function accessToken(): Promise<string | undefined> {
    try {
      return await getAccessToken();
    } catch (error) {
      throw new Failure(
        `VS Code could not tell whether you are signed in. It answered: ${(error as Error).message}`,
        'signIn',
      );
    }
  }

  /** Asks Azure DevOps for what is at the path within the organization. */
  async function get<T>(organization: string, path: string): Promise<T> {
    const token = await accessToken();
    if (token === undefined) {
      throw new Failure('You are no longer signed in to Azure DevOps. Sign in again.', 'signIn');
    }
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(`${address}/${encodeURIComponent(organization)}/${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(timeout),
      });
      body = isJson(response) ? await response.json() : undefined;
    } catch (error) {
      const { message, cause } = error as Error;
      // `fetch` says only that it failed; what stopped it, such as a certificate, is in the cause.
      const reason = (cause instanceof Error && cause.message) || message;
      throw new Failure(
        `Azure DevOps could not be reached, or its answer did not arrive. Check your connection and try again. The reason: ${reason}`,
        'retry',
      );
    }
    refuseUnlessData(response, body, organization);
    return body as T;
  }

  return {
    async isSignedIn() {
      return (await accessToken()) !== undefined;
    },

    async allActive({ organization, project, name }) {
      const { value } = await get<{ value: PullRequestResponse[] }>(
        organization,
        `${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(name)}/pullrequests?searchCriteria.status=active&api-version=7.1`,
      );
      return value.map(({ pullRequestId, title, createdBy, isDraft }) => ({
        id: pullRequestId,
        title,
        createdBy: createdBy.displayName,
        isDraft,
      }));
    },
  };
}

interface PullRequestResponse {
  pullRequestId: number;
  title: string;
  createdBy: { displayName: string };
  isDraft: boolean;
}

function isJson(response: Response): boolean {
  return response.headers.get('Content-Type')?.includes('application/json') ?? false;
}

/** Throws a {@link Failure} when the answer is anything but the data that was asked for. */
function refuseUnlessData(response: Response, body: unknown, organization: string): void {
  // Azure DevOps may also answer a sign-in it does not accept with its sign-in page, under a successful status.
  if (response.status === 401 || (response.ok && body === undefined)) {
    const refusal = `Azure DevOps did not accept your sign-in for the organization “${organization}”. It may have expired: sign in again. If that does not help, your account may have no access to the organization, or the organization may not allow signing in from VS Code. Ask its administrator.`;
    const reason = reasonInHeader(response);
    throw new Failure(reason ? `${refusal} Azure DevOps answered: ${reason}` : refusal, 'signIn');
  }
  if (response.ok) return;

  const reason =
    (body as { message?: string } | undefined)?.message ??
    reasonInHeader(response) ??
    `status ${response.status}`;
  const answer = `Azure DevOps answered: ${reason}`;
  if (response.status === 403) {
    throw new Failure(
      `Azure DevOps refused this: your account does not have the permission for it. ${answer}`,
    );
  }
  throw new Failure(answer, 'retry');
}

/** Azure DevOps puts its reason into this header encoded the way a form is, also where the body is a page. */
function reasonInHeader(response: Response): string | undefined {
  const header = response.headers.get('X-TFS-ServiceError');
  return header ? (new URLSearchParams(`reason=${header}`).get('reason') ?? undefined) : undefined;
}
