import { randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

interface NewPullRequest {
  title: string;
  createdBy: string;
  isDraft?: boolean;
  status?: 'active' | 'completed' | 'abandoned';
}

/**
 * A Pull Request in the shape Azure DevOps answers with.
 * https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-requests/get-pull-requests?view=azure-devops-rest-7.1
 */
interface PullRequestResponse {
  pullRequestId: number;
  title: string;
  status: string;
  isDraft: boolean;
  createdBy: { displayName: string };
}

/**
 * How Azure DevOps turns away a request: with a 401, or with the sign-in page in place of the data.
 * The reference names only the 401. The page under status 203 and the header with the reason are from memory and have not
 * been seen in a real answer yet.
 */
type SignInRefusal = { with: 'status'; reason: string } | { with: 'sign-in page' };

/** How the connection is lost: closed at once, closed within an answer, or kept open without an answer. */
type ConnectionLoss = 'before an answer' | 'within an answer' | 'silently';

/**
 * Starts a stand-in for Azure DevOps Services that answers over HTTP and keeps its state in memory.
 * It answers only the requests the core makes.
 */
export async function startFakeAzureDevOps() {
  const tokens = new Set<string>();
  const pullRequests = new Map<string, PullRequestResponse[]>();
  let lastPullRequestId = 0;
  let refusal: SignInRefusal | undefined;
  let denial: string | undefined;
  let connectionLoss: ConnectionLoss | undefined;

  const server = createServer((request, response) => {
    if (connectionLoss === 'silently') return;
    if (connectionLoss === 'before an answer') {
      request.socket.destroy();
      return;
    }
    if (connectionLoss === 'within an answer') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': 100 });
      response.write('{"value":[', () => request.socket.destroy());
      return;
    }

    const url = new URL(request.url ?? '/', 'http://fake');
    const token = request.headers.authorization?.replace(/^Bearer /, '');

    if (refusal?.with === 'sign-in page') {
      response.writeHead(203, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end('<!DOCTYPE html><title>Azure DevOps Services | Sign In</title>');
      return;
    }
    if (refusal || token === undefined || !tokens.has(token)) {
      const reason = refusal?.reason ?? 'TF400813: The user is not authorized to access this resource.';
      response.writeHead(401, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-TFS-ServiceError': encodeURIComponent(reason).replaceAll('%20', '+'),
      });
      response.end('<!DOCTYPE html><title>Access Denied</title>');
      return;
    }

    // The status is named at https://learn.microsoft.com/en-us/azure/devops/integrate/how-to/call-rest-api?view=azure-devops
    // The body is not: it rests on the one below, for a repository that is not found.
    if (denial) {
      answer(response, 403, { message: denial });
      return;
    }

    const [organization, project, ...rest] = url.pathname.slice(1).split('/').map(decodeURIComponent);
    const [, , , repository = ''] = rest;
    if (rest.join('/') !== `_apis/git/repositories/${repository}/pullrequests`) {
      answer(response, 404, { message: `The fake Azure DevOps has no answer for ${url.pathname}.` });
      return;
    }
    // The reference names no error answers: the body with a message is from memory and has not been seen yet.
    const found = pullRequests.get(`${organization}/${project}/${repository}`);
    if (!found) {
      answer(response, 404, {
        message: `TF401019: The Git repository with name or identifier ${repository} does not exist or you do not have permissions for the operation you are attempting.`,
      });
      return;
    }
    const status = url.searchParams.get('searchCriteria.status');
    const value = found.filter((each) => each.status === status);
    answer(response, 200, { value, count: value.length });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,

    /** Gives a token that the fake accepts from now on. */
    issueToken(): string {
      const token = randomUUID();
      tokens.add(token);
      return token;
    },

    /** From now on every request is turned away, whatever its token. */
    refuseSignIn(how: SignInRefusal): void {
      refusal = how;
    },

    /** From now on every request is refused for lack of permission, with this reason. */
    denyPermission(reason: string): void {
      denial = reason;
    },

    /** From now on no request is answered, until the connection is restored. */
    loseConnection(how: ConnectionLoss): void {
      connectionLoss = how;
    },

    restoreConnection(): void {
      connectionLoss = undefined;
    },

    addRepository(organization: string, project: string, name: string) {
      const added: PullRequestResponse[] = [];
      pullRequests.set(`${organization}/${project}/${name}`, added);
      return {
        addPullRequest({ title, createdBy, isDraft = false, status = 'active' }: NewPullRequest): number {
          lastPullRequestId += 1;
          // Newest first: the reference is silent, a real repository answered so.
          added.unshift({
            pullRequestId: lastPullRequestId,
            title,
            status,
            isDraft,
            createdBy: { displayName: createdBy },
          });
          return lastPullRequestId;
        },
      };
    },

    stop(): Promise<void> {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      });
    },
  };
}

export type FakeAzureDevOps = Awaited<ReturnType<typeof startFakeAzureDevOps>>;

function answer(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}
