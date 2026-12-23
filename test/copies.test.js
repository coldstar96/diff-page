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
const touch = (f) => fs.appendFileSync(path.join(dir, f), 'const touched = 1;\n');
const commit = (msg) => {
  git('add', '-A');
  git('commit', '-q', '-m', msg);
};
const copies = (args, cwd = dir, min) => {
  const raw = execFileSync('git', ['-C', cwd, 'diff', '--no-color', ...args], { encoding: 'utf8' });
  const files = parse(raw).map((f) => ({ key: f.oldName + '\0' + f.newName, path: f.newName, lines: f.blocks.flatMap((b) => b.lines) }));
  return findCopies(cwd, args, files, {}, min);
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

test('a block copied from a changed file is found, short repeats are not', () => {
  repo(() => {
    w('c.js', filler(2) + block);
    w('d.js', 'start\n');
    commit('base');
    w('d.js', 'start\n' + block);
    w('e.js', '}\n}\n}\nimport something from "x";\n');
    touch('c.js');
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
    touch('lib/a:b.js');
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
    touch('c.js');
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
    touch('lib/c.js');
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
    touch('src.ts');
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
    touch('src.ts');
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
    touch('src.ts');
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
    touch('src.ts');
    commit('copy');
  });
  const m = copies(['HEAD~1', 'HEAD']);
  assert.deepEqual(runsOf(m, 'z.ts'), [{ kind: 'copied', side: 'new', start: 2, end: 12, other: { path: 'src.ts', line: 2 } }]);
  wipe();
});

test('only changed files are searched, including their untouched lines', () => {
  const other = block.replaceAll('Settings', 'Profile');
  repo(() => {
    w('unchanged.js', block);
    w('changed.js', other + filler(10));
    w('d.js', 'start\n');
    commit('base');
    w('d.js', 'start\n' + block + other);
    touch('changed.js');
  });
  const want = [{ kind: 'copied', side: 'new', start: 8, end: 13, other: { path: 'changed.js', line: 1 } }];
  assert.deepEqual(runsOf(copies(['HEAD']), 'd.js'), want);
  commit('copy');
  assert.deepEqual(runsOf(copies(['HEAD~1', 'HEAD']), 'd.js'), want);
  wipe();
});

test('a staged file named like a stage number is a copy source', () => {
  repo(() => {
    w('1:foo.js', block);
    commit('base');
    w('f.js', block);
    touch('1:foo.js');
    git('add', '-A');
  });
  assert.deepEqual(runsOf(copies(['--cached', 'HEAD']), 'f.js')[0].other, { path: '1:foo.js', line: 1 });
  wipe();
});

test('a changed file over 1 MB is never loaded from git', () => {
  repo(() => {
    w('c.js', block);
    w('big.js', 'x'.repeat(1 << 20) + '\n' + filler(5));
    w('d.js', 'start\n');
    commit('base');
    w('d.js', 'start\n' + block);
    touch('c.js');
    touch('big.js');
    commit('copy');
  });
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'shim-'));
  const log = path.join(bin, 'log');
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$*" in *"cat-file --batch") tee '${log}' | '${real}' "$@" ;; *) exec '${real}' "$@" ;; esac\n`, { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = bin + path.delimiter + old;
  try {
    assert.equal(runsOf(copies(['HEAD~1', 'HEAD']), 'd.js')[0].other.path, 'c.js');
  } finally {
    process.env.PATH = old;
  }
  const asked = fs.readFileSync(log, 'utf8');
  const asks = (f) => asked.includes(sha('HEAD:' + f)) || asked.includes(':' + f + '\n');
  assert.equal(asks('c.js'), true);
  assert.equal(asks('big.js'), false);
  fs.rmSync(bin, { recursive: true, force: true });
  wipe();
});

const lines = block.trimEnd().split('\n');
const grown = (kept, min) => {
  repo(() => {
    w('c.js', kept.join('\n') + '\n');
    w('d.js', 'start\n');
    commit('base');
    w('c.js', block);
    w('d.js', 'start\n' + block);
    commit('copy');
  });
  return runsOf(copies(['HEAD~1', 'HEAD'], dir, min), 'd.js');
};

test('a copy source does not grow into lines added below it', () => {
  assert.deepEqual(grown(lines.slice(0, 4)), [{ kind: 'copied', side: 'new', start: 2, end: 5, other: { path: 'c.js', line: 1 } }]);
  wipe();
});

test('a copy source does not grow into lines added above it', () => {
  assert.deepEqual(grown(lines.slice(2), { lines: 3, chars: 60 }), [{ kind: 'copied', side: 'new', start: 4, end: 7, other: { path: 'c.js', line: 3 } }]);
  wipe();
});

test('a copy starts at its block, not at the end of the previous one', () => {
  repo(() => {
    w('c.js', filler(2) + '}\n\n' + block);
    w('d.js', 'start\n');
    commit('base');
    w('d.js', 'start\n}\n\n' + block);
    touch('c.js');
    commit('copy');
  });
  assert.deepEqual(runsOf(copies(['HEAD~1', 'HEAD']), 'd.js'), [{ kind: 'copied', side: 'new', start: 4, end: 9, other: { path: 'c.js', line: 5 } }]);
  wipe();
});

const copied = (text, run) => {
  repo(() => {
    w('c.js', text);
    w('d.js', 'start\n');
    commit('base');
    w('d.js', 'start\n' + text);
    touch('c.js');
    commit('copy');
  });
  run((min) => runsOf(copies(['HEAD~1', 'HEAD'], dir, min), 'd.js'));
  wipe();
};

test('a copy under the default size is marked only with a smaller minimum', () => {
  const short = [
    'const first = loadFirstThing(options);',
    'const second = loadSecondThing(first);',
    'return combine(first, second);',
  ].join('\n') + '\n';
  copied(short, (marks) => {
    assert.deepEqual(marks(), []);
    assert.equal(marks({ lines: 3, chars: 60 }).length, 1);
  });
});

test('a raised line minimum hides a four-line copy', () => {
  copied(big.split('\n').slice(0, 4).join('\n') + '\n', (marks) => {
    assert.equal(marks().length, 1);
    assert.deepEqual(marks({ lines: 5, chars: 1 }), []);
  });
});
