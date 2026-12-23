const { parse } = require('diff2html')
const { readMoved } = require('./moves')
const { findCopies } = require('./copies')
const { key } = require('./payload')

function readMarks(cwd, gitArgs, normal, { copies = true, min } = {}) {
  const moved = readMoved(cwd, gitArgs, min)
  const files = parse(normal).map(f => ({ key: key(f), path: f.newName, lines: f.blocks.flatMap(b => b.lines) }))
  const copied = copies ? findCopies(cwd, gitArgs, files, moved, min) : {}
  const marks = {}
  for (const part of [moved, copied]) for (const [k, runs] of Object.entries(part)) (marks[k] ||= []).push(...runs)
  return marks
}

function whitespaceMarks(cwd, gitArgs, normalW, marks, min) {
  const marksW = readMoved(cwd, ['-w', ...gitArgs], min)
  const inserts = new Map(parse(normalW).map(f => [key(f), new Set(f.blocks.flatMap(b => b.lines).filter(l => l.type === 'insert').map(l => l.newNumber))]))
  for (const [k, runs] of Object.entries(marks)) {
    const kept = runs.filter(r => {
      if (r.kind !== 'copied') return false
      const set = inserts.get(k)
      if (!set) return false
      for (let n = r.start; n <= r.end; n++) if (!set.has(n)) return false
      return true
    })
    if (kept.length) (marksW[k] ||= []).push(...kept)
  }
  return marksW
}

module.exports = { readMarks, whitespaceMarks }
