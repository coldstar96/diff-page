const { execFileSync } = require('node:child_process')

const NO_CAP = 1 << 30
const overflow = e => e && e.code === 'ENOBUFS'

function readDiffs(cwd, gitArgs, { maxBytes = NO_CAP, maxFullBytes = NO_CAP } = {}) {
  const run = (args, maxBuffer) => execFileSync('git', [
    '-C', cwd, '-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff',
    '--src-prefix=a/', '--dst-prefix=b/', ...args,
  ], { maxBuffer, encoding: 'utf8' })
  const sep = gitArgs.indexOf('--')
  const withFlags = (...flags) => sep < 0 ? [...gitArgs, ...flags] : [...gitArgs.slice(0, sep), ...flags, ...gitArgs.slice(sep)]
  const warnings = []
  const reason = e => overflow(e) ? 'too-large' : String(e)
  let normal
  try {
    normal = run(gitArgs, maxBytes)
  } catch (e) {
    if (overflow(e)) throw new Error(`Diff too large to render (${Math.round(maxBytes / 1048576)} MB)`)
    throw e
  }
  let normalW
  try {
    normalW = run(withFlags('-w'), maxBytes)
  } catch (e) {
    warnings.push({ msg: 'whitespace-skipped', fields: { reason: reason(e) } })
  }
  let full = ''
  let fullOk = true
  try {
    full = run(withFlags('-U1000000'), maxFullBytes)
  } catch (e) {
    fullOk = false
    warnings.push({ msg: 'full-skipped', fields: overflow(e) ? { reason: 'too-large', bytes: maxFullBytes } : { reason: String(e) } })
  }
  if (normalW === undefined || normalW === normal) return { normal, full, warnings }
  let fullW = ''
  if (fullOk) {
    try {
      fullW = run(withFlags('-w', '-U1000000'), maxFullBytes)
    } catch (e) {
      warnings.push({ msg: 'whitespace-skipped', fields: { reason: reason(e) } })
      return { normal, full, warnings }
    }
  }
  return { normal, full, normalW, fullW, warnings }
}

module.exports = { readDiffs }
