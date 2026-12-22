const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { githubRepo, prFromMessage, addLinks } = require('../src/links');

test('githubRepo parses remote forms', () => {
  const want = { host: 'github.com', owner: 'o', name: 'r' };
  assert.deepEqual(githubRepo('https://github.com/o/r.git'), want);
  assert.deepEqual(githubRepo('https://github.com/o/r/'), want);
  assert.deepEqual(githubRepo('git@github.com:o/r.git'), want);
  assert.deepEqual(githubRepo('ssh://git@ghe.corp:2222/o/r'), { host: 'ghe.corp', owner: 'o', name: 'r' });
  assert.deepEqual(githubRepo('https://ghe.corp:8443/O/r'), { host: 'ghe.corp:8443', owner: 'O', name: 'r' });
  assert.equal(githubRepo('/srv/x.git'), null);
  assert.equal(githubRepo('file:///srv/x.git'), null);
});

test('prFromMessage', () => {
  assert.equal(prFromMessage('fix: y (#641)'), 641);
  assert.equal(prFromMessage('Merge pull request #640 from a/b'), 640);
  assert.equal(prFromMessage('no pr'), null);
});

function setup(origin, ghBody) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'links-'));
  const repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  execFileSync('git', ['-C', repo, 'init', '-q']);
  if (origin) execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', origin]);
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  const marker = path.join(root, 'called');
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\ntouch '${marker}'\n${ghBody}\n`, { mode: 0o755 });
  return { root, repo, bin, marker };
}

function withGh(s, fn) {
  const old = process.env.PATH;
  process.env.PATH = s.bin + path.delimiter + old;
  try {
    return fn();
  } finally {
    process.env.PATH = old;
    fs.rmSync(s.root, { recursive: true, force: true });
  }
}

const oid = (c) => c.repeat(40);
const mk = () => [
  { sha: 'aaaaaaa', oid: oid('a'), subject: 'x', body: '' },
  { sha: 'bbbbbbb', oid: oid('b'), subject: 'z (#9)', body: '' },
];

test('addLinks uses gh on an enterprise host', () => {
  const json = '{"data":{"repository":{"c0":{"associatedPullRequests":{"nodes":[{"number":7,"url":"https://ghe.corp/o/r/pull/7","title":"T"}]}},"c1":null}}}';
  const s = setup('git@ghe.corp:o/r.git', `echo '${json}'`);
  const [a, b] = withGh(s, () => addLinks(s.repo, mk()));
  assert.equal(a.url, `https://ghe.corp/o/r/commit/${oid('a')}`);
  assert.equal(a.pr.number, 7);
  assert.equal(b.pr.number, 9);
  assert.equal(b.url, undefined);
});

test('addLinks falls back to the message on github.com when gh fails', () => {
  const s = setup('https://github.com/o/r.git', 'exit 1');
  const [, b] = withGh(s, () => addLinks(s.repo, mk()));
  assert.equal(b.pr.url, 'https://github.com/o/r/pull/9');
  assert.equal(b.url, undefined);
});

test('addLinks adds nothing on another host when gh fails', () => {
  const s = setup('https://ghe.corp/o/r.git', 'exit 1');
  const [a, b] = withGh(s, () => addLinks(s.repo, mk()));
  assert.equal(a.pr, undefined);
  assert.equal(b.pr, undefined);
  assert.equal(b.url, undefined);
});

test('addLinks without origin never runs gh', () => {
  const s = setup(null, 'exit 1');
  withGh(s, () => {
    assert.equal(addLinks(s.repo, mk())[1].pr, undefined);
    assert.equal(fs.existsSync(s.marker), false);
  });
});

test('addLinks with no commits never runs gh', () => {
  const s = setup('https://github.com/o/r.git', 'exit 1');
  withGh(s, () => {
    assert.deepEqual(addLinks(s.repo, []), []);
    assert.equal(fs.existsSync(s.marker), false);
  });
});

test('addLinks gives up on a stalled gh quickly and says why', () => {
  const s = setup('https://github.com/o/r.git', 'exec sleep 30');
  const warnings = [];
  const started = Date.now();
  const [, b] = withGh(s, () => addLinks(s.repo, mk(), warnings));
  assert.ok(Date.now() - started < 4000);
  assert.equal(b.pr.url, 'https://github.com/o/r/pull/9');
  assert.deepEqual(warnings, [{ msg: 'commit-links-lookup-failed', fields: { reason: 'ETIMEDOUT' } }]);
});
