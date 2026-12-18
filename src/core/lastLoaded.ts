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
  private readonly lists = new Map<string, { pullRequests: PullRequest[]; reload: number }>();
  private latestReload = 0;
  /** What reloads before this one load is not kept. */
  private keptSince = 0;

  /**
   * Gives the number of the reload, which its lists are to be loaded with. One the person asked for, such as after signing
   * in, keeps no list from before, not even one that is not loaded then.
   */
  beginReload({ onItsOwn }: { onItsOwn: boolean }): number {
    this.latestReload += 1;
    if (!onItsOwn) this.forget();
    return this.latestReload;
  }

  async load(
    reload: number,
    repository: Repository,
    list: PullRequestList,
    query: () => Promise<PullRequest[]>,
  ): Promise<Loaded> {
    const id = `${idOf(repository)}/${list}`;
    // Reloads may overlap, and a slow answer to an earlier one must not replace what a later one loaded.
    const isOutdated = () => reload < Math.max(this.keptSince, this.lists.get(id)?.reload ?? 0);
    try {
      const pullRequests = await query();
      if (!isOutdated()) this.lists.set(id, { pullRequests, reload });
      return { pullRequests };
    } catch (error) {
      const failure = error as Failure;
      if (isOutdated()) return { failure };
      const earlier = this.lists.get(id);
      if (failure.remedy === 'retry' && earlier) {
        const warning = 'The Pull Requests below were loaded earlier and may be out of date.';
        return {
          pullRequests: earlier.pullRequests,
          failure: new Failure(`${warning} ${failure.message}`, failure.remedy),
        };
      }
      this.lists.delete(id);
      return { failure };
    }
  }

  /** To be called when what the lists held must not be shown again. */
  forget(): void {
    this.lists.clear();
    this.keptSince = this.latestReload;
  }
}
