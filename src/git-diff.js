const { execFileSync } = require('node:child_process')

function readDiffs(cwd, gitArgs) {
  const run = args => execFileSync('git', [
    '-C', cwd, '-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff',
    '--src-prefix=a/', '--dst-prefix=b/', ...args,
  ], { maxBuffer: 1 << 30, encoding: 'utf8' })
  const sep = gitArgs.indexOf('--')
  const fullArgs = sep < 0 ? [...gitArgs, '-U1000000'] : [...gitArgs.slice(0, sep), '-U1000000', ...gitArgs.slice(sep)]
  return { normal: run(gitArgs), full: run(fullArgs) }
}

module.exports = { readDiffs }
