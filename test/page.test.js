const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright-core')
const { isTest } = require('../src/classify')

const BIN = path.join(__dirname, '..', 'bin', 'diff2html.js')
const NAME = 'Korean 한글.txt'
let dir, out, browser

const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
const w = (f, s) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true })
  fs.writeFileSync(path.join(dir, f), s)
}
const lines = (n, edit = {}) => Array.from({ length: n }, (_, i) => edit[i + 1] || 'line ' + (i + 1)).join('\n') + '\n'
const cli = (args, opts = {}) => spawnSync('node', [BIN, ...args], { cwd: dir, encoding: 'utf8', ...opts })
const gen = (name, args, opts) => {
  const file = path.join(out, name + '.html')
  const r = cli(['-F', file, ...args], opts)
  assert.equal(r.status, 0, r.stderr)
  return file
}

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'page-repo-'))
  out = fs.mkdtempSync(path.join(os.tmpdir(), 'page-out-'))
  git('init', '-q', '-b', 'main')
  w('a.py', lines(70))
  w('tests/test_a.py', lines(30))
  w('old.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n')
  w('bin.dat', Buffer.from([0, 1, 2, 3]))
  w('gone.txt', 'bye\n')
  w('x.txt', 'x\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  w('a.py', lines(70, { 5: 'line five CHANGED', 40: 'line forty CHANGED' }))
  w('tests/test_a.py', lines(30, { 15: 'test CHANGED' }))
  fs.renameSync(path.join(dir, 'old.txt'), path.join(dir, 'new.txt'))
  w('bin.dat', Buffer.from([0, 9, 9, 9, 9]))
  w('added.txt', '</script><b>$&\n')
  w(NAME, 'hello\n')
  fs.rmSync(path.join(dir, 'gone.txt'))
  git('add', '-A')
  git('commit', '-q', '-m', 'feat: first\n\nwhy <b>bold</b>')
  w('x.txt', 'y\n')
  git('commit', '-q', '-am', 'second')
  browser = await chromium.launch({ channel: 'chrome' })
})
after(async () => {
  if (browser) await browser.close()
  fs.rmSync(dir, { recursive: true, force: true })
  fs.rmSync(out, { recursive: true, force: true })
})

async function open(file) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
  const bad = []
  page.on('pageerror', e => bad.push(String(e)))
  page.on('request', r => { if (!r.url().startsWith('file:')) bad.push(r.url()) })
  await page.goto('file://' + file)
  await page.waitForSelector('.dp-file, #empty')
  page.bad = bad
  return page
}
const file = (p, name) => p.locator(`.dp-file[data-path="${name}"]`)
const visibleRows = (p, name) => file(p, name).locator('.d2h-code-line-ctn:visible').count()
const texts = (p, sel) => p.locator(sel).allTextContents()

test('totals split code and tests', async () => {
  const range = ['HEAD~2..HEAD']
  const page = await open(gen('totals', ['--', ...range]))
  const sum = { code: [0, 0, 0], tests: [0, 0, 0] }
  const num = execFileSync('git', ['-C', dir, 'diff', '--numstat', '-z', '-M', ...range], { encoding: 'utf8' }).split('\0')
  for (let i = 0; i < num.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t(.*)$/.exec(num[i])
    if (!m) continue
    let p = m[3]
    if (!p) { p = num[i + 2]; i += 2 }
    const g = sum[isTest(p) ? 'tests' : 'code']
    g[0] += m[1] === '-' ? 0 : +m[1]
    g[1] += m[2] === '-' ? 0 : +m[2]
    g[2]++
  }
  const fmt = ([a, d, n]) => `+${a} −${d} · ${n} ${n === 1 ? 'file' : 'files'}`
  const total = [0, 1, 2].map(i => sum.code[i] + sum.tests[i])
  const t = g => page.locator(`#totals [data-group=${g}]`).innerText()
  assert.match(await t('code'), new RegExp(fmt(sum.code).replace(/[+·]/g, '\\$&')))
  assert.match(await t('tests'), new RegExp(fmt(sum.tests).replace(/[+·]/g, '\\$&')))
  assert.match(await t('total'), new RegExp(fmt(total).replace(/[+·]/g, '\\$&')))
  assert.deepEqual(page.bad, [])
  await page.close()
})

