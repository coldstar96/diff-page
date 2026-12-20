const path = require('node:path')

const TEST_DIRS = new Set(['test', 'tests', '__tests__', '__snapshots__', 'testdata', 'e2e'])
const TEST_NAME = /^(test_.*\.py|conftest\.py|.*_test\..+|.*\.test\..+|.*\.spec\..+|.*Tests?\.(swift|kt|java|cs))$/

function isTest(file) {
  const parts = file.split('/')
  const name = parts.pop()
  return parts.some(d => TEST_DIRS.has(d) || d.endsWith('Tests')) || TEST_NAME.test(name)
}

function matchesGlob(file, glob) {
  return path.posix.matchesGlob(file, glob.includes('/') ? glob : `**/${glob}`)
}

module.exports = { isTest, matchesGlob }
