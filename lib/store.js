const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const DATA = process.env.CORAL_DATA || path.join(__dirname, '..', 'data')
const FILE = path.join(DATA, 'accounts.json')
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 })

function load () {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) } catch { return [] }
}
function save (list) {
  const tmp = FILE + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, FILE)
}
function update (id, patch) {
  const list = load()
  const a = list.find(x => x.id === id)
  if (!a) return null
  Object.assign(a, patch)
  save(list)
  return a
}
function add (acc) {
  const list = load()
  const a = { id: crypto.randomBytes(6).toString('hex'), enabled: true, createdAt: Date.now(), ...acc }
  list.push(a)
  save(list)
  return a
}
function remove (id) {
  save(load().filter(x => x.id !== id))
  fs.rmSync(authDir(id), { recursive: true, force: true })
}
const authDir = id => path.join(DATA, 'auth', id)

module.exports = { DATA, load, save, update, add, remove, authDir }
