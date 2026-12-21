const fs = require('node:fs')
const path = require('node:path')

const ASSETS = [
  { key: 'hl-light', tag: 'style', media: '(prefers-color-scheme: light)', from: 'highlight.js', file: 'styles/github.min.css' },
  { key: 'hl-dark', tag: 'style', media: '(prefers-color-scheme: dark)', from: 'highlight.js', file: 'styles/github-dark.min.css' },
  { key: 'd2h-css', tag: 'style', media: '', from: 'diff2html', file: 'bundles/css/diff2html.min.css' },
  { key: 'page-css', tag: 'style', media: '', from: 'own', file: 'page/page.css' },
  { key: 'd2h-js', tag: 'script', media: '', from: 'diff2html', file: 'bundles/js/diff2html-ui-slim.min.js' },
  { key: 'ranges-js', tag: 'script', media: '', from: 'own', file: 'page/ranges.js' },
  { key: 'page-js', tag: 'script', media: '', from: 'own', file: 'page/page.js' },
]

const root = from => from === 'own' ? path.join(__dirname, '..') : path.dirname(require.resolve(`${from}/package.json`))

function readAssets() {
  return Object.fromEntries(ASSETS.map(a => [a.key, fs.readFileSync(path.join(root(a.from), a.file), 'utf8')]))
}

module.exports = { ASSETS, readAssets }
