import { type PullRequestList, pullRequestLists, titleOf } from './pullRequestLists';

export interface Repository {
  organization: string;
  project: string;
  name: string;
}

/** A repository open in VS Code, as git knows it. */
export interface OpenRepository {
  remoteAddresses: readonly string[];
  localBranches: readonly string[];
}

export interface FailedList {
  repository: Repository;
  list: PullRequestList;
  message: string;
}

export interface Recognized {
  repositories: Repository[];
  /** Why there are none, written for the person using the extension. */
  explanation?: string;
}

/** Finds the Azure DevOps repositories among the open ones, each given by the addresses of its git remotes. */
export function recognizeRepositories(open: readonly (readonly string[])[]): Recognized {
  // Two clones of one repository have the same Pull Requests.
  const repositories = new Map<string, Repository>();
  for (const addresses of open) {
    const repository = addresses.map(recognize).find((each) => each !== undefined);
    if (!repository) continue;
    const id = idOf(repository);
    if (!repositories.has(id)) repositories.set(id, repository);
  }
  if (repositories.size > 0) return { repositories: [...repositories.values()] };
  return { repositories: [], explanation: explain(open) };
}

/** The same for every way of writing one repository: Azure DevOps does not tell letter cases apart. */
export function idOf({ organization, project, name }: Repository): string {
  return `${organization}/${project}/${name}`.toLowerCase();
}

/** The names of the local branches in every open clone of the repository, each once. */
export function localBranchesOf(repository: Repository, open: readonly OpenRepository[]): string[] {
  const clones = open.filter(({ remoteAddresses }) =>
    recognizeRepositories([remoteAddresses]).repositories.some((each) => idOf(each) === idOf(repository)),
  );
  return [...new Set(clones.flatMap(({ localBranches }) => localBranches))];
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

function explain(open: readonly (readonly string[])[]): string {
  if (open.length === 0) {
    return 'No repository is open. Open one cloned from Azure DevOps Services (dev.azure.com) to see its Pull Requests.';
  }
  if (open.flat().some(isFromServer)) {
    return 'What is open was cloned from an Azure DevOps Server, which is not supported. Open a repository cloned from Azure DevOps Services (dev.azure.com) to see its Pull Requests.';
  }
  return 'What is open was not cloned from Azure DevOps Services. Open a repository cloned from there (dev.azure.com) to see its Pull Requests.';
}

function recognize(address: string): Repository | undefined {
  const url = parse(address);
  if (!url) return undefined;
  const { host, user, path } = url;

  // A host without a dot is an alias from the person's SSH settings.
  const ssh = /^(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com|[^.]+)$/.test(host) && path.match(sshPath);
  if (ssh) return decode(ssh[1], ssh[2], ssh[3]);

  if (host === 'dev.azure.com') {
    const slash = path.indexOf('/');
    return recognizePath(path.slice(0, slash), path.slice(slash + 1));
  }
  if (host === 'vs-ssh.visualstudio.com') return recognizePath(user, path);
  if (host.endsWith('.visualstudio.com')) return recognizePath(host.replace('.visualstudio.com', ''), path);
  return undefined;
}

/** In both paths `_full` and `_optimized` choose which refs Git is shown; the repository is the same. */
const sshPath = /^v3\/([^/]+)\/([^/]+)\/(?:_(?:full|optimized)\/)?([^/]+)\/?$/i;
const webPath = /^(?:DefaultCollection\/)?(?:([^/]+)\/)?_(?:git|ssh)\/(?:_(?:full|optimized)\/)?([^/]+)\/?$/i;

function recognizePath(organization: string, path: string): Repository | undefined {
  const [, project, name] = path.match(webPath) ?? [];
  // An address without a project leads to the repository that has its project's name.
  return decode(organization, project ?? name, name);
}

function decode(organization?: string, project?: string, name?: string): Repository | undefined {
  if (!organization || !project || !name) return undefined;
  try {
    return {
      organization: decodeURIComponent(organization),
      project: decodeURIComponent(project),
      name: decodeURIComponent(name),
    };
  } catch {
    // The address is encoded wrongly.
    return undefined;
  }
}

/** A server of one's own can have any host; its repositories are known by the `_git` or `_ssh` in their path. */
function isFromServer(address: string): boolean {
  const url = parse(address);
  return (
    url !== undefined &&
    !/(^|\.)(dev\.azure|visualstudio)\.com$/.test(url.host) &&
    /(^|\/)_(git|ssh)\//i.test(url.path)
  );
}

function parse(address: string): { host: string; user: string; path: string } | undefined {
  // Git also takes SSH addresses in the form `user@host:path`. One letter before the colon is a drive of Windows.
  const [, sshHost, sshHostPath] = address.match(/^([^/:]{2,}):(?!\/\/)(.+)$/) ?? [];
  const url = sshHost ? `ssh://${sshHost}/${sshHostPath}` : address;
  if (!URL.canParse(url)) return undefined;
  const { hostname, username, pathname } = new URL(url);
  // A folder has no host.
  if (!hostname) return undefined;
  return { host: hostname.toLowerCase(), user: username, path: pathname.replace(/^\/+/, '') };
}
