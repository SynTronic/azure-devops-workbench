import type * as vscode from 'vscode';
import { start } from '../src/vscode/start';

/** Stands in for src/vscode/extension.ts in the full runs: the same extension, connected to the fake Azure DevOps. */
export function activate(context: vscode.ExtensionContext): void {
  const address = process.env.FAKE_AZURE_DEVOPS_ADDRESS;
  if (!address) throw new Error('FAKE_AZURE_DEVOPS_ADDRESS is not set.');
  start(context, address);
}
