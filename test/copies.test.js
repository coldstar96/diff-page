const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parse } = require('diff2html');
const { findCopies } = require('../src/copies');
const { newSide } = require('../src/commits');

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
const copies = (args, cwd = dir) => {
  const raw = execFileSync('git', ['-C', cwd, 'diff', '--no-color', ...args], { encoding: 'utf8' });
  const files = parse(raw).map((f) => ({ key: f.oldName + '\0' + f.newName, path: f.newName, lines: f.blocks.flatMap((b) => b.lines) }));
  return findCopies(cwd, args, files, {});
};
const block = [
  'export function loadSettings(path) {',
  '  const raw = readFileSync(path, "utf8");',
  '  const parsed = JSON.parse(raw);',
  '  validateSettingsShape(parsed);',
  '  return parsed;',
  '}',
].join('\n') + '\n';
const filler = (n) => Array.from({ length: n }, (_, i) => `const unrelated${i} = compute(${i});`).join('\n') + '\n';

const repo = (setup) => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'copies-'));
  git('init', '-q', '-b', 'main');
  setup();
};
const runsOf = (m, name) => Object.entries(m).filter(([k]) => k.endsWith('\0' + name)).flatMap(([, v]) => v);
const sha = (r) => git('rev-parse', r);
const wipe = () => fs.rmSync(dir, { recursive: true, force: true });

test('a block copied from an unchanged file is found, short repeats are not', () => {
  repo(() => {
    w('c.js', filler(2) + block);
    w('d.js', 'start\n');
    commit('base');
    w('d.js', 'start\n' + block);
    w('e.js', '}\n}\n}\nimport something from "x";\n');
    commit('copy');
  });
  const m = copies(['HEAD~1', 'HEAD']);
  const [run, ...extra] = runsOf(m, 'd.js');
  assert.equal(extra.length, 0);
  assert.deepEqual(run, { kind: 'copied', side: 'new', start: 2, end: 7, other: { path: 'c.js', line: 3 } });
  assert.deepEqual(runsOf(m, 'e.js'), []);
  wipe();
});

test('a source path containing a colon keeps its path', () => {
  repo(() => {
    w('lib/a:b.js', filler(1) + block);
    w('d.js', 'start\n');
    commit('base');
    w('d.js', 'start\n' + block);
    commit('copy');
  });
  assert.deepEqual(runsOf(copies(['HEAD~1', 'HEAD']), 'd.js')[0].other, { path: 'lib/a:b.js', line: 2 });
  wipe();
});

test('an uncommitted copy is found through the worktree', () => {
  repo(() => {
    w('c.js', block);
    commit('base');
    w('f.js', block);
    git('add', '-N', 'f.js');
  });
  assert.deepEqual(runsOf(copies(['HEAD']), 'f.js')[0].other, { path: 'c.js', line: 1 });
  wipe();
});

test('newSide picks the right-hand side', () => {
  repo(() => {
    for (const n of ['one', 'two', 'three']) {
      w('f', n + '\n');
      commit(n);
    }
  });
  const head = { rev: sha('HEAD') };
  assert.deepEqual(newSide(dir, ['HEAD~1..HEAD']), head);
  assert.deepEqual(newSide(dir, ['HEAD~1', 'HEAD']), head);
  assert.deepEqual(newSide(dir, ['HEAD^!']), head);
  assert.deepEqual(newSide(dir, ['HEAD~2...HEAD']), head);
  assert.deepEqual(newSide(dir, ['HEAD']), { worktree: true });
  assert.deepEqual(newSide(dir, ['--cached', 'HEAD']), { cached: true });
  wipe();
});

test('works from a subdirectory with the source in a sibling directory', () => {
  repo(() => {
    w('lib/c.js', block);
    w('sub/d.js', 'start\n');
    commit('base');
    w('sub/d.js', 'start\n' + block);
    commit('copy');
  });
  const m = copies(['HEAD~1', 'HEAD'], path.join(dir, 'sub'));
  assert.deepEqual(runsOf(m, 'sub/d.js')[0].other, { path: 'lib/c.js', line: 1 });
  wipe();
});

const big = Array.from({ length: 11 }, (_, i) => `  const value${i} = await fetchRecord(client, "key-${i}");`).join('\n') + '\n';

test('a copied block inside a larger addition is found, alone and mixed with new lines', () => {
  repo(() => {
    w('src.ts', 'import x from "x";\n' + big + 'export {};\n');
    commit('base');
    w('alone.ts', '// new file\n' + big);
    w('mixed.ts', '// first new line\n// second new line\n' + big + '// trailing new line\n');
    git('add', '-N', '.');
  });
  const m = copies(['HEAD']);
  assert.deepEqual(runsOf(m, 'alone.ts'), [{ kind: 'copied', side: 'new', start: 2, end: 12, other: { path: 'src.ts', line: 2 } }]);
  assert.deepEqual(runsOf(m, 'mixed.ts'), [{ kind: 'copied', side: 'new', start: 3, end: 13, other: { path: 'src.ts', line: 2 } }]);
  wipe();
});

test('a 3-line block at an odd offset inside a larger addition is found', () => {
  const three = [
    '  const alphaResult = await loadAlphaRecords(client);',
    '  const betaResult = await loadBetaRecords(client);',
    '  const gammaResult = await loadGammaRecords(client);',
  ].join('\n') + '\n';
  repo(() => {
    w('src.ts', 'import x from "x";\n' + three + 'export {};\n');
    commit('base');
    w('odd.ts', '// one\n// two\n// three\n' + three + '// four\n');
    git('add', '-N', '.');
  });
  const m = copies(['HEAD']);
  assert.deepEqual(runsOf(m, 'odd.ts'), [{ kind: 'copied', side: 'new', start: 4, end: 6, other: { path: 'src.ts', line: 2 } }]);
  wipe();
});

test('a block copied inside package-lock.json is not reported', () => {
  repo(() => {
    w('src.ts', big);
    commit('base');
    w('package-lock.json', big);
    git('add', '-N', '.');
  });
  assert.deepEqual(runsOf(copies(['HEAD']), 'package-lock.json'), []);
  wipe();
});

test('a copy whose run comes last is found among hundreds of candidate lines', () => {
  const many = Array.from({ length: 400 }, (_, i) => `const distinctAnchorLine${i} = buildEntry(${i}, "label-${i}");`).join('\n') + '\n';
  repo(() => {
    w('src.ts', 'import x from "x";\n' + big + 'export {};\n');
    w('a.ts', 'start\n');
    w('z.ts', 'start\n');
    commit('base');
    w('a.ts', 'start\n' + many);
    w('z.ts', 'start\n' + big);
    commit('copy');
  });
  const m = copies(['HEAD~1', 'HEAD']);
  assert.deepEqual(runsOf(m, 'z.ts'), [{ kind: 'copied', side: 'new', start: 2, end: 12, other: { path: 'src.ts', line: 2 } }]);
  wipe();
});
