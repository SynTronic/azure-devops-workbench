import * as vscode from 'vscode';

const provider = 'microsoft';

/** The permissions VS Code asks the Microsoft account for; the identifier is that of Azure DevOps. */
const scopes = ['499b84ac-1321-427f-aa17-267ca6975798/.default', 'offline_access'];

/** VS Code keeps the session between its restarts, so nothing is stored here. */
export async function isSignedIn(): Promise<boolean> {
  try {
    return (await currentSession()) !== undefined;
  } catch {
    // The Sign in button will meet the same trouble and explain it.
    return false;
  }
}

export async function getAccessToken(): Promise<string> {
  const session = await currentSession();
  if (!session) throw new Error('You are signed out of Azure DevOps.');
  return session.accessToken;
}

/** Lets the person choose the account, so that a refused one can be replaced. Rejects when they give up. */
export async function signIn(): Promise<void> {
  await vscode.authentication.getSession(provider, scopes, {
    createIfNone: true,
    clearSessionPreference: true,
  });
}

export function onDidChangeSignIn(listener: () => void): vscode.Disposable {
  return vscode.authentication.onDidChangeSessions((event) => {
    if (event.provider.id === provider) listener();
  });
}

function currentSession(): Thenable<vscode.AuthenticationSession | undefined> {
  return vscode.authentication.getSession(provider, scopes, { silent: true });
}