test('collapsed files open on click, tests start collapsed', async () => {
  const f = gen('collapse', ['--', 'HEAD~2..HEAD'])
  const page = await open(f)
  const t = file(page, 'tests/test_a.py')
  assert.equal(await t.locator('.dp-toggle').getAttribute('aria-expanded'), 'false')
  assert.equal(await visibleRows(page, 'tests/test_a.py'), 0)
  await t.locator('.dp-toggle').click()
  assert.equal(await t.locator('.dp-toggle').getAttribute('aria-expanded'), 'true')
  assert.ok(await visibleRows(page, 'tests/test_a.py') > 0)
  assert.equal(await file(page, 'a.py').locator('.dp-toggle').getAttribute('aria-expanded'), 'true')
  await t.locator('.dp-toggle').click()
  assert.equal(await visibleRows(page, 'tests/test_a.py'), 0)
  await page.close()

  const p2 = await open(f)
  await p2.locator('#files a', { hasText: 'test_a.py' }).click()
  assert.ok(await visibleRows(p2, 'tests/test_a.py') > 0)
  await p2.close()

  const p3 = await open(gen('nocollapse', ['--no-collapse-tests', '--', 'HEAD~2..HEAD']))
  assert.ok(await visibleRows(p3, 'tests/test_a.py') > 0)
  await p3.close()

  const p4 = await open(gen('glob', ['--collapse', '*.py', '--', 'HEAD~2..HEAD']))
  assert.equal(await file(p4, 'a.py').locator('.dp-toggle').getAttribute('aria-expanded'), 'false')
  await p4.close()
})

test('expanding reveals lines', async () => {
  const page = await open(gen('expand', ['-s', 'side', '--', 'HEAD~2..HEAD']))
  const a = file(page, 'a.py')
  assert.equal(await a.getByText('line 20', { exact: true }).count(), 0)
  await a.locator('button[data-gap="1"][data-action=up]').first().click()
  assert.ok(await a.getByText('line 20', { exact: true }).first().isVisible())
  await a.locator('button[data-gap="1"][data-action=all]').first().click()
  assert.equal(await a.locator('button[data-action=up]').count(), 0)
  assert.deepEqual(await a.locator('button[data-gap="1"][data-action=all]').allInnerTexts(), ['Expand all 27 lines', 'Expand all 27 lines'])
  const tops = side => a.locator(`.d2h-file-side-diff >> nth=${side}`).locator('tr').evaluateAll(trs => trs.map(t => Math.round(t.getBoundingClientRect().top)))
  const left = await tops(0), right = await tops(1)
  assert.ok(left.length > 40)
  assert.deepEqual(left, right)
  assert.deepEqual(page.bad, [])
  await page.close()
})

test('split view has working expand buttons on both sides', async () => {
  const page = await open(gen('sides', ['-s', 'side', '--', 'HEAD~2..HEAD']))
  const a = file(page, 'a.py')
  const acts = side => a.locator(`button[data-side="${side}"]`).evaluateAll(bs => bs.map(b => b.dataset.gap + b.dataset.action))
  assert.ok((await acts(0)).length > 3)
  assert.deepEqual(await acts(1), await acts(0))
  const middle = await a.evaluate(e => { const r = e.getBoundingClientRect(); return r.left + r.width / 2 })
  for (const x of await a.locator('button[data-side="1"]').evaluateAll(bs => bs.map(b => b.getBoundingClientRect().left))) assert.ok(x > middle)
  await a.locator('button[data-side="1"][data-gap="1"][data-action=up]').click()
  assert.ok(await a.getByText('line 20', { exact: true }).first().isVisible())
  assert.equal(await page.evaluate(() => document.activeElement.dataset.side), '1')
  await a.locator('button[data-side="1"][data-gap="2"][data-action=down]').click()
  assert.ok(await a.getByText('line 63', { exact: true }).first().isVisible())
  await page.close()
})

