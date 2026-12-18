import { randomUUID } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

interface NewPullRequest {
  title: string;
  createdBy: string;
  isDraft?: boolean;
  status?: 'active' | 'completed' | 'abandoned';
  /** The Vote of each Reviewer, a person or a group; 0 when there is none yet. A person may also have declined. */
  reviewers?: Record<string, number | 'declined'>;
  sourceBranch?: string;
  /** Whether the source branch is in a fork of the repository. */
  isFromFork?: boolean;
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
  sourceRefName: string;
  forkSource?: { name: string };
  createdBy: { id: string; displayName: string };
  /** For the Votes and `hasDeclined` see https://learn.microsoft.com/en-us/rest/api/azure/devops/git/pull-request-reviewers/create-pull-request-reviewer?view=azure-devops-rest-7.1 */
  reviewers: { id: string; displayName: string; vote: number; hasDeclined: boolean; isContainer?: true }[];
}

interface Identity {
  id: string;
  displayName: string;
  descriptor: string;
  /** The names of the members when it is a group. */
  members?: readonly string[];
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
  /** The person each token belongs to. */
  const tokens = new Map<string, string>();
  const identities = new Map<string, Identity>();
  const hidden = new Set<string>();
  const pullRequests = new Map<string, PullRequestResponse[]>();
  let lastPullRequestId = 0;
  let refusal: SignInRefusal | undefined;
  let denial: string | undefined;
  let connectionLoss: ConnectionLoss | undefined;

  function identityOf(name: string): Identity {
    const known = identities.get(name);
    if (known) return known;
    const id = randomUUID();
    const descriptor = `Microsoft.IdentityModel.Claims.ClaimsIdentity;${id}`;
    const identity = { id, displayName: name, descriptor };
    identities.set(name, identity);
    return identity;
  }

  /** The groups it belongs to, directly or through another group. */
  function groupsOf(name: string): Identity[] {
    const direct = [...identities.values()].filter(({ members }) => members?.includes(name));
    return direct.flatMap((group) => [group, ...groupsOf(group.displayName)]);
  }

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
    const person = tokens.get(request.headers.authorization?.replace(/^Bearer /, '') ?? '');

    if (refusal?.with === 'sign-in page') {
      response.writeHead(203, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end('<!DOCTYPE html><title>Azure DevOps Services | Sign In</title>');
      return;
    }
    if (refusal || person === undefined) {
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

    // The reference has no page for this. The path is from memory and has not been seen in a real answer yet; the shape is
    // that of Microsoft's own client:
    // https://github.com/microsoft/azure-devops-node-api/blob/master/api/interfaces/LocationsInterfaces.ts
    if (/^\/[^/]+\/_apis\/connectionData$/.test(url.pathname)) {
      answer(response, 200, { authenticatedUser: { id: identityOf(person).id } });
      return;
    }

    // https://learn.microsoft.com/en-us/rest/api/azure/devops/ims/identities/read-identities?view=azure-devops-rest-7.1
    // It answers at a host of its own. The samples there show a descriptor as a string, against the type named beside it.
    // The null for an identity that does not exist is from memory: the reference is silent.
    if (/^\/identity-host\/[^/]+\/_apis\/identities$/.test(url.pathname)) {
      const expandsUp = url.searchParams.get('queryMembership') === 'expandedUp';
      const value = (url.searchParams.get('identityIds') ?? '').split(',').map((id) => {
        const identity = [...identities.values()].find((each) => each.id === id);
        if (!identity || hidden.has(identity.displayName)) return null;
        const groups = expandsUp ? groupsOf(identity.displayName) : [];
        return { id, descriptor: identity.descriptor, memberOf: groups.map(({ descriptor }) => descriptor) };
      });
      answer(response, 200, { value, count: value.length });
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
    const skip = Number(url.searchParams.get('$skip'));
    const value = found
      .filter((each) => each.status === status)
      .slice(skip, skip + Number(url.searchParams.get('$top')));
    answer(response, 200, { value, count: value.length });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    /** Where to reach it, as the core takes it. */
    addresses: { address, identityAddress: `${address}/identity-host` },

    /** Gives a token of this person that the fake accepts from now on. */
    issueToken(person: string): string {
      const token = randomUUID();
      tokens.set(token, person);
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

    /** Adds a group of people and other groups. */
    addGroup(name: string, members: readonly string[]): void {
      const id = randomUUID();
      const descriptor = `Microsoft.TeamFoundation.Identity;S-1-9-${id}`;
      identities.set(name, { id, displayName: name, descriptor, members });
    },

    /** From now on the identity service does not know this person or group, as if it was deleted. */
    hideIdentity(name: string): void {
      hidden.add(name);
    },

    addRepository(organization: string, project: string, name: string) {
      const added: PullRequestResponse[] = [];
      pullRequests.set(`${organization}/${project}/${name}`, added);
      return {
        addPullRequest({
          title,
          createdBy,
          isDraft = false,
          status = 'active',
          reviewers = {},
          sourceBranch = 'feature',
          isFromFork = false,
        }: NewPullRequest): number {
          lastPullRequestId += 1;
          // Newest first: the reference is silent, a real repository answered so.
          added.unshift({
            pullRequestId: lastPullRequestId,
            title,
            status,
            isDraft,
            sourceRefName: `refs/heads/${sourceBranch}`,
            ...(isFromFork && { forkSource: { name: `refs/heads/${sourceBranch}` } }),
            createdBy: toIdentityRef(identityOf(createdBy)),
            reviewers: Object.entries(reviewers).map(([name, vote]) => {
              const identity = identityOf(name);
              return {
                ...toIdentityRef(identity),
                vote: vote === 'declined' ? 0 : vote,
                hasDeclined: vote === 'declined',
                ...(identity.members && { isContainer: true }),
              };
            }),
          });
          return lastPullRequestId;
        },

        completePullRequest(id: number): void {
          for (const each of added) if (each.pullRequestId === id) each.status = 'completed';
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
export type FakeRepository = ReturnType<FakeAzureDevOps['addRepository']>;

function toIdentityRef({ id, displayName }: Identity) {
  return { id, displayName };
}

function answer(response: ServerResponse, status: number, body: object): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}
