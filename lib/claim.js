// One claim run for one account: log in, /avvento, click today's box, quit.
const mineflayer = require('mineflayer')
const store = require('./store')

const HOST = process.env.CORAL_HOST || 'mc.coralmc.it'
const VERSION = process.env.CORAL_VERSION || '1.20.4'
const CMD = process.env.CORAL_CMD || '/avvento'

function flat (c) {
  if (c == null) return ''
  if (typeof c !== 'object') return String(c)
  if (Array.isArray(c)) return c.map(flat).join('')
  if ('type' in c && 'value' in c) return flat(c.value)
  return flat(c.text) + flat(c.extra)
}
const text = s => { if (s && typeof s === 'object') return flat(s); try { return flat(JSON.parse(s)) } catch { return String(s ?? '') } }
const clean = s => s.replace(/§./g, '').trim()
function lore (it) {
  try { return (it.nbt?.value?.display?.value?.Lore?.value?.value || []).map(text).join('\n') } catch { return '' }
}
const romeDay = () => +new Intl.DateTimeFormat('en', { timeZone: 'Europe/Rome', day: 'numeric' }).format(new Date())

function claim (account, log = () => {}) {
  return new Promise(resolve => {
    const opts = { host: HOST, version: VERSION, hideErrors: true }
    if (account.type === 'microsoft') {
      Object.assign(opts, { auth: 'microsoft', username: account.id, profilesFolder: store.authDir(account.id),
        onMsaCode: () => finish('error', 'Microsoft login expired, log in again from the web UI') })
    } else {
      Object.assign(opts, { auth: 'offline', username: account.username })
    }

    let done = false
    const chat = []
    const bot = mineflayer.createBot(opts)
    const timer = setTimeout(() => finish('error', 'timed out', { retry: true }), 90_000)

    function finish (status, message, extra = {}) {
      if (done) return
      done = true
      clearTimeout(timer)
      log(`${status}: ${message}`)
      try { bot.quit() } catch {}
      resolve({ status, message, at: Date.now(), ...extra })
    }

    bot.on('kicked', r => {
      const msg = clean(text(r))
      const link = msg.match(/v4g\.to\/\w+/)
      if (link) finish('verify', 'v4Guard wants a browser check', { link: 'https://' + link[0] })
      // CoralMC kicks the *older* session on a duplicate login, so this means the owner came back mid-run.
      else if (/logged in from another location|altra posizione|already connected|gi. connesso/i.test(msg)) finish('online', 'account is in use (' + msg + ')')
      else if (/too many accounts|troppi account/i.test(msg)) finish('busy', msg)
      else finish('error', 'kicked: ' + msg.replace(/\s+/g, ' '), { retry: true })
    })
    bot.on('error', e => finish('error', e.message, { retry: true }))
    bot.on('end', r => finish('error', 'disconnected: ' + r, { retry: true }))

    let loggedIn = account.type === 'microsoft'
    let sentCmd = false
    let navigating = false
    const named = (it, re) => it && re.test(clean(text(it.customName)))
    // Called once we are past auth: in the network hub we open the game-mode compass and pick BedWars,
    // in the BedWars lobby we send the calendar command.
    let checking = false
    const proceed = () => {
      if (sentCmd || checking || done) return
      checking = true
      setTimeout(() => {
        checking = false
        if (sentCmd || done) return
        const compass = bot.inventory.items().find(i => named(i, /Choose game mode|Scegli modalit/i))
        if (compass && !navigating) {
          navigating = true
          log('in network hub, opening game mode menu -> BedWars')
          bot.setQuickBarSlot(compass.slot - 36)
          bot.activateItem()
        } else if (!compass) {
          sentCmd = true
          log('> ' + CMD)
          bot.chat(CMD)
        }
      }, 3000)
    }

    bot.on('messagestr', (m, pos) => {
      if (pos === 'game_info') return
      m = clean(m)
      if (!m) return
      log(m)
      chat.push(m)
      if (account.type !== 'microsoft' && !loggedIn) {
        if (/\/register/i.test(m) && !account.password) return finish('error', 'offline account needs a password')
        if (/\/register/i.test(m)) { bot.chat(`/register ${account.password} ${account.password}`); loggedIn = 'pending' }
        else if (/\/login/i.test(m)) { bot.chat(`/login ${account.password}`); loggedIn = 'pending' }
        else if (/password/i.test(m) && /(wrong|errat|sbagliat)/i.test(m)) finish('error', 'wrong password')
      }
      if (loggedIn !== true && /Login successful|Accesso effettuato|Registered/i.test(m)) {
        loggedIn = true
        setTimeout(proceed, 10_000) // fallback if no new spawn arrives
      }
      if (/Unknown command|Comando sconosciuto/i.test(m) && sentCmd) finish('error', `${CMD} not available here`)
    })
    // after the proxy hands us to the lobby (second spawn for offline, first for premium)
    bot.on('spawn', () => { if (loggedIn === true) proceed() })

    bot.on('windowOpen', async win => {
      const title = clean(text(win.title))
      if (navigating && /Navigator/i.test(title)) {
        const bw = win.containerItems().find(i => named(i, /^BedWars$/i))
        if (!bw) return finish('error', 'BedWars not found in game mode menu')
        log('joining BedWars lobby')
        await Promise.race([bot.clickWindow(bw.slot, 0, 0).catch(() => {}), new Promise(r => setTimeout(r, 1500))])
        return setTimeout(proceed, 8000) // fallback if the switch does not emit spawn
      }
      if (!/Calendario/i.test(title)) return log('ignoring window: ' + title)
      const day = romeDay()
      const box = win.containerItems().find(i => i.name === 'player_head' && clean(text(i.customName)).startsWith(day + ' '))
      if (!box) return finish('error', `no box for day ${day} (calendar over?)`)
      const info = clean(lore(box))
      log(`day ${day}: ${info.replace(/\n+/g, ' / ')}`)
      const before = chat.length
      await Promise.race([bot.clickWindow(box.slot, 0, 0).catch(() => {}), new Promise(r => setTimeout(r, 1500))])
      await new Promise(r => setTimeout(r, 2500))
      const reply = chat.slice(before).join(' ')
      if (/devi giocare|partita/i.test(reply)) finish('needs_game', reply)
      else if (/gi[àa] (ritirato|riscattato)|already/i.test(reply)) finish('already', reply || 'already claimed')
      else if (/✘/.test(reply)) finish('error', reply)
      else finish('claimed', reply || info || 'clicked')
    })
  })
}

module.exports = { claim }
