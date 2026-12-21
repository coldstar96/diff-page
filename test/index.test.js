const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildPage } = require('../src/index')
const { readCommits, readCommitPatches } = require('../src/commits')
const { ASSETS, readAssets } = require('../src/assets')
const { renderPage } = require('../src/render')

const BIN = path.join(__dirname, '..', 'bin', 'git-diff-page.js')
let dir

const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'index-repo-'))
  git('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\nthree\n')
  git('add', '.')
  git('commit', '-q', '-m', 'base')
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n  two\nthree\nfour\n')
})

test('buildPage gitArgs matches CLI stdout', () => {
  const r = spawnSync('node', [BIN, '-o', 'stdout', '-t', 'T'], { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 })
  assert.equal(r.status, 0, r.stderr)
  const res = buildPage({ cwd: dir, gitArgs: ['-M', '-C', 'HEAD'], title: 'T' }, readAssets())
  assert.equal(res.html, r.stdout)
  assert.equal(res.files, 1)
  assert.deepEqual(res.warnings, [])
})

test('buildPage patch mode', () => {
  const patch = 'diff --git a/x.txt b/x.txt\n--- a/x.txt\n+++ b/x.txt\n@@ -1 +1 @@\n-a\n+b\n'
  const res = buildPage({ patch, title: 'p' }, readAssets())
  assert.equal(res.files, 1)
  assert.ok(res.html.includes('"commits":[]'))
})

test('renderPage emits assets in ASSETS order', () => {
  const assets = readAssets()
  const html = renderPage({ title: 't', files: [] }, assets)
  let from = 0
  for (const a of ASSETS) {
    const i = html.indexOf(assets[a.key], from)
    assert.ok(i >= from, a.key)
    from = i + assets[a.key].length
  }
})

test('ASSETS keys are unique and readAssets covers all', () => {
  const keys = ASSETS.map(a => a.key)
  assert.equal(new Set(keys).size, keys.length)
  assert.deepEqual(Object.keys(readAssets()).sort(), [...keys].sort())
})

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">`
const payloadOf = html => JSON.parse(/<script type="application\/json" id="payload">(.*?)<\/script>/s.exec(html)[1])
const mkRepo = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-repo-'))
  const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
  g('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(d, 'a.txt'), 'one\ntwo\nthree\n')
  g('add', '.')
  g('commit', '-q', '-m', 'base')
  fs.writeFileSync(path.join(d, 'a.txt'), 'one\n  two\nthree\nfour\n')
  return { d, g }
}
const untrackedFiles = (d, n) => { for (let i = 0; i < n; i++) fs.writeFileSync(path.join(d, `u${String(i).padStart(4, '0')}.txt`), `x${i}\n`) }
const args = { gitArgs: ['HEAD'], title: 'T' }

test('untracked included with title suffix', () => {
  const { d } = mkRepo()
  untrackedFiles(d, 1)
  const res = buildPage({ cwd: d, ...args, untracked: true }, readAssets())
  assert.equal(res.files, 2)
  assert.equal(res.title, 'T')
  const { d: d2 } = mkRepo()
  untrackedFiles(d2, 201)
  const r2 = buildPage({ cwd: d2, ...args, untracked: true }, readAssets())
  assert.equal(r2.files, 201)
  assert.equal(r2.title, 'T (+1 untracked not shown)')
  assert.ok(r2.html.includes('<title>T (+1 untracked not shown)</title>'))
  assert.deepEqual(r2.warnings, [{ msg: 'untracked-capped', fields: { omitted: 1 } }])
})

test('untracked list replaces the git listing', () => {
  const { d } = mkRepo()
  untrackedFiles(d, 2)
  const res = buildPage({ cwd: d, ...args, untracked: ['u0001.txt'] }, readAssets())
  assert.deepEqual(payloadOf(res.html).files.map(f => f.path).sort(), ['a.txt', 'u0001.txt'])
})

