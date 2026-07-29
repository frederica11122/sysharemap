# sysharemap V0.5 覆盖部署步骤

## 1. 备份现有 GitHub 版本

在 GitHub Desktop 中：

1. 打开当前 `sysharemap` 仓库。
2. 点击 `Current Branch`。
3. 点击 `New Branch`。
4. 输入 `backup-v04`。
5. 点击 `Create Branch`。
6. 点击 `Push origin`。
7. 切回 `main` 分支。

## 2. 覆盖代码

1. 下载 V0.5 Source 压缩包并解压。
2. 打开解压后的文件夹。
3. 全选里面的文件，而不是复制最外层文件夹。
4. 粘贴到本地 GitHub 仓库根目录。
5. 选择“替换同名文件”。
6. 删除仓库中旧的 `src/data.js`。
7. 确认仓库根目录直接存在：
   - `server.mjs`
   - `package.json`
   - `index.html`
   - `src/app.js`

## 3. 本地检查

在仓库根目录打开终端：

```bash
npm run lint
npm run build
npm start
```

打开：

```text
http://localhost:4173
```

完成一次“创建房间 → 复制邀请码 → 无痕窗口加入 → 两端开启定位”的测试。

## 4. 推送 GitHub

GitHub Desktop 左下角填写：

```text
Summary: Fix dynamic rooms, invites and real location sharing
```

然后：

1. `Commit to main`
2. `Push origin`

## 5. 检查 Render 设置

Render → `sysharemap` → Settings：

- Branch：`main`
- Build Command：`npm run build`
- Start Command：`npm start`
- Health Check Path：`/api/health`

Environment：

```text
ALLOW_RESET=false
DATA_DIR=./data
```

## 6. 重新部署

Render → Deploys：

1. 点击 `Manual Deploy`。
2. 点击 `Clear build cache & deploy`。
3. 等状态变为 `Live`。
4. 打开 `https://sysharemap.onrender.com/api/health`。
5. 确认版本显示 `0.5.0`。

## 7. 清除旧浏览器数据

V0.5 使用了新的 LocalStorage 键，一般不会与旧版冲突。为避免缓存：

1. 打开网站。
2. 按 `Ctrl + Shift + R` 或 `Command + Shift + R` 强制刷新。
3. 仍显示旧页面时，清除该网站缓存和站点数据。
4. 再次打开首页。

## 8. 正式验收

设备 A：

1. 创建名为“测试房间 A”的房间。
2. 记录邀请码。
3. 再创建“测试房间 B”。
4. 确认两个邀请码不同。
5. 进入房间 A 并开启位置。

设备 B：

1. 打开房间 A 的邀请链接。
2. 设置不同昵称并加入。
3. 开启位置。
4. 确认地图同时显示两个头像，且位置不同。

然后重置房间 A 邀请码：

1. 用旧邀请链接在无痕窗口打开，应显示无效。
2. 用新邀请链接打开，应可以加入。

## 9. 数据持久化提醒

免费 Render 服务重启或重新部署后，本地 JSON 可能被清空。完成这次功能修复后，请尽快迁移到 Supabase/PostgreSQL。不要在当前 JSON 版本中长期保存敏感真实位置。
