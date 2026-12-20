const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { gaps, expand, toBlocks } = require('../page/ranges.js')

const mk = () => ({
  expandable: true, binary: false, eof: {},
  lines: Array.from({ length: 100 }, (_, i) => ' line ' + i),
  ranges: [
    { start: 30, end: 40, oldStart: 31, newStart: 31, section: 'sec' },
    { start: 70, end: 80, oldStart: 71, newStart: 71, section: 'two' },
  ],
})
const se = rs => rs.map(r => [r.start, r.end])

test('gaps lists non-empty gaps with their actions', () => {
  const f = mk()
  assert.deepEqual(gaps(f).map(g => [g.index, g.start, g.end, g.size, g.actions]),
    [[0, 0, 30, 30, ['up', 'all']], [1, 40, 70, 30, ['up', 'down', 'all']], [2, 80, 100, 20, ['all']]])
  const g2 = gaps({ ...f, lines: f.lines.concat(f.lines.slice(0, 10)) }).pop()
  assert.deepEqual([g2.size, g2.actions], [30, ['down', 'all']])
  assert.deepEqual(gaps({ ...f, ranges: [{ ...f.ranges[0], start: 10 }, f.ranges[1]] })[0].actions, ['all'])
  assert.deepEqual(gaps(f, 40).map(g => g.actions), [['all'], ['all'], ['all']])
  assert.deepEqual(gaps({ ...f, expandable: false }), [])
  assert.deepEqual(gaps({ ...f, ranges: [] }), [])
})

test('expand moves edges, merges touching ranges, never mutates', () => {
  const f = mk()
  const original = JSON.parse(JSON.stringify(f.ranges))
  assert.deepEqual(se(expand(f, 1, 'up')), [[30, 40], [50, 80]])
  assert.deepEqual(se(expand(f, 1, 'down')), [[30, 60], [70, 80]])
  assert.deepEqual(se(expand(f, 1, 'all')), [[30, 80]])
  const tall = { ...f, lines: f.lines.concat(f.lines.slice(0, 10)) }
  assert.deepEqual(se(expand(tall, 2, 'down')), [[30, 40], [70, 100]])
  assert.deepEqual(se(expand(tall, 2, 'up')), [[30, 40], [70, 80]])
  assert.deepEqual(se(expand(f, 2, 'all')), [[30, 40], [70, 100]])
  assert.deepEqual(se(expand(f, 0, 'all')), [[0, 40], [70, 80]])
  assert.deepEqual(se(expand(f, 1, 'up', 25)), [[30, 40], [45, 80]])
  assert.deepEqual(se(expand(f, 1, 'up', 500)), [[30, 40], [70, 80]])
  assert.equal(expand(f, 1, 'up')[1].oldStart, 51)
  assert.equal(expand(f, 1, 'up')[1].newStart, 51)
  assert.equal(expand(f, 1, 'up')[1].section, '')
  assert.equal(expand(f, 1, 'down')[0].section, 'sec')
  assert.deepEqual(expand(f, 1, 'all')[0], { start: 30, end: 80, oldStart: 31, newStart: 31, section: 'sec' })
  assert.deepEqual(f.ranges, original)
})

test('toBlocks numbers lines and prints git-style headers', () => {
  const f = { binary: false, lines: [' a', '-b', '+c', ' d'], eof: { 3: '\\ No newline at end of file' },
    ranges: [{ start: 0, end: 4, oldStart: 5, newStart: 7, section: 'fn' }] }
  const [b] = toBlocks(f)
  assert.equal(b.header, '@@ -5,3 +7,3 @@ fn')
  assert.equal(b.oldStartLine, 5)
  assert.equal(b.oldStartLine2, null)
  assert.equal(b.newStartLine, 7)
  assert.deepEqual(b.lines.map(l => [l.type, l.oldNumber, l.newNumber, l.content]),
    [['context', 5, 7, ' a'], ['delete', 6, undefined, '-b'], ['insert', undefined, 8, '+c'], ['context', 7, 9, ' d']])
  assert.ok(b.lines[3].noNewline)
  assert.ok(!b.lines[0].noNewline)
})

test('empty sides print start minus one; binary has no lines', () => {
  const added = { binary: false, eof: {}, lines: ['+x', '+y'], ranges: [{ start: 0, end: 2, oldStart: 1, newStart: 1, section: '' }] }
  assert.equal(toBlocks(added)[0].header, '@@ -0,0 +1,2 @@')
  assert.equal(toBlocks(added)[0].oldStartLine, 0)
  const bin = toBlocks({ binary: true, lines: [], eof: {}, ranges: [] })
  assert.equal(bin.length, 1)
  assert.equal(bin[0].header, 'Binary file')
  assert.deepEqual(bin[0].lines, [])
})

test('only DiffRanges leaks as a browser global', () => {
  const ctx = vm.createContext({})
  vm.runInContext(fs.readFileSync(require.resolve('../page/ranges.js'), 'utf8'), ctx)
  assert.deepEqual(Object.keys(ctx), ['DiffRanges'])
  assert.deepEqual(Object.keys(ctx.DiffRanges).sort(), ['expand', 'gaps', 'toBlocks'])
})
