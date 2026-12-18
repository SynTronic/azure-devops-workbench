/** What the person can do about a failure from here. */
export type Remedy = 'signIn' | 'retry';

/** Why a query or an action did not succeed. Its message is written for the person using the extension. */
export class Failure extends Error {
  constructor(
    message: string,
    readonly remedy?: Remedy,
  ) {
    super(message);
  }
}

/** Why the local branches are not known. */
export function describeGitFailure(error: Error): Failure {
  return new Failure(`Git did not list your local branches. It answered: ${error.message}`, 'retry');
}