test('untracked capped at 200', () => {
  const { d } = mkRepo()
  untrackedFiles(d, 1000)
  assert.ok(buildPage({ cwd: d, ...args, untracked: true }, readAssets()).files <= 201)
})

test('untracked binary and symlink', () => {
  const { d } = mkRepo()
  fs.writeFileSync(path.join(d, 'b.bin'), Buffer.from([1, 0, 2]))
  fs.symlinkSync('a.txt', path.join(d, 'ln'))
  const html = buildPage({ cwd: d, ...args, untracked: true }, readAssets()).html
  const files = payloadOf(html).files
  assert.equal(files.find(f => f.path === 'b.bin').binary, true)
  assert.ok(files.find(f => f.path === 'b.bin').meta.isBinary)
  assert.deepEqual(files.find(f => f.path === 'ln').lines, ['+a.txt'])
})

test('untracked off by default', () => {
  const { d } = mkRepo()
  untrackedFiles(d, 1)
  assert.equal(buildPage({ cwd: d, ...args }, readAssets()).files, 1)
})

test('normal diff over maxBytes throws', () => {
  const { d } = mkRepo()
  assert.throws(() => buildPage({ cwd: d, ...args, maxBytes: 10 }, readAssets()), /^Error: Diff too large to render \(0 MB\)$/)
})

test('full over maxFullBytes drops expansion', () => {
  const { d } = mkRepo()
  const res = buildPage({ cwd: d, ...args, maxFullBytes: 1 }, readAssets())
  assert.ok(payloadOf(res.html).files.every(f => f.expandable === false))
  assert.equal(res.warnings.length, 1)
  assert.equal(res.warnings[0].msg, 'full-skipped')
  assert.equal(res.warnings[0].fields.reason, 'too-large')
})

test('whitespace variant over maxBytes is skipped with a warning', t => {
  const cp = require('node:child_process')
  const real = cp.execFileSync
  t.mock.method(cp, 'execFileSync', (file, a, o) => {
    if (a.includes('-w')) throw Object.assign(new Error('spawnSync git ENOBUFS'), { code: 'ENOBUFS' })
    return real(file, a, o)
  })
  const gitDiffPath = require.resolve('../src/git-diff')
  delete require.cache[gitDiffPath]
  try {
    const { d } = mkRepo()
    const res = require('../src/git-diff').readDiffs(d, ['HEAD'], { maxBytes: 1 << 20 })
    assert.equal(res.normalW, undefined)
    assert.deepEqual(res.warnings, [{ msg: 'whitespace-skipped', fields: { reason: 'too-large' } }])
  } finally { delete require.cache[gitDiffPath] }
})

test('csp meta is the first head child only when asked', () => {
  const { d } = mkRepo()
  assert.ok(buildPage({ cwd: d, ...args, csp: true }, readAssets()).html.includes(`<head>${CSP}`))
  assert.ok(!buildPage({ cwd: d, ...args }, readAssets()).html.includes('Content-Security-Policy'))
})

test('uncommitted option overrides the computed flag', () => {
  const { d } = mkRepo()
  const build = (cwd, gitArgs, uncommitted) => payloadOf(buildPage({ cwd, gitArgs, title: 'T', uncommitted }, readAssets()).html).uncommitted
  assert.equal(build(d, ['HEAD'], undefined), false)
  assert.equal(build(d, ['HEAD'], true), true)
  const { d: d2, g } = mkRepo()
  g('commit', '-qam', 'more')
  fs.appendFileSync(path.join(d2, 'a.txt'), 'dirty\n')
  assert.equal(build(d2, ['HEAD~1'], undefined), true)
  assert.equal(build(d2, ['HEAD~1'], false), false)
})

test('undefined options keep their defaults', () => {
  const { d } = mkRepo()
  const res = buildPage({ cwd: d, ...args, style: undefined, maxBytes: undefined, links: undefined }, readAssets())
  assert.equal(res.files, 1)
})

test('renderPage names a missing asset', () => {
  const assets = readAssets()
  delete assets['page-js']
  assert.throws(() => renderPage({ title: 't', files: [] }, assets), /missing asset: page-js/)
})

