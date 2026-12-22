const { execFileSync } = require('node:child_process')

const PART = /^[\w.-]+$/
const MAX = 100

function githubRepo(url) {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?([^/]+)\/|ssh:\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/|[\w.-]+@([^/:]+):)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(String(url).trim())
  if (!m) return null
  const host = m[1] || m[2] || m[3]
  const [owner, name] = [m[4], m[5]]
  if (!/^[\w.-]+(:\d+)?$/.test(host) || !PART.test(owner) || !PART.test(name)) return null
  return { host, owner, name }
}

function prFromMessage(subject) {
  const m = /\(#(\d+)\)\s*$/.exec(subject) || /^Merge pull request #(\d+)/.exec(subject)
  return m ? +m[1] : null
}

function run(file, args) {
  return execFileSync(file, args, { encoding: 'utf8', timeout: 2000, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GH_PROMPT_DISABLED: '1' } })
}

function lookup(repo, oids) {
  const aliases = oids.map((o, i) => `c${i}:object(expression:"${o}"){...on Commit{associatedPullRequests(first:1){nodes{number url title}}}}`).join(' ')
  const query = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){${aliases}}}`
  const out = run('gh', ['api', '--hostname', repo.host, 'graphql', '-f', `owner=${repo.owner}`, '-f', `name=${repo.name}`, '-f', `query=${query}`])
  const repository = JSON.parse(out).data.repository
  if (!repository) throw new Error('no repository')
  return repository
}

function addLinks(cwd, commits, warnings = []) {
  if (!commits.length) return commits
  let repo = null
  try {
    repo = githubRepo(execFileSync('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {}
  if (!repo) return commits
  const base = `https://${repo.host}/${repo.owner}/${repo.name}`
  const head = commits.slice(0, MAX).filter((c) => /^[0-9a-f]{40,64}$/.test(c.oid))
  let found = null
  let confirmed = repo.host === 'github.com'
  try {
    found = lookup(repo, head.map((c) => c.oid))
    confirmed = true
  } catch (e) {
    warnings.push({ msg: 'commit-links-lookup-failed', fields: { reason: e.code || 'failed' } })
  }
  if (!confirmed) return commits
  const index = new Map(head.map((c, i) => [c, i]))
  for (const c of commits) {
    const hit = found && found['c' + index.get(c)]
    if (hit) {
      c.url = `${base}/commit/${c.oid}`
      const n = hit.associatedPullRequests && hit.associatedPullRequests.nodes[0]
      if (n && typeof n.url === 'string' && n.url.startsWith('https://')) {
        c.pr = { number: n.number, url: n.url, title: n.title }
        continue
      }
    }
    const num = prFromMessage(c.subject)
    if (num) c.pr = { number: num, url: `${base}/pull/${num}` }
  }
  return commits
}

module.exports = { githubRepo, prFromMessage, addLinks }
