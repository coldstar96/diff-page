const fs = require('node:fs')
const path = require('node:path')

const pkgDir = name => path.dirname(require.resolve(`${name}/package.json`))
const d2h = path.join(pkgDir('diff2html'), 'bundles')
const hl = path.join(pkgDir('highlight.js'), 'styles')
const own = path.join(__dirname, '..', 'page')
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8')

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

function safe(text, closing) {
  if (text.toLowerCase().includes(closing)) throw new Error(`inlined asset contains ${closing}`)
  return text
}

function renderPage(payload) {
  const json = JSON.stringify(payload).split('<').join('\\u003c')
  const style = (media, css) => `<style${media ? ` media="${media}"` : ''}>${safe(css, '</style')}</style>`
  const script = js => `<script>${safe(js, '</script')}</script>`
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${escapeHtml(payload.title)}</title>`,
    style('(prefers-color-scheme: light)', read(hl, 'github.min.css')),
    style('(prefers-color-scheme: dark)', read(hl, 'github-dark.min.css')),
    style('', read(d2h, 'css', 'diff2html.min.css')),
    style('', read(own, 'page.css')),
    '</head><body><div id="app"></div>',
    `<script type="application/json" id="payload">${json}</script>`,
    script(read(d2h, 'js', 'diff2html-ui-slim.min.js')),
    script(read(own, 'ranges.js')),
    script(read(own, 'page.js')),
    '</body></html>',
  ].join('\n')
}

module.exports = { renderPage }
