const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readMoved } = require('../src/moves');

let dir;
const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
const w = (f, s) => fs.writeFileSync(path.join(dir, f), s);
const commit = (msg) => {
  git('add', '-A');
  git('commit', '-q', '-m', msg);
};
const only = (runs, side) => runs.filter((r) => r.side === side);

const fn = (pad, tag) => [
  `function compute${tag}(items) {`,
  '  const total = items.reduce((a, b) => a + b.price, 0);',
  '  if (total > 1000) {',
  '    applyDiscountToEveryItem(items);',
  '  }',
  '  const tax = calculateTaxForRegion(total);',
  '  logger.info("computed total", total, tax);',
  '  return total + tax;',
  '}',
].map((l) => pad + l).join('\n') + '\n';
const body = (n) => Array.from({ length: n }, (_, i) => `const filler${i} = makeSomethingUnique(${i});`).join('\n') + '\n';

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'moves-'));
  git('init', '-q', '-b', 'main');
  w('a.js', body(5) + fn('', 'A') + body(5));
  w('b.js', body(3));
  commit('base');
  w('a.js', body(5) + body(5));
  w('b.js', body(3) + fn('    ', 'A'));
  commit('move');
  w('a.js', body(5) + body(5) + '// edit one\n');
  commit('edit');
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a reindented move is paired on both sides', () => {
  const m = readMoved(dir, ['HEAD~2', 'HEAD~1']);
  const keyA = 'a.js\0a.js', keyB = 'b.js\0b.js';
  assert.equal(only(m[keyA], 'old').length, 1);
  const old = only(m[keyA], 'old')[0];
  assert.equal(old.kind, 'moved');
  assert.deepEqual([old.start, old.end], [6, 14]);
  assert.deepEqual(old.other, { path: 'b.js', line: 4 });
  const added = only(m[keyB], 'new')[0];
  assert.deepEqual([added.start, added.end], [4, 12]);
  assert.deepEqual(added.other, { path: 'a.js', line: 6 });
});

test('a plain edit has no moves', () => {
  assert.deepEqual(readMoved(dir, ['HEAD~1', 'HEAD']), {});
});

test('similar moved blocks pair with their own source', () => {
  const a = (tag) => [
    `function ${tag}() {`,
    '  const resultOfComputation = computeSomethingExpensive();',
    '  }',
    '});',
    `  finish${tag}(resultOfComputation, anotherLongArgument);`,
  ].join('\n') + '\n';
  git('checkout', '-q', '-b', 'two', 'HEAD~2');
  w('a.js', a('one') + body(3) + a('two'));
  w('b.js', body(2));
  commit('base2');
  w('a.js', body(3));
  w('b.js', body(2) + a('one') + body(3) + a('two'));
  commit('move2');
  const m = readMoved(dir, ['HEAD~1', 'HEAD']);
  const news = only(m['b.js\0b.js'], 'new');
  assert.ok(news.length >= 2);
  const lineOf = (tag) => fs.readFileSync(path.join(dir, 'b.js'), 'utf8').split('\n').findIndex((l) => l === `function ${tag}() {`) + 1;
  const old = (tag) => git('show', 'HEAD~1:a.js').split('\n').findIndex((l) => l === `function ${tag}() {`) + 1;
  for (const tag of ['one', 'two']) {
    const r = news.find((x) => x.start === lineOf(tag));
    assert.ok(r, tag);
    assert.deepEqual(r.other, { path: 'a.js', line: old(tag) });
  }
});

test('a one-line reindent marked moved yields no runs', () => {
  const line = (pad) => `${pad}const reindentedOnly = computeSomething(argumentOne);\n`;
  git('checkout', '-q', '-b', 'oneline', 'main');
  w('c.js', line('') + body(2));
  commit('one-base');
  w('c.js', body(2) + line('  '));
  commit('one-move');
  assert.deepEqual(readMoved(dir, ['HEAD~1', 'HEAD']), {});
});
