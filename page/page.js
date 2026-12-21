;(function () {
  const payload = JSON.parse(document.getElementById('payload').textContent)
  const STEP = 20
  const perCommit = payload.commits.length > 0 && !!payload.commits[0].files
  const views = new Map()
  let mode = payload.style
  let hideWs = false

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
    return box
  }

  function buildList(box = el('details', { id: 'files' })) {
    const all = visible()
    box.replaceChildren(el('summary', { text: `Files changed (${all.length})` }))
    for (const [name, isTest] of [['Code', false], ['Tests', true]]) {
      const ul = el('ul')
      for (const [f, i] of all) {
        if (f.test === isTest) ul.append(el('li', {}, el('a', { href: '#dp-file-' + i, 'data-index': i, text: f.path }), ' ', counts(f.meta.addedLines, f.meta.deletedLines)))
      }
      if (ul.children.length) box.append(el('h3', { text: name }), ul)
    }
    return box
  }

  function needsDraw(i) {
    const s = current.state[i]
    return !s.drawn || s.drawn.mode !== mode || (!s.collapsed && !s.drawn.full)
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
    s.drawn = { mode, full: !s.collapsed }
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

  function decorate(i) {
    const f = fileAt(i), s = current.state[i], root = current.roots[i]
    const header = root.querySelector('.d2h-file-header')
    const toggle = el('button', { type: 'button', class: 'dp-toggle', 'aria-label': 'Show or hide ' + f.path, title: 'Show or hide ' + f.path })
    header.prepend(toggle)
    const label = header.querySelector('.d2h-file-collapse')
    label.classList.add('dp-viewed')
    const box = label.querySelector('input')
    box.checked = s.viewed
    header.insertBefore(counts(f.meta.addedLines, f.meta.deletedLines), label)
    syncToggle(i)
    addGaps(i)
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
