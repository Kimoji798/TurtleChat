# 聊天龟 TurtleChat 🐢

轻快的在线聊天室。起个昵称就能开聊，支持聊天室、一对一私聊、实时消息、在线状态，还能“安装”到手机主屏幕，像原生 App 一样使用——主屏幕上的名字就是 **聊天龟**。

## 功能

- **免注册即聊**：输入昵称和喜欢的颜色就能进入，无需账号
- **聊天房间**：默认大厅，支持创建 / 加入 / 离开房间
- **一对一私聊**：从在线用户列表点人即可开聊，支持未读徽章、输入中提示与离线留言
- **实时消息**：WebSocket 实时收发，支持表情栏与输入中提示
- **在线状态**：首页在线用户列表与房间成员列表实时更新
- **聊天记录**：服务端自动保存房间与私聊历史，重进可看到最近消息
- **PWA 安装**：添加到主屏幕后独立窗口运行，名称显示为「聊天龟」
- **手机优先**：移动端全屏聊天布局，桌面端双栏布局，自带深色模式
- **断线重连**：网络中断后自动重连、自动回到上次房间，身份持久保留

## 技术栈

- 服务端：Node.js（内置 HTTP 静态服务 + `ws` WebSocket），无框架、无构建步骤
- 前端：原生 HTML / CSS / JavaScript + Service Worker（PWA）
- 存储：JSON 文件持久化（`data/chat.json`，原子写入，房间与私聊各保留最近 200 条、最多 60 个房间）

## 本地运行

需要 [Node.js](https://nodejs.org/) ≥ 18。

```bash
npm install
npm start
```

打开浏览器访问 http://localhost:3000 即可聊天。

开发时可使用自动重启：

```bash
npm run dev
```

### 添加到主屏幕（手机）

1. 手机浏览器打开聊天龟的网址
2. 点击浏览器菜单：
   - Chrome / Edge：**添加到主屏幕**（或“安装应用”）
   - Safari（iPhone）：分享按钮 → **添加到主屏幕**
3. 回到主屏幕，点开「聊天龟」图标即可像 App 一样使用

桌面端 Chrome / Edge 也可点击地址栏右侧的“安装”图标，或在应用内点“安装”按钮。

## 部署

聊天龟需要一个支持 Node.js 和 WebSocket 的主机，例如：

- **Render（推荐）**：点击下方按钮，用 GitHub 账号登录后一键部署，免费获得 HTTPS 域名（手机安装 PWA 需要 HTTPS）：

  [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Kimoji798/TurtleChat)

  > 免费版 15 分钟无人访问会休眠，下次访问约 1 分钟自动唤醒；聊天记录保存在免费版的临时磁盘上，重新部署时可能清空。

- **Railway**：直接部署 Node 项目，启动命令 `npm start`
- **自有服务器**：`npm install --omit=dev` 后用 PM2 等工具运行 `npm start`，再配 Nginx 反代（需开启 WebSocket 升级）
- **宝塔面板**：创建 Node 项目，运行 `node server/index.js`，域名反代时开启 WebSocket

环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `DATA_DIR` | `./data` | 聊天数据存放目录 |

## 项目结构

```
TurtleChat
├── server/
│   ├── index.js      # HTTP 静态服务 + WebSocket 聊天服务
│   └── store.js      # 房间与消息持久化
├── public/
│   ├── index.html    # 页面
│   ├── styles.css    # 样式（含深色模式）
│   ├── app.js        # 前端聊天逻辑
│   ├── sw.js         # Service Worker 离线缓存
│   ├── manifest.webmanifest  # PWA 配置（名称：聊天龟）
│   └── icons/        # 图标
├── tools/
│   ├── make-icons.mjs    # 图标生成脚本（npm run icons）
│   └── smoke-test.mjs    # 冒烟测试（npm test）
└── data/             # 运行时生成，已 gitignore
```

## 常用命令

- `npm start`：启动服务
- `npm run dev`：开发模式（文件变更自动重启）
- `npm test`：运行冒烟测试（自动启动临时服务）
- `npm run icons`：从 `logo.svg` 重新生成各尺寸图标

## License

MIT
