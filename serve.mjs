import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { service } from './server/http.mjs'
import { startBackups } from './server/backup.mjs'
process.umask(0o077)
const host = process.env.HOST || '127.0.0.1',
  port = Number(process.env.PORT || 8190)
const dir = resolve(process.env.DATA_DIR || fileURLToPath(new URL('data/', import.meta.url)))
const { server, store } = service({ dir })
server.listen(port, host, () => console.log('MoneyLog http://' + host + ':' + port + '/'))
const stop = startBackups(store.db, dir)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    server.close(async () => {
      await stop()
      store.close()
    })
  })
