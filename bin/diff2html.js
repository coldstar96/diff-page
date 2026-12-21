#!/usr/bin/env node
const { parseArgs } = require('node:util')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { readDiffs } = require('../src/git-diff')
const { readCommits } = require('../src/commits')
const { addLinks } = require('../src/links')
const { buildPayload } = require('../src/payload')
const { renderPage } = require('../src/render')

const HELP = `diff2html: write one self-contained HTML page for a git diff.

Usage: diff2html [options] [--] <git diff args>

The page shows the commit messages (when the diff is between commits), line
counts split into code and tests, a file list, collapsible files (test files
start collapsed), GitHub-style context expansion (up 20, down 20, expand all)
and a Unified/Split switch. It makes no network requests.

Everything after the options is passed to \`git diff\`. With none, it shows
\`-M -C HEAD\` (uncommitted changes). Put git flags and pathspecs after \`--\`:
  diff2html master                    changes since master, in the browser
  diff2html -F out.html -- main...HEAD   write out.html and print its path
  diff2html master -- src/            only under src/
  git diff main | diff2html -i stdin -F out.html   a patch (no expand buttons)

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
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
}
const CHOICES = {
  style: ['line', 'side'], output: ['preview', 'stdout'], input: ['command', 'file', 'stdin'],
  summary: ['open', 'closed', 'hidden'], diffStyle: ['word', 'char'], format: ['html'],
}

function fail(message) {
  process.stderr.write(`diff2html: ${message}\nFor the original tool, run: npx diff2html-cli\n`)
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
  const common = { title: v.title || branch(cwd) || 'Diff', style: v.style === 'side' ? 'split' : 'unified', collapse: v.collapse, collapseTests: v['collapse-tests'] }
  let payload
  try {
    if (v.input === 'command') {
      const args = gitArgs.length ? gitArgs : ['-M', '-C', 'HEAD']
      const rc = readCommits(cwd, args)
      payload = { ...buildPayload({ ...readDiffs(cwd, args), ...common }), ...rc, commits: addLinks(cwd, rc.commits) }
    } else {
      const normal = v.input === 'stdin' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(gitArgs[0] || fail('-i file needs a patch file argument'), 'utf8')
      payload = { ...buildPayload({ normal, full: '', ...common }), commits: [], uncommitted: false }
    }
  } catch (e) {
    if (e.stderr && typeof e.status === 'number') process.exit(1)
    throw e
  }
  const html = renderPage({ ...payload, summary: v.summary, diffStyle: v.diffStyle })
  if (v.file) {
    const target = path.resolve(v.file)
    fs.writeFileSync(target, html)
    console.log(target)
  } else if (v.output === 'stdout') {
    process.stdout.write(html)
  } else {
    const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'diff2html-')), 'diff.html')
    fs.writeFileSync(target, html)
    execFileSync('open', [target])
  }
}

try {
  main()
} catch (e) {
  process.stderr.write(`diff2html: ${e.message}\n`)
  process.exit(1)
}
