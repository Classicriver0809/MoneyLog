import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { service } from './server/http.mjs'
import { startBackups } from './server/backup.mjs'
import { androidUpdates } from './server/android.mjs'
process.umask(0o077)
const host = process.env.HOST || '127.0.0.1',
  port = Number(process.env.PORT || 8190)
const dir = resolve(process.env.DATA_DIR || fileURLToPath(new URL('data/', import.meta.url)))
const android = androidUpdates(dir)
const { server, store } = service({ dir, android })
if (process.env.PUBLIC_ORIGIN) android.start()
server.listen(port, host, () => console.log('MoneyLog http://' + host + ':' + port + '/'))
const stop = startBackups(store.db, dir)
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    android.stop()
    server.close(async () => {
      await stop()
      store.close()
    })
  })
