const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { newSide } = require('./commits')
const { trimEdges } = require('./edges')

const MAX_HITS = 20, MAX_FILE = 1 << 20
const text = l => l.content.slice(1).trim()
const alnum = s => s.replace(/[^\p{L}\p{N}]/gu, '').length
const GENERATED = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'Gemfile.lock', 'poetry.lock', 'composer.lock', 'go.sum', 'Package.resolved'])
const generated = p => {
  const b = p.split('/').pop()
  return GENERATED.has(b) || /\.(min\.js|min\.css|map)$/.test(b)
}
const anchors = texts => texts.flatMap((t, i) => (t.length >= 20 ? [i] : []))
const git = (cwd, args, input) => execFileSync('git', ['-C', cwd, ...args], { maxBuffer: 1 << 30, input, stdio: ['pipe', 'pipe', 'ignore'] })

function candidates(files, moved) {
  const out = []
  for (const f of files) {
    if (generated(f.path)) continue
    const skip = new Set()
    for (const r of moved[f.key] || []) {
      if (r.side === 'new') for (let n = r.start; n <= r.end; n++) skip.add(n)
    }
    let run = null
    const flush = () => {
      if (run && run.texts.filter(Boolean).length >= 3) out.push({ ...run, anchors: anchors(run.texts) })
      run = null
    }
    for (const l of f.lines) {
      if (l.type !== 'insert' || skip.has(l.newNumber)) {
        flush()
        continue
      }
      if (run && run.end + 1 !== l.newNumber) flush()
      if (!run) run = { file: f, start: l.newNumber, end: l.newNumber, texts: [] }
      run.end = l.newNumber
      run.texts.push(text(l))
    }
    flush()
  }
  return out
}

function* blobs(cwd, side, paths) {
  if (!side.rev && !side.cached) {
    const top = git(cwd, ['rev-parse', '--show-toplevel']).toString().trim()
    for (const p of paths) {
      try {
        const file = path.join(top, p)
        const stat = fs.lstatSync(file)
        if (stat.isFile() && stat.size <= MAX_FILE) yield [p, fs.readFileSync(file)]
      } catch {}
    }
    return
  }
  const input = list => list.map(x => x + '\n').join('')
  const specs = paths.map(p => (side.rev || ':0') + ':' + p)
  const sizes = git(cwd, ['cat-file', '--batch-check'], input(specs)).toString().split('\n')
  const small = paths.flatMap((p, i) => {
    const m = /^(\S+) blob (\d+)$/.exec(sizes[i])
    return m && +m[2] <= MAX_FILE ? [{ p, oid: m[1], size: +m[2] }] : []
  })
  const buf = git(cwd, ['cat-file', '--batch'], input(small.map(e => e.oid)))
  let pos = 0
  for (const { p, size } of small) {
    pos = buf.indexOf(10, pos) + 1
    yield [p, buf.subarray(pos, pos + size)]
    pos += size + 1
  }
}

function scan(cwd, side, paths, wanted) {
  const hits = new Map([...wanted].map(t => [t, []]))
  const cache = new Map()
  for (const [p, b] of blobs(cwd, side, paths)) {
    if (b.includes(0)) continue
    const lines = b.toString('utf8').split('\n').map(s => s.trim())
    let kept = false
    lines.forEach((l, i) => {
      const list = hits.get(l)
      if (list && list.length < MAX_HITS) {
        list.push({ path: p, line: i + 1 })
        kept = true
      }
    })
    if (kept) cache.set(p, lines)
  }
  return { hits, cache }
}

function findCopies(cwd, gitArgs, files, moved) {
  try {
    const cands = candidates(files, moved)
    if (!cands.length) return {}
    const side = newSide(cwd, gitArgs)
    const wanted = new Set(cands.flatMap(c => c.anchors.map(k => c.texts[k])))
    if (!wanted.size) return {}
    const paths = [...new Set(files.map(f => f.path))].filter(p => !generated(p) && !p.includes('\n'))
    const found = scan(cwd, side, paths, wanted)
    const byPattern = found.hits
    const added = new Map(files.map(f => [f.path, new Set(f.lines.filter(l => l.type === 'insert').map(l => l.newNumber))]))
    const read = p => found.cache.get(p) || null
    const out = {}
    for (const c of cands) {
      const used = new Set()
      c.anchors.forEach(i => {
        const t = c.texts[i]
        if (used.has(i) || !byPattern.has(t)) return
        let best = null
        for (const h of byPattern.get(t)) {
          const fresh = added.get(h.path) || new Set()
          if (fresh.has(h.line)) continue
          const lines = read(h.path)
          const at = h.line - 1
          if (!lines || lines[at] !== t) continue
          let lo = i, hi = i
          while (lo > 0 && !used.has(lo - 1) && !fresh.has(h.line - (i - lo) - 1) && lines[at - (i - lo) - 1] === c.texts[lo - 1]) lo--
          while (hi < c.texts.length - 1 && !used.has(hi + 1) && !fresh.has(h.line + (hi - i) + 1) && lines[at + (hi - i) + 1] === c.texts[hi + 1]) hi++
          const [from, to] = trimEdges(c.texts.slice(lo, hi + 1))
          hi = lo + to
          lo += from
          const win = c.texts.slice(lo, hi + 1)
          if (win.filter(Boolean).length < 3 || alnum(win.join('')) < 60) continue
          if (!best || hi - lo > best.hi - best.lo) best = { lo, hi, path: h.path, line: at - (i - lo) + 1 }
        }
        if (!best) return
        for (let k = best.lo; k <= best.hi; k++) used.add(k)
        ;(out[c.file.key] ||= []).push({ kind: 'copied', side: 'new', start: c.start + best.lo, end: c.start + best.hi, other: { path: best.path, line: best.line } })
      })
    }
    return out
  } catch {
    return {}
  }
}

module.exports = { findCopies }
