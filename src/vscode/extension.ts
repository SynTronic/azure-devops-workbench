import type * as vscode from 'vscode';
import { start } from './start';

/** The published extension. The addresses are fixed here, so nothing outside can send an access token elsewhere. */
export function activate(context: vscode.ExtensionContext): void {
  start(context, { address: 'https://dev.azure.com', identityAddress: 'https://vssps.dev.azure.com' });
}