test('gap buttons follow the size rules', async () => {
  const page = await open(gen('gaps', ['--', 'HEAD~2..HEAD']))
  const a = file(page, 'a.py')
  const acts = i => a.locator(`button[data-gap="${i}"]`).evaluateAll(bs => bs.map(b => b.dataset.action))
  assert.deepEqual(await acts(1), ['up', 'down', 'all'])
  assert.deepEqual(await acts(2), ['down', 'all'])
  assert.equal(await a.locator('button[data-gap="2"][data-action=all]').innerText(), 'Expand all 27 lines')
  assert.equal(await a.locator('button[data-gap="1"][data-action=up]').innerText(), '↑ 20')
  assert.equal(await a.locator('button[data-gap="1"][data-action=down]').innerText(), '↓ 20')
  await a.locator('button[data-gap="2"][data-action=down]').click()
  assert.deepEqual(await acts(2), ['all'])
  assert.equal(await a.locator('button[data-gap="2"]').innerText(), 'Expand all 7 lines')
  assert.ok(await a.getByText('line 63', { exact: true }).first().isVisible())
  await page.close()
})

test('switching view keeps state', async () => {
  const page = await open(gen('switch', ['-s', 'side', '--', 'HEAD~2..HEAD']))
  const a = file(page, 'a.py')
  await a.locator('button[data-gap="1"][data-action=up]').first().click()
  await file(page, 'tests/test_a.py').locator('.dp-toggle').click()
  await file(page, 'tests/test_a.py').locator('.dp-toggle').click()
  await file(page, 'added.txt').locator('.dp-viewed input').check()
  assert.equal(await file(page, 'added.txt').locator('.dp-toggle').getAttribute('aria-expanded'), 'false')
  const state = () => page.evaluate(() => [...document.querySelectorAll('.dp-file')].map(f => [
    f.dataset.path, f.querySelector('.dp-toggle').getAttribute('aria-expanded'), f.querySelector('.dp-viewed input').checked,
    [...new Set([...f.querySelectorAll('.d2h-code-line-ctn')].filter(e => e.offsetParent && e.textContent).map(e => e.textContent))].sort().join('|'),
  ]))
  await a.scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollBy(0, 150))
  const topBefore = await page.evaluate(() => { const f = [...document.querySelectorAll('.dp-file')].find(e => e.getBoundingClientRect().bottom > 0); return [f.dataset.path, Math.round(f.getBoundingClientRect().top)] })
  const before = await state()
  assert.equal(await page.locator('.d2h-file-side-diff').count() > 0, true)
  await page.locator('#mode button[data-mode=unified]').click()
  assert.equal(await page.locator('#mode button[data-mode=unified]').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.d2h-file-side-diff').count(), 0)
  const topAfter = await page.evaluate(([p]) => { const f = document.querySelector(`.dp-file[data-path="${p}"]`); return [p, Math.round(f.getBoundingClientRect().top)] }, topBefore)
  assert.deepEqual(await state(), before)
  assert.ok(Math.abs(topAfter[1] - topBefore[1]) <= 2, `${topBefore} -> ${topAfter}`)
  await page.locator('#mode button[data-mode=split]').click()
  assert.deepEqual(await state(), before)
  await page.locator('#mode button[data-mode=unified]').click()
  await file(page, 'tests/test_a.py').locator('.dp-toggle').click()
  assert.equal(await page.locator('.dp-file[data-path="tests/test_a.py"] .d2h-file-side-diff').count(), 0)
  assert.ok(await visibleRows(page, 'tests/test_a.py') > 0)
  assert.deepEqual(page.bad, [])
  await page.close()
})

