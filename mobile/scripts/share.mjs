import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { Haptics, ImpactStyle } from '@capacitor/haptics'
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { enableUpdates } from './updates.mjs'

const directory = Directory.Cache
const folder = 'MoneyLogExports'

// Android's receiving app may still be reading the file when its activity exits.
// Leave exports in the private cache, then expire old files at the next startup.
export async function expireExports(storage = Filesystem) {
  const { files } = await storage.readdir({ directory, path: folder })
  const cutoff = Date.now() - 24 * 3600 * 1000
  for (const { name, mtime, type } of files) {
    if (type === 'file' && name.endsWith('.csv') && mtime < cutoff) {
      await storage.deleteFile({ directory, path: folder + '/' + name })
    }
  }
}

export async function saveMobileCSV(name, text, storage = Filesystem, sharing = Share) {
  const filename = name.replace(/[^A-Za-z0-9\u4e00-\u9fff()（）._-]/g, '_')
  const path = folder + '/' + Date.now() + '-' + filename
  const { uri } = await storage.writeFile({
    directory,
    path,
    data: text,
    encoding: Encoding.UTF8,
    recursive: true,
  })
  await sharing.share({ title: name, dialogTitle: '保存或分享 CSV', files: [uri] })
}

if (typeof window !== 'undefined') {
  expireExports().catch(() => {}) // No directory on first launch.
  window.saveMobileCSV = saveMobileCSV
  if (Capacitor.isNativePlatform()) {
    window.moneylogTap = () => Haptics.impact({ style: ImpactStyle.Light }).catch(() => {})
    if (Capacitor.getPlatform() === 'android') {
      enableUpdates()
      App.addListener('backButton', () => {
        if (window.moneylogBack && !window.moneylogBack()) App.minimizeApp().catch(() => {})
      })
    }
  }
}
