# How VS Code really behaves

The typings say what VS Code's API accepts. When a change depends on what it does (the order of events, when a value is
filled in, which error comes back), read the code of the installed version:

```sh
ls -td /vscode/vscode-server/bin/linux-*/*/ | head -1   # in the devcontainer, the newest installed version
```

- `extensions/git/dist/main.js`: the Git extension that `src/vscode/git.ts` listens to
- `extensions/microsoft-authentication/dist/extension.js`: the provider behind the sign-in

The bundles are minified, so search them for a string literal, such as an event's or a setting's name.
