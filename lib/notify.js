// Optional notifications when a run needs a human: Discord webhook (DISCORD_WEBHOOK_URL) and/or
// Telegram bot (TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID), set in env or .env.
const fs = require('fs')
const path = require('path')

function env (key) {
  if (process.env[key]) return process.env[key]
  try {
    const line = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n').find(l => l.startsWith(key + '='))
    return line && line.slice(key.length + 1).trim()
  } catch { return undefined }
}

const romeDate = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Rome' }).format(t)

async function post (name, url, body) {
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    if (!r.ok) console.error(`${name} failed: HTTP ${r.status} ${(await r.text()).slice(0, 200)}`)
  } catch (e) { console.error(`${name} failed:`, e.message.replaceAll(url, `<${name}>`)) }
}

async function notify (account, res) {
  const webhook = env('DISCORD_WEBHOOK_URL')
  const token = env('TELEGRAM_BOT_TOKEN')
  const chat = env('TELEGRAM_CHAT_ID')
  if (res.retry) return
  const lines = {
    verify: `🔒 **${account.name}**: v4Guard wants a browser check, open ${res.link} then click Claim in the web UI.`,
    claimed: `🎁 **${account.name}**: claimed today's advent box. ${res.message}`,
    error: `⚠️ **${account.name}**: ${res.message}`
  }
  const content = lines[res.status]
  if (webhook && content) await post('webhook', webhook, { content, allowed_mentions: { parse: [] } })
  if (!token || !chat) return
  const last = account.lastResult
  const waiting = account.playedAt && res.at - account.playedAt < 90 * 60_000
  const reminded = waiting || (last?.status === 'needs_game' && romeDate(last.at) === romeDate(res.at))
  const text = res.status === 'needs_game'
    ? !reminded && `🎮 ${account.name}: play one BedWars game today and the box gets claimed on a later try.`
    : res.status === 'claimed' ? `🎁 ${account.name}: claimed today's advent box.` : content?.replaceAll('**', '')
  if (text) await post('telegram', `https://api.telegram.org/bot${token}/sendMessage`, { chat_id: chat, text, link_preview_options: { is_disabled: true } })
}

module.exports = { notify }
