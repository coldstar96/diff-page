const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readCommits } = require('../src/commits');

let dir;
const git = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' }).trim();
const commit = (file, msg) => {
  fs.writeFileSync(path.join(dir, file), msg + '\n');
  git('add', '.');
  git('commit', '-m', msg);
};
const subjects = (args) => readCommits(dir, args).commits.map((c) => c.subject);

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commits-'));
  git('init', '-q', '-b', 'main');
  commit('a', 'one');
  commit('b', 'two\n\nwhy\n\nmore <b>');
  commit('c', 'three');
  git('checkout', '-q', '-b', 'side', 'HEAD~2');
  commit('d', 'side1');
  git('checkout', '-q', 'main');
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('range lists commits oldest first with verbatim body', () => {
  const cs = readCommits(dir, ['HEAD~2..HEAD']).commits;
  assert.deepStrictEqual(cs.map((c) => c.subject), ['two', 'three']);
  assert.strictEqual(cs[0].body, 'why\n\nmore <b>');
  assert.match(cs[0].sha, /^[0-9a-f]{7,}$/);
  assert.strictEqual(cs[1].body, '');
});

test('open-ended range', () => assert.deepStrictEqual(subjects(['HEAD~2..']), ['two', 'three']));
test('two revisions', () => assert.deepStrictEqual(subjects(['HEAD~2', 'HEAD']), ['two', 'three']));
test('three dots keeps only the right side', () => assert.deepStrictEqual(subjects(['main...side']), ['side1']));
test('B^! is one commit', () => assert.deepStrictEqual(subjects(['HEAD~1^!']), ['two']));
test('merge commit B^! excludes every parent', () => {
  git('checkout', '-q', '-b', 'm', 'main');
  git('merge', '-q', '--no-ff', '-m', 'merge', 'side');
  assert.deepStrictEqual(subjects(['m^!']), ['merge']);
  git('checkout', '-q', 'main');
});

const EMPTY = { commits: [], uncommitted: false };
const plain = ({ commits, uncommitted }) => ({ commits, uncommitted });

test('HEAD, no revision and flags only give the empty result', () => {
  for (const args of [['HEAD'], ['--cached', 'HEAD'], [], ['-M', '-U10']]) {
    assert.deepStrictEqual(plain(readCommits(dir, args)), EMPTY, args.join(' '));
  }
});

test('bad revision gives the empty result', () => {
  assert.deepStrictEqual(plain(readCommits(dir, ['nope..HEAD'])), EMPTY);
  assert.deepStrictEqual(plain(readCommits(dir, ['nope'])), EMPTY);
});

test('single revision lists commits since it, clean tree', () => {
  const r = readCommits(dir, ['HEAD~2']);
  assert.deepStrictEqual(r.commits.map((c) => c.subject), ['two', 'three']);
  assert.strictEqual(r.uncommitted, false);
});

test('single revision with a modified tracked file is uncommitted', () => {
  fs.appendFileSync(path.join(dir, 'a'), 'x\n');
  assert.strictEqual(readCommits(dir, ['HEAD~2']).uncommitted, true);
  assert.strictEqual(readCommits(dir, ['--cached', 'HEAD~2']).uncommitted, false);
  assert.strictEqual(readCommits(dir, ['HEAD~2..HEAD']).uncommitted, false);
  git('checkout', '--', 'a');
});

test('unborn HEAD gives the empty result', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'commits-empty-'));
  execFileSync('git', ['-C', d, 'init', '-q']);
  assert.deepStrictEqual(plain(readCommits(d, ['HEAD~'])), EMPTY);
  fs.rmSync(d, { recursive: true, force: true });
});

test('pathspec after -- does not change the list', () => {
  assert.deepStrictEqual(subjects(['HEAD~2..HEAD', '--', 'a']), ['two', 'three']);
});
