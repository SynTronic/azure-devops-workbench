import * as vscode from 'vscode';

/** Answers in place of the Microsoft sign-in with an account whose token the fake Azure DevOps accepts. */
export function activate(context: vscode.ExtensionContext): void {
  const accessToken = process.env.STAND_IN_ACCOUNT_TOKEN;
  if (!accessToken) throw new Error('STAND_IN_ACCOUNT_TOKEN is not set.');

  const changed = new vscode.EventEmitter<vscode.AuthenticationProviderAuthenticationSessionsChangeEvent>();
  let sessions: vscode.AuthenticationSession[] = [];

  context.subscriptions.push(
    changed,
    vscode.authentication.registerAuthenticationProvider('microsoft', 'Stand-in account', {
      onDidChangeSessions: changed.event,
      getSessions: async () => sessions,
      createSession: async (scopes) => {
        const session = {
          id: 'stand-in',
          accessToken,
          account: { id: 'mira', label: 'mira@contoso.example' },
          scopes,
        };
        sessions = [session];
        changed.fire({ added: [session], removed: [], changed: [] });
        return session;
      },
      removeSession: async () => {
        const removed = sessions;
        sessions = [];
        changed.fire({ added: [], removed, changed: [] });
      },
    }),
  );
}
