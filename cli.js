#!/usr/bin/env node
// Cron entry: node cli.js            -> claim for every enabled account that is due (see lib/runner.js);
//                                       safe to run every few minutes, it exits fast when nothing is due
//             node cli.js <name>...  -> claim for these accounts now, ignoring the retry plan
const store = require('./lib/store')
const { runAll } = require('./lib/runner')
const names = process.argv.slice(2)
const ids = names.length ? store.load().filter(a => names.includes(a.name)).map(a => a.id) : undefined
runAll({ ids, echo: true }).then(res => {
  if (res.busy) { console.log('another run is in progress'); process.exit(0) }
  for (const [n, r] of Object.entries(res)) console.log(`${n}: ${r.status} ${r.message}${r.link ? ' ' + r.link : ''}`)
  process.exit(Object.values(res).some(r => r.status === 'error' && !r.retry) ? 1 : 0)
})
