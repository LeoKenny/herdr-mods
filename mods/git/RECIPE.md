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
holds the change: the timed refresh no longer fetches from the remote (`scheduleRefresh`, from
`src/main.ts`). The patch applies to the vendored
`mods/git/main.js` and gives this repo's `main.js` byte for byte; `tests/git/vendor.test.cjs` checks it.

## Changing it

- `services/git/upstream` stays as upstream published it, and `mods/git/main.js` is never edited on
  its own: it is upstream's build plus the patch.
- **A newer upstream:** replace `services/git/upstream` with it, apply
  `services/git/local-changes.patch` to its `mods/git/main.js` (or drop the patch if upstream has a
  fix) and copy the result to `mods/git/main.js`.
- **Another local change:** make it in a copy of upstream's `mods/git/main.js` that has the patch,
  write the difference from upstream's file as the new `local-changes.patch`, and copy the result to
  `mods/git/main.js`. The module comments are the map of the file.

## Checks

```sh
node --test tests/smoke tests/git
herdr-app check mods/git
```
