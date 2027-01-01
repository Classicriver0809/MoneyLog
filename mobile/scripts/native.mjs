import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { icons } from './icons.mjs'
import { web } from './web.mjs'
import { androidGradle, iosProject } from './version.mjs'

const target = process.argv[2]
if (!['android', 'ios'].includes(target)) throw new Error('Expected android or ios')
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
await web()
const args = existsSync(target) ? ['sync', target] : ['add', target]
if (target === 'ios' && args[0] === 'add') args.push('--packagemanager', 'SPM')
execFileSync(process.execPath, ['node_modules/@capacitor/cli/bin/capacitor', ...args], {
  stdio: 'inherit',
  env: { ...process.env, CAPACITOR_DISABLE_TELEMETRY: '1' },
})
function patch(file, match, replacement) {
  const text = readFileSync(file, 'utf8')
  if (text.includes(replacement)) return
  if (!text.includes(match)) throw new Error('Unexpected Capacitor template: ' + file)
  writeFileSync(file, text.replaceAll(match, replacement))
}
const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
if (target === 'android') {
  patch(
    'android/app/src/main/AndroidManifest.xml',
    'android:allowBackup="true"',
    'android:allowBackup="false" android:usesCleartextTraffic="false"',
  )
  const gradle = 'android/app/build.gradle'
  writeFileSync(gradle, androidGradle(readFileSync(gradle, 'utf8'), version, process.env.GITHUB_RUN_NUMBER))
  // Capacitor installs a global cookie handler. Use an isolated HTTP client for APKs.
  patch(gradle, 'dependencies {', 'dependencies {\n    implementation "com.squareup.okhttp3:okhttp:4.12.0"')
  patch(
    'android/app/src/main/AndroidManifest.xml',
    '</manifest>',
    '    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n</manifest>',
  )
  const java = 'android/app/src/main/java/dev/moneylog/app/'
  copyFileSync('native/UpdatePlugin.java', java + 'UpdatePlugin.java')
  patch(
    java + 'MainActivity.java',
    'extends BridgeActivity {}',
    `extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle state) {
        registerPlugin(UpdatePlugin.class);
        super.onCreate(state);
    }
}`,
  )
  patch('android/app/src/main/res/values/ic_launcher_background.xml', '#FFFFFF', '#123F48')
  writeFileSync(
    'android/app/src/main/res/xml/file_paths.xml',
    '<?xml version="1.0" encoding="utf-8"?>\n<paths>\n' +
      '  <cache-path name="exports" path="MoneyLogExports/" />\n' +
      '  <cache-path name="updates" path="MoneyLogUpdates/" />\n</paths>\n',
  )
} else {
  patch(
    'ios/App/App/Info.plist',
    '<key>CFBundleDevelopmentRegion</key>',
    '<key>UIUserInterfaceStyle</key><string>Light</string>\n\t<key>CFBundleDevelopmentRegion</key>',
  )
  patch(
    'ios/App/App/Info.plist',
    '<key>CFBundleDisplayName</key>',
    '<key>NSLocalNetworkUsageDescription</key>\n\t<string>连接你指定的局域网账本服务器，用于多人记账和同步。</string>\n\t<key>CFBundleDisplayName</key>',
  )
  const project = 'ios/App/App.xcodeproj/project.pbxproj'
  writeFileSync(project, iosProject(readFileSync(project, 'utf8'), version))
}
icons(target)
