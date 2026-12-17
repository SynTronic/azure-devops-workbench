import * as vscode from 'vscode';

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
  readonly state: {
    readonly remotes: readonly { readonly fetchUrl?: string }[];
    readonly onDidChange: vscode.Event<void>;
  };
}

/** The remote addresses of the repositories open in VS Code, as Git finds them. */
export class RemoteAddresses implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  private readonly subscriptions: vscode.Disposable[] = [this.changed];
  private git: GitApi | undefined;
  private lastSeen = '[]';

  readonly onDidChange = this.changed.event;

  /** Resolves once Git has looked through the open folders and read the remotes of what it found. */
  async start(): Promise<void> {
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

  get current(): string[] {
    return (this.git?.repositories ?? []).flatMap(({ state }) =>
      state.remotes.flatMap(({ fetchUrl }) => fetchUrl ?? []),
    );
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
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

  /** Git reports every change of a repository, such as an edited file; only a change of the addresses matters. */
  private announce(): void {
    const seen = JSON.stringify(this.current);
    if (seen === this.lastSeen) return;
    this.lastSeen = seen;
    this.changed.fire();
  }
}
