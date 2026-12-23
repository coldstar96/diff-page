const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readMoved } = require('../src/moves');

let dir;
const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
const w = (f, s) => {
  fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
  fs.writeFileSync(path.join(dir, f), s);
};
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
  assert.deepEqual(readMoved(dir, ['HEAD~1', 'HEAD'], { lines: 3, chars: 1 }), {});
});

const block = (tag, pad = '') => [
  `${pad}const ${tag}Config = loadConfigurationFromDisk("${tag}");`,
  `${pad}const ${tag}Result = await runExpensiveOperation(${tag}Config);`,
  `${pad}renderResultsToTheScreen(${tag}Result, ${tag}Config);`,
  `${pad}await persistResultsToStorage(${tag}Result);`,
].join('\n') + '\n';
const two = (name, before, after, min) => {
  git('checkout', '-q', '-b', name, 'main');
  for (const [f, s] of Object.entries(before)) w(f, s);
  commit(name + '-base');
  for (const [f, s] of Object.entries(after)) w(f, s);
  commit(name + '-change');
  return readMoved(dir, ['HEAD~1', 'HEAD'], min);
};
const runsOf = (m) => Object.values(m).flat();

test('a block that only gains lines around it is not a move', () => {
  const m = two('around', {
    'v.js': 'onScroll: handleScroll,\n' + block('alpha') + 'children: [\n',
  }, {
    'v.js': 'onScroll: handleScroll,\n' + 'const addedAbove = computeSomethingNew();\n' + block('alpha', '  ') + 'const addedBelow = computeSomethingElse();\nchildren: [\n',
  });
  assert.deepEqual(m, {});
});

test('a block moved past unchanged code stays moved', () => {
  const u = body(8).replace(/filler/g, 'kept');
  const m = two('past', {
    'p.js': body(2) + block('beta') + u + body(2),
  }, {
    'p.js': body(2) + u + block('beta') + 'const addedNext = computeSomethingNew();\n' + body(2),
  });
  assert.equal(only(runsOf(m), 'old').length, 1);
  assert.equal(only(runsOf(m), 'new').length, 1);
});

test('a cross-file move is not mistaken for same-area', () => {
  const m = two('cross', {
    'x.js': block('gamma') + body(3),
    'y.js': body(3),
  }, {
    'x.js': body(3),
    'y.js': block('gamma') + body(3),
  });
  assert.equal(only(m['x.js\0x.js'], 'old').length, 1);
  assert.equal(only(m['y.js\0y.js'], 'new').length, 1);
});

test('no dangling other', () => {
  const m = two('dangle', {
    'd.js': body(2) + block('delta') + body(2),
    'e.js': body(2),
  }, {
    'd.js': body(2) + block('delta').split('\n').slice(0, 3).map((l) => '  ' + l).join('\n') + '\n' + body(2),
    'e.js': body(2) + block('delta'),
  });
  assert.ok(runsOf(m).length > 0);
  for (const [k, runs] of Object.entries(m)) {
    for (const r of runs) {
      if (!r.other) continue;
      const opp = Object.entries(m).flatMap(([k2, rs]) => rs.map((x) => ({ ...x, p: k2.split('\0')[r.side === 'old' ? 1 : 0] })));
      assert.ok(opp.some((x) => x.side !== r.side && x.p === r.other.path && r.other.line >= x.start && r.other.line <= x.end), k);
    }
  }
});

test('swapped blocks stay moved', () => {
  const u = 'const unchangedLineBetween = keepThisLineAsIs(1);\n';
  const m = two('swap', {
    's.js': block('eps') + u + block('zeta'),
  }, {
    's.js': block('zeta') + u + block('eps'),
  });
  assert.ok(runsOf(m).length > 0);
});

test('a move covers only the block, not the edges it dragged along', () => {
  const tail = body(2).replace(/filler/g, 'tail');
  const moved = '}\n\n' + fn('', 'E') + '\n';
  const after = body(2).replace(/filler/g, 'after');
  const m = two('edges', {
    'm.js': body(2) + moved + tail,
    'n.js': body(2) + after,
  }, {
    'm.js': body(2) + tail,
    'n.js': body(2) + moved + after,
  });
  assert.deepEqual(m, {
    'm.js\0m.js': [{ kind: 'moved', side: 'old', start: 5, end: 13, other: { path: 'n.js', line: 5 } }],
    'n.js\0n.js': [{ kind: 'moved', side: 'new', start: 5, end: 13, other: { path: 'm.js', line: 5 } }],
  });
});

