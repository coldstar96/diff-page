# diff-page

`git-diff-page` writes one self-contained HTML page for a git diff, with commit messages and
code/test line counts on top, collapsible files (tests start collapsed), GitHub-style context
expansion, moved/copied code marked with arrows, and a Unified/Split switch inside the page. The
page makes no network requests.

![Split view of a diff: commit list, code and test totals, file list, a moved block with a purple arrow and a copied block marked in teal](docs/split-light.png)

## What it looks like

The top image is Split view in light mode: commit list, code/tests line totals, file list, collapsed
test files, context-expansion buttons, and moved code (purple arrow) and copied code (teal marker).
The image below is Unified view in dark mode (it follows the system) after clicking one commit to
see only its diff (the "All changes" bar), with the move arrow in the left margin and syntax
highlighting.

![Unified dark view of a single commit, with a purple arrow in the left margin showing moved code](docs/unified-dark.png)

## Install

```
npm install -g git-diff-page
```

Or from a clone: `npm install && npm link`. Needs Node 22.20 or newer.

## Usage

```
git diff-page
git-diff-page [options] [--] <git diff args>
```

Git runs any `git-*` command on your PATH, so `git diff-page` works too. Without git args it shows
`-M -C HEAD` (uncommitted changes). Git flags and pathspecs go after `--`, for example
`git-diff-page master -- src/`. Run `git-diff-page --help` for every flag. A file moved with
plain `mv` shows as a rename when git finds it similar enough to a deleted file.

Blocks are marked as moved or copied from 3 non-blank lines and 120 non-whitespace characters up;
change that with `--min-move-lines <n>` and `--min-move-chars <n>`.

Use `npx diff2html-cli` for the original tool's other flags.

## Library

```js
const { buildPage } = require('diff-page')
const { readAssets } = require('diff-page/src/assets')

const { html } = buildPage(opts, readAssets())
```

`ASSETS` and `readAssets()` in `src/assets.js` list and load the CSS/JS the page inlines. See
`src/index.d.ts` for the `buildPage` options and result.

## Maintainer: sync into maestro

Every commit on `master` is mirrored into maestro's `vendor/diff-page/` by `hooks/post-commit` (enable once with `git config core.hooksPath hooks`). The hook starts `scripts/sync-diff-page.mjs` from the maestro checkout in the background; it copies this repo's master, runs maestro's typecheck and tests, and lands the result on maestro master only when they pass. Progress and failures go to `diff-page-sync.log` in maestro's git directory, and failures also raise a macOS notification. Never edit `vendor/diff-page/` in maestro: the next sync overwrites it. The hook only acts when a maestro checkout is found (`$DIFF_PAGE_MAESTRO`, default `../maestro` next to this repo), so it is inert for everyone else.

## License

MIT
