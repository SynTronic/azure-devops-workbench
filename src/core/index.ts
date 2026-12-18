import { Failure } from './failure';
import { createPullRequestLists, type Get, type PullRequestLists } from './pullRequestLists';
import type { Repository } from './repositories';

export { Failure, type Remedy } from './failure';
export { Freshness } from './freshness';
export { LastLoaded } from './lastLoaded';
export {
  describeEmptiness,
  type PullRequest,
  type PullRequestList,
  type PullRequestLists,
  pullRequestLists,
  titleOf,
} from './pullRequestLists';
export {
  describeFailures,
  type FailedList,
  idOf,
  localBranchesOf,
  type OpenRepository,
  type Recognized,
  type Repository,
  recognizeRepositories,
} from './repositories';

/** Every query and action rejects with a {@link Failure}, whatever went wrong. */
export interface Core {
  isSignedIn(): Promise<boolean>;
  listsOf(repository: Repository): PullRequestLists;
}

/** Where Azure DevOps answers, without trailing slashes. */
export interface Addresses {
  address: string;
  /** It tells who belongs to which group at a host of its own. */
  identityAddress: string;
}

export interface CoreOptions extends Addresses {
  /** Gives nothing when the person is signed out, or when the sign-in cannot be renewed without a connection. */
  getAccessToken: () => Promise<string | undefined>;
  /** How many milliseconds an answer may take. */
  timeout?: number;
}

export function createCore({
  address,
  identityAddress,
  getAccessToken,
  timeout = 30_000,
}: CoreOptions): Core {
  async function accessToken(): Promise<string | undefined> {
    const token = await Promise.race([
      getAccessToken().catch((error: Error) => {
        throw new Failure(
          `VS Code could not tell whether you are signed in. It answered: ${error.message}`,
          'signIn',
        );
      }),
      failAfter(timeout, 'VS Code did not tell in time whether you are signed in. Try again.'),
    ]);
    // Any answer from Azure DevOps tells that the connection is not what is missing.
    if (token === undefined) await reach(`${address}/`, { method: 'HEAD', redirect: 'manual' });
    return token;
  }

  async function reach(url: string, request: RequestInit): Promise<{ response: Response; body: unknown }> {
    try {
      const response = await fetch(url, {
        ...request,
        signal: AbortSignal.timeout(timeout),
      });
      return { response, body: isJson(response) ? await response.json() : undefined };
    } catch (error) {
      const { message, cause } = error as Error;
      // `fetch` says only that it failed; what stopped it, such as a certificate, is in the cause.
      const reason = (cause instanceof Error && cause.message) || message;
      throw new Failure(
        `Azure DevOps could not be reached, or its answer did not arrive. Check your connection and try again. The reason: ${reason}`,
        'retry',
      );
    }
  }

  const get: Get = async <T>(organization: string, path: string, service?: 'identity') => {
    const token = await accessToken();
    if (token === undefined) {
      throw new Failure('You are no longer signed in to Azure DevOps. Sign in again.', 'signIn');
    }
    const host = service === 'identity' ? identityAddress : address;
    const { response, body } = await reach(`${host}/${encodeURIComponent(organization)}/${path}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    throwUnlessData(response, body, organization);
    return body as T;
  };

  return {
    async isSignedIn() {
      return (await accessToken()) !== undefined;
    },

    listsOf(repository) {
      return createPullRequestLists(repository, get);
    },
  };
}

/** Keeps no program running for its sake. */
function failAfter(milliseconds: number, message: string): Promise<never> {
  return new Promise((_, reject) => {
    setTimeout(() => reject(new Failure(message, 'retry')), milliseconds).unref();
  });
}

function isJson(response: Response): boolean {
  return response.headers.get('Content-Type')?.includes('application/json') ?? false;
}

/** Throws a {@link Failure} when the answer is anything but the data that was asked for. */
function throwUnlessData(response: Response, body: unknown, organization: string): void {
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