test('commit messages', async () => {
  const p = await open(gen('commits', ['--', 'HEAD~2..HEAD']))
  assert.deepEqual(await texts(p, '#commits .dp-commit .dp-subject'), ['feat: first', 'second'])
  const above = await p.evaluate(() => document.querySelector('#commits').compareDocumentPosition(document.querySelector('#totals')) & Node.DOCUMENT_POSITION_FOLLOWING)
  assert.ok(above)
  assert.equal(await p.getByText('why <b>bold</b>').isVisible(), false)
  await p.locator('#commits .dp-commit summary', { hasText: 'feat: first' }).click()
  assert.ok(await p.getByText('why <b>bold</b>').isVisible())
  assert.equal(await p.locator('#commits b').count(), 0)
  await p.close()

  const one = await open(gen('one', ['--', 'HEAD~2..HEAD~1']))
  assert.ok(await one.getByText('why <b>bold</b>').isVisible())
  await one.close()

  w('x.txt', 'dirty\n')
  const dirty = await open(gen('dirty', ['--', 'HEAD~1']))
  git('checkout', '-q', 'x.txt')
  assert.deepEqual(await texts(dirty, '#commits .dp-commit .dp-subject'), ['second'])
  assert.ok(await dirty.getByText('+ uncommitted changes').isVisible())
  await dirty.close()

  const none = await open(gen('head', ['--', 'HEAD']))
  assert.equal(await none.locator('#commits').count(), 0)
  await none.close()
})

