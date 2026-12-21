const { ASSETS } = require('./assets')

const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:">`

function safe(text, closing) {
  if (text.toLowerCase().includes(closing)) throw new Error(`inlined asset contains ${closing}`)
  return text
}

function renderPage(payload, assets, { csp = false } = {}) {
  const json = JSON.stringify(payload).split('<').join('\\u003c')
  for (const a of ASSETS) if (typeof assets[a.key] !== 'string') throw new Error(`missing asset: ${a.key}`)
  const emit = a => a.tag === 'style'
    ? `<style${a.media ? ` media="${a.media}"` : ''}>${safe(assets[a.key], '</style')}</style>`
    : `<script>${safe(assets[a.key], '</script')}</script>`
  const styles = ASSETS.filter(a => a.tag === 'style').map(emit)
  const scripts = ASSETS.filter(a => a.tag === 'script').map(emit)
  return [
    '<!doctype html>',
    `<html lang="en"><head>${csp ? CSP : ''}<meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light dark">',
    `<title>${escapeHtml(payload.title)}</title>`,
    ...styles,
    '</head><body><div id="app"></div>',
    `<script type="application/json" id="payload">${json}</script>`,
    ...scripts,
    '</body></html>',
  ].join('\n')
}

module.exports = { renderPage }
