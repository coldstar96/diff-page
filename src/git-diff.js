const { execFileSync } = require('node:child_process')

function readDiffs(cwd, gitArgs) {
  const run = args => execFileSync('git', [
    '-C', cwd, '-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff',
    '--src-prefix=a/', '--dst-prefix=b/', ...args,
  ], { maxBuffer: 1 << 30, encoding: 'utf8' })
  const sep = gitArgs.indexOf('--')
  const withFlags = (...flags) => sep < 0 ? [...gitArgs, ...flags] : [...gitArgs.slice(0, sep), ...flags, ...gitArgs.slice(sep)]
  const normal = run(gitArgs)
  const normalW = run(withFlags('-w'))
  const full = run(withFlags('-U1000000'))
  if (normalW === normal) return { normal, full }
  return { normal, full, normalW, fullW: run(withFlags('-w', '-U1000000')) }
}

module.exports = { readDiffs }