test('PR links in the commit list', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'page-pr-'))
  try {
    const repo = path.join(root, 'repo')
    const bin = path.join(root, 'bin')
    fs.mkdirSync(repo)
    fs.mkdirSync(bin)
    fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
    const g = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a])
    g('init', '-q', '-b', 'main')
    g('remote', 'add', 'origin', 'https://github.com/o/r.git')
    fs.writeFileSync(path.join(repo, 'f.txt'), 'a\n')
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    fs.writeFileSync(path.join(repo, 'f.txt'), 'b\n')
    g('commit', '-q', '-am', 'feat: x (#12)\n\nbody text')
    const file = path.join(root, 'out.html')
    const r = spawnSync('node', [BIN, '-C', repo, '-F', file, '--', 'HEAD~1..HEAD'], { encoding: 'utf8', env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH } })
    assert.equal(r.status, 0, r.stderr)
    const p = await open(file)
    const a = p.locator('#commits a.dp-pr')
    assert.equal(await a.textContent(), '#12')
    assert.equal(await a.getAttribute('href'), 'https://github.com/o/r/pull/12')
    assert.equal(await a.getAttribute('target'), '_blank')
    assert.deepEqual(await texts(p, '#commits .dp-subject'), ['feat: x (#12)'])
    const det = p.locator('#commits details.dp-commit')
    assert.equal(await det.evaluate(d => d.open), true)
    await det.evaluate(d => { d.open = false })
    await a.click()
    assert.equal(await det.evaluate(d => d.open), false)
    await p.close()
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('old calls still work', async () => {
  const f = path.join(out, 'old.html')
  let r = cli(['-s', 'side', '--su', 'open', '-t', 'My <T>', '-F', f, '--', 'HEAD~1'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stdout.trim(), f)
  const page = await open(f)
  assert.equal(await page.title(), 'My <T>')
  assert.equal(await page.locator('h1').innerText(), 'My <T>')
  assert.equal(await page.locator('#mode button[data-mode=split]').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('#files').getAttribute('open'), '')
  await page.close()

  const patch = execFileSync('git', ['-C', dir, 'diff', 'HEAD~2..HEAD~1'], { encoding: 'utf8' })
  const fin = path.join(out, 'stdin.html')
  r = cli(['-i', 'stdin', '-s', 'side', '-F', fin], { input: patch })
  assert.equal(r.status, 0, r.stderr)
  const p2 = await open(fin)
  assert.equal(await p2.locator('[data-gap]').count(), 0)
  assert.match(await p2.locator('#totals [data-group=total]').innerText(), /files/)
  assert.equal(await p2.locator('#commits').count(), 0)
  await p2.close()

  const pf = path.join(out, 'p.patch')
  fs.writeFileSync(pf, patch)
  r = cli(['-i', 'file', '-F', path.join(out, 'file.html'), pf])
  assert.equal(r.status, 0, r.stderr)

  r = cli(['-o', 'stdout', '--su', 'hidden', '--', 'HEAD~1'])
  assert.equal(r.status, 0)
  assert.match(r.stdout, /^<!doctype html>/i)
  assert.doesNotMatch(r.stdout, /id="files"/)

  r = cli(['--version'])
  assert.match(r.stdout, /^\d+\.\d+\.\d+/)
  r = cli(['--help'])
  assert.equal(r.status, 0)
  assert.match(r.stdout, /--collapse/)

  r = cli(['--lm', 'words'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /npx diff2html-cli/)
  r = cli(['-f', 'json'])
  assert.equal(r.status, 1)
  r = cli(['--', 'nosuchrev'])
  assert.equal(r.status, 1)
})

test('git args: the first -- is dropped only when nothing precedes it', async () => {
  let r = cli(['-o', 'stdout', 'HEAD~2', '--', 'a.py'])
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /"path":"a\.py"/)
  assert.doesNotMatch(r.stdout, /"path":"added\.txt"/)
  r = cli(['-o', 'stdout', '--', 'HEAD~2', '--', 'a.py'])
  assert.equal(r.status, 0, r.stderr)
  assert.doesNotMatch(r.stdout, /"path":"added\.txt"/)
})

test('preview opens a temp file through open', () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'page-bin-'))
  const log = path.join(bin, 'log')
  fs.writeFileSync(path.join(bin, 'open'), `#!/bin/sh\nprintf '%s' "$1" > "${log}"\n`, { mode: 0o755 })
  const r = cli(['--', 'HEAD~1'], { env: { ...process.env, PATH: bin + path.delimiter + process.env.PATH } })
  assert.equal(r.status, 0, r.stderr)
  const opened = fs.readFileSync(log, 'utf8')
  assert.match(opened, /\.html$/)
  assert.match(fs.readFileSync(opened, 'utf8'), /^<!doctype html>/i)
  fs.rmSync(bin, { recursive: true, force: true })
  fs.rmSync(path.dirname(opened), { recursive: true, force: true })
})

test('no changes page', async () => {
  const page = await open(gen('empty', ['--', 'HEAD']))
  assert.match(await page.locator('#empty').innerText(), /No changes/)
  await page.close()
})

test('odd files render', async () => {
  const page = await open(gen('odd', ['--', 'HEAD~2..HEAD']))
  for (const p of ['new.txt', 'bin.dat', 'added.txt', 'gone.txt', NAME]) {
    const f = file(page, p)
    assert.equal(await f.count(), 1, p)
    assert.ok(await f.locator('.d2h-file-header').isVisible(), p)
    assert.equal(await f.locator('[data-gap]').count(), 0, p)
  }
  assert.match(await file(page, 'bin.dat').innerText(), /Binary file/)
  assert.match(await file(page, 'new.txt').innerText(), /File without changes/)
  assert.ok(await page.getByText('</script><b>$&', { exact: true }).isVisible())
  assert.equal(await page.locator('b').count(), 0)
  assert.equal(await file(page, NAME).locator('.d2h-file-name').innerText(), NAME)
  assert.deepEqual(page.bad, [])
  await page.close()
})

test('long names do not scroll the page sideways', async () => {
  const long = 'deep/' + 'very-long-directory-name/'.repeat(8) + 'file.txt'
  w(long, 'x\n')
  git('add', '-A')
  git('commit', '-q', '-m', 'S'.repeat(300))
  const page = await open(gen('long', ['--', 'HEAD~1..HEAD']))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  await page.close()
})

