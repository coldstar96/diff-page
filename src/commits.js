const { execFileSync } = require('node:child_process')

function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 1 << 30,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

const NONE = { commits: [], uncommitted: false }

function dirty(cwd, cached) {
  try {
    git(cwd, ['diff', '--quiet', '--no-ext-diff', ...(cached ? ['--cached'] : []), 'HEAD'])
    return false
  } catch (e) {
    return e.status === 1
  }
}

function readCommits(cwd, gitArgs) {
  const sep = gitArgs.indexOf('--')
  const revArgs = sep < 0 ? gitArgs : gitArgs.slice(0, sep)
  try {
    const shas = git(cwd, ['rev-parse', '--revs-only', ...revArgs]).split('\n').filter((s) => /^\^?[0-9a-f]{40,64}$/.test(s))
    const P = shas.filter((s) => s[0] !== '^')
    const N = shas.filter((s) => s[0] === '^')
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
    return { commits, uncommitted: single && commits.length > 0 && dirty(cwd, cached) }
  } catch {
    return NONE
  }
}

module.exports = { readCommits }
