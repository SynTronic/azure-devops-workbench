import type * as vscode from 'vscode';
import { start } from '../src/vscode/start';

/** Stands in for src/vscode/extension.ts in the full runs: the same extension, connected to the fake Azure DevOps. */
export function activate(context: vscode.ExtensionContext): void {
  const { FAKE_AZURE_DEVOPS_ADDRESS: address, FAKE_AZURE_DEVOPS_IDENTITY_ADDRESS: identityAddress } =
    process.env;
  if (!address || !identityAddress) throw new Error('The addresses of the fake Azure DevOps are not set.');
  start(context, { address, identityAddress });
}
