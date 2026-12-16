# Git: how it is put together

## What is in the file

`main.js` is 12,000 lines: a build of a TypeScript project, with each module marked by a comment
like `// src/git/diff.ts`. The modules, by area:

- `src/git/*`: repository, comparison, diff, staging, files, history, line history, rebase,
  remotes, ref operations, workflows, workspaces, read sharing (`read-sharing.ts` batches the
  `git diff --numstat` reads).
- `src/runtime/*`: the pane and the repository the overlay is about (`repository-selection.ts`),
  and the mod's release (`mod-release.ts`).
- `src/ui/*`: the changes view, the explorer, the history graph, the command catalog and dialogs,
  the code view with syntax colours, the theme and widgets.

## Important: the source is not in this repo

Only the built file is here. **The TypeScript source is not in this repo.** To change the mod, the
project it was built from is needed; this repo can only replace the bundle. Until the source is
added (for example under `mods/git/src/`), treat `main.js` as the thing to edit, and expect the
next build to overwrite any change made to it directly.

## Changing it

- Edit the source and rebuild, then copy the output over `main.js`; run the smoke test.
- If you edit `main.js` directly, keep the module comments: they are the only map of the file.

## Checks

```sh
node --test tests/smoke
herdr-app check mods/git
```
