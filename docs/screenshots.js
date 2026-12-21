// node docs/screenshots.js  — rebuilds the README images from a throwaway demo repo
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright-core')

const root = path.join(__dirname, '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'diff-page-demo-'))
const repo = path.join(tmp, 'repo')
const ident = ['-c', 'user.name=demo', '-c', 'user.email=demo@example.com', '-C', repo]
const git = (...a) => execFileSync('git', [...ident, ...a], { encoding: 'utf8' })
const write = (p, s) => {
  fs.mkdirSync(path.dirname(path.join(repo, p)), { recursive: true })
  fs.writeFileSync(path.join(repo, p), s)
}
const commit = (msg, date) => {
  git('add', '-A')
  execFileSync('git', [...ident, 'commit', '-q', '-m', msg], { env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } })
}

const dateHelpers = `function pad(n) {
  return String(n).padStart(2, '0')
}

function formatDate(d) {
  const year = d.getFullYear()
  const month = pad(d.getMonth() + 1)
  const day = pad(d.getDate())
  return year + '-' + month + '-' + day
}

function daysBetween(a, b) {
  const ms = Math.abs(b.getTime() - a.getTime())
  return Math.round(ms / 86400000)
}

function isWeekend(d) {
  const day = d.getDay()
  return day === 0 || day === 6
}
`

const csvBlock = `  const fields = line.split(',')
  const row = {}
  for (let i = 0; i < fields.length; i++) {
    row[headers[i]] = fields[i].trim()
  }
  return row
`

const appBefore = `const fs = require('node:fs')

${dateHelpers}
function loadRows(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\\n')
  const headers = lines[0].split(',')
  const rows = []
  for (const line of lines.slice(1)) {
    if (!line) continue
${csvBlock.replace(/^ {2}/gm, '    ').replace('return row', 'rows.push(row)').replace(/\n\s*rows\.push\(row\)\n/, '\n    rows.push(row)\n')}  }
  return rows
}

function summarize(rows) {
  const total = rows.length
  const first = rows[0] ? formatDate(new Date(rows[0].date)) : 'none'
  return { total, first }
}

module.exports = { loadRows, summarize }
`

fs.mkdirSync(repo)
git('init', '-q', '-b', 'main')
write('package.json', '{\n  "name": "report-tool",\n  "version": "1.0.0"\n}\n')
write('src/app.js', appBefore)
commit('Initial report tool', '2026-01-05T10:00:00')
git('checkout', '-q', '-b', 'feature/date-utils')

const moved = appBefore.replace(dateHelpers + '\n', '').replace('\nmodule.exports', '\n' + dateHelpers + '\nmodule.exports').replace('{ loadRows, summarize }', '{ loadRows, summarize, pad, formatDate, daysBetween, isWeekend }')
write('src/app.js', moved)
commit('Move date helpers below the loader', '2026-01-06T09:30:00')

const app2 = fs.readFileSync(path.join(repo, 'src/app.js'), 'utf8')
write('src/app.js', app2.replace('function summarize(rows) {', `function parseLine(line, headers) {\n${csvBlock}}\n\nfunction summarize(rows) {`).replace('const total = rows.length', 'const total = rows.filter(Boolean).length').replace('module.exports = { loadRows,', 'module.exports = { loadRows, parseLine,'))
commit('Add parseLine for CSV rows', '2026-01-06T14:10:00')

write('test/date.test.js', `const test = require('node:test')
const assert = require('node:assert')
const { pad, formatDate, daysBetween, isWeekend } = require('../src/app')

test('pad adds a leading zero', () => {
  assert.strictEqual(pad(7), '07')
})

test('formatDate is ISO-like', () => {
  assert.strictEqual(formatDate(new Date(2026, 0, 6)), '2026-01-06')
})

test('daysBetween ignores order', () => {
  assert.strictEqual(daysBetween(new Date(2026, 0, 1), new Date(2026, 0, 4)), 3)
  assert.strictEqual(daysBetween(new Date(2026, 0, 4), new Date(2026, 0, 1)), 3)
})

test('isWeekend', () => {
  assert.strictEqual(isWeekend(new Date(2026, 0, 3)), true)
  assert.strictEqual(isWeekend(new Date(2026, 0, 5)), false)
})
`)
commit('Test the date helpers\n\nCovers pad, formatDate, daysBetween and isWeekend.\nThe helpers had no tests while they lived in app.js.\nRun with node --test.', '2026-01-07T11:00:00')

const html = path.join(tmp, 'page.html')
execFileSync('node', [path.join(root, 'bin/git-diff-page.js'), '-C', repo, '-t', 'feature/date-utils', '-F', html, '--', 'main..feature/date-utils'], { encoding: 'utf8' })

async function open(browser, scheme, mode) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5, colorScheme: scheme })
  const page = await ctx.newPage()
  await page.goto('file://' + html)
  await page.waitForSelector('.dp-file')
  if (mode === 'split') await page.click('#mode button[data-mode="split"]')
  await page.waitForSelector('tr.dp-moved')
  await page.waitForTimeout(500)
  return page
}

async function shot(page, name, height) {
  await page.screenshot({ path: path.join(__dirname, name), fullPage: true, clip: { x: 0, y: 0, width: 1280, height } })
}

const bottomOf = (page, sel) => page.evaluate(s => {
  const rows = [...document.querySelectorAll(s)]
  return Math.ceil(Math.max(...rows.map(r => r.getBoundingClientRect().bottom)) + scrollY)
}, sel)

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const light = await open(browser, 'light', 'split')
    const kinds = await light.evaluate(() => [!!document.querySelector('tr.dp-moved'), !!document.querySelector('tr.dp-copied'), !!document.querySelector('svg.dp-arrows')])
    if (!kinds.every(Boolean)) throw new Error('moved/copied markers missing: ' + kinds)
    await shot(light, 'split-light.png', await bottomOf(light, 'tr.dp-moved, tr.dp-copied') + 120)

    const dark = await open(browser, 'dark', 'unified')
    await dark.click('.dp-pick >> nth=0')
    await dark.waitForSelector('tr.dp-moved')
    await dark.waitForTimeout(500)
    await shot(dark, 'unified-dark.png', await bottomOf(dark, 'tr.dp-moved') + 120)
  } finally {
    await browser.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})()
