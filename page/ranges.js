;(function () {
  function gaps(file, step = 20) {
    if (!file.expandable || !file.ranges.length) return []
    const out = []
    for (let i = 0; i <= file.ranges.length; i++) {
      const start = i === 0 ? 0 : file.ranges[i - 1].end
      const end = i === file.ranges.length ? file.lines.length : file.ranges[i].start
      if (end <= start) continue
      const last = i === file.ranges.length
      const actions = end - start <= step ? ['all'] : i === 0 ? ['up', 'all'] : last ? ['down', 'all'] : ['up', 'down', 'all']
      out.push({ index: i, start, end, size: end - start, actions })
    }
    return out
  }

  function expand(file, gapIndex, action, step = 20) {
    const ranges = file.ranges.map(r => ({ ...r }))
    const g = gaps(file, step).find(x => x.index === gapIndex)
    if (!g || !g.actions.includes(action)) return ranges
    const up = action === 'up' || (action === 'all' && gapIndex === 0)
    const k = action === 'all' ? g.size : Math.min(step, g.size)
    if (up) {
      const r = ranges[gapIndex]
      r.start -= k; r.oldStart -= k; r.newStart -= k; r.section = ''
    } else {
      ranges[gapIndex - 1].end += k
    }
    const merged = [ranges[0]]
    for (const r of ranges.slice(1)) {
      const last = merged[merged.length - 1]
      if (last.end >= r.start) last.end = Math.max(last.end, r.end)
      else merged.push(r)
    }
    return merged
  }

  function toBlocks(file, ranges = file.ranges) {
    if (file.binary) return [{ oldStartLine: 0, oldStartLine2: null, newStartLine: 0, header: 'Binary file', lines: [] }]
    return ranges.map(r => {
      let o = r.oldStart, n = r.newStart
      const lines = []
      for (let i = r.start; i < r.end; i++) {
        const content = file.lines[i]
        const type = content[0] === '+' ? 'insert' : content[0] === '-' ? 'delete' : 'context'
        const line = { type, content }
        if (type !== 'insert') line.oldNumber = o++
        if (type !== 'delete') line.newNumber = n++
        if (file.eof[i]) line.noNewline = file.eof[i]
        lines.push(line)
      }
      const oldCount = o - r.oldStart, newCount = n - r.newStart
      const oldStartLine = oldCount ? r.oldStart : r.oldStart - 1
      const newStartLine = newCount ? r.newStart : r.newStart - 1
      const header = `@@ -${oldStartLine},${oldCount} +${newStartLine},${newCount} @@` + (r.section ? ' ' + r.section : '')
      return { oldStartLine, oldStartLine2: null, newStartLine, header, lines }
    })
  }

  const api = { gaps, expand, toBlocks }
  if (typeof module !== 'undefined') module.exports = api
  else globalThis.DiffRanges = api
})()
