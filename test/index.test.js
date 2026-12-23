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
    const payload = payloadOf(buildPage({ cwd: d, gitArgs: ['HEAD~1..HEAD'], title: 'T', minMoveChars: 40 }, readAssets()).html)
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

test('the minimum size flags reach the marks of every view', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'index-min-'))
  try {
    const g = (...a) => execFileSync('git', ['-C', d, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' })
    const put = (f, parts) => fs.writeFileSync(path.join(d, f), parts.flat().join('\n') + '\n')
    const fill = Array.from({ length: 30 }, (_, i) => `const filler${i} = makeSomethingUnique(${i});`)
    const moved = ['const first = loadFirstThing(options);', 'const second = loadSecondThing(first);', 'return combine(first, second);']
    const copied = ['const third = loadThirdThing(options);', 'const fourth = loadFourthThing(third);', 'return combine(third, fourth);']
    g('init', '-q', '-b', 'main')
    put('a.js', [moved, fill, copied])
    g('add', '.')
    g('commit', '-q', '-m', 'base')
    put('a.js', [fill.map((l, i) => (i === 15 ? '    ' + l : l)), moved, copied])
    put('c.js', ['// copy', copied])
    g('add', '.')
    g('commit', '-q', '-m', 'move')
    put('z.txt', ['z'])
    g('add', '.')
    g('commit', '-q', '-m', 'other')
    const run = (flags) => spawnSync('node', [BIN, '-C', d, '-o', 'stdout', '--no-pr', ...flags, '--', 'HEAD~2..HEAD'], { encoding: 'utf8', maxBuffer: 1 << 28 })
    const views = (flags) => {
      const r = run(flags)
      assert.equal(r.status, 0, r.stderr)
      const p = payloadOf(r.stdout)
      const a = p.files.findIndex((f) => f.path === 'a.js')
      const kinds = (f) => [...new Set(f.marks.map((m) => m.kind))].sort()
      return {
        all: kinds(p.files[a]),
        copy: kinds(p.files.find((f) => f.path === 'c.js')),
        whitespace: kinds(p.whitespace[a]),
        commit: kinds(p.commits[0].files.find((f) => f.path === 'a.js')),
      }
    }
    assert.deepEqual(views([]), { all: [], copy: [], whitespace: [], commit: [] })
    assert.deepEqual(views(['--min-move-chars', '60']), { all: ['moved'], copy: ['copied'], whitespace: ['moved'], commit: ['moved'] })
    assert.deepEqual(views(['--min-move-chars', '60', '--min-move-lines', '4']), { all: [], copy: [], whitespace: [], commit: [] })
    for (const flag of ['min-move-lines', 'min-move-chars']) {
      for (const bad of ['0', 'x', '1.5']) {
        const r = run(['--' + flag, bad])
        assert.equal(r.status, 1)
        assert.match(r.stderr, new RegExp('invalid value for ' + flag))
      }
    }
  } finally {
    fs.rmSync(d, { recursive: true, force: true })
  }
})

const numbered = tag => Array.from({ length: 30 }, (_, i) => `${tag} line ${i + 1}\n`).join('')
const put = (d, f, s) => {
  fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true })
  fs.writeFileSync(path.join(d, f), s)
}
const mv = (d, from, to) => {
  fs.mkdirSync(path.dirname(path.join(d, to)), { recursive: true })
  fs.renameSync(path.join(d, from), path.join(d, to))
}
const committed = files => {
  const { d, g } = mkRepo()
  g('checkout', '-q', 'a.txt')
  for (const [f, s] of Object.entries(files)) put(d, f, s)
  g('add', '-A')
  g('commit', '-q', '-m', 'more')
  return { d, g }
}
const movedRepo = (from = 'old.txt', to = 'new/moved.txt') => {
  const { d, g } = committed({ [from]: numbered('m') })
  mv(d, from, to)
  put(d, to, numbered('m').replace('line 15\n', 'line fifteen\n'))
  return { d, g }
}
const filesOf = (cwd, opts) => payloadOf(buildPage({ cwd, ...args, ...opts }, readAssets()).html).files
const summary = files => files.map(f => [f.meta.oldName, f.meta.newName, !!f.meta.isRename]).sort()

test('a file moved without git is paired with its old path', () => {
  const { d } = movedRepo()
  put(d, 'other.txt', numbered('other'))
  const files = filesOf(d)
  assert.deepEqual(summary(files), [['old.txt', 'new/moved.txt', true]])
  assert.deepEqual([files[0].meta.addedLines, files[0].meta.deletedLines], [1, 1])
  assert.equal(files[0].expandable, true)
  assert.ok(files[0].lines.length > 30)
})

