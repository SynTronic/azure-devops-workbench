import * as vscode from 'vscode';
import { type Core, Failure, type PullRequest, type Repository, recognizeRepository } from '../core/index';
import { isSignedIn } from './authentication';

type Node =
  | { is: 'allActive'; repository: Repository }
  | { is: 'pullRequest'; pullRequest: PullRequest }
  | { is: 'signIn'; label: string };

/** What the view holds; the welcome texts in package.json are chosen by it. */
type State = 'signedOut' | 'noRepository' | 'lists';

export class PullRequestsView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<undefined>();
  private readonly view: vscode.TreeView<Node>;
  private refreshCount = 0;

  readonly onDidChangeTreeData = this.changed.event;

  constructor(
    private readonly core: Core,
    private readonly getRemoteAddresses: () => Promise<string[]>,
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
    return node.is === 'allActive' ? this.getAllActive(node.repository) : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.is) {
      case 'allActive': {
        const item = new vscode.TreeItem('All Active', vscode.TreeItemCollapsibleState.Expanded);
        item.id = node.is;
        return item;
      }
      case 'pullRequest':
        return pullRequestItem(node.pullRequest);
      case 'signIn': {
        const item = new vscode.TreeItem(node.label);
        item.iconPath = new vscode.ThemeIcon('account');
        item.command = { command: 'azureDevOpsWorkbench.signIn', title: 'Sign in' };
        return item;
      }
    }
  }

  private async getRoots(): Promise<Node[]> {
    const startedAt = this.refreshCount;
    try {
      if (!(await isSignedIn())) return this.show('signedOut', [], startedAt);
    } catch (error) {
      const message = `VS Code could not tell whether you are signed in. It answered: ${(error as Error).message}`;
      return this.show('lists', [{ is: 'signIn', label: 'Sign in' }], startedAt, message);
    }
    const repository = recognizeRepository(await this.getRemoteAddresses());
    if (!repository) return this.show('noRepository', [], startedAt);
    return this.show('lists', [{ is: 'allActive', repository }], startedAt);
  }

  private async show(state: State, roots: Node[], startedAt: number, message?: string): Promise<Node[]> {
    // A slower, earlier refresh must not replace what a later one has shown.
    if (startedAt !== this.refreshCount) return roots;
    this.view.message = message;
    await vscode.commands.executeCommand('setContext', 'azureDevOpsWorkbench.state', state);
    return roots;
  }

  private async getAllActive(repository: Repository): Promise<Node[]> {
    const startedAt = this.refreshCount;
    try {
      const pullRequests = await this.core.allActive(repository);
      if (startedAt === this.refreshCount) this.view.message = undefined;
      return pullRequests.map((pullRequest) => ({ is: 'pullRequest', pullRequest }));
    } catch (error) {
      // An answer to an earlier refresh may arrive late, for example for the account that was just replaced.
      if (startedAt === this.refreshCount) this.view.message = (error as Error).message;
      return error instanceof Failure && error.kind === 'signInRefused'
        ? [{ is: 'signIn', label: 'Sign in with another account' }]
        : [];
    }
  }
}

function pullRequestItem({ id, title, createdBy, isDraft }: PullRequest): vscode.TreeItem {
  const item = new vscode.TreeItem(title);
  const origin = `!${id} by ${createdBy}`;
  item.id = `pullRequest/${id}`;
  item.description = isDraft ? `Draft · ${origin}` : origin;
  item.iconPath = new vscode.ThemeIcon(isDraft ? 'git-pull-request-draft' : 'git-pull-request');
  item.tooltip = `${title}\n${item.description}`;
  return item;
}
