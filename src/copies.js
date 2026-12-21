const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { newSide } = require('./commits')

const MAX_HITS = 20, MAX_FILE = 1 << 20, MAX_TOTAL = 200 << 20
const text = l => l.content.slice(1).trim()
const alnum = s => s.replace(/[^\p{L}\p{N}]/gu, '').length
const GENERATED = new Set(['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'Cargo.lock', 'Gemfile.lock', 'poetry.lock', 'composer.lock', 'go.sum', 'Package.resolved'])
const generated = p => {
  const b = p.split('/').pop()
  return GENERATED.has(b) || /\.(min\.js|min\.css|map)$/.test(b)
}
const anchors = texts => texts.flatMap((t, i) => (t.length >= 20 ? [i] : []))
const git = (top, args, input) => execFileSync('git', ['-C', top, ...args], {
  encoding: 'utf8', maxBuffer: 1 << 30, input, stdio: ['pipe', 'pipe', 'ignore'],
})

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

const skipMode = m => m === '120000' || m === '160000'

function listFiles(top, side) {
  const out = []
  if (side.rev) {
    const raw = git(top, ['ls-tree', '-r', '-z', '--full-tree', '--format=%(objectmode) %(objectname) %(objectsize)\t%(path)', side.rev])
    for (const rec of raw.split('\0')) {
      const tab = rec.indexOf('\t')
      if (tab < 0) continue
      const [mode, oid, size] = rec.slice(0, tab).split(' ')
      out.push({ mode, oid, size: +size, path: rec.slice(tab + 1) })
    }
  } else if (side.cached) {
    for (const rec of git(top, ['ls-files', '-s', '-z']).split('\0')) {
      const tab = rec.indexOf('\t')
      if (tab < 0) continue
      const [mode, oid, stage] = rec.slice(0, tab).split(' ')
      if (stage === '0') out.push({ mode, oid, path: rec.slice(tab + 1) })
    }
    const sizes = git(top, ['cat-file', '--batch-check=%(objectsize)'], out.map(e => e.oid + '\n').join('')).split('\n')
    out.forEach((e, i) => { e.size = +sizes[i] })
  } else {
    for (const p of git(top, ['ls-files', '-z']).split('\0')) if (p) out.push({ mode: '100644', path: p })
  }
  return out.filter(e => !skipMode(e.mode) && !generated(e.path) && !(e.size > MAX_FILE))
}

function* contents(top, side, entries) {
  if (!side.rev && !side.cached) {
    for (const e of entries) {
      try {
        const b = fs.readFileSync(path.join(top, e.path))
        if (b.length <= MAX_FILE) yield [e.path, b]
      } catch {}
    }
    return
  }
  const buf = execFileSync('git', ['-C', top, 'cat-file', '--batch'], {
    maxBuffer: 1 << 30, input: entries.map(e => e.oid + '\n').join(''), stdio: ['pipe', 'pipe', 'ignore'],
  })
  let pos = 0
  for (const e of entries) {
    const nl = buf.indexOf(10, pos)
    if (nl < 0) break
    const head = buf.toString('utf8', pos, nl).split(' ')
    pos = nl + 1
    if (head[1] === 'missing') continue
    const size = +head[2]
    yield [e.path, buf.subarray(pos, pos + size)]
    pos += size + 1
  }
}

function scan(top, side, wanted) {
  const entries = listFiles(top, side)
  if (entries.reduce((n, e) => n + (e.size || 0), 0) > MAX_TOTAL) return null
  const hits = new Map([...wanted].map(t => [t, []]))
  const cache = new Map()
  for (const [p, b] of contents(top, side, entries)) {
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
    const top = git(cwd, ['rev-parse', '--show-toplevel']).trim()
    const wanted = new Set(cands.flatMap(c => c.anchors.map(k => c.texts[k])))
    if (!wanted.size) return {}
    const found = scan(top, side, wanted)
    if (!found) return {}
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
          if ((added.get(h.path) || new Set()).has(h.line)) continue
          const lines = read(h.path)
          const at = h.line - 1
          if (!lines || lines[at] !== t) continue
          let lo = i, hi = i
          while (lo > 0 && !used.has(lo - 1) && lines[at - (i - lo) - 1] === c.texts[lo - 1]) lo--
          while (hi < c.texts.length - 1 && !used.has(hi + 1) && lines[at + (hi - i) + 1] === c.texts[hi + 1]) hi++
          while (lo < i && !c.texts[lo]) lo++
          while (hi > i && !c.texts[hi]) hi--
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
