const { execFileSync } = require('node:child_process')
const { parse } = require('diff2html')
const { trimEdges, isBigEnough, MIN_SIZE } = require('./edges')

const ESC = String.fromCharCode(27)
const ANSI = new RegExp(ESC + '\\[[0-9;]*m', 'g')
const COLORS = { oldMoved: 201, oldMovedAlternative: 202, newMoved: 203, newMovedAlternative: 204 }
const key = f => f.oldName + '\0' + f.newName
const text = l => l.content.slice(1).trim()
const opposite = side => side === 'old' ? 'new' : 'old'
const pathOf = (file, side) => side === 'old' ? file.oldName : file.newName
const lineKey = (file, side, line) => key(file) + '\0' + side + line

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
  const stretches = []
  let n = 0
  let area = 0
  for (const file of files) {
    let open = {}
    let stretch = {}
    area++
    for (const block of file.blocks) {
      open = {}
      stretch = {}
      area++
      for (const l of block.lines) {
        const color = colors[n++]
        const side = l.type === 'delete' ? 'old' : l.type === 'insert' ? 'new' : null
        if (!side) {
          open = {}
          stretch = {}
          area++
          continue
        }
        const num = side === 'old' ? l.oldNumber : l.newNumber
        if (!stretch[side]) stretches.push(stretch[side] = { file, side, area, start: num, texts: [] })
        stretch[side].texts.push(text(l))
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
  return { runs, stretches }
}

function find(run, hay) {
  const at = []
  for (let i = 0; i + run.texts.length <= hay.texts.length; i++) {
    if (run.texts.every((t, j) => hay.texts[i + j] === t)) at.push(i)
  }
  return at
}

function pair(run, runs) {
  const hits = []
  for (const o of runs) {
    if (o.side !== opposite(run.side)) continue
    for (const i of find(run, o)) hits.push({ o, i })
  }
  return hits.length === 1 ? hits[0] : null
}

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

function indexLines(stretches) {
  const index = { old: new Map(), new: new Map() }
  for (const s of stretches) {
    s.texts.forEach((t, i) => {
      let at = index[s.side].get(t)
      if (!at) index[s.side].set(t, at = [])
      at.push({ s, i })
    })
  }
  return index
}

const split = path => {
  const dirs = path.split('/')
  return { name: dirs.pop(), dirs }
}
const shared = (x, y) => {
  let n = 0
  while (n < x.length && n < y.length && x[n] === y[n]) n++
  return n
}

// A copy diff repeats its source's deleted lines, so one path and line can come from several file diffs.
function findPlaces(mark, index, marked) {
  const side = opposite(mark.side)
  const longest = mark.texts.reduce((best, t, i) => t.length > mark.texts[best].length ? i : best, 0)
  const places = new Map()
  for (const { s, i } of index[side].get(mark.texts[longest]) || []) {
    const at = i - longest, line = s.start + at
    if (!marked.has(lineKey(s.file, side, line)) || !mark.texts.every((t, j) => s.texts[at + j] === t)) continue
    const path = pathOf(s.file, side), id = path + '\0' + line
    if (!places.has(id)) places.set(id, { path, line, ...split(path), stretches: [] })
    places.get(id).stretches.push(s)
  }
  return [...places.values()]
}

function link(mark, places) {
  const from = split(pathOf(mark.file, mark.side))
  let best, hits = 0
  for (const place of places) {
    let elsewhere = false, own = false
    for (const s of place.stretches) {
      if (s.area === mark.area) continue
      elsewhere = true
      own ||= s.file === mark.file
    }
    if (!elsewhere) continue
    hits++
    const near = shared(from.dirs, place.dirs), named = place.name === from.name, gap = Math.abs(place.line - mark.start)
    if (!best || (own - best.own || near - best.near || named - best.named || best.gap - gap) > 0) best = { place, own, near, named, gap }
  }
  if (!best) return { other: null }
  const other = { path: best.place.path, line: best.place.line }
  return hits > 1 ? { other, more: hits - 1 } : { other }
}

function readMoved(cwd, gitArgs, min = MIN_SIZE) {
  try {
    const raw = coloredDiff(cwd, gitArgs)
    const files = parse(raw.replace(ANSI, ''))
    const colors = bodyColors(raw)
    if (files.flatMap(f => f.blocks.flatMap(b => b.lines)).length !== colors.length) return {}
    const { runs, stretches } = collect(files, colors)
    const pairs = new Map(runs.map(r => [r, pair(r, runs)]))
    const marks = dropSameArea(runs, pairs).flatMap(r => {
      const [lo, hi] = trimEdges(r.texts)
      const texts = r.texts.slice(lo, hi + 1)
      return isBigEnough(texts, min) ? [{ file: r.file, side: r.side, area: r.area, start: r.start + lo, end: r.start + hi, texts }] : []
    })
    const marked = new Set(marks.flatMap(m => m.texts.map((_, i) => lineKey(m.file, m.side, m.start + i))))
    const index = indexLines(stretches)
    const found = new Map()
    const out = {}
    for (const m of marks) {
      const id = m.side + '\0' + m.texts.join('\n')
      if (!found.has(id)) found.set(id, findPlaces(m, index, marked))
      ;(out[key(m.file)] ||= []).push({ kind: 'moved', side: m.side, start: m.start, end: m.end, ...link(m, found.get(id)) })
    }
    return out
  } catch {
    return {}
  }
}

module.exports = { readMoved }
