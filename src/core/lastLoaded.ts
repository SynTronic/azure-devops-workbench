import { Failure } from './failure';
import type { PullRequest, PullRequestList } from './pullRequestLists';
import { idOf, type Repository } from './repositories';

interface Loaded {
  /** Missing when there is nothing to show but the failure. */
  pullRequests?: PullRequest[];
  failure?: Failure;
}

/**
 * Remembers what each list held when it was last loaded. A reload on its own, such as the one on return to the window,
 * must not take a list away because the connection is not back yet.
 */
export class LastLoaded {
  private readonly lists = new Map<string, PullRequest[]>();

  async load(
    repository: Repository,
    list: PullRequestList,
    query: () => Promise<PullRequest[]>,
    { onItsOwn }: { onItsOwn: boolean },
  ): Promise<Loaded> {
    const id = `${idOf(repository)}/${list}`;
    try {
      const pullRequests = await query();
      this.lists.set(id, pullRequests);
      return { pullRequests };
    } catch (error) {
      const failure = error as Failure;
      const pullRequests = this.lists.get(id);
      if (onItsOwn && failure.remedy === 'retry' && pullRequests) {
        const warning = 'The Pull Requests below were loaded earlier and may be out of date.';
        return { pullRequests, failure: new Failure(`${warning} ${failure.message}`, failure.remedy) };
      }
      this.lists.delete(id);
      return { failure };
    }
  }

  /** To be called when what the lists held must not be shown again. */
  forget(): void {
    this.lists.clear();
  }
}