test('pairing handles spaces, a subfolder cwd and a listed untracked path', () => {
  const { d } = movedRepo('sub/old name.txt', 'sub/new name.txt')
  const sub = path.join(d, 'sub')
  const pair = ['sub/old name.txt', 'sub/new name.txt', true]
  assert.deepEqual(summary(filesOf(sub)), [pair])
  assert.deepEqual(summary(filesOf(sub, { untracked: ['new name.txt'] })), [pair])
  put(d, 'sub/other.txt', numbered('other'))
  const files = filesOf(sub, { untracked: ['new name.txt', 'other.txt'] })
  assert.deepEqual(files.map(f => f.meta.newName), ['sub/new name.txt', 'other.txt'])
})

test('a paired file is not listed again as untracked', () => {
  const { d } = movedRepo()
  const pair = ['old.txt', 'new/moved.txt', true]
  assert.deepEqual(summary(filesOf(d, { untracked: ['new/moved.txt'] })), [pair])
  assert.deepEqual(summary(filesOf(d, { untracked: true })), [pair])
})

test('a staged rename keeps its pair beside a similar untracked file', () => {
  const { d, g } = committed({ 'r.txt': numbered('r'), 'old.txt': numbered('m') })
  g('mv', 'r.txt', 'r2.txt')
  put(d, 'r2.txt', numbered('r').replace('line 15\n', 'line fifteen\n'))
  g('add', 'r2.txt')
  put(d, 'r-copy.txt', numbered('r'))
  mv(d, 'old.txt', 'new.txt')
  assert.deepEqual(summary(filesOf(d)), [['old.txt', 'new.txt', true], ['r.txt', 'r2.txt', true]])
})

test('an untracked file over 1 MB is not paired', () => {
  const big = numbered('b'.repeat(40000))
  const { d } = committed({ 'big.txt': big, 'old.txt': numbered('m') })
  assert.ok(big.length > 1024 * 1024)
  mv(d, 'big.txt', 'big2.txt')
  mv(d, 'old.txt', 'new.txt')
  const files = filesOf(d)
  assert.deepEqual(summary(files), [['big.txt', '/dev/null', false], ['old.txt', 'new.txt', true]])
  assert.equal(files.find(f => f.path === 'big.txt').meta.isDeleted, true)
})

test('an untracked file with a clean filter is not run through it', () => {
  const { d, g } = committed({ '.gitattributes': '*.dat filter=probe\n', 'old.txt': numbered('m') })
  g('config', 'filter.probe.clean', 'echo %f >> .git/cleaned && cat')
  mv(d, 'old.txt', 'new.txt')
  put(d, 'u.dat', numbered('u'))
  assert.deepEqual(summary(filesOf(d)), [['old.txt', 'new.txt', true]])
  assert.equal(fs.existsSync(path.join(d, '.git', 'cleaned')), false)
})

const gitDir = d => Object.fromEntries(fs.readdirSync(path.join(d, '.git'), { recursive: true })
  .filter(f => fs.statSync(path.join(d, '.git', f)).isFile())
  .map(f => [f, fs.readFileSync(path.join(d, '.git', f)).toString('base64')]))

test('a split index is left alone', () => {
  const { d, g } = movedRepo()
  g('config', 'core.splitIndex', 'true')
  g('config', 'splitIndex.sharedIndexExpire', 'now')
  g('update-index', '--split-index')
  g('status')
  const shared = () => Object.entries(gitDir(d)).filter(([f]) => f.startsWith('sharedindex.'))
  const before = shared()
  assert.ok(before.length)
  const files = filesOf(d)
  assert.deepEqual(shared(), before)
  assert.deepEqual(summary(files), [['old.txt', '/dev/null', false]])
  assert.match(g('status', '--porcelain'), /old\.txt/)
})

test('pairing leaves the index, .git and GIT_INDEX_FILE as they were', () => {
  const { d, g } = movedRepo()
  const emptyBlob = path.join('objects', 'e6', '9de29bb2d1d6434b8b29ae775ad8c2e48c5391')
  const status = g('status', '--porcelain')
  const before = gitDir(d)
  const unchanged = () => {
    const after = gitDir(d)
    delete after[emptyBlob]
    assert.deepEqual(after, before)
    assert.equal(g('status', '--porcelain'), status)
  }
  const saved = process.env.GIT_INDEX_FILE
  try {
    for (const preset of [undefined, path.join(d, '.git', 'index')]) {
      if (preset) process.env.GIT_INDEX_FILE = preset
      assert.equal(filesOf(d)[0].meta.isRename, true)
      assert.equal(process.env.GIT_INDEX_FILE, preset)
      unchanged()
      assert.throws(() => filesOf(d, { maxBytes: 10 }), /Diff too large/)
      assert.equal(process.env.GIT_INDEX_FILE, preset)
      unchanged()
    }
  } finally {
    if (saved === undefined) delete process.env.GIT_INDEX_FILE
    else process.env.GIT_INDEX_FILE = saved
  }
})
