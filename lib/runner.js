// Runs claims for accounts one after another and records results + logs.
const store = require('./store')
const { claim } = require('./claim')
const { notify } = require('./notify')

const logs = {} // id -> recent lines (in-memory, for the web UI)
let running = null

function pushLog (id, line) {
  const l = (logs[id] ||= [])
  l.push(`[${new Date().toLocaleTimeString('it-IT')}] ${line}`)
  if (l.length > 200) l.splice(0, l.length - 200)
}

async function runOne (acc, echo) {
  pushLog(acc.id, '--- claim start')
  store.update(acc.id, { lastResult: { status: 'running', at: Date.now() } })
  const res = await claim(acc, line => { pushLog(acc.id, line); if (echo) console.log(`[${acc.name}] ${line}`) })
  store.update(acc.id, { lastResult: res, ...(res.status === 'claimed' ? { lastClaim: res.at } : {}) })
  await notify(acc, res)
  return res
}

async function runAll ({ ids, echo, skipDone } = {}) {
  if (running) return running
  running = (async () => {
    const out = {}
    const today = new Date().toDateString()
    for (const acc of store.load()) {
      if (ids ? !ids.includes(acc.id) : !acc.enabled) continue
      if (skipDone && acc.lastClaim && new Date(acc.lastClaim).toDateString() === today) continue
      out[acc.name] = await runOne(acc, echo)
      await new Promise(r => setTimeout(r, 5000)) // be gentle between logins
    }
    return out
  })().finally(() => { running = null })
  return running
}

module.exports = { runAll, logs, isRunning: () => !!running }
