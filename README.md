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
