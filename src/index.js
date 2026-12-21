const { readDiffs } = require('./git-diff')
const { readCommits, readCommitPatches } = require('./commits')
const { addLinks } = require('./links')
const { buildPayload } = require('./payload')
const { readMarks, whitespaceMarks } = require('./marks')
const { readSources } = require('./sources')
const { renderPage } = require('./render')
const { untrackedPatches } = require('./untracked')

const MAX_VIEWS = 100
const SOURCE_TOTAL = 5 << 20
const DEFAULTS = {
  style: 'unified', collapse: [], collapseTests: true, summary: 'open', diffStyle: 'word',
  csp: false, untracked: false, maxBytes: Infinity, maxFullBytes: Infinity, links: true, commitCopies: false,
}

function buildPage(opts, assets) {
  const defined = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined))
  const o = { ...DEFAULTS, ...defined }
  const common = { title: o.title, style: o.style, collapse: o.collapse, collapseTests: o.collapseTests }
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
    const { range, flags, pathspec, ...rc } = readCommits(cwd, o.gitArgs)
    const { warnings: w, ...diffs } = readDiffs(cwd, o.gitArgs, caps)
    warnings.push(...w)
    const marks = readMarks(cwd, o.gitArgs, diffs.normal)
    const marksW = diffs.normalW === undefined ? marks : whitespaceMarks(cwd, o.gitArgs, diffs.normalW, marks)
    if (o.untracked) {
      const { text, omitted } = untrackedPatches(cwd, Array.isArray(o.untracked) ? o.untracked : undefined)
      diffs.normal += text
      if (diffs.normalW !== undefined) diffs.normalW += text
      if (omitted > 0) {
        warnings.push({ msg: 'untracked-capped', fields: { omitted } })
        title += ` (+${omitted} untracked not shown)`
      }
    }
    const commits = o.links ? addLinks(cwd, rc.commits) : rc.commits
    if (commits.length > MAX_VIEWS) warnings.push({ msg: 'commit-views-skipped', fields: { reason: 'too-many-commits' } })
    else if (commits.length > 1) {
      const { views, warnings: vw } = readCommitPatches(cwd, { range, flags, pathspec }, caps)
      warnings.push(...vw)
      if (views) {
        for (const c of commits) {
          const v = views.get(c.sha)
          if (!v && !pathspec.length) warnings.push({ msg: 'commit-views-missing', fields: { sha: c.sha } })
          const args = [...flags, c.sha + '~1', c.sha, '--', ...pathspec]
          c.files = v ? buildPayload({ ...v, ...common, title: '', marks: readMarks(cwd, args, v.normal, { copies: o.commitCopies }) }).files : []
        }
      }
    }
    const budget = { maxChars: 1_000_000, total: Math.min(SOURCE_TOTAL, o.maxFullBytes) }
    const sources = files => readSources(cwd, o.gitArgs, marks, files, budget)
    payload = { ...buildPayload({ ...diffs, ...common, title, marks, marksW, sources }), ...rc, commits }
  }
  if (o.uncommitted !== undefined) payload.uncommitted = o.uncommitted
  const html = renderPage({ ...payload, summary: o.summary, diffStyle: o.diffStyle }, assets, { csp: o.csp })
  return { html, files: payload.files.filter(f => !f.source).length, title, warnings }
}

module.exports = { buildPage }
