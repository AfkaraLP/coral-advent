// One claim run for one account: log in, /avvento, click today's box, quit.
const mineflayer = require('mineflayer')
const store = require('./store')

const HOST = process.env.CORAL_HOST || 'mc.coralmc.it'
const VERSION = process.env.CORAL_VERSION || '1.20.4'
const CMD = process.env.CORAL_CMD || '/avvento'
const DISGUISE = process.env.CORAL_DISGUISE
const PLAY = '/play solo'
const LEAVE = '/leave'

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
const romeDate = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(t)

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
    let timer = setTimeout(() => finish('error', 'timed out', { retry: true }), 90_000)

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
      // anything else (someone logging into the account mid-run, IP limit, restart, ...) is retried with backoff
      else finish('error', 'kicked: ' + msg.replace(/\s+/g, ' '), { retry: true })
    })
    bot.on('error', e => finish('error', e.message, { retry: true }))
    bot.on('end', r => finish('error', 'disconnected: ' + r, { retry: true }))

    let loggedIn = account.type === 'microsoft'
    let sentCmd = false
    // hub -> (game mode menu open) menu -> (clicked BedWars) switching -> BedWars lobby, then the calendar command.
    // The BedWars lobby has its own menus (one is also titled "Navigator"), so once we clicked BedWars we never
    // go back to the game-mode menu and decide by phase, not by which items/windows happen to be around.
    let phase = 'hub'
    let menuTries = 0
    const named = (it, re) => it && re.test(clean(text(it.customName)))
    const isBedWars = it => named(it, /^BedWars$/i)
    let checking = false
    let disguised = false
    let lastSay = 0
    let lastSent = ''
    const say = cmd => {
      const wait = Math.max(0, lastSay + 4000 - Date.now())
      lastSay = Date.now() + wait
      setTimeout(() => {
        if (done) return
        log('> ' + cmd)
        lastSent = cmd
        bot.chat(cmd)
      }, wait)
    }
    const sendCmd = () => {
      if (sentCmd || done) return
      sentCmd = true
      phase = 'lobby'
      if (DISGUISE) say(DISGUISE)
      say(CMD)
    }
    const canPlay = () => !(account.playedAt && romeDate(account.playedAt) === romeDate(Date.now()))
    let queueUntil = 0
    const waitQueue = ms => {
      if (Date.now() + ms <= queueUntil) return
      queueUntil = Date.now() + ms
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (phase !== 'queue') return
        phase = 'left'
        say(LEAVE)
        setTimeout(() => finish('error', 'no game started within 10 minutes', { retry: true }), 7000)
      }, ms)
    }
    const play = () => {
      phase = 'queue'
      waitQueue(600_000)
      if (DISGUISE && !disguised) log('no disguise on this account, joining under its own name')
      say(PLAY)
    }
    const started = () => {
      if (phase !== 'queue' || done) return
      phase = 'game'
      log('game started, leaving')
      setTimeout(() => {
        say(LEAVE)
        setTimeout(() => finish('played', 'joined a game and left at the start, the box can be claimed once that game is over'), 7000)
      }, 5000)
    }
    bot.on('title', t => { if (/Started|Iniziat/i.test(clean(text(t)))) started() })
    const openMenu = () => {
      if (phase !== 'hub' && phase !== 'menu') return
      const compass = bot.inventory.items().find(i => named(i, /Choose game mode|Scegli .*modalit/i))
      if (!compass) return sendCmd() // no compass: not in the network hub (already in a BedWars lobby)
      if (menuTries++ >= 3) return finish('error', 'game mode menu did not open', { retry: true })
      phase = 'menu'
      log('in network hub, opening game mode menu -> BedWars')
      bot.setQuickBarSlot(compass.slot - 36)
      bot.activateItem()
      setTimeout(() => { if (phase === 'menu' && !done) openMenu() }, 5000) // menu did not show up: try again
    }
    // Called once we are past auth and after every server switch.
    const proceed = () => {
      if (sentCmd || checking || done) return
      checking = true
      setTimeout(() => {
        checking = false
        if (sentCmd || done) return
        if (phase === 'switching') sendCmd()
        else if (phase === 'hub') openMenu()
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
      if (/modalit[àa] disguise|disguise mode/i.test(m)) disguised = true
      if (phase === 'queue' && /starts in|inizia tra/i.test(m)) waitQueue(60_000)
      if (phase === 'queue' && /(starts in|inizia tra) 1 second/i.test(m)) setTimeout(started, 3000)
      if (/Unknown command|Comando sconosciuto/i.test(m) && sentCmd && lastSent !== DISGUISE) finish('error', `${lastSent || CMD} not available here`)
    })
    // after the proxy hands us to the lobby (second spawn for offline, first for premium)
    bot.on('spawn', () => { if (loggedIn === true) proceed() })

    bot.on('windowOpen', async win => {
      const title = clean(text(win.title))
      if (phase === 'menu') {
        const bw = win.containerItems().find(isBedWars)
        if (!bw) {
          const items = win.containerItems().map(i => clean(text(i.customName)) || i.name).join(' | ')
          return finish('error', `BedWars not found in game mode menu "${title}" (menu: ${items})`)
        }
        phase = 'switching'
        log('joining BedWars lobby')
        await Promise.race([bot.clickWindow(bw.slot, 0, 0).catch(() => {}), new Promise(r => setTimeout(r, 1500))])
        return setTimeout(proceed, 8000) // fallback if the switch does not emit spawn
      }
      if (!/Calendario/i.test(title)) {
        log('ignoring window: ' + title)
        try { bot.closeWindow(win) } catch {}
        return
      }
      const day = romeDay()
      const box = win.containerItems().find(i => i.name === 'player_head' && clean(text(i.customName)).startsWith(day + ' '))
      if (!box) return finish('error', `no box for day ${day} (calendar over?)`)
      const info = clean(lore(box))
      log(`day ${day}: ${info.replace(/\n+/g, ' / ')}`)
      const before = chat.length
      await Promise.race([bot.clickWindow(box.slot, 0, 0).catch(() => {}), new Promise(r => setTimeout(r, 1500))])
      await new Promise(r => setTimeout(r, 2500))
      const said = chat.slice(before)
      const reply = said.find(l => /premio|riscatt|ritirat|devi giocare|✘/i.test(l)) || said[0] || ''
      if (/devi giocare|partita/i.test(reply)) {
        if (!canPlay()) return finish('needs_game', reply)
        try { bot.closeWindow(win) } catch {}
        play()
      }
      else if (/gi[àa] (ritirato|riscattato)|already/i.test(reply)) finish('already', reply || 'already claimed')
      else if (/✘/.test(reply)) finish('error', reply)
      else finish('claimed', reply || info || 'clicked')
    })
  })
}

module.exports = { claim }
