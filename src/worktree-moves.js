const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const MAX_FILES = 1000
const MAX_SIZE = 1024 * 1024

const git = (cwd, args, opts) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'ignore'], ...opts })
const line = (cwd, args) => git(cwd, args).replace(/\n$/, '')

function nameStatus(cwd, gitArgs, filter, env) {
  const sep = gitArgs.indexOf('--')
  const at = sep < 0 ? gitArgs.length : sep
  const args = [...gitArgs.slice(0, at), '--name-status', '-z', `--diff-filter=${filter}`, ...gitArgs.slice(at)]
  return git(cwd, ['diff', '--no-ext-diff', ...args], { env }).split('\0')
}

function deletedPaths(cwd, gitArgs) {
  const out = nameStatus(cwd, gitArgs, 'D')
  return new Set(out.filter((_, i) => i % 2 && out[i - 1] === 'D'))
}

function splitIndex(cwd) {
  try {
    if (line(cwd, ['config', '--type=bool', 'core.splitIndex']) === 'true') return true
  } catch {}
  return line(cwd, ['rev-parse', '--shared-index-path']) !== ''
}

function small(file) {
  const st = fs.lstatSync(file)
  return (st.isFile() || st.isSymbolicLink()) && st.size <= MAX_SIZE
}

function unfiltered(top, paths) {
  const out = git(top, ['check-attr', '-z', '--stdin', 'filter'], { input: paths.join('\0') }).split('\0')
  // Diffing runs a clean filter, and filters such as git-lfs write into .git.
  return paths.filter((_, i) => ['unspecified', 'unset'].includes(out[i * 3 + 2]))
}

function untracked(top) {
  const listed = git(top, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0')
  const files = listed.filter(p => p && !p.endsWith('/') && small(path.join(top, p)))
  return files.length ? unfiltered(top, files) : files
}

function indexWith(real, dir, top, paths) {
  const copy = path.join(dir, 'index')
  const { atimeMs, mtimeMs } = fs.statSync(real)
  fs.copyFileSync(real, copy)
  // A newer mtime would make git trust stale entries.
  fs.utimesSync(copy, atimeMs / 1000, Math.floor(mtimeMs) / 1000)
  const env = { ...process.env, GIT_INDEX_FILE: copy, GIT_LITERAL_PATHSPECS: '1' }
  git(top, ['add', '-N', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: paths.join('\0') })
  return copy
}

function pairMoves(cwd, gitArgs, tmpDir) {
  const deleted = deletedPaths(cwd, gitArgs)
  if (!deleted.size || splitIndex(cwd)) return null
  const top = line(cwd, ['rev-parse', '--show-toplevel'])
  const candidates = untracked(top)
  if (!candidates.length || candidates.length > MAX_FILES) return null
  const real = path.resolve(cwd, line(cwd, ['rev-parse', '--git-path', 'index']))
  const dir = tmpDir()
  const trial = indexWith(real, dir, top, candidates)
  const out = nameStatus(cwd, gitArgs, 'R', { ...process.env, GIT_INDEX_FILE: trial })
  const added = new Set(candidates)
  const paired = out.filter((p, i) => i % 3 === 2 && out[i - 2][0] === 'R' && deleted.has(out[i - 1]) && added.has(p))
  return paired.length ? { paired, index: indexWith(real, dir, top, paired) } : null
}

function withWorktreeMoves(cwd, gitArgs, fn) {
  const saved = process.env.GIT_INDEX_FILE
  let dir
  try {
    let found = null
    try {
      found = pairMoves(cwd, gitArgs, () => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'git-diff-page-index-'))))
    } catch {}
    if (found) process.env.GIT_INDEX_FILE = found.index
    return fn(found ? found.paired : [])
  } finally {
    if (saved === undefined) delete process.env.GIT_INDEX_FILE
    else process.env.GIT_INDEX_FILE = saved
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
}

module.exports = { withWorktreeMoves }
