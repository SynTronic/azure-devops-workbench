import * as vscode from 'vscode';

const provider = 'microsoft';

/** The permissions VS Code asks the Microsoft account for; the identifier is that of Azure DevOps. */
const scopes = ['499b84ac-1321-427f-aa17-267ca6975798/.default', 'offline_access'];

/**
 * Gives nothing when the person is signed out, and also when VS Code cannot renew an expired session without a
 * connection: it keeps that reason to itself. Rejects when VS Code cannot tell. VS Code keeps the session between its
 * restarts, so nothing is stored here.
 */
export async function getAccessToken(): Promise<string | undefined> {
  const session = await vscode.authentication.getSession(provider, scopes, { silent: true });
  return session?.accessToken;
}

/**
 * Lets the person choose the account, so that a refused one can be replaced. Rejects when they give up. Signing in again
 * asks for a new session: VS Code would otherwise offer the one it has, with the access token that was just refused.
 */
export async function signIn({ again }: { again: boolean }): Promise<void> {
  await vscode.authentication.getSession(provider, scopes, {
    ...(again ? { forceNewSession: true } : { createIfNone: true }),
    clearSessionPreference: true,
  });
}

export function onDidChangeSignIn(listener: () => void): vscode.Disposable {
  return vscode.authentication.onDidChangeSessions((event) => {
    if (event.provider.id === provider) listener();
  });
}
