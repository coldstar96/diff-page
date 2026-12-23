const { test, after } = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { isTest, matchesGlob } = require('../src/classify')
const { readDiffs } = require('../src/git-diff')
const { buildPayload } = require('../src/payload')

const dirs = []
after(() => dirs.forEach(d => fs.rmSync(d, { recursive: true, force: true })))

function repo({ before, after: changed }, config = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-'))
  dirs.push(dir)
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'pipe' })
  const write = files => {
    for (const [name, data] of Object.entries(files)) {
      const p = path.join(dir, name)
      fs.mkdirSync(path.dirname(p), { recursive: true })
      fs.writeFileSync(p, data)
    }
  }
  git('init', '-q', '-b', 'main')
  for (const [k, v] of config) git('config', k, v)
  write(before)
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init')
  write(changed)
  return dir
}

const lines = (n, edit = {}) => Array.from({ length: n }, (_, i) => edit[i + 1] ?? `line ${i + 1}`).join('\n') + '\n'
const build = (dir, gitArgs = [], opts = {}) => buildPayload({ ...readDiffs(dir, gitArgs), title: 't', style: 'split', ...opts })
const sixty = () => repo({ before: { 'a.py': lines(60) }, after: { 'a.py': lines(60, { 10: 'changed 10', 40: 'changed 40' }) } })

test('classifies by folder and file name', () => {
  for (const p of ['tests/a.py', 'SliderTests/Keyboard/A.swift', 'SliderUITests/Kit/B.swift',
    'apps/mobile/__tests__/x.tsx', 'src/a.test.ts', 'pkg/test_a.py', 'a/b_test.go', 'conftest.py'])
    assert.equal(isTest(p), true, p)
  for (const p of ['src/latest.py', 'docs/specs/design.md', 'src/contest.ts', 'Slider/Testing.swift'])
    assert.equal(isTest(p), false, p)
})

test('a glob without a slash matches the file name anywhere', () => {
  assert.equal(matchesGlob('a/b/x.snap', '*.snap'), true)
  assert.equal(matchesGlob('a/b/x.snap', 'a/*.snap'), false)
})

test('visible ranges point into the full file', () => {
  const f = build(sixty()).files[0]
  assert.equal(f.lines.length, 62)
  assert.deepEqual(f.ranges.map(r => [r.start, r.end, r.oldStart, r.newStart]), [[6, 14, 7, 7], [37, 45, 37, 37]])
  assert.equal(f.ranges[0].section, 'line 6')
  assert.equal(f.expandable, true)
})

test('a file over maxChars keeps its hunks and cannot expand', () => {
  const f = build(sixty(), [], { maxChars: 10 }).files[0]
  assert.equal(f.expandable, false)
  assert.equal(f.lines.length, 16)
  assert.deepEqual(f.ranges.map(r => [r.start, r.end, r.oldStart]), [[0, 8, 7], [8, 16, 37]])
})

test('keeps Korean names, missing final newlines, and ignores user diff config', () => {
  const dir = repo(
    { before: { '한글.txt': 'x\ny' }, after: { '한글.txt': 'x\nz' } },
    [['diff.noprefix', 'true'], ['diff.external', '/usr/bin/false']])
  const f = build(dir).files[0]
  assert.equal(f.path, '한글.txt')
  assert.deepEqual(Object.keys(f.eof), ['1', '2'])
})

test('a -U0 insertion keeps correct old line numbers', () => {
  const body = lines(20)
  const dir = repo({ before: { 'n.txt': body }, after: { 'n.txt': body.replace('line 5\n', 'line 5\nnew\n') } })
  const f = build(dir, ['-U0']).files[0]
  assert.deepEqual(f.ranges.map(r => [r.start, r.end, r.oldStart, r.newStart]), [[5, 6, 6, 6]])
})

test('a binary file has no lines or ranges', () => {
  const dir = repo({ before: { 'b.bin': Buffer.from([0, 1, 2, 0]) }, after: { 'b.bin': Buffer.from([0, 9, 9, 0, 0]) } })
  const f = build(dir).files[0]
  assert.deepEqual([f.binary, f.expandable, f.ranges], [true, false, []])
})

test('deleted, added and renamed files get their real path', () => {
  const dir = repo({ before: { 'old.txt': 'a\nb\n', 'r.txt': lines(10) }, after: { 'new.txt': 'c\n' } })
  fs.rmSync(path.join(dir, 'old.txt'))
  fs.renameSync(path.join(dir, 'r.txt'), path.join(dir, 's.txt'))
  execFileSync('git', ['-C', dir, 'add', '-A'])
  const files = build(dir, ['--cached']).files
  assert.deepEqual(files.map(f => f.path), ['new.txt', 'old.txt', 's.txt'])
  assert.deepEqual(files.map(f => f.ranges.length), [1, 1, 0])
  assert.deepEqual(files.map(f => f.expandable), [true, true, false])
})

