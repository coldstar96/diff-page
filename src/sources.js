const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { isTest } = require('./classify')
const { newSide } = require('./commits')

const MAX_FILES = 50, CONTEXT = 3
const git = (cwd, args, input) => execFileSync('git', ['-C', cwd, ...args], { maxBuffer: 1 << 30, input, stdio: ['pipe', 'pipe', 'ignore'] })

function windows(marks, skip) {
  const out = new Map()
  for (const runs of Object.values(marks)) {
    for (const r of runs) {
      if (r.kind !== 'copied' || !r.other || skip.has(r.other.path) || r.other.path.includes('\n')) continue
      if (!out.has(r.other.path) && out.size >= MAX_FILES) continue
      if (!out.has(r.other.path)) out.set(r.other.path, [])
      out.get(r.other.path).push([r.other.line, r.end - r.start + 1])
    }
  }
  return out
}

function* blobs(cwd, side, paths) {
  if (!side.rev && !side.cached) {
    const top = git(cwd, ['rev-parse', '--show-toplevel']).toString().trim()
    for (const p of paths) {
      try {
        yield [p, fs.readFileSync(path.join(top, p))]
      } catch {}
    }
    return
  }
  const buf = git(cwd, ['cat-file', '--batch'], paths.map(p => (side.rev ? side.rev : '') + ':' + p + '\n').join(''))
  let pos = 0
  for (const p of paths) {
    const nl = buf.indexOf(10, pos)
    if (nl < 0) break
    const m = /^\S+ (\S+) (\d+)$/.exec(buf.toString('utf8', pos, nl))
    pos = nl + 1
    if (!m) continue
    const size = +m[2]
    if (m[1] === 'blob') yield [p, buf.subarray(pos, pos + size)]
    pos += size + 1
  }
}

function build(p, text, wins) {
  const lines = text.split('\n')
  const eof = {}
  if (lines[lines.length - 1] === '') lines.pop()
  else eof[lines.length - 1] = '\\ No newline at end of file'
  const n = lines.length
  const spans = wins.map(([line, len]) => [Math.max(0, line - 1 - CONTEXT), Math.min(n, line - 1 + len + CONTEXT)]).sort((a, b) => a[0] - b[0])
  const merged = []
  for (const s of spans) {
    const last = merged[merged.length - 1]
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
    else merged.push([...s])
  }
  return {
    meta: { oldName: p, newName: p, language: path.extname(p).slice(1), addedLines: 0, deletedLines: 0, isGitDiff: true, source: true },
    path: p, test: isTest(p), source: true, collapsed: true, expandable: true, binary: false,
    lines: lines.map(l => ' ' + l), eof,
    ranges: merged.map(([start, end]) => ({ start, end, oldStart: start + 1, newStart: start + 1, section: '' })),
    marks: [],
  }
}

function readSources(cwd, gitArgs, marks, files, { maxChars, total }) {
  try {
    const skip = new Set(files.map(f => f.meta.newName))
    const wanted = windows(marks, skip)
    if (!wanted.size) return []
    const out = []
    let used = 0
    for (const [p, b] of blobs(cwd, newSide(cwd, gitArgs), [...wanted.keys()])) {
      if (b.includes(0) || !b.length || b.length > maxChars || used + b.length > total) continue
      used += b.length
      out.push(build(p, b.toString('utf8'), wanted.get(p)))
    }
    return out
  } catch {
    return []
  }
}

module.exports = { readSources }
