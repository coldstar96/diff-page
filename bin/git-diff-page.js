#!/usr/bin/env node
const { parseArgs } = require('node:util')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildPage } = require('../src/index')
const { readAssets } = require('../src/assets')

const HELP = `git-diff-page: write one self-contained HTML page for a git diff.

Usage: git-diff-page [options] [--] <git diff args>

The page shows the commit messages (when the diff is between commits), line
counts split into code and tests, a file list, collapsible files (test files
start collapsed), GitHub-style context expansion (up 20, down 20, expand all)
and a Unified/Split switch. It makes no network requests.

Also runs as \`git diff-page ...\` (git runs any git-* command found on PATH).

Everything after the options is passed to \`git diff\`. With none, it shows
\`-M -C HEAD\` (uncommitted changes). Put git flags and pathspecs after \`--\`:
  git-diff-page master                    changes since master, in the browser
  git-diff-page -F out.html -- main...HEAD   write out.html and print its path
  git-diff-page master -- src/            only under src/
  git diff main | git-diff-page -i stdin -F out.html   a patch (no expand buttons)

Options:
  -s, --style line|side          starting view: unified or split (default line)
  -F, --file <path>              write the page here and print its absolute path
  -o, --output preview|stdout    without -F: open in the browser, or print the HTML (default preview)
  -i, --input command|file|stdin command runs git diff; file reads the first argument as a patch; stdin reads a patch
  -t, --title <text>             page title and heading (default: current branch, else "Diff")
      --su, --summary open|closed|hidden   file list (default open)
  -d, --diffStyle word|char      inline highlight granularity (default word)
  -f, --format html              accepted for compatibility; only html exists
  -C <dir>                       run git in this directory (default: current)
      --collapse <glob>          start matching files collapsed; repeatable. A glob
                                 without / matches the file name anywhere
      --collapse-tests           start test files collapsed (default)
      --no-collapse-tests        show test files open
      --pr                       link commits and their pull requests (default)
      --no-pr                    no commit or PR links, and no gh lookup
      --min-move-lines <n>       smallest moved/copied block to mark, in non-blank
                                 lines (default 3)
      --min-move-chars <n>       smallest moved/copied block to mark, in
                                 non-whitespace characters (default 120)
  -h, --help                     this text
  -v, --version                  print the version

Other flags of the old diff2html-cli are rejected; run it with \`npx diff2html-cli\`.
`

const options = {
  style: { type: 'string', short: 's', default: 'line' },
  file: { type: 'string', short: 'F' },
  output: { type: 'string', short: 'o', default: 'preview' },
  input: { type: 'string', short: 'i', default: 'command' },
  title: { type: 'string', short: 't' },
  su: { type: 'string' },
  summary: { type: 'string' },
  diffStyle: { type: 'string', short: 'd', default: 'word' },
  format: { type: 'string', short: 'f', default: 'html' },
  C: { type: 'string', short: 'C' },
  collapse: { type: 'string', multiple: true, default: [] },
  'collapse-tests': { type: 'boolean', default: true },
  pr: { type: 'boolean', default: true },
  'min-move-lines': { type: 'string' },
  'min-move-chars': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
}
const CHOICES = {
  style: ['line', 'side'], output: ['preview', 'stdout'], input: ['command', 'file', 'stdin'],
  summary: ['open', 'closed', 'hidden'], diffStyle: ['word', 'char'], format: ['html'],
}

function fail(message) {
  process.stderr.write(`git-diff-page: ${message}\nFor the original tool, run: npx diff2html-cli\n`)
  process.exit(1)
}

function parse() {
  let parsed
  try {
    parsed = parseArgs({ options, allowPositionals: true, allowNegative: true, tokens: true })
  } catch (e) {
    fail(e.message)
  }
  const gitArgs = []
  for (const t of parsed.tokens) {
    if (t.kind === 'positional') gitArgs.push(t.value)
    else if (t.kind === 'option-terminator' && gitArgs.length) gitArgs.push('--')
  }
  const v = { ...parsed.values, summary: parsed.values.summary ?? parsed.values.su ?? 'open' }
  for (const [k, list] of Object.entries(CHOICES)) {
    if (!list.includes(v[k])) fail(`invalid value for ${k}: ${v[k]} (use ${list.join('|')})`)
  }
  for (const k of ['min-move-lines', 'min-move-chars']) {
    if (v[k] !== undefined && !/^[1-9]\d*$/.test(v[k])) fail(`invalid value for ${k}: ${v[k]} (use a whole number from 1)`)
  }
  return { v, gitArgs }
}

function branch(cwd) {
  try {
    return execFileSync('git', ['-C', cwd, 'branch', '--show-current'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function main() {
  const { v, gitArgs } = parse()
  if (v.help) return process.stdout.write(HELP)
  if (v.version) return console.log(require('../package.json').version)
  const cwd = path.resolve(v.C || '.')
  const opts = { title: v.title || branch(cwd) || 'Diff', style: v.style === 'side' ? 'split' : 'unified', collapse: v.collapse, collapseTests: v['collapse-tests'], summary: v.summary, diffStyle: v.diffStyle, links: v.pr }
  if (v['min-move-lines']) opts.minMoveLines = +v['min-move-lines']
  if (v['min-move-chars']) opts.minMoveChars = +v['min-move-chars']
  let html
  try {
    if (v.input === 'command') {
      html = buildPage({ ...opts, cwd, gitArgs: gitArgs.length ? gitArgs : ['-M', '-C', 'HEAD'] }, readAssets()).html
    } else {
      const patch = v.input === 'stdin' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(gitArgs[0] || fail('-i file needs a patch file argument'), 'utf8')
      html = buildPage({ ...opts, patch }, readAssets()).html
    }
  } catch (e) {
    if (e.stderr && typeof e.status === 'number') process.exit(1)
    throw e
  }
  if (v.file) {
    const target = path.resolve(v.file)
    fs.writeFileSync(target, html)
    console.log(target)
  } else if (v.output === 'stdout') {
    process.stdout.write(html)
  } else {
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'git-diff-page-')), 'diff.html')
    fs.writeFileSync(target, html)
    execFileSync('open', [target])
  }
}

try {
  main()
} catch (e) {
  process.stderr.write(`git-diff-page: ${e.message}\n`)
  process.exit(1)
}
