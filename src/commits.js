const { execFileSync } = require('node:child_process')

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

const NONE = { commits: [], uncommitted: false }
const SHAPING = /^(-M|-C|-B|--find-renames|--find-copies)/
const VIEWS_CAP = 8 * 1024 * 1024

function dirty(cwd, cached) {
  try {
    git(cwd, ['diff', '--quiet', '--no-ext-diff', ...(cached ? ['--cached'] : []), 'HEAD'])
    return false
  } catch (e) {
    return e.status === 1
  }
}

function parseRevs(cwd, gitArgs) {
  const sep = gitArgs.indexOf('--')
  const revArgs = sep < 0 ? gitArgs : gitArgs.slice(0, sep)
  const shas = git(cwd, ['rev-parse', '--revs-only', ...revArgs]).split('\n').filter((s) => /^\^?[0-9a-f]{40,64}$/.test(s))
  return { revArgs, P: shas.filter((s) => s[0] !== '^'), N: shas.filter((s) => s[0] === '^') }
}

function newSide(cwd, gitArgs) {
  const { revArgs, P, N } = parseRevs(cwd, gitArgs)
  if (P.length === 2 && !N.length) return { rev: P[1] }
  if (P.length && N.length) return { rev: P[0] }
  return revArgs.includes('--cached') || revArgs.includes('--staged') ? { cached: true } : { worktree: true }
}

function readCommits(cwd, gitArgs) {
  const sep = gitArgs.indexOf('--')
  const pathspec = sep < 0 ? [] : gitArgs.slice(sep + 1)
  try {
    const { revArgs, P, N } = parseRevs(cwd, gitArgs)
    const flags = revArgs.filter((a) => SHAPING.test(a))
    let range
    let single = false
    if (N.length && P.length) range = [P[0], ...N]
    else if (P.length === 2) range = [P[1], '^' + P[0]]
    else if (P.length === 1 && !N.length) {
      range = ['HEAD', '^' + P[0]]
      single = true
    } else return NONE
    const out = git(cwd, ['-c', 'log.showSignature=false', 'log', '--reverse', '-z', '--no-color', '--format=%h%x1f%H%x1f%s%x1f%b', ...range, '--'])
    const commits = out.split('\0').filter(Boolean).map((rec) => {
      const [sha, oid, subject, body] = rec.replace(/^\n/, '').split('\x1f')
      return { sha, oid, subject, body: body.trim() }
    })
    const cached = revArgs.includes('--cached') || revArgs.includes('--staged')
    return { commits, range, flags, pathspec, uncommitted: single && commits.length > 0 && dirty(cwd, cached) }
  } catch {
    return NONE
  }
}

// Only a record header can start a line with 0x1e, so patch bytes never split a record.
function splitCommitPatches(text) {
  const out = new Map()
  for (const chunk of text.split(/(?:^|\n)\x1e/).slice(1)) {
    const nl = chunk.indexOf('\n')
    out.set(nl < 0 ? chunk : chunk.slice(0, nl), nl < 0 ? '' : chunk.slice(nl + 1))
  }
  return out
}

function readCommitPatches(cwd, { range, flags, pathspec }, { maxBytes = VIEWS_CAP, maxFullBytes = VIEWS_CAP } = {}) {
  const run = (extra) => git(cwd, [
    '-c', 'core.quotePath=false', '-c', 'log.showSignature=false', 'log', '-p', '--no-color', '--no-ext-diff', ...flags,
    '--diff-merges=first-parent', '--src-prefix=a/', '--dst-prefix=b/', '--format=%x1e%h', ...extra, ...range, '--', ...pathspec,
  ])
  const sum = (m) => [...m.values()].reduce((n, p) => n + p.length, 0)
  const skipped = (reason) => ({ views: null, warnings: [{ msg: 'commit-views-skipped', fields: { reason } }] })
  let normal
  try {
    normal = splitCommitPatches(run([]))
  } catch (e) {
    return skipped(e instanceof Error ? e.message : String(e))
  }
  if (sum(normal) > maxBytes) return skipped('too-large')
  const warnings = []
  let full = new Map()
  try {
    const parsed = splitCommitPatches(run(['-U1000000']))
    if (sum(parsed) > maxFullBytes) warnings.push({ msg: 'commit-views-full-skipped', fields: { reason: 'too-large' } })
    else full = parsed
  } catch (e) {
    warnings.push({ msg: 'commit-views-full-skipped', fields: { reason: e instanceof Error ? e.message : String(e) } })
  }
  const views = new Map([...normal].map(([sha, patch]) => [sha, { normal: patch, full: full.get(sha) || '' }]))
  return { views, warnings }
}

module.exports = { readCommits, readCommitPatches, newSide }
