import * as vscode from 'vscode';
import { describeGitFailure, isCloneOf, type Repository } from '../core/index';

/** The part of the interface of VS Code's built-in Git extension that is used here. */
interface GitExtension {
  readonly enabled: boolean;
  readonly onDidChangeEnablement: vscode.Event<boolean>;
  getAPI(version: 1): GitApi;
}

interface GitApi {
  readonly state: 'uninitialized' | 'initialized';
  readonly onDidChangeState: vscode.Event<unknown>;
  readonly repositories: readonly GitRepository[];
  readonly onDidOpenRepository: vscode.Event<GitRepository>;
  readonly onDidCloseRepository: vscode.Event<GitRepository>;
}

interface GitRepository {
  status(): Promise<void>;
  getBranches(query: { remote: boolean }): Promise<{ readonly name?: string }[]>;
  readonly state: {
    readonly HEAD?: { readonly name?: string };
    readonly remotes: readonly { readonly fetchUrl?: string }[];
    readonly onDidChange: vscode.Event<void>;
  };
}

/** The repositories open in VS Code, as Git finds them. */
export class OpenRepositories implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [this.changed];
  private git: GitApi | undefined;
  private lastSeen = '[]';
  private readonly ready = this.start();

  /** Fires when a repository is opened or closed, and when its remotes or its current branch change. */
  readonly onDidChange = this.changed.event;

  /** The addresses of the remotes of each. */
  async getRemoteAddresses(): Promise<string[][]> {
    await this.ready;
    return this.remoteAddresses;
  }

  /** The names of the local branches in every open clone of the repository. */
  async getLocalBranches(repository: Repository): Promise<string[]> {
    await this.ready;
    const clones = (this.git?.repositories ?? []).filter((each) => isCloneOf(repository, addressesOf(each)));
    try {
      const branches = await Promise.all(clones.map((clone) => clone.getBranches({ remote: false })));
      return branches.flat().flatMap(({ name }) => name ?? []);
    } catch (error) {
      throw describeGitFailure(error as Error);
    }
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }

  /** Resolves once Git has looked through the open folders and read the remotes of what it found. */
  private async start(): Promise<void> {
    const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    const exports = await extension?.activate();
    if (!exports) return;

    exports.onDidChangeEnablement(
      (enabled) => enabled && this.connect(exports.getAPI(1)),
      undefined,
      this.subscriptions,
    );
    if (exports.enabled) await this.connect(exports.getAPI(1));
  }

  private get remoteAddresses(): string[][] {
    return (this.git?.repositories ?? []).map(addressesOf);
  }

  private async connect(git: GitApi): Promise<void> {
    this.git = git;
    git.onDidOpenRepository(this.follow, this, this.subscriptions);
    git.onDidCloseRepository(this.announce, this, this.subscriptions);
    git.repositories.forEach(this.follow, this);
    if (git.state === 'uninitialized') {
      await new Promise((resolve) => git.onDidChangeState(resolve, undefined, this.subscriptions));
    }
    // Git opens a repository before it has read its remotes.
    await Promise.allSettled(git.repositories.map((repository) => repository.status()));
  }

  private follow(repository: GitRepository): void {
    repository.state.onDidChange(this.announce, this, this.subscriptions);
    this.announce();
  }

  /** Git reports every change of a repository, such as an edited file; only its addresses and current branch matter. */
  private announce(): void {
    const seen = JSON.stringify(
      (this.git?.repositories ?? []).map((repository) => [
        repository.state.HEAD?.name,
        addressesOf(repository),
      ]),
    );
    if (seen === this.lastSeen) return;
    this.lastSeen = seen;
    this.changed.fire();
  }
}

function addressesOf({ state }: GitRepository): string[] {
  return state.remotes.flatMap(({ fetchUrl }) => fetchUrl ?? []);
}
