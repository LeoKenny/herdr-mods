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

## The source is vendored: `services/git/upstream`

`main.js` here is JeHwanYoo/herdr-git-mods at v0.4.0 (MIT, Je-hwan Yoo), built, with one local
change. The whole upstream project is in `services/git/upstream`, and `services/git/local-changes.patch`
holds the change: it drops a timed background fetch in `src/git/`. The patch applies to the vendored
`mods/git/main.js` and gives this repo's `main.js` byte for byte; `tests/git/vendor.test.cjs` checks it.

## Changing it

- Edit the source in `services/git/upstream/src`, then `bun install` once and `bun run build`
  there; the output is `services/git/upstream/mods/git/main.js`.
- Our copy is that build plus the local patch. To keep the local change, re-apply
  `services/git/local-changes.patch` to the new build, or drop the patch if upstream has a fix.
- Copy the result to `mods/git/main.js`, then run `bun test` in `services/git/upstream` and the root tests.
- If you edit `mods/git/main.js` directly, keep the module comments: they are the only map of the file.

## Checks

```sh
node --test tests/smoke
herdr-app check mods/git
```
