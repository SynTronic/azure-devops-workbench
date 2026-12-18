import * as vscode from 'vscode';
import {
  type Core,
  describeEmptiness,
  describeFailures,
  type FailedList,
  type Failure,
  Freshness,
  idOf,
  LastLoaded,
  type PullRequest,
  type PullRequestList,
  type PullRequestLists,
  pullRequestLists,
  type Remedy,
  type Repository,
  recognizeRepositories,
  titleOf,
} from '../core/index';
import type { OpenRepositories } from './git';

type Node =
  | { is: 'repository'; repository: Repository; lists: PullRequestLists }
  | { is: 'list'; list: PullRequestList; repository: Repository; lists: PullRequestLists }
  | { is: 'pullRequest'; list: PullRequestList; repository: Repository; pullRequest: PullRequest }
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
  private failures: FailedList[] = [];

  readonly onDidChangeTreeData = this.changed.event;

  constructor(
    private readonly core: Core,
    private readonly openRepositories: OpenRepositories,
  ) {
    this.view = vscode.window.createTreeView('azureDevOpsWorkbench.pullRequests', { treeDataProvider: this });
  }

  refresh({ onItsOwn = false } = {}): void {
    this.refreshesOnItsOwn = onItsOwn;
    this.refreshCount += 1;
    // A collapsed list is not reloaded now. It must not come back later, for example to another person who signed in.
    if (!onItsOwn) this.lastLoaded.forget();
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
      case 'list': {
        const item = new vscode.TreeItem(titleOf(node.list), vscode.TreeItemCollapsibleState.Expanded);
        item.id = `${idOf(node.repository)}/${node.list}`;
        return item;
      }
      case 'pullRequest':
        return pullRequestItem(node);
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
        return listNodes(node.repository, node.lists);
      case 'list':
        return this.getPullRequests(node);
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
    const { repositories, explanation } = recognizeRepositories(
      await this.openRepositories.getRemoteAddresses(),
    );
    const roots = repositories.flatMap((repository): Node[] => {
      const lists = this.core.listsOf(repository);
      return repositories.length > 1
        ? [{ is: 'repository', repository, lists }]
        : listNodes(repository, lists);
    });
    return this.show('lists', roots, startedAt, explanation);
  }

  private async show(state: State, roots: Node[], startedAt: number, message?: string): Promise<Node[]> {
    // A slower, earlier refresh must not replace what a later one has shown.
    if (startedAt !== this.refreshCount) return roots;
    this.repositories = [...new Set(roots.flatMap((root) => ('repository' in root ? root.repository : [])))];
    if (this.repositories.length === 0) this.lastLoaded.forget();
    this.failures = [];
    this.view.message = message;
    await vscode.commands.executeCommand('setContext', 'azureDevOpsWorkbench.state', state);
    return roots;
  }

  private async getPullRequests({ list, repository, lists }: Node & { is: 'list' }): Promise<Node[]> {
    const startedAt = this.refreshCount;
    const { pullRequests, failure } = await this.lastLoaded.load(
      repository,
      list,
      async () =>
        list === 'localPullRequestBranches'
          ? lists[list](await this.openRepositories.getLocalBranches(repository))
          : lists[list](),
      { onItsOwn: this.refreshesOnItsOwn },
    );
    // An answer to an earlier refresh may arrive late, for example for the account that was just replaced.
    if (failure && startedAt === this.refreshCount) {
      this.failures.push({ repository, list, message: failure.message });
      this.view.message = describeFailures(this.repositories, this.failures);
    }
    const nodes = failure ? remedyNodes(failure) : [];
    if (!pullRequests) return nodes;
    const emptiness = describeEmptiness(list, pullRequests);
    if (emptiness) return [...nodes, { is: 'empty', label: emptiness }];
    return [
      ...nodes,
      ...pullRequests.map((pullRequest): Node => ({ is: 'pullRequest', list, repository, pullRequest })),
    ];
  }
}

function listNodes(repository: Repository, lists: PullRequestLists): Node[] {
  return pullRequestLists.map((list) => ({ is: 'list', list, repository, lists }));
}

function remedyNodes({ remedy }: Failure): Node[] {
  return remedy ? [{ is: 'remedy', remedy }] : [];
}

function pullRequestItem({ list, repository, pullRequest }: Node & { is: 'pullRequest' }): vscode.TreeItem {
  const { id, title, createdBy, isDraft } = pullRequest;
  const item = new vscode.TreeItem(title);
  const origin = `!${id} by ${createdBy}`;
  // One Pull Request may be in several lists.
  item.id = `${idOf(repository)}/${list}/${id}`;
  item.description = isDraft ? `Draft · ${origin}` : origin;
  item.iconPath = new vscode.ThemeIcon(isDraft ? 'git-pull-request-draft' : 'git-pull-request');
  item.tooltip = `${title}\n${item.description}`;
  return item;
}
