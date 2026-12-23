const { parse } = require('diff2html')
const { filenameDiff } = require('diff2html/lib/render-utils')
const { isTest, matchesGlob } = require('./classify')

const key = f => f.oldName + '\0' + f.newName
const hasOld = l => l.type !== 'insert'
const hasNew = l => l.type !== 'delete'
const same = (a, b) => a.type === b.type && a.oldNumber === b.oldNumber && a.newNumber === b.newNumber

function rangeOf(block, start) {
  const section = /^@@[^@]*@@ ?(.*)$/.exec(block.header)
  return {
    start,
    end: start + block.lines.length,
    oldStart: block.oldStartLine + (block.lines.some(hasOld) ? 0 : 1),
    newStart: block.newStartLine + (block.lines.some(hasNew) ? 0 : 1),
    section: section ? section[1] : '',
  }
}

function buildFile(file, fullFile, collapse, collapseTests, maxChars) {
  const { blocks, ...meta } = file
  const path = meta.isDeleted ? meta.oldName : meta.newName
  const test = isTest(path)
  const out = {
    meta, path, test,
    collapsed: (collapseTests && test) || collapse.some(g => matchesGlob(path, g)),
    expandable: false, binary: !!meta.isBinary, lines: [], eof: {}, ranges: [],
  }
  if (meta.isRename) out.label = filenameDiff(meta)
  if (out.binary) return out

  let source = blocks, offsets = null
  const fullLines = fullFile && fullFile.blocks.flatMap(b => b.lines)
  if (fullLines && blocks.length && fullLines.reduce((n, l) => n + l.content.length, 0) <= maxChars) {
    let from = 0
    offsets = blocks.map(b => {
      if (!b.lines.length) return 0
      const i = fullLines.findIndex((l, j) => j >= from && same(l, b.lines[0]))
      if (i >= 0) from = i
      return i
    })
    if (!offsets.includes(-1)) source = null
  }
  if (source) {
    let at = 0
    for (const b of blocks) {
      out.ranges.push(rangeOf(b, at))
      at += b.lines.length
    }
  } else {
    blocks.forEach((b, i) => out.ranges.push(rangeOf(b, offsets[i])))
    out.expandable = true
  }
  for (const [i, l] of (source ? blocks.flatMap(b => b.lines) : fullLines).entries()) {
    out.lines.push(l.content)
    if (l.noNewline) out.eof[i] = l.noNewline
  }
  return out
}

function buildAll(normal, full, opts, marks) {
  const fullByKey = new Map(parse(full).map(f => [key(f), f]))
  return parse(normal).map(f => ({ key: key(f), file: { ...buildFile(f, fullByKey.get(key(f)), ...opts), marks: marks[key(f)] || [] } }))
}

function buildPayload({ normal, full, normalW, fullW, title, style, collapse = [], collapseTests = false, maxChars = 1_000_000, marks = {}, marksW = marks }) {
  const strip = s => s === undefined ? s : s.replaceAll('\0', '')
  const opts = [collapse, collapseTests, maxChars]
  const files = buildAll(strip(normal), strip(full), opts, marks)
  const whitespace = {}
  if (normalW !== undefined) {
    const byKey = new Map(buildAll(strip(normalW), strip(fullW), opts, marksW).map(f => [f.key, f.file]))
    files.forEach((f, i) => {
      const w = byKey.get(f.key) || null
      if (!w || JSON.stringify(w) !== JSON.stringify(f.file)) whitespace[i] = w
    })
  }
  return { title, style, files: files.map(f => f.file), whitespace }
}

module.exports = { buildPayload, key }
