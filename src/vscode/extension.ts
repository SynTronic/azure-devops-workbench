import type * as vscode from 'vscode';
import { start } from './start';

/** The published extension. The address is fixed here, so nothing outside can send an access token elsewhere. */
export function activate(context: vscode.ExtensionContext): void {
  start(context, 'https://dev.azure.com');
}
