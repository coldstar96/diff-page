# diff-page

A local `diff2html` command. It writes one self-contained HTML page for a git diff, with commit
messages and code/test line counts on top, collapsible files (tests start collapsed), GitHub-style
context expansion and a Unified/Split switch inside the page.

```
diff2html [options] [--] <git diff args>
```

Run `diff2html --help` for every flag. Without git args it shows `-M -C HEAD`. Git flags and
pathspecs go after `--`, for example `diff2html master -- src/`.

Use `npx diff2html-cli` for the original tool's other flags.

## Sync into maestro

Every commit on `master` is mirrored into maestro's `vendor/diff-page/` by `hooks/post-commit` (enable once with `git config core.hooksPath hooks`). The hook starts `scripts/sync-diff-page.mjs` from the maestro checkout in the background; it copies this repo's master, runs maestro's typecheck and tests, and lands the result on maestro master only when they pass. Progress and failures go to `diff-page-sync.log` in maestro's git directory, and failures also raise a macOS notification. Never edit `vendor/diff-page/` in maestro: the next sync overwrites it.
