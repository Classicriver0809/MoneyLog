# 用 Docker 在本机运行 MoneyLog

需要 Docker 引擎和当前版本的 Docker Compose。以下命令在仓库根目录运行。若安装的是 Compose 插件，把命令中的 `docker-compose` 换成 `docker compose` 即可。镜像使用 Node.js 24，宿主机无需另装 Node.js。

## 初次启动

如果已经用 `npm start` 占用了 8190 端口，先停止该进程。容器默认使用独立的数据库卷，不会自动导入电脑目录中的旧数据。首次创建管理员时，先保持 `PUBLIC_ORIGIN` 为空。

```sh
docker-compose config --quiet
PUBLIC_ORIGIN='' docker-compose up -d --build
docker-compose ps
```

打开 <http://127.0.0.1:8190/>，创建管理员账号和第一个账本。可在另一个浏览器或隐私窗口用邀请码加入，测试两名成员协作。只想体验虚构流水时，访问 [演示账本](http://127.0.0.1:8190/demo)。

容器内的进程以普通用户 `node` 运行，监听 `0.0.0.0:8190`。Compose 仅将端口发布到宿主机 `127.0.0.1:8190`。访问 <http://127.0.0.1:8190/health> 可以检查进程是否响应。排查启动问题可用 `docker-compose logs --tail=100 moneylog`。

## 更新与停止

- 拉取新代码后，执行 `docker-compose up -d --build` 重新构建并启动。建议更新前手动备份。
- 临时停用执行 `docker-compose stop`，再次启动执行 `docker-compose start`。
- `docker-compose down` 会删除服务容器并保留命名卷。**请勿添加 `-v` 或清理这些卷**，以免同时失去账本、备份和恢复密钥。

## 数据与备份

默认项目名为 `moneylog`。如果调整了 Compose 项目名，卷名前缀也会变化。

| 默认命名卷 | 容器目录 | 保存内容 |
| --- | --- | --- |
| `moneylog_data` | `/app/data` | SQLite 主库和事务文件 |
| `moneylog_backups` | `/app/backups` | 加密的 `.mlbak` 快照 |
| `moneylog_keys` | `/app/keys` | 首次备份时生成的 `backup.key` |

管理员创建后会自动备份。要立即生成快照并演练恢复，可运行以下命令。恢复在临时容器的内存目录中验证，退出后不保留恢复出的明文数据库，也不会改写正在使用的数据库。

```sh
snapshot="$(docker-compose exec -T moneylog node server/backup.mjs create)" &&
  printf '%s\n' "$snapshot" &&
  docker-compose run --rm --no-deps moneylog node server/backup.mjs restore "$snapshot" /tmp/check
```

**三个卷仍在同一台机器上。** 运行中的数据库为明文，建议启用宿主机磁盘加密。定期用 `docker-compose cp` 将所选快照复制到另一台设备，把对应密钥单独保管在安全的离线位置，权限保持为 `600`。请勿把这些文件提交到 Git。密钥丢失后无法通过账号密码找回快照内容。备份保留周期、正式切换前的检查及恢复后的登录要求详见[备份与恢复](backups.md)。

## 让手机连接

在本机初始化后，为服务器配置一个设备可访问、证书受信任的 HTTPS 域名。由宿主机上的反向代理转发到 `http://127.0.0.1:8190`，保留公开域名的 `Host` 和 API 请求头。随后将以下示例中的域名换成自己的地址，不含末尾斜杠，并重建服务配置。

```sh
PUBLIC_ORIGIN=https://money.example.com docker-compose up -d
```

长期使用时可把 `PUBLIC_ORIGIN=https://money.example.com` 单独写入仓库根目录的本地 `.env` 文件，避免后续重新创建容器时丢失配置。使用同一 HTTPS 地址访问网页或登录 [Android 和 iOS 客户端](mobile.md)。Compose 本身不提供域名、HTTPS 证书或公网代理。