test('links failure renders plain shas', () => {
  const { d, g } = mkRepo()
  g('commit', '-qam', 'x')
  g('remote', 'add', 'origin', 'https://github.com/o/n.git')
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'nogh-'))
  fs.symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), path.join(bin, 'git'))
  const old = process.env.PATH
  process.env.PATH = bin
  try {
    const commits = payloadOf(buildPage({ cwd: d, gitArgs: ['HEAD~1', 'HEAD'], title: 'T' }, readAssets()).html).commits
    assert.equal(commits.length, 1)
    assert.equal(commits[0].url, undefined)
  } finally { process.env.PATH = old }
})

test('commits of a multi-commit range carry their own files', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'index-views-'))
  const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
  const put = (f, s) => {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true })
    fs.writeFileSync(path.join(d, f), s)
  }
  const payloadOf = (html) => JSON.parse(/id="payload">(.*?)<\/script>/s.exec(html)[1])
  const assets = readAssets()
  try {
    g('init', '-q', '-b', 'main')
    put('src/a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\n')
    put('b.txt', 'b\n')
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    put('src/a.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\n')
    put('b.txt', 'bb\n')
    g('commit', '-q', '-am', 'one')
    fs.renameSync(path.join(d, 'src/a.txt'), path.join(d, 'src/z.txt'))
    put('src/z.txt', 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n')
    g('add', '-A')
    g('commit', '-q', '-m', 'two')
    put('src/y.txt', 'y\n')
    g('add', '-A')
    g('commit', '-q', '-m', 'three')
    const range = 'HEAD~3..HEAD'
    const paths = (args, opts) => payloadOf(buildPage({ cwd: d, gitArgs: args, title: 'T', links: false, ...opts }, assets).html).commits.map((c) => c.files && c.files.map((f) => f.path))
    assert.deepEqual(paths([range]), [['b.txt', 'src/a.txt'], ['src/z.txt'], ['src/y.txt']])
    assert.deepEqual(paths([range, '--', 'src/']).map((p) => p.every((x) => x.startsWith('src/'))), [true, true, true])
    assert.deepEqual(paths(['HEAD~1..HEAD']), [undefined])
    assert.deepEqual(paths(['-M99%', range])[1], ['src/a.txt', 'src/z.txt'])
    put('b.txt', 'outside\n')
    g('commit', '-q', '-am', 'four')
    const scoped = buildPage({ cwd: d, gitArgs: ['HEAD~3..HEAD', '--', 'src/'], title: 'T', links: false }, assets)
    assert.equal(scoped.warnings.some((w) => w.msg === 'commit-views-missing'), false)
    assert.deepEqual(payloadOf(scoped.html).commits.map((c) => c.files.length), [1, 1, 0])
    assert.equal(payloadOf(buildPage({ patch: '', title: 'T' }, assets).html).commits.length, 0)
    const tiny = readCommitPatches(d, readCommits(d, [range]), { maxBytes: 1 })
    assert.equal(tiny.views, null)
    assert.equal(tiny.warnings[0].msg, 'commit-views-skipped')
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})

test('buildPage returns moved marks for a git range', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'index-mv-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const fill = (tag) => Array.from({ length: 30 }, (_, i) => `const ${tag}${i} = makeSomethingUnique(${i});`).join('\n') + '\n'
    const blk = 'function one() {\n  const a = compute(1);\n  const b = compute(2);\n  return a + b;\n}\n'
    g('init', '-q', '-b', 'main')
    fs.writeFileSync(path.join(d, 'a.js'), blk + fill('a'))
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    fs.writeFileSync(path.join(d, 'a.js'), fill('a') + blk)
    g('commit', '-q', '-am', 'move')
    const payload = payloadOf(buildPage({ cwd: d, gitArgs: ['HEAD~1..HEAD'], title: 'T' }, readAssets()).html)
    assert.ok(payload.files[0].marks.some((m) => m.kind === 'moved'));
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
});

