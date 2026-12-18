import { type PullRequestList, pullRequestLists, titleOf } from './pullRequestLists';
import type { Repository } from './repositories';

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

export interface FailedList {
  repository: Repository;
  list: PullRequestList;
  message: string;
}

/** Tells what went wrong with the lists of the open repositories, or nothing when all went well. */
export function describeFailures(
  open: readonly Repository[],
  failures: readonly FailedList[],
): string | undefined {
  const messages = new Map<string, string[]>();
  for (const repository of open) {
    const ofRepository = failures.filter((each) => each.repository === repository);
    for (const message of new Set(ofRepository.map((each) => each.message))) {
      const failed = pullRequestLists.filter((list) =>
        ofRepository.some((each) => each.list === list && each.message === message),
      );
      // When all of them failed, it is the repository that did.
      const lists = failed.length < pullRequestLists.length ? failed.map(titleOf).join(', ') : '';
      const name = open.length > 1 ? `${repository.project}/${repository.name}` : '';
      const place = name && lists ? `${name} (${lists})` : name || lists;
      messages.set(message, [...(messages.get(message) ?? []), place]);
    }
  }
  if (messages.size === 0) return undefined;
  return [...messages]
    .map(([message, places]) => (places.join('') ? `${places.join(', ')}: ${message}` : message))
    .join(' ');
}
