import * as vscode from 'vscode';
import { type Core, Failure, type PullRequest, type Repository, recognizeRepositories } from '../core/index';
import { isSignedIn } from './authentication';

type Node =
  | { is: 'repository'; repository: Repository }
  | { is: 'allActive'; repository: Repository }
  | { is: 'pullRequest'; repository: Repository; pullRequest: PullRequest }
  | { is: 'signInWithAnotherAccount' };

/** The welcome text in package.json is chosen by it. */
type State = 'signedOut' | 'signedIn';

export class PullRequestsView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<undefined>();
  private readonly view: vscode.TreeView<Node>;
  private refreshCount = 0;
  /** Why the lists of some repositories could not be read, by the repository's id. */
  private readonly failures = new Map<string, string>();

  readonly onDidChangeTreeData = this.changed.event;

  constructor(
    private readonly core: Core,
    private readonly getRemoteAddresses: () => Promise<string[][]>,
  ) {
    this.view = vscode.window.createTreeView('azureDevOpsWorkbench.pullRequests', { treeDataProvider: this });
  }

  refresh(): void {
    this.refreshCount += 1;
    this.changed.fire(undefined);
  }

  dispose(): void {
    this.view.dispose();
    this.changed.dispose();
  }

  async getChildren(node?: Node): Promise<Node[]> {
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
      case 'signInWithAnotherAccount': {
        const item = new vscode.TreeItem('Sign in with another account');
        item.iconPath = new vscode.ThemeIcon('account');
        item.command = { command: 'azureDevOpsWorkbench.signIn', title: 'Sign in' };
        return item;
      }
    }
  }

  private async getRoots(): Promise<Node[]> {
    const startedAt = this.refreshCount;
    if (!(await isSignedIn())) return this.show('signedOut', [], undefined, startedAt);
    const { repositories, explanation } = recognizeRepositories(await this.getRemoteAddresses());
    const is = repositories.length > 1 ? 'repository' : 'allActive';
    const roots = repositories.map((repository): Node => ({ is, repository }));
    return this.show('signedIn', roots, explanation, startedAt);
  }

  private async show(
    state: State,
    roots: Node[],
    message: string | undefined,
    startedAt: number,
  ): Promise<Node[]> {
    // A slower, earlier refresh must not replace what a later one has shown.
    if (startedAt !== this.refreshCount) return roots;
    this.failures.clear();
    this.view.message = message;
    await vscode.commands.executeCommand('setContext', 'azureDevOpsWorkbench.state', state);
    return roots;
  }

  private async getAllActive(repository: Repository): Promise<Node[]> {
    const startedAt = this.refreshCount;
    try {
      const pullRequests = await this.core.allActive(repository);
      if (startedAt === this.refreshCount) this.tellFailure(repository, undefined);
      return pullRequests.map((pullRequest) => ({ is: 'pullRequest', repository, pullRequest }));
    } catch (error) {
      // An answer to an earlier refresh may arrive late, for example for the account that was just replaced.
      if (startedAt === this.refreshCount) this.tellFailure(repository, (error as Error).message);
      return error instanceof Failure && error.kind === 'signInRefused'
        ? [{ is: 'signInWithAnotherAccount' }]
        : [];
    }
  }

  private tellFailure(repository: Repository, failure: string | undefined): void {
    if (failure === undefined) this.failures.delete(idOf(repository));
    else this.failures.set(idOf(repository), failure);
    // An organization refuses all its repositories in the same words.
    this.view.message = [...new Set(this.failures.values())].join(' ');
  }
}

function idOf({ organization, project, name }: Repository): string {
  return `${organization}/${project}/${name}`;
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
