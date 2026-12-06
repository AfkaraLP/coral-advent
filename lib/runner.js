// Runs claims for accounts one after another, records results and plans same-day retries.
//
// Retry plan (per account, reset every Rome day):
//   claimed / already          -> done for today
//   failed (kicked, timeout, network) -> backoff 5, 10, 20, 40, 60, 60... minutes
//   needs_game                 -> every 3 h, plus a last try at 23:15
//   played (CORAL_PLAY)        -> as soon as CoralMC's match history shows the game it left as finished
//   verify / config errors     -> no auto retry (needs a human; "Claim" in the UI forces a run)
// Run `node cli.js` often (e.g. every 5 min); it only connects accounts that are due.
const fs = require('fs')
const path = require('path')
const store = require('./store')
const { claim } = require('./claim')
const { notify } = require('./notify')

const logs = {} // id -> recent lines (in-memory, for the web UI)
let running = null

const TZ = 'Europe/Rome'
const romeDate = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(t)
function romeMinutes (t = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
    .formatToParts(t).map(x => [x.type, x.value]))
  return +p.hour * 60 + +p.minute
}
const MIN = 60_000
const API = process.env.CORAL_API || 'https://www.coralmc.it/api/v1'
const LAST_TRY = 23 * 60 + 15 // 23:15 Rome

function pushLog (id, line) {
  const l = (logs[id] ||= [])
  l.push(`[${new Date().toLocaleTimeString('it-IT')}] ${line}`)
  if (l.length > 200) l.splice(0, l.length - 200)
}

function due (acc, now = Date.now()) {
  if (!acc.enabled) return false
  const today = romeDate(now)
  if (acc.lastClaim && romeDate(acc.lastClaim) === today) return false
  const r = acc.retry
  if (!r || r.day !== today) return true
  return r.nextAt != null && now >= r.nextAt
}

function plan (acc, res, now = Date.now()) {
  const today = romeDate(now)
  const prev = acc.retry?.day === today ? acc.retry : { day: today, attempts: 0, backoff: 0 }
  const next = { day: today, attempts: prev.attempts + 1, backoff: prev.backoff, nextAt: null }
  const mins = romeMinutes(now)
  if (res.status === 'error' && res.retry) {
    next.nextAt = now + Math.min(5 * 2 ** prev.backoff, 60) * MIN
    next.backoff = prev.backoff + 1
  } else if (res.status === 'played') {
    next.backoff = 0
    next.nextAt = now
  } else if (res.status === 'needs_game' && acc.playedAt && now - acc.playedAt < 90 * MIN) {
    next.backoff = 0
    next.nextAt = now + 10 * MIN
  } else if (res.status === 'needs_game') {
    next.backoff = 0
    if (mins + 180 < LAST_TRY) next.nextAt = now + 180 * MIN
    else if (mins < LAST_TRY) next.nextAt = now + (LAST_TRY - mins) * MIN
  }
  return next
}

// true/false from the match history, null when it cannot be read (Cloudflare block, outage, changed format)
async function gameOver (acc) {
  try {
    const r = await fetch(`${API}/stats/bedwars/${encodeURIComponent(acc.username || acc.name)}/matches`)
    const matches = r.ok && await r.json()
    if (!Array.isArray(matches)) return null
    return matches.some(m => m.match_end && Date.parse(m.match_start) > acc.playedAt - 2 * MIN)
  } catch { return null }
}

async function waitGameOver (acc, log) {
  for (let i = 0; i < 36; i++) {
    await new Promise(r => setTimeout(r, 20_000))
    const over = await gameOver(acc)
    if (over) return true
    if (over === null && Date.now() - acc.playedAt > 10 * MIN) {
      log('match history unavailable, trying the claim anyway')
      return true
    }
  }
  return false
}

async function runOne (acc, echo) {
  const log = line => { pushLog(acc.id, line); if (echo) console.log(`[${acc.name}] ${line}`) }
  pushLog(acc.id, '--- claim start')
  store.update(acc.id, { lastResult: { status: 'running', at: Date.now() } })
  let res = await claim(acc, log)
  if (res.status === 'played') {
    acc = { ...acc, playedAt: res.at }
    store.update(acc.id, { lastResult: res, retry: plan(acc, res), playedAt: res.at })
    log('waiting for that game to end')
    if (await waitGameOver(acc, log)) res = await claim(acc, log)
  }
  const retry = plan(acc, res)
  if (retry.nextAt) pushLog(acc.id, `next try ${new Date(retry.nextAt).toLocaleTimeString('it-IT')}`)
  store.update(acc.id, { lastResult: res, retry, ...(['claimed', 'already'].includes(res.status) ? { lastClaim: res.at } : {}) })
  await notify(acc, res)
  return res
}

// Cross-process lock so the timer and the web UI never log the same accounts in twice at once.
const LOCK = path.join(store.DATA, 'run.lock')
function lock () {
  try {
    fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' })
    return true
  } catch {
    const pid = +fs.readFileSync(LOCK, 'utf8')
    try { process.kill(pid, 0); return false } catch { fs.rmSync(LOCK, { force: true }); return lock() }
  }
}
const locked = () => { try { process.kill(+fs.readFileSync(LOCK, 'utf8'), 0); return true } catch { return false } }

// ids: only these accounts, and run them even if not due (manual / forced).
async function runAll ({ ids, echo } = {}) {
  if (running) return running
  if (!lock()) return { busy: true }
  running = (async () => {
    const out = {}
    for (const acc of store.load()) {
      if (ids ? !ids.includes(acc.id) : !due(acc)) continue
      const pending = !ids && acc.lastResult?.status === 'played' && Date.now() - acc.playedAt < 60 * MIN
      if (pending && (await gameOver(acc)) === false) continue
      out[acc.name] = await runOne(acc, echo)
      await new Promise(r => setTimeout(r, 5000)) // be gentle between logins
    }
    return out
  })().finally(() => { running = null; fs.rmSync(LOCK, { force: true }) })
  return running
}

module.exports = { runAll, logs, isRunning: () => !!running || locked(), due, plan, gameOver }