test('changed lines have no highlight.js background band', async () => {
  const f = gen('bg', ['--', 'HEAD~3..HEAD'])
  for (const colorScheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ colorScheme })
    const page = await ctx.newPage()
    await page.goto('file://' + f)
    const bg = await page.locator('.dp-file[data-path="a.py"] td.d2h-ins .d2h-code-line-ctn').first().evaluate(e => getComputedStyle(e).backgroundColor)
    assert.equal(bg, 'rgba(0, 0, 0, 0)', colorScheme)
    await ctx.close()
  }
})

test('file headers stick below the toolbar, also after jumps and view switches', async () => {
  const f = gen('sticky', ['-t', 'A very long title '.repeat(12), '--', 'HEAD~3..HEAD'])
  const page = await browser.newPage({ viewport: { width: 700, height: 600 } })
  await page.goto('file://' + f)
  const a = file(page, 'a.py')
  await a.locator('button[data-action=all]').first().click()
  await a.locator('button[data-action=all]').first().click()
  await a.locator('button[data-action=all]').first().click()
  const gap = () => page.evaluate(() => {
    const bar = document.getElementById('top').getBoundingClientRect().bottom
    const h = document.querySelector('.dp-file[data-path="a.py"] .d2h-file-header').getBoundingClientRect().top
    return [Math.round(bar), Math.round(h)]
  })
  assert.ok((await gap())[0] > 60)
  await page.evaluate(() => window.scrollTo(0, document.querySelector('.dp-file[data-path="a.py"]').getBoundingClientRect().top + scrollY + 500))
  let [bar, h] = await gap()
  assert.ok(Math.abs(h - bar) <= 1, `${bar} ${h}`)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.locator('#files a', { hasText: /^a\.py$/ }).click()
  ;[bar, h] = await gap()
  assert.ok(Math.abs(h - bar) <= 1, `jump ${bar} ${h}`)
  await page.evaluate(() => window.scrollTo(0, document.querySelector('.dp-file[data-path="a.py"]').getBoundingClientRect().top + scrollY + 500))
  const before = await page.evaluate(() => document.querySelector('.dp-file[data-path="a.py"]').getBoundingClientRect().top)
  await page.locator('#mode button[data-mode=split]').click()
  const after = await page.evaluate(() => document.querySelector('.dp-file[data-path="a.py"]').getBoundingClientRect().top)
  assert.ok(Math.abs(after - before) <= 2, `${before} ${after}`)
  ;[bar, h] = await gap()
  assert.ok(Math.abs(h - bar) <= 1, `switch ${bar} ${h}`)
  await page.close()
})

