// Web UI for managing accounts: node server.js  (PORT=8787, HOST=127.0.0.1, WEB_PASSWORD=optional basic auth)
const express = require('express')
const path = require('path')
const { Authflow, Titles } = require('prismarine-auth')
const store = require('./lib/store')
const runner = require('./lib/runner')

const app = express()
app.use(express.json())

if (process.env.WEB_PASSWORD) {
  app.use((req, res, next) => {
    const [, b64] = (req.headers.authorization || '').split(' ')
    const pass = b64 && Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':')
    if (pass === process.env.WEB_PASSWORD) return next()
    res.set('WWW-Authenticate', 'Basic realm="coral-advent"').status(401).end()
  })
}
app.use(express.static(path.join(__dirname, 'public')))

const msLogins = {} // account id -> { state, code, url, error }
const pub = a => ({ ...a, password: undefined, hasPassword: !!a.password, logs: runner.logs[a.id] || [], login: msLogins[a.id] })

app.get('/api/accounts', (req, res) => res.json({ running: runner.isRunning(), accounts: store.load().map(pub) }))

app.post('/api/accounts', (req, res) => {
  const { username, password } = req.body || {}
  if (!/^\w{3,16}$/.test(username || '')) return res.status(400).json({ error: 'username must be 3-16 letters/digits/_' })
  if (!password || password.length < 6) return res.status(400).json({ error: 'password must be at least 6 chars' })
  res.json(pub(store.add({ type: 'offline', name: username, username, password })))
})

app.post('/api/accounts/microsoft', (req, res) => {
  const acc = store.add({ type: 'microsoft', name: 'pending login…', enabled: false })
  const st = msLogins[acc.id] = { state: 'starting' }
  const flow = new Authflow(acc.id, store.authDir(acc.id),
    { authTitle: Titles.MinecraftNintendoSwitch, deviceType: 'Nintendo', flow: 'live' },
    c => Object.assign(st, { state: 'code', code: c.user_code, url: c.verification_uri }))
  flow.getMinecraftJavaToken({ fetchProfile: true })
    .then(({ profile }) => {
      if (!profile?.name) throw new Error('this Microsoft account does not own Minecraft Java')
      store.update(acc.id, { name: profile.name, uuid: profile.id, enabled: true })
      Object.assign(st, { state: 'done', code: undefined })
    })
    .catch(e => Object.assign(st, { state: 'error', error: e.message }))
  res.json({ id: acc.id })
})

app.patch('/api/accounts/:id', (req, res) => {
  const patch = {}
  if (typeof req.body.enabled === 'boolean') patch.enabled = req.body.enabled
  if (req.body.password) patch.password = req.body.password
  const a = store.update(req.params.id, patch)
  a ? res.json(pub(a)) : res.status(404).end()
})

app.delete('/api/accounts/:id', (req, res) => { store.remove(req.params.id); delete msLogins[req.params.id]; res.json({ ok: true }) })

app.post('/api/claim', (req, res) => {
  if (runner.isRunning()) return res.status(409).json({ error: 'a run is already in progress' })
  const ids = req.body?.ids || store.load().filter(a => a.enabled).map(a => a.id)
  runner.runAll({ ids })
  res.json({ started: true })
})

const port = +process.env.PORT || 8787
const host = process.env.HOST || '127.0.0.1'
app.listen(port, host, () => console.log(`coral-advent web UI on http://${host}:${port}`))
