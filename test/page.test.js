const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright-core')
const { isTest } = require('../src/classify')

const BIN = path.join(__dirname, '..', 'bin', 'git-diff-page.js')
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
  assert.equal(await page.locator('#show-moves, svg.dp-arrows').count(), 0)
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

test('--no-pr never calls gh and leaves out PR and commit links', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'page-nopr-'))
  try {
    const called = path.join(root, 'called')
    const reply = '{"data":{"repository":{"c0":{"associatedPullRequests":{"nodes":[]}}}}}'
    fs.writeFileSync(path.join(root, 'gh'), `#!/bin/sh\ntouch '${called}'\necho '${reply}'\n`, { mode: 0o755 })
    const g = (...a) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a])
    g('init', '-q', '-b', 'main')
    g('remote', 'add', 'origin', 'https://github.com/o/r.git')
    g('commit', '-q', '--allow-empty', '-m', 'base')
    g('commit', '-q', '--allow-empty', '-m', 'feat: x (#12)')
    const run = (...flags) => spawnSync('node', [BIN, '-C', root, '-o', 'stdout', ...flags, '--', 'HEAD~1..HEAD'], { encoding: 'utf8', env: { ...process.env, PATH: root + path.delimiter + process.env.PATH } })

    const off = run('--no-pr')
    assert.equal(off.status, 0, off.stderr)
    assert.equal(fs.existsSync(called), false)
    assert.doesNotMatch(off.stdout, /github\.com\/o\/r\//)

    const on = run()
    assert.equal(fs.existsSync(called), true)
    assert.match(on.stdout, /github\.com\/o\/r\/commit\//)
    assert.match(on.stdout, /github\.com\/o\/r\/pull\/12/)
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

test('click a commit to view only its diff', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-pick-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const put = (f, s) => fs.writeFileSync(path.join(d, f), s)
    g('init', '-q', '-b', 'main')
    put('ws.js', lines(40))
    put('other.txt', lines(40))
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    put('ws.js', lines(40).replace(/^(?=.)/gm, '  '))
    put('other.txt', lines(40, { 3: 'changed 3' }))
    g('commit', '-q', '-am', 'first commit')
    put('third.txt', 'new\n')
    g('add', '.')
    g('commit', '-q', '-m', 'second commit')
    const f = path.join(out, 'pick.html')
    const r = spawnSync('node', [BIN, '-C', d, '-F', f, '--', 'HEAD~2..HEAD'], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const page = await open(f)
    const paths = () => texts(page, '#files a')
    assert.equal((await paths()).length, 3)
    await file(page, 'other.txt').locator('.dp-viewed input').check()
    await page.locator('#top').getByLabel('Hide whitespace').check()
    await page.locator('.dp-pick', { hasText: 'second commit' }).click()
    assert.deepEqual(await paths(), ['third.txt'])
    assert.equal(await page.locator('.dp-file').count(), 1)
    assert.equal(await page.locator('#dp-nav').isVisible(), true)
    assert.match(await page.locator('.dp-viewing').innerText(), /second commit/)
    assert.equal(await page.locator('#hide-ws').isDisabled(), true)
    await page.locator('#mode button[data-mode=split]').click()
    assert.equal(await page.locator('.dp-file .d2h-file-side-diff').count() > 0, true)
    await page.locator('#dp-all').click()
    assert.equal(await page.locator('#dp-nav').isHidden(), true)
    assert.equal(await page.locator('#hide-ws').isEnabled(), true)
    assert.equal(await page.locator('#hide-ws').isChecked(), true)
    assert.equal((await paths()).length, 2)
    assert.equal(await file(page, 'other.txt').locator('.dp-viewed input').isChecked(), true)
    await page.locator('.dp-pick', { hasText: 'first commit' }).click()
    await page.locator('.dp-pick', { hasText: 'first commit' }).click()
    assert.equal(await page.locator('#dp-nav').isHidden(), true)
    assert.deepEqual(page.bad, [])
    await page.close()
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})

test('moved and copied code is drawn with arrows and chips', async () => {
  const mcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'page-mc-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', mcDir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const put = (f, s) => fs.writeFileSync(path.join(mcDir, f), s)
    const fill = (tag, n) => Array.from({ length: n }, (_, i) => `const ${tag}${i} = makeSomethingUnique(${i});`).join('\n') + '\n'
    const blk = tag => [
      `export function ${tag}Handler(request, response) {`,
      `  const ${tag}Body = parseIncomingPayload(request, "${tag}");`,
      `  if (!${tag}Body) return response.status(400).end();`,
      `  const ${tag}Result = processEverythingCarefully(${tag}Body);`,
      `  response.json(${tag}Result);`,
      '}',
    ].join('\n') + '\n'
    const fn = pad => [
      'function computeTotal(items) {',
      '  const total = items.reduce((a, b) => a + b.price, 0);',
      '  if (total > 1000) {',
      '    applyDiscountToEveryItem(items);',
      '  }',
      '  const tax = calculateTaxForRegion(total);',
      '  logger.info("computed total", total, tax);',
      '  return total + tax;',
      '}',
    ].map(l => pad + l).join('\n') + '\n'
    const block = [
      'export function loadSettings(path) {',
      '  const raw = readFileSync(path, "utf8");',
      '  const parsed = JSON.parse(raw);',
      '  validateSettingsShape(parsed);',
      '  return parsed;',
      '}',
    ].join('\n') + '\n'
    g('init', '-q', '-b', 'main')
    put('a.js', fill('a', 40) + fn('') + fill('x', 40))
    put('b.js', fill('b', 60))
    put('c.js', fill('c', 5) + block)
    put('d.js', fill('d', 60))
    put('e.js', fill('e', 20))
    put('f.js', fill('f', 10) + blk('alpha') + fill('g', 10) + blk('beta') + fill('h', 10))
    put('g.js', blk('gamma') + fill('k', 40))
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    put('e.js', fill('e', 20).replace(/$/gm, ' '))
    put('a.js', fill('a', 40) + fill('x', 40))
    put('b.js', fill('b', 60) + fn('    ') + 'const onlyPlain = 1;\n')
    put('c.js', fill('c', 5) + block + 'const touched = 1\n')
    put('d.js', fill('d', 60) + block)
    put('f.js', fill('f', 10) + fill('g', 10) + fill('h', 10) + blk('alpha') + blk('beta'))
    put('g.js', blk('gamma') + fill('k', 40) + blk('gamma'))
    g('commit', '-q', '-am', 'move and copy')
    const gen2 = (name, extra = []) => {
      const f = path.join(out, name + '.html')
      const r = spawnSync('node', [BIN, '-C', mcDir, '-F', f, ...extra, '--', 'HEAD~1..HEAD'], { encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      return f
    }
    const sel = '.dp-moved, .dp-copied, .dp-copysrc, svg.dp-arrows, .dp-chip, .dp-has-arrows'
    for (const style of ['line', 'side']) {
      const split = style === 'side'
      const page = await open(gen2('mc-' + style, ['-s', style, '--collapse', 'a.js']))
      const b = file(page, 'b.js'), d = file(page, 'd.js'), f = file(page, 'f.js'), gj = file(page, 'g.js'), a = file(page, 'a.js')

      assert.equal(await b.locator('tr.dp-moved').count(), 9)
      assert.equal(await a.locator('.dp-toggle').getAttribute('aria-expanded'), 'false')
      await b.getByRole('button', { name: '\u2190 Moved from a.js line 41' }).click()
      assert.equal(await a.locator('.dp-toggle').getAttribute('aria-expanded'), 'true')
      const flashed = a.locator('tr.dp-flash')
      assert.equal(await flashed.count(), 9)
      assert.match(await flashed.first().locator('td').first().innerText(), /\b41\b/)
      const box = await flashed.first().boundingBox()
      assert.ok(box.y >= 0 && box.y + box.height <= 900, JSON.stringify(box))
      assert.deepEqual(await a.locator('.dp-chip').allTextContents(), ['\u2192 Moved to b.js line 61'])

      assert.equal(await d.locator('tr.dp-copied').count(), 6)
      assert.equal(await d.locator('tr.dp-moved').count(), 0)
      assert.deepEqual(await d.locator('button.dp-chip').allTextContents(), ['\u2190 Copied from c.js line 6'])
      assert.equal(await d.locator('span.dp-chip').count(), 0)

      assert.equal(await f.locator('path.dp-arrow-moved').count(), 2)
      assert.equal(await f.locator('.dp-chip').count(), 0)
      const rects = await f.locator('path.dp-arrow-moved').evaluateAll(ps => ps.map(p => { const r = p.getBoundingClientRect(); return [r.left, r.right] }))
      if (split) {
        assert.equal(await f.locator('.d2h-file-side-diff').nth(0).locator('tr.dp-moved').count(), 12)
        assert.equal(await f.locator('.d2h-file-side-diff').nth(1).locator('tr.dp-moved').count(), 12)
        const [l, r] = await f.locator('.d2h-file-side-diff').evaluateAll(es => es.map(e => e.getBoundingClientRect()))
        for (const [x0, x1] of rects) assert.ok(x0 >= l.right - 12 && x1 <= r.left + 12, [x0, x1, l.right, r.left].join())
        assert.ok(Math.abs(l.width - r.width) < 1)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      } else {
        assert.equal(await f.locator('tr.dp-moved').count(), 24)
        const left = await f.locator('.d2h-file-diff').evaluate(e => e.getBoundingClientRect().left)
        assert.notEqual(rects[0][0], rects[1][0])
        for (const [, x1] of rects) assert.ok(x1 <= left, [x1, left].join())
      }

      assert.equal(await gj.locator('path.dp-arrow-copied').count(), 0)
      await gj.getByRole('button', { name: '\u2190 Copied from g.js line 1' }).click()
      assert.equal(await gj.locator('path.dp-arrow-copied').count(), 1)
      assert.notEqual(await gj.locator('path.dp-arrow-copied').evaluate(p => getComputedStyle(p).strokeDasharray), 'none')
      assert.equal(await gj.locator('tr.dp-copysrc:not(.dp-peer)').count(), 6)
      assert.equal(await gj.locator('.dp-chip').count(), 0)

      const same = await page.evaluate(() => {
        const bg = e => { const c = getComputedStyle(e); return c.backgroundColor + c.backgroundImage };
        const marks = ['dp-moved', 'dp-copied', 'dp-copysrc'];
        return [...document.querySelectorAll(marks.map(m => `tr.${m} > td`).join())].map(t => {
          const cl = t.parentElement.classList, had = marks.filter(m => cl.contains(m));
          const moved = bg(t);
          cl.remove(...had);
          const plain = bg(t);
          cl.add(...had);
          return [t.className, moved === plain];
        });
      });
      assert.ok(same.some(([c]) => c.includes('d2h-del')) && same.some(([c]) => c.includes('d2h-ins')), JSON.stringify(same));
      assert.deepEqual(same.filter(([, ok]) => !ok), []);
      for (const side of ['d2h-del', 'd2h-ins']) {
        assert.match(await page.locator(`tr.dp-moved > td.${side}:first-child`).first().evaluate(e => { e.style.animation = 'none'; return getComputedStyle(e).boxShadow }), /4px/);
      }
      assert.match(await page.locator('tr.dp-copied > td:first-child').first().evaluate(e => { e.style.animation = 'none'; return getComputedStyle(e).boxShadow }), /4px/);
      assert.equal(await page.locator('#dp-marks').innerText(), 'Moved 21 lines \u00b7 Copied 12 lines')

      assert.ok(await page.locator('.dp-chip').count() > 0);
      assert.equal(await page.locator('tr:not(.dp-label-row) .dp-chip').count(), 0);
      assert.equal(await page.locator('tr.dp-label-row .dp-chip').count(), await page.locator('.dp-chip').count());
      assert.equal(await page.locator('.d2h-code-line .dp-chip, .d2h-code-side-line .dp-chip').evaluateAll(es => es.filter(e => !e.closest('tr.dp-label-row')).length), 0);
      if (split) {
        for (const id of ['b.js', 'd.js', 'g.js']) {
          const n = await file(page, id).locator('.d2h-file-side-diff').evaluateAll(es => es.map(e => e.querySelectorAll('tr').length));
          assert.equal(n[0], n[1], id);
        }
      }
      const before = [await page.locator('path.dp-arrow').count(), await page.locator('tr.dp-moved').count(), await page.locator('.dp-chip').count()]
      await page.locator('#show-moves').uncheck()
      assert.equal(await page.locator(sel).count(), 0)
      assert.equal(await page.locator('#dp-marks').isHidden(), true)
      await page.locator('#show-moves').check()
      assert.deepEqual([await page.locator('path.dp-arrow').count(), await page.locator('tr.dp-moved').count(), await page.locator('.dp-chip').count()], before)

      await page.locator('#hide-ws').check()
      await page.locator('#hide-ws').uncheck()
      assert.equal(await page.locator('path.dp-arrow').count(), before[0])
      assert.deepEqual(page.bad, [])
      await page.close()
    }
  } finally {
    fs.rmSync(mcDir, { recursive: true, force: true })
  }
})

test('in-place reindent draws no moved arrows in either view', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-ws-'));
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    const fill = Array.from({ length: 30 }, (_, i) => `const filler${i} = makeSomethingUnique(${i});`);
    const body = [
      '  const total = items.reduce((a, b) => a + b.price, 0);',
      '  applyDiscountToEveryItem(items, total);',
      '  const tax = calculateTaxForRegion(total);',
      '  logger.info("computed total", total, tax);',
    ];
    const put = (...parts) => fs.writeFileSync(path.join(d, 'a.js'), parts.flat().join('\n') + '\n');
    g('init', '-q', '-b', 'main');
    put(body, fill);
    g('add', '.');
    g('commit', '-q', '-m', 'base');
    put('if (items.length) {', body.map(l => '  ' + l), '}', fill);
    g('commit', '-q', '-am', 'reindent');
    const f = path.join(out, 'ws-reindent.html');
    const r = spawnSync('node', [BIN, '-C', d, '-F', f, '--', 'HEAD~1..HEAD'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const page = await open(f);
    assert.equal(await page.locator('tr.dp-moved').count(), 0);
    assert.equal(await page.locator('path.dp-arrow').count(), 0);
    await page.locator('#hide-ws').check();
    assert.equal(await page.locator('tr.dp-moved').count(), 0);
    assert.equal(await page.locator('path.dp-arrow').count(), 0);
    assert.deepEqual(page.bad, []);
    await page.close();
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('hide whitespace keeps a reindented move across unchanged code', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-wsmv-'));
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    const fill = Array.from({ length: 30 }, (_, i) => `const filler${i} = makeSomethingUnique(${i});`);
    const blk = [
      'const checkoutSummary = buildCheckoutSummary(order);',
      'renderCheckoutSummaryToTheScreen(checkoutSummary);',
      'trackCheckoutSummaryViewedEvent(checkoutSummary);',
      'persistCheckoutSummaryForLater(checkoutSummary);',
    ];
    const put = (...parts) => fs.writeFileSync(path.join(d, 'a.js'), parts.flat().join('\n') + '\n');
    const indentOnly = (indent) => fs.writeFileSync(path.join(d, 'c.js'), fill.map(l => indent + l).join('\n') + '\n');
    g('init', '-q', '-b', 'main');
    put(blk, fill);
    indentOnly('');
    g('add', '.');
    g('commit', '-q', '-m', 'base');
    put(fill, blk.map(l => '  ' + l));
    indentOnly('  '); // a whitespace-only file makes the Hide whitespace checkbox appear
    g('commit', '-q', '-am', 'move');
    const f = path.join(out, 'ws-move.html');
    const r = spawnSync('node', [BIN, '-C', d, '-F', f, '--', 'HEAD~1..HEAD'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const page = await open(f);
    assert.ok(await page.locator('path.dp-arrow-moved').count() > 0);
    await page.locator('#hide-ws').check();
    assert.ok(await page.locator('path.dp-arrow-moved').count() > 0);
    assert.deepEqual(page.bad, []);
    await page.close();
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('commit views draw their own moved arrows', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-mv-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const fill = (tag, n) => Array.from({ length: n }, (_, i) => `const ${tag}${i} = makeSomethingUnique(${i});`).join('\n') + '\n'
    const blk = [
      'export function loadSettings(path) {',
      '  const raw = readFileSync(path, "utf8");',
      '  const parsed = JSON.parse(raw);',
      '  validateSettingsShape(parsed);',
      '  return parsed;',
      '}',
    ].join('\n') + '\n'
    g('init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(d, 'a.js'), blk + fill('a', 30) + fill('b', 30))
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    fs.writeFileSync(path.join(d, 'a.js'), fill('a', 30) + fill('b', 30) + blk)
    g('commit', '-q', '-am', 'move block down')
    fs.writeFileSync(path.join(d, 'z.txt'), 'new\n')
    g('add', '.')
    g('commit', '-q', '-m', 'add z')
    const f = path.join(out, 'mv-views.html')
    const r = spawnSync('node', [BIN, '-C', d, '-F', f, '--', 'HEAD~2..HEAD'], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const page = await open(f)
    await page.locator('.dp-pick', { hasText: 'move block down' }).click()
    assert.equal(await page.locator('path.dp-arrow-moved').count() > 0, true)
    await page.locator('.dp-pick', { hasText: 'add z' }).click()
    assert.equal(await page.locator('path.dp-arrow-moved').count(), 0)
    await page.locator('#dp-all').click()
    assert.equal(await page.locator('path.dp-arrow-moved').count() > 0, true)
    assert.deepEqual(page.bad, [])
    await page.close()
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
});

test('a partly folded copy source gets a chip until all of it is shown', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-fold-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const fill = (tag, n) => Array.from({ length: n }, (_, i) => `const ${tag}${i} = makeSomethingUnique(${i});`).join('\n') + '\n'
    const blk = [
      'export function loadSettings(path) {',
      '  const raw = readFileSync(path, "utf8");',
      '  const parsed = JSON.parse(raw);',
      '  validateSettingsShape(parsed);',
      '  return parsed;',
      '}',
    ].join('\n') + '\n'
    const base = fill('a', 10) + blk + fill('b', 30)
    g('init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(d, 'a.js'), base)
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    for (const [shown, edited] of [['head', 'a8 ='], ['tail', 'b1 =']]) {
      fs.writeFileSync(path.join(d, 'a.js'), base.replace(edited, 'changed =') + blk)
      for (const style of ['line', 'side']) {
        const f = path.join(out, `fold-${shown}-${style}.html`)
        const r = spawnSync('node', [BIN, '-C', d, '-F', f, '-s', style], { encoding: 'utf8' })
        assert.equal(r.status, 0, r.stderr)
        const page = await open(f)
        const a = file(page, 'a.js'), src = a.locator('tr.dp-copysrc:not(.dp-peer)'), from = a.getByRole('button', { name: '\u2190 Copied from a.js line 11' })
        assert.equal(await src.count(), 2, shown)
        assert.equal(await a.locator('path.dp-arrow').count(), 0, shown)
        assert.equal(await from.count(), 1)
        await from.click()
        assert.equal(await src.count(), 6, shown)
        assert.equal(await a.locator('path.dp-arrow-copied').count(), 1)
        assert.equal(await a.locator('.dp-chip').count(), 0)
        const off = await a.evaluate(e => {
          const rows = e.querySelectorAll('tr.dp-copysrc:not(.dp-peer)')
          const bracket = e.querySelector('path.dp-bracket-copied').getBoundingClientRect()
          return [bracket.top - rows[0].getBoundingClientRect().top, rows[rows.length - 1].getBoundingClientRect().bottom - bracket.bottom]
        })
        for (const px of off) assert.ok(Math.abs(px - 1) < 0.5, `${shown} ${style} ${off}`)
        assert.deepEqual(page.bad, [])
        await page.close()
      }
    }
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})

const moveFixture = async (before, after, check) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-src-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    g('init', '-q', '-b', 'main')
    for (const [msg, files] of [['base', before], ['move', after]]) {
      for (const [f, parts] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true })
        fs.writeFileSync(path.join(d, f), parts.flat().join('\n') + '\n')
      }
      g('add', '.')
      g('commit', '-q', '-m', msg)
    }
    for (const style of ['line', 'side']) {
      const f = path.join(out, `src-${style}.html`)
      const r = spawnSync('node', [BIN, '-C', d, '-F', f, '-s', style, '--', 'HEAD~1..HEAD'], { encoding: 'utf8' })
      assert.equal(r.status, 0, r.stderr)
      const page = await open(f)
      await check(page, style)
      assert.deepEqual(page.bad, [])
      await page.close()
    }
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
}
const movable = tag => [
  `const ${tag}Config = loadConfigurationFromDisk("${tag}");`,
  `const ${tag}Result = await runExpensiveOperation(${tag}Config);`,
  `renderResultsToTheScreen(${tag}Result, ${tag}Config);`,
  `await persistResultsToStorage(${tag}Result);`,
]
const gap = tag => Array.from({ length: 8 }, (_, i) => `const ${tag}${i} = makeSomethingUnique(${i});`)

test('an arrow that lies inside a longer arrow is not drawn', async () => {
  const [x, y, z] = ['xray', 'yankee', 'zulu'].map(movable)
  await moveFixture(
    { 'a.js': [x, y, z, gap('k'), gap('m')] },
    { 'a.js': [gap('k'), x, y, gap('m'), y, z] },
    async (page, style) => {
      assert.equal(await page.locator('path.dp-arrow-moved').count(), 2, style)
    })
})

test('a label says how many more sources match, next to an arrow too', async () => {
  const twin = movable('twin')
  await moveFixture(
    { 'one/a.js': [twin, gap('p')], 'one/b.js': [gap('q')], 'two/a.js': [twin, gap('r')] },
    { 'one/a.js': [gap('p')], 'one/b.js': [gap('q'), twin], 'two/a.js': [gap('r'), twin] },
    async (page, style) => {
      const chips = name => file(page, name).locator('.dp-chip').allTextContents()
      assert.deepEqual(await chips('one/a.js'), ['\u2192 Moved to one/b.js line 9 (+1 more)'], style)
      assert.deepEqual(await chips('one/b.js'), ['\u2190 Moved from one/a.js line 1 (+1 more)'], style)
      assert.deepEqual(await chips('two/a.js'), ['\u2192 Moved to two/a.js line 9 (+1 more)', '\u2190 Moved from two/a.js line 1 (+1 more)'], style)
      assert.equal(await file(page, 'two/a.js').locator('path.dp-arrow-moved').count(), 1, style)
    })
})

test('file list counts sit left of the paths in aligned columns', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-counts-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const put = (name, n, tag) => {
      fs.mkdirSync(path.dirname(path.join(d, name)), { recursive: true })
      fs.writeFileSync(path.join(d, name), Array.from({ length: n }, (_, i) => `${tag} ${i}\n`).join(''))
    }
    const long = 'src/' + 'a-rather-long-directory-name/'.repeat(3) + 'module.js'
    g('init', '-q', '-b', 'main')
    put('a.js', 1, 'old')
    put('big.js', 120, 'old')
    put('tests/test_a.py', 15, 'old')
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    put('a.js', 1, 'new')
    put('big.js', 1000, 'new')
    put(long, 12, 'new')
    put('tests/test_a.py', 2, 'new')
    put('tests/test_b.py', 345, 'new')
    g('add', '.')
    g('commit', '-q', '-m', 'change')
    const f = path.join(out, 'counts.html')
    const r = spawnSync('node', [BIN, '-C', d, '-F', f, '--su', 'open', '--', 'HEAD~1..HEAD'], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const page = await open(f)
    for (const width of [1400, 500]) {
      await page.setViewportSize({ width, height: 900 })
      const rows = await page.locator('#files li').evaluateAll(items => items.map(li => {
        const rects = sel => {
          const range = document.createRange()
          range.selectNodeContents(li.querySelector(sel))
          return [...range.getClientRects()].map(b => ({ left: b.left, right: b.right, top: b.top }))
        }
        return { add: rects('.dp-add')[0], del: rects('.dp-del')[0], link: rects('a')[0], lines: rects('a').length }
      }))
      assert.equal(rows.length, 5)
      const same = (what, xs) => assert.ok(Math.max(...xs) - Math.min(...xs) < 0.5, `${width}px ${what}: ${xs}`)
      same('added right edges', rows.map(x => x.add.right))
      same('deleted right edges', rows.map(x => x.del.right))
      same('path left edges', rows.map(x => x.link.left))
      for (const x of rows) {
        assert.ok(x.del.left - x.add.right > 0 && x.link.left - x.del.right > 0, `${width}px ${JSON.stringify(x)}`)
        for (const c of [x.add, x.del]) assert.ok(Math.abs(c.top - x.link.top) < 2, `${width}px ${JSON.stringify(x)}`)
      }
      assert.equal(rows.some(x => x.lines > 1), width === 500)
    }
    assert.deepEqual(page.bad, [])
    await page.close()
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})

test('moved files show both paths and are tagged by what changed', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'page-mv-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const put = (f, s) => {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true })
      fs.writeFileSync(path.join(d, f), s)
    }
    const body = tag => lines(20, { 1: tag + ' 1', 2: tag + ' 2', 3: tag + ' 3', 4: tag + ' 4', 5: tag + ' 5', 6: tag + ' 6', 7: tag + ' 7', 8: tag + ' 8', 9: tag + ' 9', 10: tag + ' 10', 11: tag + ' 11', 12: tag + ' 12' })
    g('init', '-q', '-b', 'main')
    put('src/old/a.js', body('a'))
    put('keep/before.js', body('b'))
    put('up.js', body('u'))
    put('c.js', body('c'))
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    fs.mkdirSync(path.join(d, 'src/new'))
    fs.mkdirSync(path.join(d, 'lib'))
    g('mv', 'src/old/a.js', 'src/new/a.js')
    g('mv', 'keep/before.js', 'keep/after.js')
    g('mv', 'up.js', 'lib/up.js')
    put('src/new/a.js', body('a') + 'more\n')
    put('c.js', body('c') + 'more\n')
    put('d.js', body('c'))
    g('add', '-A')
    const f = path.join(out, 'moved.html')
    const r = spawnSync('node', [BIN, '-C', d, '-F', f, '--', '--cached', '-M', '-C'], { encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const page = await open(f)
    assert.deepEqual((await texts(page, '#files a')).sort(), ['c.js', 'd.js', 'keep/{before.js → after.js}', 'src/{old → new}/a.js', 'up.js → lib/up.js'].sort())
    const paths = ['src/new/a.js', 'lib/up.js', 'keep/after.js', 'd.js']
    const tags = () => Promise.all(paths.map(p => file(page, p).locator('.d2h-file-header .d2h-tag').textContent()))
    const want = ['MOVED', 'MOVED', 'RENAMED', 'RENAMED']
    assert.deepEqual(await tags(), want)
    for (const mode of ['split', 'unified']) {
      for (const p of paths) await file(page, p).locator('.dp-toggle').click()
      assert.deepEqual(await tags(), want)
      await page.locator(`#mode button[data-mode=${mode}]`).click()
      assert.deepEqual(await tags(), want)
      for (const p of paths) await file(page, p).locator('.dp-toggle').click()
      assert.deepEqual(await tags(), want)
    }
    assert.deepEqual(page.bad, [])
    await page.close()
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})
