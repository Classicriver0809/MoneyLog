# 在 GitHub 同时构建 Android 和 iOS

[MoneyLog mobile 工作流](https://github.com/Classicriver0809/MoneyLog/actions/workflows/mobile.yml) 会在推送到 `main` 或推送以 `v` 开头的标签后启动。也可在 GitHub 的 **Actions → MoneyLog mobile → Run workflow** 中选择分支并手动启动。两个任务并行运行，分别在 Linux 和 macOS 上构建。

登录 GitHub，点开对应的运行记录，在 **Artifacts** 区域下载并解压所需文件。每次构建的产物保留 14 天。

| 下载项 | 解压后的文件 | 用途 |
| --- | --- | --- |
| `MoneyLog-Android-debug` | `MoneyLog-debug.apk` | Android 7 及以上手机或模拟器试用，建议先更新系统 WebView |
| `MoneyLog-iOS-simulator` | `MoneyLog-simulator.zip` | 再解压一次，得到供 Mac 上的 iOS 模拟器使用的 `App.app`，无法直接安装到 iPhone |

**Android** 请确认来源是自己的仓库和预期提交。GitHub 每次构建使用的调试签名可能不同。若系统提示签名不匹配，先导出需要保留的本地数据，再卸载旧版并安装新版。卸载会清除设备上的本地数据。

**iOS** 请在装有 Xcode 的 Mac 上启动一个 iOS 15 或更高版本的模拟器，在解压出的 `App.app` 所在目录运行以下命令。

```sh
xcrun simctl install booted ./App.app
xcrun simctl launch booted dev.moneylog.app
```

## 首次使用

- 只看虚构数据时，点「体验演示账本」即可，无需先部署服务器。
- 使用多人账本时，先按 [项目说明](../README.md) 在本机启动 MoneyLog 服务。首次创建管理员须先留空 `PUBLIC_ORIGIN`，在电脑本机的浏览器中完成。只有本机 HTTP 服务时，也可直接在该浏览器试用。
- 准备好设备可访问且信任证书的 HTTPS 反向代理后，设置 `PUBLIC_ORIGIN=https://money.example.com` 并重启服务。请换成自己的域名，不要带末尾斜杠。在手机上填同一个 HTTPS 根地址，不能附带路径、查询参数、账号或密码。手机上的 `127.0.0.1` 指向手机自身。
- 反向代理须保留公开域名对应的 `Host` 请求头，转发 API 的 `OPTIONS` 请求以及 `Origin`、`X-MoneyLog` 和 `Authorization` 请求头，保留服务端的跨域响应头。原生客户端的来源为 Android 的 `https://localhost` 和 iOS 的 `capacitor://localhost`。
- 安装包内置前端资源，未包含私有服务器地址、账号或账本。多人模式使用内存中的会话凭据，应用进程退出后需要重新登录。仅连接自己信任的服务器。
- 导出 CSV 会打开系统分享面板，可选择保存到文件或分享给指定对象。临时副本存放在应用缓存中，应用下次启动时尝试清理超过 24 小时的副本。另行保存或分享的文件由接收方管理。

## 本地复现构建

准备 Node.js 24，从仓库根目录进入 `mobile` 并安装锁定的依赖。

```sh
cd mobile
npm ci
npm test
```

### Android

需要 JDK 21 和 Android SDK 36，并配置好 `ANDROID_HOME`。在 `mobile` 目录执行以下命令。

```sh
npm run android
(cd android && bash gradlew :app:assembleDebug)
```

输出文件为 `android/app/build/outputs/apk/debug/app-debug.apk`。

### iOS 模拟器

需要 macOS、完整的 Xcode 26 和 iOS 模拟器运行时。项目通过 Swift Package Manager 解析原生依赖。在 `mobile` 目录执行以下命令。

```sh
npm run ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$PWD/build" CODE_SIGNING_ALLOWED=NO build
```

输出目录为 `build/Build/Products/Debug-iphonesimulator/App.app`。

前端代码改动后，重新运行 `npm run android` 或 `npm run ios` 以同步资源，再执行对应平台的编译命令。`www`、`android`、`ios` 和 `build` 均是生成目录。需要长期保留的配置应写入 `capacitor.config.json` 或 `scripts` 中。

## 真机签名与正式分发

- 在自己的 iPhone 上调试，可在运行 `npm run ios` 后用 Xcode 打开 `ios/App/App.xcodeproj`，为 App 选择自己的开发团队、可用的唯一 Bundle ID 和已连接的手机，启用自动签名并运行。免费个人团队的安装期限和功能有额外限制。
- TestFlight 或 App Store 分发需要 Apple Developer Program、签名和描述文件、App Store Connect 配置及隐私声明。Android 持续升级或商店发布需要固定的发布签名和递增的版本号。当前工作流仅生成测试包，不会发布到应用商店。
- 不要将证书、密钥、签名密码、真实账本或数据库提交到仓库。将来需要自动签名时，通过受保护的 GitHub Actions 环境和 Secrets 单独配置。
