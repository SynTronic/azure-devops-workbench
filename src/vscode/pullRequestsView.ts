import * as vscode from 'vscode';
import {
  type Core,
  describeEmptiness,
  describeFailures,
  type Failure,
  Freshness,
  idOf,
  LastLoaded,
  type PullRequest,
  type Remedy,
  type Repository,
  recognizeRepositories,
} from '../core/index';

type Node =
  | { is: 'repository'; repository: Repository }
  | { is: 'allActive'; repository: Repository }
  | { is: 'pullRequest'; repository: Repository; pullRequest: PullRequest }
  | { is: 'empty'; label: string }
  | { is: 'remedy'; remedy: Remedy };

/** What the person can press after a failure. */
const remedies: Record<Remedy, { label: string; icon: string; command: string; arguments?: unknown[] }> = {
  signIn: {
    label: 'Sign in again',
    icon: 'account',
    command: 'azureDevOpsWorkbench.signIn',
    arguments: [{ again: true }],
  },
  retry: { label: 'Try again', icon: 'refresh', command: 'azureDevOpsWorkbench.refresh' },
};

/** What the view holds; the welcome text in package.json is chosen by it. */
type State = 'signedOut' | 'lists';

export class PullRequestsView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<undefined>();
  private readonly view: vscode.TreeView<Node>;
  private refreshCount = 0;
  /** Whether the latest refresh came on its own, not from something the person did here. */
  private refreshesOnItsOwn = false;
  private readonly freshness = new Freshness();
  private readonly lastLoaded = new LastLoaded();
  private repositories: Repository[] = [];
  private readonly failures = new Map<Repository, string>();

  readonly onDidChangeTreeData = this.changed.event;

  constructor(
    private readonly core: Core,
    private readonly getRemoteAddresses: () => Promise<string[][]>,
  ) {
    this.view = vscode.window.createTreeView('azureDevOpsWorkbench.pullRequests', { treeDataProvider: this });
  }

  refresh({ onItsOwn = false } = {}): void {
    this.refreshesOnItsOwn = onItsOwn;
    this.refreshCount += 1;
    this.changed.fire(undefined);
  }

  /** To be called when the person returns to the window. */
  refreshOnReturn(): void {
    if (this.freshness.isWorthReloading) this.refresh({ onItsOwn: true });
  }

  dispose(): void {
    this.view.dispose();
    this.changed.dispose();
  }

  getChildren(node?: Node): Promise<Node[]> {
    return this.freshness.whileLoading(() => this.load(node));
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.is) {
      case 'repository': {
        const { organization, project, name } = node.repository;
        const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.Expanded);
        item.id = idOf(node.repository);
        item.description = `${organization}/${project}`;
        item.iconPath = new vscode.ThemeIcon('repo');
        return item;
      }
      case 'allActive': {
        const item = new vscode.TreeItem('All Active', vscode.TreeItemCollapsibleState.Expanded);
        item.id = `${idOf(node.repository)}/allActive`;
        return item;
      }
      case 'pullRequest':
        return pullRequestItem(node.repository, node.pullRequest);
      case 'empty':
        return new vscode.TreeItem(node.label);
      case 'remedy': {
        const { label, icon, ...command } = remedies[node.remedy];
        const item = new vscode.TreeItem(label);
        item.iconPath = new vscode.ThemeIcon(icon);
        item.command = { ...command, title: label };
        return item;
      }
    }
  }

  private async load(node?: Node): Promise<Node[]> {
    if (!node) return this.getRoots();
    switch (node.is) {
      case 'repository':
        return [{ is: 'allActive', repository: node.repository }];
      case 'allActive':
        return this.getAllActive(node.repository);
      default:
        return [];
    }
  }

  private async getRoots(): Promise<Node[]> {
    const startedAt = this.refreshCount;
    try {
      if (!(await this.core.isSignedIn())) return this.show('signedOut', [], startedAt);
    } catch (error) {
      const failure = error as Failure;
      // The lists already shown meet the same failure, and each decides what it keeps.
      if (!this.refreshesOnItsOwn || this.repositories.length === 0) {
        return this.show('lists', remedyNodes(failure), startedAt, failure.message);
      }
    }
    const { repositories, explanation } = recognizeRepositories(await this.getRemoteAddresses());
    const is = repositories.length > 1 ? 'repository' : 'allActive';
    const roots = repositories.map((repository): Node => ({ is, repository }));
    return this.show('lists', roots, startedAt, explanation);
  }

  private async show(state: State, roots: Node[], startedAt: number, message?: string): Promise<Node[]> {
    // A slower, earlier refresh must not replace what a later one has shown.
    if (startedAt !== this.refreshCount) return roots;
    this.repositories = roots.flatMap((root) => ('repository' in root ? root.repository : []));
    if (this.repositories.length === 0) this.lastLoaded.forget();
    this.failures.clear();
    this.view.message = message;
    await vscode.commands.executeCommand('setContext', 'azureDevOpsWorkbench.state', state);
    return roots;
  }

  private async getAllActive(repository: Repository): Promise<Node[]> {
    const startedAt = this.refreshCount;
    const { pullRequests, failure } = await this.lastLoaded.load(
      repository,
      () => this.core.allActive(repository),
      { onItsOwn: this.refreshesOnItsOwn },
    );
    // An answer to an earlier refresh may arrive late, for example for the account that was just replaced.
    if (failure && startedAt === this.refreshCount) {
      this.failures.set(repository, failure.message);
      this.view.message = describeFailures(this.repositories, this.failures);
    }
    const nodes = failure ? remedyNodes(failure) : [];
    if (!pullRequests) return nodes;
    const emptiness = describeEmptiness(pullRequests);
    if (emptiness) return [...nodes, { is: 'empty', label: emptiness }];
    return [
      ...nodes,
      ...pullRequests.map((pullRequest): Node => ({ is: 'pullRequest', repository, pullRequest })),
    ];
  }
}

function remedyNodes({ remedy }: Failure): Node[] {
  return remedy ? [{ is: 'remedy', remedy }] : [];
}

function pullRequestItem(
  repository: Repository,
  { id, title, createdBy, isDraft }: PullRequest,
): vscode.TreeItem {
  const item = new vscode.TreeItem(title);
  const origin = `!${id} by ${createdBy}`;
  item.id = `${idOf(repository)}/pullRequest/${id}`;
  item.description = isDraft ? `Draft · ${origin}` : origin;
  item.iconPath = new vscode.ThemeIcon(isDraft ? 'git-pull-request-draft' : 'git-pull-request');
  item.tooltip = `${title}\n${item.description}`;
  return item;
}
