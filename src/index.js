const { execFileSync } = require('node:child_process')
const { readDiffs } = require('./git-diff')
const { readCommits, readCommitPatches } = require('./commits')
const { addLinks } = require('./links')
const { buildPayload } = require('./payload')
const { readMarks, whitespaceMarks } = require('./marks')
const { renderPage } = require('./render')
const { MIN_SIZE } = require('./edges')
const { untrackedPatches } = require('./untracked')
const { withWorktreeMoves } = require('./worktree-moves')

const MAX_VIEWS = 100
const DEFAULTS = {
  style: 'unified', collapse: [], collapseTests: true, summary: 'open', diffStyle: 'word',
  csp: false, untracked: false, maxBytes: Infinity, maxFullBytes: Infinity, links: true, commitCopies: false,
  minMoveLines: MIN_SIZE.lines, minMoveChars: MIN_SIZE.chars,
}

function unpaired(cwd, listed, paired) {
  if (!paired.length) return listed
  const prefix = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-prefix'], { encoding: 'utf8' }).replace(/\n$/, '')
  return listed.filter(p => !paired.includes(prefix + p))
}

function buildPage(opts, assets) {
  const defined = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined))
  const o = { ...DEFAULTS, ...defined }
  const common = { title: o.title, style: o.style, collapse: o.collapse, collapseTests: o.collapseTests }
  const min = { lines: o.minMoveLines, chars: o.minMoveChars }
  const caps = {}
  if (Number.isFinite(o.maxBytes)) caps.maxBytes = o.maxBytes
  if (Number.isFinite(o.maxFullBytes)) caps.maxFullBytes = o.maxFullBytes
  let payload
  let title = o.title
  const warnings = []
  if (o.patch !== undefined) {
    payload = { ...buildPayload({ normal: o.patch, full: '', ...common }), commits: [], uncommitted: false }
  } else {
    const cwd = o.cwd || process.cwd()
    payload = withWorktreeMoves(cwd, o.gitArgs, paired => {
      const { range, flags, pathspec, ...rc } = readCommits(cwd, o.gitArgs)
      const { warnings: w, ...diffs } = readDiffs(cwd, o.gitArgs, caps)
      warnings.push(...w)
      const marks = readMarks(cwd, o.gitArgs, diffs.normal, { min })
      const marksW = diffs.normalW === undefined ? marks : whitespaceMarks(cwd, o.gitArgs, diffs.normalW, marks, min)
      if (o.untracked) {
        const { text, omitted } = untrackedPatches(cwd, Array.isArray(o.untracked) ? unpaired(cwd, o.untracked, paired) : undefined)
        diffs.normal += text
        if (diffs.normalW !== undefined) diffs.normalW += text
        if (omitted > 0) {
          warnings.push({ msg: 'untracked-capped', fields: { omitted } })
          title += ` (+${omitted} untracked not shown)`
        }
      }
      const commits = o.links ? addLinks(cwd, rc.commits, warnings) : rc.commits
      if (commits.length > MAX_VIEWS) warnings.push({ msg: 'commit-views-skipped', fields: { reason: 'too-many-commits' } })
      else if (commits.length > 1) {
        const { views, warnings: vw } = readCommitPatches(cwd, { range, flags, pathspec }, caps)
        warnings.push(...vw)
        if (views) {
          for (const c of commits) {
            const v = views.get(c.sha)
            if (!v && !pathspec.length) warnings.push({ msg: 'commit-views-missing', fields: { sha: c.sha } })
            const args = [...flags, c.sha + '~1', c.sha, '--', ...pathspec]
            c.files = v ? buildPayload({ ...v, ...common, title: '', marks: readMarks(cwd, args, v.normal, { copies: o.commitCopies, min }) }).files : []
          }
        }
      }
      return { ...buildPayload({ ...diffs, ...common, title, marks, marksW }), ...rc, commits }
    })
  }
  if (o.uncommitted !== undefined) payload.uncommitted = o.uncommitted
  const html = renderPage({ ...payload, summary: o.summary, diffStyle: o.diffStyle }, assets, { csp: o.csp })
  return { html, files: payload.files.length, title, warnings }
}

module.exports = { buildPage }
