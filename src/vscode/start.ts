import * as vscode from 'vscode';
import { createCore } from '../core/index';
import { getAccessToken, onDidChangeSignIn, signIn } from './authentication';
import { RemoteAddresses } from './git';
import { PullRequestsView } from './pullRequestsView';

/** Starts the extension against the Azure DevOps that answers at the address. */
export function start(context: vscode.ExtensionContext, address: string): void {
  const core = createCore({ address, getAccessToken });
  const remoteAddresses = new RemoteAddresses();
  const gitIsReady = remoteAddresses.start();
  const view = new PullRequestsView(core, async () => {
    await gitIsReady;
    return remoteAddresses.current;
  });

  // VS Code also reports when the person pauses and resumes work within the window; only a return to it matters.
  let wasFocused = vscode.window.state.focused;

  context.subscriptions.push(
    remoteAddresses,
    view,
    remoteAddresses.onDidChange(() => view.refresh()),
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
