const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const MAX_FILES = 200
const MAX_TEXT = 1024 * 1024
const PREFIX = 8192

const stub = p => `diff --git a/${p} b/${p}\nnew file mode 100644\nBinary files /dev/null and b/${p} differ\n`

function synth(p, text) {
  const head = `diff --git a/${p} b/${p}\nnew file mode 100644\n`
  if (text === '') return head
  const endsNl = text.endsWith('\n')
  const lines = (endsNl ? text.slice(0, -1) : text).split('\n')
  return `${head}--- /dev/null\n+++ b/${p}\n@@ -0,0 +1,${lines.length} @@\n${lines.map(l => `+${l}`).join('\n')}\n${endsNl ? '' : '\\ No newline at end of file\n'}`
}

function patchFor(root, p) {
  try {
    const abs = path.join(root, p)
    const st = fs.lstatSync(abs)
    if (st.isSymbolicLink()) {
      return `diff --git a/${p} b/${p}\nnew file mode 120000\n--- /dev/null\n+++ b/${p}\n@@ -0,0 +1 @@\n+${fs.readlinkSync(abs)}\n\\ No newline at end of file\n`
    }
    if (!st.isFile() || st.size > MAX_TEXT) return stub(p)
    const fd = fs.openSync(abs, 'r')
    const head = Buffer.alloc(PREFIX)
    let bytesRead
    try { bytesRead = fs.readSync(fd, head, 0, PREFIX, 0) } finally { fs.closeSync(fd) }
    if (head.subarray(0, bytesRead).includes(0)) return stub(p)
    return synth(p, fs.readFileSync(abs).toString('utf8'))
  } catch {
    return stub(p)
  }
}

const listUntracked = root => execFileSync('git', ['-C', root, 'ls-files', '--others', '--exclude-standard', '-z'], { encoding: 'utf8', maxBuffer: 1 << 30 })
  .split('\0').filter(Boolean)

function untrackedPatches(root, listed = listUntracked(root)) {
  const paths = listed.filter(p => !/[\r\n]/.test(p)).slice(0, MAX_FILES)
  return { text: paths.map(p => patchFor(root, p)).join(''), omitted: listed.length - paths.length }
}

module.exports = { untrackedPatches }