test('errors other than git ones are printed', () => {
  const r = cli(['-i', 'file', 'nope.patch'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /nope\.patch/)
  const w2 = cli(['-F', path.join(out, 'no', 'such', 'dir.html'), '--', 'HEAD~1'])
  assert.equal(w2.status, 1)
  assert.match(w2.stderr, /dir\.html/)
})

test('counts are coloured and text is unchanged', async () => {
  const page = await open(gen('colour', ['--', 'HEAD~3..HEAD']))
  assert.equal(await page.locator('#totals [data-group=total] .dp-add').count(), 1)
  assert.equal(await page.locator('#files .dp-counts .dp-del').first().innerText().then(t => t[0]), '\u2212')
  assert.match(await page.locator('.dp-file[data-path="a.py"] .dp-counts').innerText(), /^\+\d+ \u2212\d+$/)
  assert.notEqual(await page.locator('.dp-add').first().evaluate(e => getComputedStyle(e).color), await page.locator('.dp-del').first().evaluate(e => getComputedStyle(e).color))
  await page.close()
})

test('hide whitespace checkbox', async () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'page-ws-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', wsDir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const put = (f, s) => fs.writeFileSync(path.join(wsDir, f), s)
    g('init', '-q', '-b', 'main')
    put('a-ws.js', lines(60))
    put('mix.txt', lines(60))
    put('plain.txt', lines(150))
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    put('a-ws.js', lines(60).replace(/^(?=.)/gm, '  '))
    put('mix.txt', lines(60, { 10: '    line 10', 30: 'changed 30' }))
    put('plain.txt', lines(150).replace(/line/g, 'edit'))
    g('commit', '-q', '-am', 'change')
    const run = (name, extra = []) => {
      const f = path.join(out, name + '.html')
      const r = spawnSync('node', [BIN, '-C', wsDir, '-F', f, ...extra, '--', 'HEAD~1..HEAD'], { encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      return f
    }
    const page = await open(run('ws'))
    const box = page.locator('#top').getByLabel('Hide whitespace')
    assert.equal(await box.isChecked(), false)
    const total = () => page.locator('#totals [data-group=total]').innerText()
    assert.match(await total(), /3 files/)
    await page.setViewportSize({ width: 1400, height: 500 })
    const ws = file(page, 'a-ws.js'), mix = file(page, 'mix.txt')
    await page.evaluate(() => {
      const bar = document.getElementById('top').getBoundingClientRect().bottom
      scrollTo(0, document.querySelector('.dp-file[data-path="a-ws.js"]').getBoundingClientRect().bottom + scrollY - bar - 5)
    })
    const top = () => mix.evaluate(e => e.getBoundingClientRect().top)
    const before = await top();
    await box.check()
    assert.ok(Math.abs(await top() - before) < 40, `jump ${before} ${await top()}`)
    assert.equal(await ws.isHidden(), true)
    assert.match(await total(), /2 files/)
    assert.equal(await page.locator('#files a', { hasText: 'a-ws.js' }).count(), 0)
    assert.equal(await mix.locator('td.d2h-ins .d2h-code-line-ctn').count(), 1)
    await mix.locator('button[data-action=all]').first().click()
    assert.ok((await texts(page, '.dp-file[data-path="mix.txt"] .d2h-code-line-ctn')).some(t => t.includes('    line 10')))
    await page.locator('#mode button[data-mode=split]').click()
    assert.equal(await mix.locator('td.d2h-ins .d2h-code-line-ctn').count(), 1)
    await box.uncheck()
    assert.equal(await ws.isVisible(), true)
    assert.match(await total(), /3 files/)
    assert.equal(await page.locator('#files a', { hasText: 'a-ws.js' }).count(), 1)
    assert.deepEqual(page.bad, [])
    await page.close()

    const hidden = await open(run('ws-hidden', ['--su', 'hidden']))
    await hidden.locator('#hide-ws').check()
    await hidden.locator('#hide-ws').uncheck()
    assert.deepEqual(hidden.bad, [])
    await hidden.close()

    put('a-ws.js', lines(60))
    g('commit', '-q', '-am', 'back')
    put('a-ws.js', lines(60).replace(/^(?=.)/gm, '\t'))
    g('commit', '-q', '-am', 'reindent only')
    const only = await open(run('ws-only'))
    await only.locator('#hide-ws').check()
    assert.match(await only.locator('#totals [data-group=total]').innerText(), /0 files/)
    assert.deepEqual(only.bad, [])
    await only.close()
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true })
  }
  const plain = await open(gen('no-ws', ['--', 'HEAD~1..HEAD']))
  assert.equal(await plain.locator('#top input[type=checkbox]').count(), 0)
  await plain.close()
  const piped = path.join(out, 'piped.html')
  const r = cli(['-i', 'stdin', '-F', piped], { input: git('diff', 'HEAD~1..HEAD') })
  assert.equal(r.status, 0, r.stderr)
  const p2 = await open(piped)
  assert.equal(await p2.locator('#top input[type=checkbox]').count(), 0)
  await p2.close()
})
