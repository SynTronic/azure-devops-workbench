# Workbench for Azure DevOps

Review pull requests and browse work items without leaving VS Code.

> **Status: in design.** There is no code to install yet.

## Planned for the first version

- **Pull requests**: a tree of pull requests, changed files as native diffs with comment threads on their lines,
  and a pull request page with votes, policies and Complete.
- **Work items**: your work items grouped by sprint, and a page for each with its description and comments.

It works with Azure DevOps Services (`dev.azure.com`). Azure DevOps Server is not supported.

## Documents

- [`GLOSSARY.md`](GLOSSARY.md): the words this project uses
- [`docs/adr/`](docs/adr/): the decisions behind it

## License

[MIT](LICENSE). The pull request and work item pages will be ported from Microsoft's
[GitHub Pull Requests](https://github.com/microsoft/vscode-pull-request-github) extension; see
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

This is an independent project, not affiliated with or endorsed by Microsoft.