test('in-place reindent is no move, a reindented move across unchanged code stays one', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'index-ws-'));
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
    const fill = (tag) => Array.from({ length: 30 }, (_, i) => `const ${tag}${i} = makeSomethingUnique(${i});`).join('\n') + '\n';
    const body = [
      '  const total = items.reduce((a, b) => a + b.price, 0);',
      '  applyDiscountToEveryItem(items, total);',
      '  const tax = calculateTaxForRegion(total);',
      '  logger.info("computed total", total, tax);',
    ];
    const moveBody = [
      'const checkoutSummary = buildCheckoutSummary(order);',
      'renderCheckoutSummaryToTheScreen(checkoutSummary);',
      'trackCheckoutSummaryViewedEvent(checkoutSummary);',
      'persistCheckoutSummaryForLater(checkoutSummary);',
    ];
    const text = (...parts) => parts.flat().join('\n') + '\n';
    g('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(d, 'a.js'), text(body, fill('a')));
    fs.writeFileSync(path.join(d, 'b.js'), text(moveBody, fill('b')));
    g('add', '.');
    g('commit', '-q', '-m', 'base');
    fs.writeFileSync(path.join(d, 'a.js'), text('if (items.length) {', body.map((l) => '  ' + l), '}', fill('a')));
    fs.writeFileSync(path.join(d, 'b.js'), text(fill('b'), moveBody.map((l) => '  ' + l)));
    g('commit', '-q', '-am', 'reindent');
    const payload = payloadOf(buildPage({ cwd: d, gitArgs: ['HEAD~1..HEAD'], title: 'T' }, readAssets()).html);
    const moved = (marks) => marks.filter((m) => m.kind === 'moved');
    const ia = payload.files.findIndex((f) => f.path === 'a.js');
    const ib = payload.files.findIndex((f) => f.path === 'b.js');
    assert.equal(moved(payload.files[ia].marks).length, 0);
    assert.equal(moved((payload.whitespace[ia] || payload.files[ia]).marks).length, 0);
    assert.ok(moved(payload.files[ib].marks).length > 0);
    assert.ok(moved((payload.whitespace[ib] || payload.files[ib]).marks).length > 0);
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

const srcRepo = (copy = true) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'src-repo-'))
  const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
  const fill = (tag, n) => Array.from({ length: n }, (_, i) => `const ${tag}${i} = makeSomethingUnique(${i});`)
  const block = fill('copied', 6)
  fs.mkdirSync(path.join(d, 'lib'))
  g('init', '-q', '-b', 'main')
  fs.writeFileSync(path.join(d, 'lib/a.js'), [...fill('p', 10), ...block, ...fill('q', 10)].join('\n') + '\n')
  g('add', '.')
  g('commit', '-q', '-m', 'base')
  fs.writeFileSync(path.join(d, 'b.js'), (copy ? [...fill('b', 5), ...block] : fill('b', 5)).join('\n') + '\n')
  g('add', '.')
  g('commit', '-q', '-m', 'copy')
  return d
}

test('unchanged copy sources are appended as source files', () => {
  const res = buildPage({ cwd: srcRepo(), gitArgs: ['HEAD~1..HEAD'], title: 'T' }, readAssets())
  const files = payloadOf(res.html).files
  assert.equal(res.files, 1)
  assert.equal(files.length, 2)
  const s = files[1]
  assert.equal(s.path, 'lib/a.js')
  assert.equal(s.source, true)
  assert.equal(s.lines.length, 26)
  assert.ok(s.lines.every(l => l[0] === ' '))
  assert.deepEqual(s.ranges.map(r => [r.start, r.end, r.newStart]), [[7, 19, 8]])
  assert.equal(files[0].source, undefined)
  const none = buildPage({ cwd: srcRepo(false), gitArgs: ['HEAD~1..HEAD'], title: 'T' }, readAssets())
  assert.equal(payloadOf(none.html).files.some(f => f.source), false)
})
