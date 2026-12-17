# Coding standards

What a reviewer checks by judgement. `npm run check` enforces the rest.

- **Invented data.** The repository is public, so every organization, project, person and e-mail address in code,
  tests, fixtures and screenshots is invented, such as `contoso`, `Fabrikam` and Mira Holt. A real person's name is a
  finding, a historical one included.
- **Behaviour lives in the core.** A rule about what is listed, allowed or said belongs in `src/core` and has a test
  through the core's interface against the fake. `src/vscode` turns what the core returns into VS Code's views, and
  clicks into core actions.
- **The fake follows the core.** `fake/` answers the requests the core makes today. An answer that no core request needs
  is a finding.
- **The fake follows the reference.** No test reaches a real Azure DevOps, so the shape of every answer in `fake/` comes
  from Microsoft's Azure DevOps REST API reference, with the page named beside it. Where the reference is silent, a
  comment says so and what the answer rests on. An answer with neither is a finding.
- **Reachable and named.** Every action works from the keyboard and has an accessible name.
- **Planned work is not a finding.** Look through `gh issue list --state open` first. Where an open issue covers a gap,
  leave the gap out.
