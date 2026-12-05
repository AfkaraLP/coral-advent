// Optional Discord webhook: set DISCORD_WEBHOOK_URL (env or .env) to get pinged when a run needs a human.
const fs = require('fs')
const path = require('path')

function env (key) {
  if (process.env[key]) return process.env[key]
  try {
    const line = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n').find(l => l.startsWith(key + '='))
    return line && line.slice(key.length + 1).trim()
  } catch { return undefined }
}

async function notify (account, res) {
  const url = env('DISCORD_WEBHOOK_URL')
  if (!url) return
  const lines = {
    verify: `🔒 **${account.name}**: v4Guard wants a browser check, open ${res.link} then click Claim in the web UI.`,
    claimed: `🎁 **${account.name}**: claimed today's advent box. ${res.message}`,
    error: `⚠️ **${account.name}**: ${res.message}`
  }
  const content = lines[res.status]
  if (!content || res.retry) return // needs_game/already/online/busy and retryable errors: nothing to do yet
  try {
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) })
  } catch (e) { console.error('webhook failed:', e.message.replace(url, '<webhook>')) }
}

module.exports = { notify }
