#!/usr/bin/env node
// Cron entry: node cli.js            -> claim for every enabled account not yet claimed today
//             node cli.js <name>...  -> claim for these accounts only
const store = require('./lib/store')
const { runAll } = require('./lib/runner')
const names = process.argv.slice(2)
const ids = names.length ? store.load().filter(a => names.includes(a.name)).map(a => a.id) : undefined
runAll({ ids, echo: true, skipDone: !names.length }).then(res => {
  for (const [n, r] of Object.entries(res)) console.log(`${n}: ${r.status} ${r.message}${r.link ? ' ' + r.link : ''}`)
  process.exit(Object.values(res).some(r => r.status === 'error') ? 1 : 0)
})
