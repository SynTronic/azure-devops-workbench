import * as vscode from 'vscode';
import { type Addresses, createCore } from '../core/index';
import { getAccessToken, onDidChangeSignIn, signIn } from './authentication';
import { OpenRepositories } from './git';
import { PullRequestsView } from './pullRequestsView';

/** Starts the extension against the Azure DevOps that answers at the addresses. */
export function start(context: vscode.ExtensionContext, addresses: Addresses): void {
  const core = createCore({ ...addresses, getAccessToken });
  const openRepositories = new OpenRepositories();
  const view = new PullRequestsView(core, openRepositories);

  // VS Code also reports when the person pauses and resumes work within the window; only a return to it matters.
  let wasFocused = vscode.window.state.focused;

  context.subscriptions.push(
    openRepositories,
    view,
    openRepositories.onDidChange(() => view.refresh({ onItsOwn: true })),
    onDidChangeSignIn(() => view.refresh()),
    vscode.window.onDidChangeWindowState(({ focused }) => {
      if (focused && !wasFocused) view.refreshOnReturn();
      wasFocused = focused;
    }),
    vscode.commands.registerCommand('azureDevOpsWorkbench.refresh', () => view.refresh()),
    vscode.commands.registerCommand('azureDevOpsWorkbench.signIn', async (how?: { again: boolean }) => {
      try {
        await signIn({ again: how?.again ?? false });
      } catch (error) {
        vscode.window.showErrorMessage(
          `Signing in to Azure DevOps did not succeed. The Microsoft sign-in answered: ${(error as Error).message}`,
        );
      }
      view.refresh();
    }),
  );
}