test('collapses tests and globs', () => {
  const dir = repo({
    before: { 'tests/a.py': 'a\n', 'b.snap': 'b\n', 'c.py': 'c\n' },
    after: { 'tests/a.py': 'A\n', 'b.snap': 'B\n', 'c.py': 'C\n' },
  })
  const files = build(dir, [], { collapse: ['*.snap'], collapseTests: true }).files
  assert.deepEqual(files.map(f => [f.path, f.collapsed]), [['b.snap', true], ['c.py', false], ['tests/a.py', true]])
})

test('NUL characters from UTF-16 files are stripped and the file still expands', () => {
  const utf16 = n => Buffer.from('\ufeff' + lines(n, { 20: 'changed 20' }).replace(/\n/g, '\r\n'), 'utf16le')
  const dir = repo({ before: { '.gitattributes': '*.strings diff\n', 'L.strings': Buffer.from('\ufeff' + lines(40).replace(/\n/g, '\r\n'), 'utf16le') }, after: { 'L.strings': utf16(40) } })
  const f = build(dir).files.find(x => x.path === 'L.strings')
  assert.ok(f.lines.length > 5)
  assert.equal(f.lines.some(l => l.includes('\0')), false)
  assert.equal(f.expandable, true)
  assert.ok(f.lines.some(l => l.includes('changed 20')))
})

const commitAll = (dir, msg) => {
  execFileSync('git', ['-C', dir, 'add', '-A'])
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', msg])
}
const indent = s => '    ' + s

test('whitespace variants keep only files that change under -w', () => {
  const dir = repo({
    before: { 'ws.js': 'a\nb\nc\n', 'mix.txt': lines(60), 'plain.txt': 'x\ny\n' },
    after: { 'ws.js': '  a\n  b\n  c\n', 'mix.txt': lines(60, { 10: indent('line 10'), 30: 'changed 30' }), 'plain.txt': 'x\nz\n' },
  })
  commitAll(dir, 'change')
  const p = build(dir, ['HEAD~1', 'HEAD'])
  const idx = name => p.files.findIndex(f => f.path === name)
  assert.equal(p.files[idx('mix.txt')].meta.addedLines, 2)
  assert.equal(p.whitespace[idx('ws.js')], null)
  assert.equal(p.whitespace[idx('mix.txt')].meta.addedLines, 1)
  assert.equal(p.whitespace[idx('mix.txt')].expandable, true)
  assert.equal(idx('plain.txt') in p.whitespace, false)
})

test('a reindent-only commit makes every file null', () => {
  const dir = repo({ before: { 'ws.js': 'a\nb\n' }, after: { 'ws.js': '  a\n  b\n' } })
  commitAll(dir, 'reindent')
  assert.deepEqual(build(dir, ['HEAD~1', 'HEAD']).whitespace, { 0: null })
})

test('no whitespace-only changes leaves whitespace empty', () => {
  const dir = repo({ before: { 'a.txt': 'a\n' }, after: { 'a.txt': 'b\n' } })
  const d = readDiffs(dir, [])
  assert.deepEqual([d.normalW, d.fullW], [undefined, undefined])
  assert.deepEqual(build(dir).whitespace, {})
})

test('block offsets search forward from the previous match', () => {
  const hunk = (a, n, body) => `@@ -${a},${n} +${a},${n} @@\n${body}\n`
  const head = 'diff --git a/f.txt b/f.txt\n--- a/f.txt\n+++ b/f.txt\n'
  const full = head + hunk(1, 3, ' a\n b\n c') + hunk(10, 2, ' x\n y') + hunk(1, 3, ' a\n b\n c')
  const normal = head + hunk(10, 2, ' x\n y') + hunk(2, 2, ' b\n c')
  const [r1, r2] = buildPayload({ normal, full, title: 't', style: 'split' }).files[0].ranges
  assert.ok(r2.start > r1.start, `${r1.start} < ${r2.start}`)
})

test('a renamed file is labelled with its old and new path', () => {
  const dir = repo({
    before: { 'src/old/a.js': lines(10), 'c.js': lines(10, { 1: 'copy source' }) },
    after: { 'c.js': lines(10, { 1: 'changed source' }), 'd.js': lines(10, { 1: 'copy source' }) },
  })
  fs.mkdirSync(path.join(dir, 'src/new'))
  fs.renameSync(path.join(dir, 'src/old/a.js'), path.join(dir, 'src/new/a.js'))
  execFileSync('git', ['-C', dir, 'add', '-A'])
  const files = build(dir, ['--cached', '-M', '-C']).files
  assert.equal(files.find(f => f.path === 'd.js').meta.isCopy, true)
  assert.deepEqual(files.map(f => [f.path, f.label]), [['c.js', undefined], ['d.js', undefined], ['src/new/a.js', 'src/{old → new}/a.js']])
})
