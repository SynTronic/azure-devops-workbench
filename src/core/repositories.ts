export interface Repository {
  organization: string;
  project: string;
  name: string;
}

export interface Recognized {
  repositories: Repository[];
  /** Why there are none, written for the person using the extension. */
  explanation?: string;
}

/** Finds the Azure DevOps repositories among the open ones, each given by the addresses of its git remotes. */
export function recognizeRepositories(open: readonly (readonly string[])[]): Recognized {
  // Two clones of one repository have the same Pull Requests. Azure DevOps does not tell letter cases apart.
  const repositories = new Map<string, Repository>();
  for (const addresses of open) {
    const repository = addresses.map(recognize).find((each) => each !== undefined);
    if (!repository) continue;
    const key = JSON.stringify(Object.values(repository)).toLowerCase();
    if (!repositories.has(key)) repositories.set(key, repository);
  }
  if (repositories.size > 0) return { repositories: [...repositories.values()] };
  return { repositories: [], explanation: explain(open) };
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

  const ssh = /^(?:ssh\.dev\.azure|vs-ssh\.visualstudio)\.com$/.test(host) && path.match(sshPath);
  if (ssh) return decode(ssh[1], ssh[2], ssh[3]);

  if (host === 'dev.azure.com') {
    const slash = path.indexOf('/');
    return recognizePath(path.slice(0, slash), path.slice(slash + 1));
  }
  if (host === 'vs-ssh.visualstudio.com') return recognizePath(user, path);
  if (host.endsWith('.visualstudio.com')) return recognizePath(host.replace('.visualstudio.com', ''), path);
  return undefined;
}

const sshPath = /^v3\/([^/]+)\/([^/]+)\/([^/]+)\/?$/;

/** `_full` and `_optimized` choose which refs Git is shown; the repository is the same. */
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

/** A server of one's own can have any host; its repositories are known by the path all Azure DevOps addresses share. */
function isFromServer(address: string): boolean {
  const url = parse(address);
  return (
    url !== undefined &&
    !/(^|\.)(dev\.azure|visualstudio)\.com$/.test(url.host) &&
    /(^|\/)_(git|ssh)\//i.test(url.path)
  );
}

function parse(address: string): { host: string; user: string; path: string } | undefined {
  // Git also takes SSH addresses in the form `user@host:path`.
  const [, sshHost, sshHostPath] = address.match(/^([^/:]+):(?!\/\/)(.+)$/) ?? [];
  const url = sshHost ? `ssh://${sshHost}/${sshHostPath}` : address;
  // Anything else, such as a folder, is not an address of a host.
  if (!URL.canParse(url)) return undefined;
  const { hostname, username, pathname } = new URL(url);
  return { host: hostname.toLowerCase(), user: username, path: pathname.slice(1) };
}
