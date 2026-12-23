;(function () {
  const payload = JSON.parse(document.getElementById('payload').textContent)
  const STEP = 20
  const perCommit = payload.commits.length > 0 && !!payload.commits[0].files
  const views = new Map()
  let mode = payload.style
  let hideWs = false
  let showMoves = true

  function makeView(key, files, whitespace) {
    const v = { key, files, whitespace, state: files.map(f => ({ ranges: f.ranges, collapsed: f.collapsed, viewed: false, drawn: null })), roots: [], el: null }
    views.set(key, v)
    return v
  }
  let current = makeView('', payload.files, payload.whitespace)

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag)
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'text') e.textContent = v
      else e.setAttribute(k, v)
    }
    e.append(...kids)
    return e
  }
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  const counts = (a, d, extra = '') => el('span', { class: 'dp-counts' }, el('span', { class: 'dp-add', text: `+${a}` }), ' ', el('span', { class: 'dp-del', text: `\u2212${d}` }), extra)
  const fileAt = i => hideWs && i in current.whitespace ? current.whitespace[i] : current.files[i]
  const visible = () => current.files.map((_, i) => [fileAt(i), i]).filter(([f]) => f)
  const sum = list => list.reduce((t, f) => [t[0] + f.meta.addedLines, t[1] + f.meta.deletedLines], [0, 0])

  function buildCommits() {
    const { commits, uncommitted } = payload
    if (!commits.length) return null
    const box = el('details', { id: 'commits' }, el('summary', { text: plural(commits.length, 'commit') }))
    if (commits.length <= 10) box.open = true
    for (const c of commits) {
      const sha = c.url ? el('a', { class: 'dp-sha', href: c.url, target: '_blank', rel: 'noopener', text: c.sha }) : el('code', { class: 'dp-sha', text: c.sha })
      const subject = el('span', { class: 'dp-subject', text: c.subject })
      let head = [sha, ' ', subject]
      if (perCommit) head = c.url ? [sha, ' ', el('button', { type: 'button', class: 'dp-pick', 'data-sha': c.sha, 'aria-pressed': 'false' }, subject)] : [el('button', { type: 'button', class: 'dp-pick', 'data-sha': c.sha, 'aria-pressed': 'false' }, sha, ' ', subject)]
      if (c.pr && c.pr.url.startsWith('https://')) head.push(' ', el('a', { class: 'dp-pr', href: c.pr.url, title: c.pr.title || '', target: '_blank', rel: 'noopener', text: '#' + c.pr.number }))
      if (!c.body) {
        box.append(el('div', { class: 'dp-commit' }, ...head))
        continue
      }
      const d = el('details', { class: 'dp-commit' }, el('summary', {}, ...head), el('pre', { class: 'dp-msg', text: c.body }))
      if (commits.length === 1) d.open = true
      box.append(d)
    }
    if (uncommitted) box.append(el('div', { class: 'dp-uncommitted', text: '+ uncommitted changes' }))
    return box
  }

  function buildTotals(box = el('div', { id: 'totals' })) {
    const all = visible()
    const groups = [['code', all.filter(([f]) => !f.test)], ['tests', all.filter(([f]) => f.test)], ['total', all]]
    box.replaceChildren()
    for (const [name, list] of groups) {
      const [a, d] = sum(list.map(([f]) => f))
      const g = el('div', { 'data-group': name })
      g.append(el('strong', { text: name[0].toUpperCase() + name.slice(1) }), ' ', counts(a, d, ` \u00b7 ${plural(list.length, 'file')}`))
      box.append(g)
    }
    const total = { moved: 0, copied: 0 }
    for (const [f] of all) for (const r of f.marks) if (r.side === 'new') total[r.kind] += r.end - r.start + 1
    if (total.moved || total.copied) {
      const line = el('div', { id: 'dp-marks', text: `Moved ${plural(total.moved, 'line')} \u00b7 Copied ${plural(total.copied, 'line')}` })
      line.hidden = !showMoves
      box.append(line)
    }
    return box
  }

  function buildList(box = el('details', { id: 'files' })) {
    const all = visible()
    const rows = el('div', { class: 'dp-list' })
    box.replaceChildren(el('summary', { text: `Files changed (${all.length})` }), rows)
    for (const [name, isTest] of [['Code', false], ['Tests', true]]) {
      const ul = el('ul', { role: 'list' })
      for (const [f, i] of all) {
        if (f.test === isTest) ul.append(el('li', {}, counts(f.meta.addedLines, f.meta.deletedLines), ' ', el('a', { href: '#dp-file-' + i, 'data-index': i, text: f.label || f.path })))
      }
      if (ul.children.length) rows.append(el('h3', { text: name }), ul)
    }
    return box
  }

  function needsDraw(i) {
    const s = current.state[i]
    return !s.drawn || s.drawn.mode !== mode || s.drawn.moves !== showMoves || (!s.collapsed && !s.drawn.full)
  }

  function focusSelector(node) {
    if (node.matches('.dp-toggle')) return '.dp-toggle'
    if (node.matches('.dp-viewed input')) return '.dp-viewed input'
    if (node.matches('button[data-gap]')) return `button[data-gap="${node.dataset.gap}"][data-action="${node.dataset.action}"][data-side="${node.dataset.side}"]`
    return null
  }

  function drawFile(i) {
    const f = fileAt(i), s = current.state[i], root = current.roots[i]
    if (!f) return
    const active = document.activeElement
    const sel = root.contains(active) ? focusSelector(active) : null
    const { gap, side } = sel ? active.dataset : {}
    const target = root.querySelector('.dp-diff')
    const blocks = s.collapsed ? [] : DiffRanges.toBlocks(f, s.ranges)
    new Diff2HtmlUI(target, [{ ...f.meta, blocks }], {
      outputFormat: mode === 'split' ? 'side-by-side' : 'line-by-line',
      drawFileList: false, fileListToggle: false, fileContentToggle: false,
      colorScheme: 'auto', diffStyle: payload.diffStyle,
    }).draw()
    s.drawn = { mode, full: !s.collapsed, moves: showMoves }
    decorate(i)
    if (sel) {
      const next = root.querySelector(sel) || (gap && root.querySelector(`button[data-gap="${gap}"][data-side="${side}"]`)) || root.querySelector('.dp-toggle')
      next.focus({ preventScroll: true })
    }
  }

  function syncToggle(i) {
    const s = current.state[i], b = current.roots[i].querySelector('.dp-toggle')
    current.roots[i].classList.toggle('dp-collapsed', s.collapsed)
    b.setAttribute('aria-expanded', String(!s.collapsed))
    b.textContent = s.collapsed ? '\u25b8' : '\u25be'
  }

  const folder = p => p.slice(0, p.lastIndexOf('/') + 1)

  function decorate(i) {
    const f = fileAt(i), s = current.state[i], root = current.roots[i]
    const header = root.querySelector('.d2h-file-header')
    const toggle = el('button', { type: 'button', class: 'dp-toggle', 'aria-label': 'Show or hide ' + f.path, title: 'Show or hide ' + f.path })
    header.prepend(toggle)
    if (f.meta.isRename && folder(f.meta.oldName) !== folder(f.meta.newName)) header.querySelector('.d2h-tag').textContent = 'MOVED'
    const label = header.querySelector('.d2h-file-collapse')
    label.classList.add('dp-viewed')
    const box = label.querySelector('input')
    box.checked = s.viewed
    header.insertBefore(counts(f.meta.addedLines, f.meta.deletedLines), label)
    syncToggle(i)
    addGaps(i)
    markMoves(i)
  }

  const SVG = 'http://www.w3.org/2000/svg'
  const LANES = 4
  const pairCache = new WeakMap()
  const owners = new Map()
  const redraw = new Map()
  let queued = false

  const watcher = new ResizeObserver(entries => {
    for (const e of entries) {
      const o = owners.get(e.target), r = e.target.getBoundingClientRect()
      if (o && !o.v.state[o.i].collapsed && o.v.state[o.i].size !== r.width + 'x' + r.height) redraw.set(e.target, o)
    }
    if (!redraw.size || queued) return
    queued = true
    requestAnimationFrame(() => {
      queued = false
      const todo = [...redraw.values()]
      redraw.clear()
      todo.forEach(o => layoutArrows(o.v, o.i))
    })
  })

  function pairsOf(f) {
    if (pairCache.has(f)) return pairCache.get(f)
    const seen = new Set(), out = []
    for (const r of f.marks) {
      if (!r.other) continue
      const len = r.end - r.start + 1
      const name = r.kind === 'moved' && r.side === 'new' ? 'oldName' : 'newName'
      if (r.other.path !== f.meta[name]) continue
      const mine = { side: r.side, start: r.start }
      const theirs = { side: r.kind === 'moved' ? (r.side === 'new' ? 'old' : 'new') : 'new', start: r.other.line }
      const [from, to] = r.kind === 'moved' ? (r.side === 'old' ? [mine, theirs] : [theirs, mine]) : [theirs, mine]
      const key = [r.kind, from.side, from.start, to.start, len].join()
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ kind: r.kind, from, to, len })
    }
    const inside = (p, q) => p !== q && p.kind === q.kind && p.to.start - p.from.start === q.to.start - q.from.start && q.from.start <= p.from.start && p.from.start + p.len <= q.from.start + q.len
    const outer = out.filter(p => !out.some(q => inside(p, q)))
    pairCache.set(f, outer)
    return outer
  }

  function scanRows(i) {
    const split = mode === 'split'
    const scopes = [...current.roots[i].querySelectorAll(split ? '.d2h-file-side-diff' : '.d2h-file-diff')]
    const tables = scopes.map(scope => [...scope.querySelectorAll('tr')])
    const rows = { old: new Map(), new: new Map() }
    tables.forEach((trs, t) => trs.forEach((tr, idx) => {
      if (tr.querySelector('td.d2h-info')) return
      const cell = tr.querySelector('td.d2h-code-linenumber, td.d2h-code-side-linenumber')
      if (!cell) return
      if (split) {
        const n = parseInt(cell.textContent, 10)
        if (n) rows[t ? 'new' : 'old'].set(n, { tr, idx })
        return
      }
      for (const [side, sel] of [['old', '.line-num1'], ['new', '.line-num2']]) {
        const n = parseInt((cell.querySelector(sel) || {}).textContent, 10)
        if (n) rows[side].set(n, { tr, idx })
      }
    }))
    return { rows, tables, scopes }
  }

  function targetOf(f, r) {
    const o = r.other
    if (!o) return null
    const copy = r.kind === 'copied'
    const name = copy || r.side === 'old' ? 'newName' : 'oldName'
    const k = current.files.findIndex((_, k) => fileAt(k) && fileAt(k).meta[name] === o.path)
    return k < 0 ? null : { k, side: copy || r.side === 'old' ? 'new' : 'old' }
  }

  function chip(kind, text, target, line, count) {
    if (!target) return el('span', { class: `dp-chip dp-chip-${kind}`, title: text, text })
    return el('button', { type: 'button', class: `dp-chip dp-chip-${kind}`, title: text, 'data-target': target.k, 'data-side': target.side, 'data-line': line, 'data-count': count, text })
  }

  function runChip(f, r) {
    const o = r.other
    const len = r.end - r.start + 1
    if (!o) return chip(r.kind, 'Moved', null)
    const out = r.kind === 'moved' && r.side === 'old'
    const verb = r.kind === 'moved' ? 'Moved' : 'Copied'
    return chip(r.kind, `${out ? `\u2192 ${verb} to` : `\u2190 ${verb} from`} ${o.path} line ${o.line}${r.more ? ` (+${r.more} more)` : ''}`, targetOf(f, r), o.line, len)
  }

  function markMoves(i) {
    const f = fileAt(i), s = current.state[i], root = current.roots[i]
    if (s.wrap) watcher.unobserve(s.wrap)
    s.arrows = []
    s.rows = null
    s.wrap = null
    root.classList.remove('dp-has-arrows')
    if (!showMoves || s.collapsed) return
    const sources = []
    for (const [g, k] of visible()) for (const r of g.marks) if (r.kind === 'copied' && r.other && r.other.path === f.meta.newName) sources.push({ g, k, r })
    if (!f.marks.length && !sources.length) return
    const split = mode === 'split'
    const { rows, tables, scopes } = scanRows(i)
    const rowsFor = (side, start, len) => {
      const out = []
      for (let n = 0; n < len; n++) if (rows[side].has(start + n)) out.push(rows[side].get(start + n))
      return out
    }
    const trsOf = (list, col) => list.map(x => tables[split ? col : 0][x.idx])
    s.rows = rows
    s.scopes = scopes
    for (const r of f.marks) for (const x of rowsFor(r.side, r.start, r.end - r.start + 1)) x.tr.classList.add('dp-' + r.kind)
    for (const { r } of sources) for (const x of rowsFor('new', r.other.line, r.end - r.start + 1)) {
      x.tr.classList.add('dp-copysrc')
      if (split) tables[0][x.idx].classList.add('dp-copysrc', 'dp-peer')
    }

    let cands = []
    for (const p of pairsOf(f)) {
      const a = rowsFor(p.from.side, p.from.start, p.len), b = rowsFor(p.to.side, p.to.start, p.len)
      if (a.length < p.len || b.length < p.len) continue
      cands.push({ kind: p.kind, p, from: trsOf(a, 0), to: trsOf(b, 1), lo: Math.min(a[0].idx, b[0].idx), hi: Math.max(a[a.length - 1].idx, b[b.length - 1].idx) })
    }
    if (!split) {
      const lanes = Array.from({ length: LANES }, () => [])
      cands = cands.sort((x, y) => x.hi - x.lo - (y.hi - y.lo)).filter(c => {
        const lane = lanes.findIndex(used => used.every(u => u.hi < c.lo || u.lo > c.hi))
        if (lane < 0) return false
        lanes[lane].push(c)
        c.lane = lane
        return true
      })
    }
    const covered = new Set()
    for (const c of cands) for (const e of [c.p.from, c.p.to]) for (let n = 0; n < c.p.len; n++) covered.add(e.side + (e.start + n))
    s.arrows = cands

    const labelRow = tr => {
      const prev = tr.previousElementSibling
      if (prev && prev.classList.contains('dp-label-row')) return prev
      const row = el('tr', { class: 'dp-label-row' }, el('td', { class: split ? 'd2h-code-side-linenumber' : 'd2h-code-linenumber' }), el('td', {}, el('div', { class: split ? 'd2h-code-side-line' : 'd2h-code-line' })))
      tr.before(row)
      return row
    }
    const put = (side, list, node) => {
      if (!list.length) return
      const col = split && side === 'new' ? 1 : 0
      if (split) labelRow(tables[1 - col][list[0].idx])
      const line = labelRow(list[0].tr).querySelector('div')
      let box = line.querySelector('.dp-chips')
      if (!box) line.append(box = el('span', { class: 'dp-chips' }))
      box.append(node)
    }
    for (const r of f.marks) {
      const len = r.end - r.start + 1
      let hit = false
      for (let n = 0; n < len; n++) if (covered.has(r.side + (r.start + n))) hit = true
      if (!hit || r.more) put(r.side, rowsFor(r.side, r.start, len), runChip(f, r))
    }
    for (const { g, k, r } of sources) {
      const len = r.end - r.start + 1
      let hit = false
      for (let n = 0; n < len; n++) if (covered.has('new' + (r.other.line + n))) hit = true
      if (!hit) put('new', rowsFor('new', r.other.line, len), chip('copied', `\u2192 Copied to ${g.meta.newName} line ${r.start}`, { k, side: 'new' }, r.start, len))
    }
    root.classList.toggle('dp-has-arrows', cands.length > 0)
    if (!cands.length) return
    s.wrap = root.querySelector('.d2h-file-wrapper')
    owners.set(s.wrap, { v: current, i })
    watcher.observe(s.wrap)
    layoutArrows(current, i)
  }

  function layoutArrows(v, i) {
    const s = v.state[i]
    const wrap = s.wrap
    if (!wrap || !s.arrows.length) return
    const wr = wrap.getBoundingClientRect()
    if (!wr.width) return
    const ox = wr.left + wrap.clientLeft, oy = wr.top + wrap.clientTop
    const split = mode === 'split'
    const edges = s.scopes.map(e => e.getBoundingClientRect())
    const span = trs => [trs[0].getBoundingClientRect().top - oy + 1, trs[trs.length - 1].getBoundingClientRect().bottom - oy - 1]
    const geo = s.arrows.map(c => ({ c, a: span(c.from), b: span(c.to) }))
    s.size = wr.width + 'x' + wr.height

    const svg = document.createElementNS(SVG, 'svg')
    svg.setAttribute('class', 'dp-arrows')
    svg.setAttribute('aria-hidden', 'true')
    const add = (cls, d) => {
      const p = document.createElementNS(SVG, 'path')
      p.setAttribute('class', cls)
      p.setAttribute('d', d)
      svg.append(p)
    }
    for (const { c, a, b } of geo) {
      const k = c.kind
      const y1 = (a[0] + a[1]) / 2, y2 = (b[0] + b[1]) / 2
      let x1, x2, curve, bracketA, bracketB
      if (split) {
        const left = edges[0].right - ox, right = edges[1].left - ox
        x1 = left + 3
        x2 = right - 3
        curve = `M${x1},${y1} C${x2 - 6},${y1} ${x1 + 6},${y2} ${x2},${y2}`
        bracketA = `M${left - 2},${a[0]} L${left + 3},${a[0]} L${left + 3},${a[1]} L${left - 2},${a[1]}`
        bracketB = `M${right + 2},${b[0]} L${right - 3},${b[0]} L${right - 3},${b[1]} L${right + 2},${b[1]}`
      } else {
        const x0 = edges[0].left - ox
        x1 = x2 = x0 - 6
        const peak = x0 - 26 - 12 * c.lane
        const ctrl = x1 - (x1 - peak) * 4 / 3
        curve = `M${x1},${y1} C${ctrl},${y1} ${ctrl},${y2} ${x2},${y2}`
        bracketA = `M${x0 - 1},${a[0]} L${x0 - 5},${a[0]} L${x0 - 5},${a[1]} L${x0 - 1},${a[1]}`
        bracketB = `M${x0 - 1},${b[0]} L${x0 - 5},${b[0]} L${x0 - 5},${b[1]} L${x0 - 1},${b[1]}`
      }
      add(`dp-arrow dp-arrow-${k}`, curve)
      add(`dp-head dp-head-${k}`, `M${x2 - 8},${y2 - 4} L${x2},${y2} L${x2 - 8},${y2 + 4} Z`)
      add(`dp-bracket dp-bracket-${k}`, bracketA)
      add(`dp-bracket dp-bracket-${k}`, bracketB)
    }
    const old = wrap.querySelector('svg.dp-arrows')
    if (old) old.remove()
    wrap.append(svg)
  }

  function indexOfLine(f, side, line) {
    let o = 1, n = 1
    for (let i = 0; i < f.lines.length; i++) {
      const c = f.lines[i][0]
      if (side === 'old' ? c !== '+' && o === line : c !== '-' && n === line) return i
      if (c !== '+') o++
      if (c !== '-') n++
    }
    return -1
  }

  function reveal(k, side, line) {
    const f = fileAt(k), s = current.state[k]
    if (!f.expandable) return
    const at = indexOfLine(f, side, line)
    if (at < 0 || s.ranges.some(r => at >= r.start && at < r.end)) return
    const g = DiffRanges.gaps({ ...f, ranges: s.ranges }, STEP).find(x => at >= x.start && at < x.end)
    if (!g) return
    s.ranges = DiffRanges.expand({ ...f, ranges: s.ranges }, g.index, 'all', STEP)
    drawFile(k)
  }

  function jumpTo(k, side, line, count) {
    setCollapsed(k, false)
    for (let n = 0; n < count; n++) reveal(k, side, line + n)
    const rows = current.state[k].rows
    const hit = []
    for (let n = 0; n < count; n++) if (rows && rows[side].has(line + n)) hit.push(rows[side].get(line + n).tr)
    if (!hit.length) {
      current.roots[k].scrollIntoView()
      return
    }
    const r = hit[0].getBoundingClientRect()
    const top = document.getElementById('top').getBoundingClientRect().bottom + 36
    window.scrollBy(0, r.top + r.height / 2 - (top + (window.innerHeight - top) / 2))
    for (const tr of hit) tr.classList.add('dp-flash')
    setTimeout(() => hit.forEach(tr => tr.classList.remove('dp-flash')), 1200)
  }

  function gapButton(g, action, side) {
    const label = { up: `\u2191 ${STEP}`, down: `\u2193 ${STEP}`, all: `Expand all ${plural(g.size, 'line')}` }[action]
    const hint = { up: `Show ${STEP} more lines above`, down: `Show ${STEP} more lines below`, all: `Show all ${plural(g.size, 'hidden line')}` }[action]
    return el('button', { type: 'button', class: 'dp-gap', 'data-gap': g.index, 'data-action': action, 'data-side': side, title: hint, 'aria-label': hint, text: label })
  }

  function addGaps(i) {
    const f = fileAt(i), s = current.state[i], root = current.roots[i]
    if (s.collapsed) return
    const n = s.ranges.length
    const sides = [...root.querySelectorAll(mode === 'split' ? '.d2h-file-side-diff' : '.d2h-file-diff')]
      .map(scope => [...scope.querySelectorAll('tr')].filter(tr => tr.querySelector('td.d2h-info')))
    for (const g of DiffRanges.gaps({ ...f, ranges: s.ranges }, STEP)) {
      const bars = sides.map((_, side) => el('span', { class: 'dp-gapbar' }, ...g.actions.map(a => gapButton(g, a, side))))
      if (g.index === n) {
        root.querySelector('.d2h-file-wrapper').append(el('div', { class: 'dp-tail' }, ...bars.map(bar => el('div', {}, bar))))
        continue
      }
      sides.forEach((rows, side) => {
        const line = rows[g.index] && rows[g.index].querySelector('.d2h-code-line, .d2h-code-side-line')
        if (line) line.prepend(bars[side])
      })
    }
  }

  function applyGap(i, index, action) {
    const s = current.state[i]
    s.ranges = DiffRanges.expand({ ...fileAt(i), ranges: s.ranges }, index, action, STEP)
    drawFile(i)
  }

  function setCollapsed(i, collapsed) {
    const s = current.state[i]
    s.collapsed = collapsed
    if (needsDraw(i)) drawFile(i)
    else syncToggle(i)
  }

  function anchor(run) {
    const barBottom = document.getElementById('top').getBoundingClientRect().bottom
    const top = current.roots.find((r, i) => fileAt(i) && r.getBoundingClientRect().bottom > barBottom)
    const before = top && top.getBoundingClientRect().top
    run()
    if (top) window.scrollBy(0, top.getBoundingClientRect().top - before)
  }

  function setMode(next) {
    mode = next
    for (const b of document.querySelectorAll('#mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
    anchor(() => current.files.forEach((_, i) => drawFile(i)))
  }

  function setShowMoves(on) {
    showMoves = on
    const line = document.getElementById('dp-marks')
    if (line) line.hidden = !on
    anchor(() => current.files.forEach((_, i) => drawFile(i)))
  }

  function setHideWs(on) {
    hideWs = on
    anchor(() => {
      for (const i of Object.keys(current.whitespace).map(Number)) {
        const f = fileAt(i)
        current.roots[i].hidden = !f
        if (!f) continue
        current.state[i].ranges = f.ranges
        drawFile(i)
      }
      buildTotals(document.getElementById('totals'))
      const list = document.getElementById('files')
      if (list) buildList(list)
    })
  }

  function buildView(v) {
    const box = el('div', { id: 'view' })
    if (!v.files.length) {
      box.append(el('p', { id: 'empty', text: 'No changes' }))
      return box
    }
    const prev = current
    current = v
    const list = payload.summary === 'hidden' ? null : buildList()
    if (list && payload.summary === 'open') list.open = true
    for (const part of [buildTotals(), list]) if (part) box.append(part)
    current = prev
    const main = el('main', { id: 'diffs' })
    v.files.forEach((f, i) => {
      const root = el('section', { class: 'dp-file', id: 'dp-file-' + i, 'data-index': i, 'data-path': f.path }, el('div', { class: 'dp-diff' }))
      v.roots.push(root)
      main.append(root)
    })
    box.append(main)
    return box
  }

  function show(key) {
    const next = views.get(key)
    if (!next || next === current) return
    const old = document.getElementById('view')
    const prevList = old.querySelector('#files')
    current = next
    if (!next.el) next.el = buildView(next)
    const list = next.el.querySelector('#files')
    if (list && prevList) list.open = prevList.open
    old.replaceWith(next.el)
    const line = next.el.querySelector('#dp-marks')
    if (line) line.hidden = !showMoves
    next.files.forEach((_, i) => {
      if (needsDraw(i)) drawFile(i)
    })
    document.getElementById('dp-nav').hidden = !key
    document.getElementById('dp-viewing').textContent = key ? next.label : ''
    for (const b of document.querySelectorAll('.dp-pick')) b.setAttribute('aria-pressed', String(b.dataset.sha === key))
    const ws = document.getElementById('hide-ws')
    if (ws) {
      ws.disabled = !!key
      ws.title = key ? 'Not available for a single commit' : ''
    }
  }

  function build() {
    const app = document.getElementById('app')
    const modes = el('div', { id: 'mode', role: 'group', 'aria-label': 'Diff view' })
    for (const [m, text] of [['unified', 'Unified'], ['split', 'Split']]) {
      modes.append(el('button', { type: 'button', 'data-mode': m, 'aria-pressed': String(m === mode), text }))
    }
    const controls = el('div', { id: 'controls' })
    const hasMarks = fs => fs.some(f => f && f.marks.length)
    if (hasMarks(payload.files.concat(Object.values(payload.whitespace), perCommit ? payload.commits.flatMap(c => c.files) : []))) {
      const box = el('input', { type: 'checkbox', id: 'show-moves' })
      box.checked = true
      box.addEventListener('change', () => setShowMoves(box.checked))
      controls.append(el('label', {}, box, ' Show moves'))
    }
    if (Object.keys(payload.whitespace).length) {
      const box = el('input', { type: 'checkbox', id: 'hide-ws' })
      box.addEventListener('change', () => setHideWs(box.checked))
      controls.append(el('label', {}, box, ' Hide whitespace'))
    }
    controls.append(modes)
    const nav = el('div', { id: 'dp-nav', hidden: '' }, el('span', { id: 'dp-viewing', class: 'dp-viewing' }), el('button', { type: 'button', id: 'dp-all', text: '\u2190 All changes' }))
    const bar = el('header', { id: 'top' }, el('h1', { text: payload.title }), nav, controls)
    app.append(bar)
    const setTop = () => document.documentElement.style.setProperty('--dp-top', bar.offsetHeight + 'px')
    setTop()
    new ResizeObserver(setTop).observe(bar)
    if (perCommit) {
      for (const c of payload.commits) makeView(c.sha, c.files, {}).label = c.sha + ' ' + c.subject
    }
    if (!current.files.length) {
      app.append(el('p', { id: 'empty', text: 'No changes' }))
      return
    }
    const commits = buildCommits()
    if (commits) app.append(commits)
    current.el = buildView(current)
    app.append(current.el)
    current.files.forEach((_, i) => drawFile(i))

    app.addEventListener('click', e => {
      const t = e.target
      const m = t.closest('#mode button[data-mode]')
      if (m) {
        if (m.dataset.mode !== mode) setMode(m.dataset.mode)
        return
      }
      const pick = t.closest('.dp-pick')
      if (pick) {
        show(current.key === pick.dataset.sha ? '' : pick.dataset.sha)
        return
      }
      if (t.closest('#dp-all')) {
        show('')
        return
      }
      const link = t.closest('#files a[data-index]')
      if (link) {
        setCollapsed(+link.dataset.index, false)
        return
      }
      const root = t.closest('.dp-file')
      if (!root) return
      const i = +root.dataset.index
      if (t.closest('.dp-toggle')) setCollapsed(i, !current.state[i].collapsed)
      const mark = t.closest('button.dp-chip')
      if (mark) jumpTo(+mark.dataset.target, mark.dataset.side, +mark.dataset.line, +mark.dataset.count)
      const gap = t.closest('button[data-gap]')
      if (gap) applyGap(i, +gap.dataset.gap, gap.dataset.action)
    })
    app.addEventListener('change', e => {
      const box = e.target.closest('.dp-viewed input')
      if (!box) return
      const i = +box.closest('.dp-file').dataset.index
      current.state[i].viewed = box.checked
      setCollapsed(i, box.checked)
    })
  }

  build()
})()