test('closers and a blank do not count towards a move', () => {
  const moved = '}\n}\n\nconst onlyRealLine = computeSomethingExpensive(argumentOne);\n';
  const tail = body(2).replace(/filler/g, 'tail');
  const m = two('closers', {
    'q.js': body(2) + moved + tail,
    'r.js': body(2),
  }, {
    'q.js': body(2) + tail,
    'r.js': body(2) + moved,
  }, { lines: 3, chars: 1 });
  assert.deepEqual(m, {});
});

const short = [
  'const first = loadFirstThing(options);',
  'const second = loadSecondThing(first);',
  'return combine(first, second);',
].join('\n') + '\n';
const jumped = (name, moved) => {
  const u = body(8).replace(/filler/g, 'kept');
  return two(name, { 'p.js': body(2) + moved + u + body(2) }, { 'p.js': body(2) + u + moved + body(2) });
};

test('a move under the default size is marked only with a smaller minimum', () => {
  assert.deepEqual(jumped('short', short), {});
  assert.equal(runsOf(readMoved(dir, ['HEAD~1', 'HEAD'], { lines: 3, chars: 60 })).length, 2);
});

test('a raised line minimum hides a four-line move', () => {
  assert.equal(runsOf(jumped('raised', block('theta'))).length, 2);
  assert.deepEqual(readMoved(dir, ['HEAD~1', 'HEAD'], { lines: 5, chars: 1 }), {});
});

const gap = (tag) => body(8).replace(/filler/g, tag);
const [X, Y, Z] = ['xray', 'yankee', 'zulu'].map((t) => block(t));

test('a block split differently on the two sides is linked from both', () => {
  const m = two('uneven', {
    'u.js': X + Y + Z + gap('k') + gap('m'),
  }, {
    'u.js': gap('k') + X + Y + gap('m') + Y + Z,
  });
  const runs = m['u.js\0u.js'];
  assert.deepEqual(only(runs, 'new').map((r) => [r.start, r.end, r.other]), [
    [9, 16, { path: 'u.js', line: 1 }],
    [25, 32, { path: 'u.js', line: 5 }],
  ]);
  assert.ok(runs.every((r) => r.other && !('more' in r)), JSON.stringify(runs));
});

test('identical blocks moved in two folders each link to their own folder', () => {
  const same = block('twin');
  const m = two('folders', {
    'one/a.js': same + gap('p'), 'one/b.js': gap('q'),
    'two/a.js': same + gap('r'), 'two/b.js': gap('s'),
  }, {
    'one/a.js': gap('p'), 'one/b.js': gap('q') + same,
    'two/a.js': gap('r'), 'two/b.js': gap('s') + same,
  });
  for (const d of ['one', 'two']) {
    const [old] = m[`${d}/a.js\0${d}/a.js`], [added] = m[`${d}/b.js\0${d}/b.js`];
    assert.deepEqual([old.other, old.more], [{ path: `${d}/b.js`, line: 9 }, 1]);
    assert.deepEqual([added.other, added.more], [{ path: `${d}/a.js`, line: 1 }, 1]);
  }
});

test('a far end split into pieces under the minimum is not linked', () => {
  const l = ['one', 'two', 'three', 'four', 'five', 'six'].map((n) => `const ${n}Value = await loadTheRecordFor("${n}");\n`);
  const m = two('pieces', {
    'f.js': l.join('') + gap('k') + gap('m') + gap('n'),
  }, {
    'f.js': gap('k') + l.slice(0, 3).join('') + gap('m') + l.slice(3).join('') + gap('n') + l.slice(1, 5).join(''),
  }, { lines: 4, chars: 1 });
  assert.deepEqual(m, { 'f.js\0f.js': [{ kind: 'moved', side: 'new', start: 31, end: 34, other: null }] });
});

test('a source deleted in two file diffs counts once', () => {
  const a = block('iota') + 'finishTheIotaRun(iotaResult);\nreleaseTheIotaLock(iotaConfig);\n';
  const kept = body(30).replace(/filler/g, 'stay');
  two('copydiff', { 'a.js': a + kept, 'c.js': gap('k') }, { 'a.js': kept + '// one\n', 'copy.js': kept + '// two\n', 'c.js': gap('k') + a });
  assert.match(git('diff', '-M', '-C', '--name-status', 'HEAD~1', 'HEAD'), /^C\d+\ta\.js\tcopy\.js$/m);
  assert.deepEqual(readMoved(dir, ['-M', '-C', 'HEAD~1', 'HEAD'])['c.js\0c.js'], [
    { kind: 'moved', side: 'new', start: 9, end: 14, other: { path: 'a.js', line: 1 } },
  ]);
});
