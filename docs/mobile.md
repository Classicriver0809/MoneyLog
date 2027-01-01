# 在手机上使用 MoneyLog

| 设备 | 安装方法 | 如何更新 |
| --- | --- | --- |
| Android 原生应用 | [下载最新正式版 MoneyLog.apk](https://github.com/Classicriver0809/MoneyLog/releases/latest/download/MoneyLog.apk)，按系统提示安装 | 使用每日更新提醒，或点「设置 → 关于 MoneyLog → 检查更新」 |
| Android 网页应用 | 用 Chrome 打开自己的 HTTPS 账本地址，点「添加到主屏幕」或「安装应用」 | 家里服务器升级后，联网关闭并重新打开网页应用 |
| iPhone / iPad 网页应用 | 用 Safari 打开账本，点「分享」→「添加到主屏幕」，如有「作为网页 App 打开」请开启 | 同上，无需 Apple 开发者签名 |

安卓安装包支持 Android 7 及以上，建议更新系统 WebView。首次请联网从桌面图标打开并登录。网页应用和 APK 的本地存储相互独立，切换前请先确认待同步的流水已上传到服务器。

**从旧调试版切换**时，如果提示签名冲突，先确认手机数据已同步到服务器，并导出需要保留的本地记录，再卸载旧版，安装正式版。卸载会删除应用本地数据。以后使用同一发布证书的新版可直接覆盖升级。

## 安卓应用内更新

用旧版的成员需要先手动下载一次新版 APK 并覆盖安装。管理服务器的人也要更新家里的 MoneyLog 服务，保持应用内的 HTTPS 地址不变。

新版会自动检查更新，发现新版本后可查看说明，选择下载、稍后提醒或跳过。下载时显示实际进度和已下载大小，可以取消，也可以收起后回到「设置 → 关于 MoneyLog → 检查更新」查看。安装包通过校验后，请在安卓系统窗口确认安装。若手机要求授予 MoneyLog 安装应用的权限，先确认是自己发起的更新。安装完成后可以在系统设置中关闭这项权限。重新打开应用时会根据实际版本提示更新结果。

### 家庭服务器缓存

配置了 `PUBLIC_ORIGIN` 的服务器启动后会在后台定期检查公开仓库 `Classicriver0809/MoneyLog`，通常每 5 至 6 分钟一次。服务器提前下载 APK，检查大小和 SHA-256，再将校验过的版本保存在数据目录下的 `android-updates/`。准备期间继续提供上一个可用版本。若首次部署还没有可用版本，更新接口会立即返回 503。未配置公网地址的本地服务按请求触发后台检查。

将自己服务器的 `https://你的域名/MoneyLog.apk` 发给成员即可下载当前已就绪的正式包。应用内通过 `/updates/android` 查询版本，从同一服务器的 `/updates/android/<versionCode>.apk` 直接取包。三个地址只提供公开发布信息和安装包，无需登录凭据。反向代理应保留这些路径，避免重写内容或插入登录页面。家里服务器需要能访问 `api.github.com` 和 `release-assets.githubusercontent.com`。GitHub 暂时不可用时，服务器仍可提供已验证的缓存包。

发布后可以在服务器本机执行以下命令，检查版本并提前触发缓存。如果结果仍是上一版，等待 5 分钟再执行一次。

```sh
curl --fail --silent --show-error http://127.0.0.1:8190/updates/android
```

## GitHub 自动发布

[MoneyLog mobile 工作流](https://github.com/Classicriver0809/MoneyLog/actions/workflows/mobile.yml) 在推送到 `main` 后并行构建 Android、iOS 模拟器并检查 Web 和 Docker 服务。也可在 **Actions → MoneyLog mobile → Run workflow** 中手动运行。只有 `main` 分支通过 Android、Web 和 Docker 检查后才会执行签名和发布。iOS 模拟器单独构建，等待 Mac 构建机不影响 APK 发布。

- [GitHub Releases](https://github.com/Classicriver0809/MoneyLog/releases) 保留各个正式版本，工作流不会清理历史发布。每个发布包含 `MoneyLog.apk`、同一文件的带版本号副本和 `SHA256SUMS` 校验文件。选择一个 APK 即可。私有仓库需要使用有权限的 GitHub 账号登录下载。
- `dev.moneylog.app` 是固定的 Android 应用 ID。每次构建使用 `100000 + GITHUB_RUN_NUMBER` 作为 `versionCode`，版本名和标签带构建序号，例如 `v0.3.0-build.42`。已发布的提交、落后于主分支的构建和低版本重跑会跳过发布。迁移仓库或重建工作流时请确认版本序号仍递增。
- **Actions → Artifacts** 里的 Android 中间文件仅保留 7 天，iOS 模拟器包保留 14 天。模拟器包只供 Mac 上的 iOS 模拟器运行，无法直接安装到 iPhone。

### 签名配置

维护者在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中配置以下三项。保留原有签名密钥，避免在发布新版时重新生成。

| 类型 | 名称 | 内容 |
| --- | --- | --- |
| Secret | `MONEYLOG_KEYSTORE_BASE64` | PKCS#12 密钥库的 Base64 编码，私钥别名为 `moneylog` |
| Secret | `MONEYLOG_KEYSTORE_PASSWORD` | 同时用于密钥库和私钥的密码 |
| Variable | `MONEYLOG_CERT_SHA256` | 签名证书的 SHA-256 指纹，64 位小写十六进制，不带冒号 |

签名任务在新的运行环境中检查包名、递增版本号和 APK 对齐，只有签名步骤读取密钥。签名后用 `apksigner` 验证签名和证书指纹。发布任务再次核对 APK 文件的 SHA-256，只有该任务需要写入仓库。可在本地使用 Android SDK 的 `apksigner verify --print-certs MoneyLog.apk` 核对证书指纹。

请在仓库外独立备份密钥库及密码，限制能修改工作流的人员。丢失签名密钥会影响后续覆盖升级。不要将密钥、密码、真实账本或数据库提交到仓库。

## 首次使用

- 只看虚构数据时，点「体验演示账本」即可，无需先部署服务器。
- 使用多人账本时，先按 [项目说明](../README.md) 在本机启动 MoneyLog 服务。首次创建管理员须先留空 `PUBLIC_ORIGIN`，在电脑本机的浏览器中完成。只有本机 HTTP 服务时，也可直接在该浏览器试用。
- 准备好设备可访问且信任证书的 HTTPS 反向代理后，设置 `PUBLIC_ORIGIN=https://money.example.com` 并重启服务。请换成自己的域名，不要带末尾斜杠。在手机上填同一个 HTTPS 根地址，不能附带路径、查询参数、账号或密码。手机上的 `127.0.0.1` 指向手机自身。
- 反向代理须保留公开域名对应的 `Host` 请求头，转发 API 的 `OPTIONS` 请求以及 `Origin`、`X-MoneyLog` 和 `Authorization` 请求头，保留服务端的跨域响应头。原生客户端的来源为 Android 的 `https://localhost` 和 iOS 的 `capacitor://localhost`。
- 安装包内置前端资源，未包含私有服务器地址、账号或账本。仅连接自己信任的服务器。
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

输出的本地调试包为 `android/app/build/outputs/apk/debug/app-debug.apk`，使用不同的签名，建议在模拟器上测试。运行 `:app:assembleRelease` 会生成未签名的发布包，供后续签名。手机日常使用请下载 GitHub Releases 中的正式版。

### iOS 模拟器

需要 macOS、完整的 Xcode 26 和 iOS 模拟器运行时。项目通过 Swift Package Manager 解析原生依赖。在 `mobile` 目录执行以下命令。

```sh
npm run ios
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath "$PWD/build" CODE_SIGNING_ALLOWED=NO build
```

输出目录为 `build/Build/Products/Debug-iphonesimulator/App.app`。也可从 GitHub Actions 下载 `MoneyLog-iOS-simulator-*`，解压其中的 `MoneyLog-simulator.zip` 得到 `App.app`。在 Mac 上启动 iOS 15 或更高版本的模拟器，在 `App.app` 所在目录运行以下命令。

```sh
xcrun simctl install booted ./App.app
xcrun simctl launch booted dev.moneylog.app
```

前端代码改动后，重新运行 `npm run android` 或 `npm run ios` 以同步资源，再执行对应平台的编译命令。`www`、`android`、`ios` 和 `build` 均是生成目录。需要长期保留的配置应写入 `capacitor.config.json` 或 `scripts` 中。

## 真机签名与正式分发

- 在自己的 iPhone 上调试，可在运行 `npm run ios` 后用 Xcode 打开 `ios/App/App.xcodeproj`，为 App 选择自己的开发团队、可用的唯一 Bundle ID 和已连接的手机，启用自动签名并运行。免费个人团队的安装期限和功能有额外限制。
- TestFlight 或 App Store 分发需要 Apple Developer Program、签名和描述文件、App Store Connect 配置及隐私声明。当前工作流不会发布到应用商店。
