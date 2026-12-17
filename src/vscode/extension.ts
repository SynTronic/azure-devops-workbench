import * as vscode from 'vscode';
import { createCore } from '../core/index';
import { getAccessToken, onDidChangeSignIn, signIn } from './authentication';
import { RemoteAddresses } from './git';
import { PullRequestsView } from './pullRequestsView';

export function activate(context: vscode.ExtensionContext): void {
  const core = createCore({ address: 'https://dev.azure.com', getAccessToken });
  const remoteAddresses = new RemoteAddresses();
  const gitIsReady = remoteAddresses.start();
  const view = new PullRequestsView(core, async () => {
    await gitIsReady;
    return remoteAddresses.current;
  });

  context.subscriptions.push(
    remoteAddresses,
    view,
    remoteAddresses.onDidChange(() => view.refresh()),
    onDidChangeSignIn(() => view.refresh()),
    vscode.commands.registerCommand('azureDevOpsWorkbench.signIn', async () => {
      try {
        await signIn();
      } catch (error) {
        vscode.window.showErrorMessage(
          `Signing in to Azure DevOps did not succeed. The Microsoft sign-in answered: ${(error as Error).message}`,
        );
      }
      view.refresh();
    }),
  );
}
