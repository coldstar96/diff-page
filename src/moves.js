const { execFileSync } = require('node:child_process')
const { parse } = require('diff2html')
const { trimEdges } = require('./edges')

const ESC = String.fromCharCode(27)
const ANSI = new RegExp(ESC + '\\[[0-9;]*m', 'g')
const COLORS = { oldMoved: 201, oldMovedAlternative: 202, newMoved: 203, newMovedAlternative: 204 }
const key = f => f.oldName + '\0' + f.newName
const MIN_LINES = 3
const text = l => l.content.slice(1).trim()

function coloredDiff(cwd, gitArgs) {
  const sep = gitArgs.indexOf('--')
  const flags = ['--color=always', '--color-moved=zebra', '--color-moved-ws=allow-indentation-change']
  const args = sep < 0 ? [...gitArgs, ...flags] : [...gitArgs.slice(0, sep), ...flags, ...gitArgs.slice(sep)]
  return execFileSync('git', [
    '-C', cwd, '-c', 'core.quotePath=false', ...Object.entries(COLORS).flatMap(([k, n]) => ['-c', `color.diff.${k}=${n}`]),
    'diff', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', ...args,
  ], { maxBuffer: 1 << 30, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
}

function bodyColors(raw) {
  const out = []
  let inHunk = false
  for (const line of raw.split('\n')) {
    const plain = line.replace(ANSI, '')
    if (plain.startsWith('@@')) inHunk = true
    else if (plain.startsWith('diff ')) inHunk = false
    else if (inHunk && '+- '.includes(plain[0] ?? 'x')) {
      const m = new RegExp('^' + ESC + '\\[38;5;(\\d+)m').exec(line)
      out.push(m && m[1] >= 201 && m[1] <= 204 ? +m[1] : 0)
    }
  }
  return out
}

function collect(files, colors) {
  const runs = []
  let n = 0
  let area = 0
  for (const file of files) {
    let open = {}
    area++
    for (const block of file.blocks) {
      open = {}
      area++
      for (const l of block.lines) {
        const color = colors[n++]
        const side = l.type === 'delete' ? 'old' : l.type === 'insert' ? 'new' : null
        if (!side) {
          open = {}
          area++
          continue
        }
        const num = side === 'old' ? l.oldNumber : l.newNumber
        let r = open[side]
        if (!color) {
          open[side] = null
          continue
        }
        if (!r || r.color !== color || r.end + 1 !== num) {
          r = open[side] = { file, side, color, area, start: num, end: num, texts: [] }
          runs.push(r)
        }
        r.end = num
        r.texts.push(text(l))
      }
    }
  }
  return runs
}

function find(run, hay) {
  const at = []
  for (let i = 0; i + run.texts.length <= hay.texts.length; i++) {
    if (run.texts.every((t, j) => hay.texts[i + j] === t)) at.push(i)
  }
  return at
}

function pair(run, runs) {
  const opposite = run.side === 'old' ? 'new' : 'old'
  const hits = []
  for (const o of runs) {
    if (o.side !== opposite) continue
    for (const i of find(run, o)) hits.push({ o, i })
  }
  return hits.length === 1 ? hits[0] : null
}

const location = ({ o, i }) => ({ path: o.side === 'old' ? o.file.oldName : o.file.newName, line: o.start + i })

// Same-area ends mean lines were added around the block, not that it moved.
function dropSameArea(runs, pairs) {
  const same = r => pairs.get(r) && pairs.get(r).o.area === r.area
  const drop = new Set()
  for (const r of runs) {
    const p = pairs.get(r)
    if (!p || !same(r)) continue
    drop.add(r)
    if (!pairs.get(p.o) || same(p.o)) drop.add(p.o)
  }
  return runs.filter(r => !drop.has(r))
}

function readMoved(cwd, gitArgs) {
  try {
    const raw = coloredDiff(cwd, gitArgs)
    const files = parse(raw.replace(ANSI, ''))
    const colors = bodyColors(raw)
    if (files.flatMap(f => f.blocks.flatMap(b => b.lines)).length !== colors.length) return {}
    const runs = collect(files, colors)
    const pairs = new Map(runs.map(r => [r, pair(r, runs)]))
    const kept = dropSameArea(runs, pairs)
    const out = {}
    for (const r of kept) {
      const [lo, hi] = trimEdges(r.texts)
      if (r.texts.slice(lo, hi + 1).filter(Boolean).length < MIN_LINES) continue
      const p = pairs.get(r)
      const other = p && location(p)
      const alive = other && kept.some(o => o === p.o)
      ;(out[key(r.file)] ||= []).push({ kind: 'moved', side: r.side, start: r.start + lo, end: r.start + hi, other: alive ? { ...other, line: other.line + lo } : null })
    }
    return out
  } catch {
    return {}
  }
}

module.exports = { readMoved }
