# Workbench for Azure DevOps

Review pull requests and browse work items without leaving VS Code.

> **Status: early development.** It signs in with a Microsoft account and lists the active pull requests of the open
> repositories: those of your local branches, those waiting for your review, your own, and all. It is not on the
> Marketplace yet.

## Planned for the first version

- **Pull requests**: a tree of pull requests, changed files as native diffs with comment threads on their lines,
  and a pull request page with votes, policies and Complete.
- **Work items**: your work items grouped by sprint, and a page for each with its description and comments.

It works with Azure DevOps Services (`dev.azure.com`). Azure DevOps Server is not supported.

## Development

Node.js 24.5 or newer is needed.

```sh
npm ci               # also sets the commit hook, which runs the check below
npm run check        # lint, types, and the core against the fake Azure DevOps in fake/
npm run test:window  # the extension in a real VS Code window, against the same fake
npm run format       # fixes what it can of the lint
npm run package      # makes azure-devops-workbench.vsix
code --install-extension azure-devops-workbench.vsix
```

The first `npm run test:window` downloads VS Code into `.vscode-test`. A run that fails in the window leaves a
screenshot in `test-results`. On Linux without a screen it needs `Xvfb` installed.
It uses the oldest VS Code the extension supports; with `FULL_RUN_VSCODE=stable` it uses the latest one, as a weekly
run on GitHub does.

`src/core` holds the behaviour and does not know VS Code exists; `src/vscode` connects it to VS Code. `full-run`
holds the runs in a real window and their stand-in account; nothing of it is in the published extension. Continuous
integration attaches an installable file to every run.

## Documents

- [`GLOSSARY.md`](GLOSSARY.md): the words this project uses
- [`docs/adr/`](docs/adr/): the decisions behind it

## License

[MIT](LICENSE). The pull request and work item pages will be ported from Microsoft's
[GitHub Pull Requests](https://github.com/microsoft/vscode-pull-request-github) extension; see
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

This is an independent project, not affiliated with or endorsed by Microsoft.
