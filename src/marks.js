const { parse } = require('diff2html')
const { readMoved } = require('./moves')
const { findCopies } = require('./copies')
const { key } = require('./payload')

function readMarks(cwd, gitArgs, normal, { copies = true } = {}) {
  const moved = readMoved(cwd, gitArgs)
  const files = parse(normal).map(f => ({ key: key(f), path: f.newName, lines: f.blocks.flatMap(b => b.lines) }))
  const copied = copies ? findCopies(cwd, gitArgs, files, moved) : {}
  const marks = {}
  for (const part of [moved, copied]) for (const [k, runs] of Object.entries(part)) (marks[k] ||= []).push(...runs)
  return marks
}

module.exports = { readMarks }
