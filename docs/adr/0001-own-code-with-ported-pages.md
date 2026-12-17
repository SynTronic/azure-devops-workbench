# Our own code, with the pages ported from the GitHub extension

The extension should look like Microsoft's GitHub Pull Requests extension, which is MIT-licensed. We write the
extension ourselves and port only that extension's pull request and issue pages, rewriting them in Azure DevOps' terms
as they are ported. Most of the resemblance lives in those pages, while the rest of that code is built around GitHub's
model.

## Considered Options

- **Fork the GitHub extension.** About 72,000 lines, much of it for features we leave out, and a conflict with every
  merge from upstream.
- **Port the pages unchanged behind an Azure-to-GitHub adapter.** The quickest start, but every later field would pass
  through two vocabularies for good.
- **Build on an existing Azure DevOps fork of it**, such as AzDO Pull Requests or its Multi-Project fork. They cover
  pull requests well and have no work items panel. We chose to own the whole extension; they remain a useful reference
  for how Azure DevOps behaves.

## Consequences

Improvements made upstream to the ported pages are brought over by hand.
