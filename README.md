# applemusic-api

**以 API 为主的第三方 Apple Music 网页项目**：逆向 Apple Music Web 客户端协议，自建一套可复用的 REST API，并配套 Web 播放器与管理后台。

[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](./LICENSE)
![Node.js 24+](https://img.shields.io/badge/node-%E2%89%A524-3c873a.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6.svg)
![OpenAPI 3.1](https://img.shields.io/badge/OpenAPI-3.1-6ba539.svg)

目录数据（搜索、专辑、艺人、歌单、排行榜、歌词、封面）**不需要登录**即可使用；完整音频需要连接你自己的 Apple Music 账号，并受 Apple 的 DRM 保护（FairPlay / Widevine / PlayReady，取决于浏览器的 CDM）。**解密只发生在浏览器自带的 CDM 里，服务端不接触密钥，也不提供任何 DRM 绕过。**

> 许可：[AGPL-3.0-only](./LICENSE) ｜ 第三方组件与出处见 [`NOTICE`](./NOTICE)

---

## 目录

- [特性](#特性)
- [快速开始](#快速开始)
- [配置](#配置)
- [登录 Apple Music](#登录-apple-music)
- [Web 播放器与管理后台](#web-播放器与管理后台)
- [API 一览](#api-一览)
- [逆向摘要](#逆向摘要)
- [项目结构](#项目结构)
- [已验证与未验证](#已验证与未验证)
- [许可](#许可)
- [边界与合规](#边界与合规)
- [参考](#参考)

---

## 特性

- **REST API**：54 个路径，OpenAPI 3.1 描述 + 内置 Swagger UI（`/docs`）。
- **目录免登录**：搜索、搜索建议、歌曲、专辑、艺人、歌单、排行榜、流派、电台、封面、歌词。
- **完整版播放**：Apple `/v1/play/assets` 管线；服务端产出播放计划、同源代理 HLS 清单与分片、代理 CDM 证书、做 licence 交换；前端用 MSE + EME 播放。
- **逐字歌词**：AMLL 渲染，四级降级（社区逐字词库 → Apple 行级 → lrclib → 无）。
- **账号**：弹窗授权或粘贴 Cookie；`media-user-token` 以 AES-256-GCM 加密落盘 SQLite；开发者令牌自动抓取、缓存、401 重试。
- **Web 播放器**：React 19 + Vite，浏览 / 搜索 / 排行榜 / 专辑 / 艺人 / 歌单 / 资料库 / 登录页，逐字歌词舞台 + PixiJS 流体背景。
- **管理后台**：`/admin`，会话管理、令牌刷新、请求日志、应用设置。

技术栈：Fastify 5 · `node:sqlite` · TypeScript · React 19 · Vite 6 · Zustand · AMLL · PixiJS。

---

## 快速开始

环境要求：**Node.js 24+**（用到了内置 `node:sqlite`）。

```bash
git clone https://github.com/Tom6814/applemusic-api.git
cd applemusic-api
npm install

# 至少改掉这两项（详见下方「配置」）
cp .env.example .env
#   AM_SESSION_SECRET=<openssl rand -hex 32 的随机值>
#   AM_ADMIN_PASSWORD=<你的后台密码>
```

开发模式（两个终端）：

```bash
npm run dev:server      # 后端 http://127.0.0.1:8787
npm run dev:web         # 前端 http://127.0.0.1:5173（/api 代理到 8787）
```

生产模式（单进程同源托管）：

```bash
npm run build           # 构建前端到 web/dist
npm start               # http://127.0.0.1:8787
```

常用入口：

- 播放器：`http://127.0.0.1:5173`（开发）/ `http://127.0.0.1:8787`（生产）
- 管理后台：`/admin`（默认密码 `admin`，请用 `AM_ADMIN_PASSWORD` 覆盖）
- 登录 Apple 账号：`/login`（两种方式见下）
- 接口文档：`/docs`（Swagger UI）、`/api/openapi.json`（OpenAPI 3.1 JSON）

---

## 配置

后端启动时自动读取仓库根目录的 `.env`（零依赖实现；真实环境变量优先级更高）。复制 `.env.example` 为 `.env` 后按需修改：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `AM_HOST` | `127.0.0.1` | 监听地址 |
| `AM_PORT` | `8787` | 监听端口 |
| `AM_STOREFRONT` | `cn` | 默认商店区域（`cn` / `us` / `jp` …） |
| `AM_SESSION_SECRET` | `dev-only-insecure-secret-change-me` | **部署前必须修改**；用于派生令牌加密密钥 + 会话签名 |
| `AM_ADMIN_PASSWORD` | `admin` | 管理后台密码 |
| `AM_DATA_DIR` | `./data` | SQLite 数据目录（相对仓库根目录） |
| `AM_API_HOST` | `amp-api.music.apple.com` | 目录 API 主机 |
| `AM_PLAY_HOST` | `play.music.apple.com` | 播放服务主机 |
| `AM_WEB_ORIGIN` | `https://music.apple.com` | 抓取开发者令牌的站点 |
| `AM_CLIENT_VERSION` | `2646.4.0-external` | 上报给 Apple 的客户端版本号 |
| `AM_LOG_LEVEL` | `info` | 后端日志级别 |

---

## 登录 Apple Music

登录页（`/login`）与后台都提供两种方式，任选其一：

### A. 弹窗授权（推荐）

前端 `web/src/lib/authorize.ts`：

1. `GET /api/auth/developer-token` 拿到 WebPlayKid JWT。
2. 构造 `https://authorize.music.apple.com/woa?app=music&p=subscribe&a=<base64(thirdPartyInfo)>&referrer=<referrer>`，用 `window.open` 打开**顶层弹窗**（该端点返回 `X-Frame-Options: DENY`，iframe 一定失败）。
3. 在弹窗内完成 Apple 账号登录并授权。
4. 授权结果通过 `window.opener.postMessage` 以 JSON-RPC 2.0 的 `authorize` 消息回传，`params[0]` 即 `media-user-token`。
5. `POST /api/auth/login` 提交给本机后端。

### B. 粘贴 Cookie

1. 在浏览器登录 `music.apple.com`。
2. DevTools → Network → 任一 `amp-api.music.apple.com` 请求 → 复制 `media-user-token` 的值。
3. 也可以粘贴整段 Cookie（`media-user-token=...; itua=...`）或裸令牌，粘贴到登录页的「粘贴 Cookie」标签提交。

`parseCookieInput` 三种格式都能识别，解析失败返回 400 并给出明确提示。

**存储**：`media-user-token` 用 **AES-256-GCM** 加密后落盘 SQLite（密钥由 `AM_SESSION_SECRET` 经 SHA-256 派生）。明文不会出现在日志或任何 API 响应里。

---

## Web 播放器与管理后台

**播放器**（`/`）：

- 全局唯一 `<audio>` + 自建 MSE / EME 播放器（`web/src/audio/mse-player.ts`）；
- 逐字歌词由 AMLL 渲染（`LyricStage`），背景为 PixiJS 流体效果；
- 没有 CDM 的浏览器会**明确提示**并回落到 30 秒试听，而不是静默降级。

**管理后台**（`/admin`）：需 `x-am-admin-token` 请求头（由 `POST /api/admin/login` 下发，密码为 `AM_ADMIN_PASSWORD`）。功能：账号数 / 会话数 / 令牌状态概览，会话增删改，强制重抓开发者令牌，请求日志（查看 / 清空 / 清理旧日志），应用设置。

### 完整版 vs 试听

| | 试听 | 完整版 |
|---|---|---|
| 端点 | `GET /api/songs/{id}/file` | `/api/songs/{id}/playback` + `manifest.m3u8` + `media.m3u8` + `segment.mp4` + `license` |
| 需要账号 | 否 | 是 |
| 加密 | 无（普通 AAC-LC m4a） | cbcs（FairPlay / PlayReady / Widevine 三选一） |
| 长度 | 30 秒 | 整首 |
| 谁能播 | 任何浏览器 | 带 CDM 的浏览器：Chrome / Edge 用 Widevine，Safari 用 FairPlay |

完整版的密钥交换**只能**由浏览器内置的 CDM 完成——服务端拿不到 key（用普通 HTTP 请求 `skd://` 派生的各主机一律 404）。播放链路：

- **Chrome / Edge**：MSE 播放器接管 `com.widevine.alpha`，用按 `tenc` key id 拼出的 Widevine PSSH 发起 `generateRequest`，challenge 交给服务端换 licence，浏览器 CDM 解密 → 整首播放。
- **Safari（macOS / iOS）**：接管 `com.apple.fps`，initData 是清单里的 `skd://` → 整首播放。
- **没有 CDM 的浏览器**（Firefox、纯 Chromium 内核等）：`requestMediaKeySystemAccess` 失败，播放器明确提示并回落到 30 秒试听。

服务端**不提供**任何绕过 DRM 的能力：解密只发生在浏览器自带的 CDM 里，服务端既拿不到 key，也没有解密逻辑。

---

## API 一览

所有路径以 `/api` 为前缀，共 54 个路径。完整 Schema 见 `/api/openapi.json`，交互式文档见 `/docs`。

### 目录（无需账号）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/search?term=&types=` | 搜索，`types=songs,albums,playlists` |
| GET | `/api/suggestions?term=` | 搜索建议 |
| GET | `/api/songs/{id}` | 歌曲详情 |
| GET | `/api/albums/{id}` | 专辑详情 |
| GET | `/api/albums/{id}/tracks` | 专辑曲目 |
| GET | `/api/artists/{id}` | 艺人详情（自动带 `views=`） |
| GET | `/api/artists/{id}/albums` | 艺人专辑 |
| GET | `/api/artists/{id}/top-songs` | 艺人热门歌曲 |
| GET | `/api/playlists/{id}` | 目录歌单详情（`pl.*`） |
| GET | `/api/playlists/{id}/tracks` | 目录歌单曲目 |
| GET | `/api/charts?types=songs` | 排行榜（`songs` / `albums` / `playlists`） |
| GET | `/api/genres` | 流派 |
| GET | `/api/stations?ids=` | 电台 |
| GET | `/api/lyrics/{songId}?title=&artist=` | 同步歌词（四级降级；含 `timing` / `exact`） |
| GET | `/api/lyrics/{songId}/ttml` | 原始 TTML 歌词 |

### 媒体

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/cover/{kind}/{id}?size=500` | 封面（`kind` = song / album / artist / playlist） |
| GET | `/api/artwork?url=&size=` | 按模板 URL 取封面 |
| GET | `/api/songs/{id}/file` | **30 秒试听**（无 DRM，无需账号） |
| GET | `/api/songs/{id}/file?full=1` | **完整音频** fMP4（需账号；FairPlay 加密） |
| GET | `/api/songs/{id}/stream` | 播放信息（renditions / key server / manifest URL） |
| GET | `/api/songs/{id}/renditions` | 旧版 `webPlayback` 的各 rendition |
| GET | `/api/songs/{id}/playback` | **播放计划**：变体、三种 key format 的 initData、keyId、timestampOffset、证书与 licence 地址 |
| GET | `/api/songs/{id}/certificate?keySystem=` | CDM 证书同源代理（Widevine / FairPlay） |
| GET | `/api/songs/{id}/manifest.m3u8` | HLS master manifest（指向本服务的媒体清单） |
| GET | `/api/songs/{id}/media.m3u8?variant=0` | 新版媒体清单（三种 `EXT-X-KEY` 原样透传） |
| GET | `/api/songs/{id}/media.m3u8?rendition=0` | 旧版 rendition 媒体清单（`skd://` 原样透传） |
| GET | `/api/songs/{id}/segment.mp4?variant=&offset=&length=` | 分片代理（新版） |
| GET | `/api/songs/{id}/segment.mp4?rendition=&offset=&length=` | 分片代理（旧版） |
| POST | `/api/songs/{id}/license` | **licence 交换**（FairPlay / Widevine / PlayReady；令牌不出服务端） |
| GET | `/api/songs/{id}/media.mp4` | 底层 fragmented MP4（支持 Range） |
| GET | `/api/stream/{songId}` | 歌曲流信息（试听 URL + HLS 信息，best-effort） |

### 账号与资料库（需登录）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/auth/instructions` | 取令牌的操作指引 |
| GET | `/api/auth/developer-token` | 开发者令牌（供弹窗授权用） |
| POST | `/api/auth/login` | 用 token / cookie 登录 |
| GET | `/api/auth/session` | 当前会话状态 |
| POST | `/api/auth/switch` | 切换 storefront |
| POST | `/api/auth/logout` | 登出 |
| GET | `/api/account` | 账号信息 |
| GET | `/api/library/songs` `/albums` `/artists` `/playlists` | 我的资料库 |
| GET | `/api/library/recently-added` | 最近添加 |
| GET | `/api/library/search?term=` | 资料库内搜索 |
| GET | `/api/library/playlists/{id}/tracks` | 个人歌单曲目（`p.*`） |
| GET | `/api/recommendations` | 个性化推荐 |
| GET | `/api/social/profile` | 社交资料（昵称） |
| GET | `/api/favorites` | 收藏（Apple 已下线上游接口，保留路由，可能返回 5xx） |

### 管理后台（需 `x-am-admin-token`）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/admin/login` | 管理员登录（密码为 `AM_ADMIN_PASSWORD`，默认 `admin`） |
| POST | `/api/admin/logout` | 管理员登出 |
| GET | `/api/admin/session` | 当前管理员会话 |
| GET | `/api/admin/overview` | 概览：账号数、会话数、令牌状态 |
| GET / POST | `/api/admin/sessions` | 会话列表 / 新增 |
| PATCH / DELETE | `/api/admin/sessions/{id}` | 修改 / 删除会话 |
| POST | `/api/admin/token/refresh` | 强制重抓开发者令牌 |
| GET / DELETE | `/api/admin/logs` | 请求日志 / 清空 |
| POST | `/api/admin/logs/prune` | 清理旧日志 |
| GET / PUT | `/api/admin/settings` | 应用设置 |

### 调用示例

```bash
# 搜索
curl 'http://127.0.0.1:8787/api/search?term=周杰伦&types=songs,albums'

# 专辑曲目
curl 'http://127.0.0.1:8787/api/albums/536114662/tracks'

# 封面
curl -o cover.jpg 'http://127.0.0.1:8787/api/cover/album/536114662?size=500'

# 试听（无需账号）
curl -o preview.m4a 'http://127.0.0.1:8787/api/songs/536115195/file'

# 播放计划（完整版，需已登录账号）
curl 'http://127.0.0.1:8787/api/songs/536115195/playback'

# 完整音频（需已登录账号）
curl -o full.mp4 -D- 'http://127.0.0.1:8787/api/songs/536115195/file?full=1'

# 健康检查
curl 'http://127.0.0.1:8787/api/health'
```

---

## 逆向摘要

### 1. 开发者令牌（developer token）

Apple Music Web 客户端请求 `amp-api` 时用的不是 OAuth access token，而是一个 **ES256 JWT**：

```json
{
  "kid": "WebPlayKid",
  "iss": "AMPWebPlay",
  "payload": {
    "iss": "AMPWebPlay",
    "iat": 1793900708,
    "exp": 1799948708,
    "root_https_origin": ["apple.com"]
  }
}
```

有效期 70 天，**明文出现在 Apple 自己的公开前端 bundle 里**（`https://music.apple.com/assets/index~*.js`）。因此服务端可以自动抓取：

```
GET https://music.apple.com/browse
  → 解析 HTML 里的 /assets/index~*.js
  → 正则提取 JWT
  → 校验 kid === "WebPlayKid" && iss === "AMPWebPlay"
```

令牌缓存进 SQLite，到期前 24 小时自动重抓；收到 401 时立即重抓重试。**它不是密钥**，只是公开客户端标识。

### 2. 账号令牌（media-user-token）

账号级令牌是 **`media-user-token` cookie**，不是 header。它对应 `itua` cookie（可选，仅影响个性化接口）。

Apple 的授权入口：

```
GET https://authorize.music.apple.com/woa?app=music&p=subscribe&a=<base64(thirdPartyInfo)>&referrer=<referrer>
```

- 该端点返回 `X-Frame-Options: DENY`，**不能塞进 iframe**，必须顶层弹窗。
- `thirdPartyInfo` = `{thirdPartyIconURL, thirdPartyName, thirdPartyParameters, thirdPartyToken}`。
- 授权成功后通过 `window.opener` **postMessage JSON-RPC 2.0** 回传：

```json
{ "jsonrpc": "2.0", "id": 1, "method": "authorize",
  "params": ["<media-user-token>", "<restricted>", "<cid>"] }
```

另有 `decline` / `unavailable` / `close` 三种结果。

### 3. 目录 API

```
GET https://amp-api.music.apple.com/v1/catalog/{storefront}/...
Authorization: Bearer <WebPlayKid JWT>
Origin: https://music.apple.com
x-apple-client-version: 2646.4.0-external
```

踩过的坑：

| 现象 | 原因 |
|---|---|
| `amp-api-edge.media.apple.com` 返回 `Missing endpoint in amp-media realm` | 它是**营销 realm**，不是目录 API |
| `types=artists` / `types=videos` → 400 | charts 只支持 `songs` / `albums` / `playlists`；热门艺人由歌曲榜的 `artistId` 聚合推导 |
| 艺人详情 `topSongs` / `albums` 为空 | 必须带 `views=` 参数 |
| 排行榜为空 | `results.songs` 是**嵌套数组** `[{chart, data:[...]}]` |
| 专辑 / 歌单曲目为空 | `data` 是**原始数组**，不能用 `dataArray()` 展开 |
| `GET /v1/catalog/{sf}/songs/{id}/lyrics` → 404 | 旧路径已下线；现行是 `/v1/lyrics/{sf}/snippet/songs/{id}`（需 `ts`/`te`/`tk`） |

### 4. 播放管线

**旧管线：`webPlayback`**（保留作 Safari 回退）：

```
POST https://play.music.apple.com/WebObjects/MZPlay.woa/wa/webPlayback
Authorization: Bearer <WebPlayKid JWT>
X-Apple-Music-User-Token: <media-user-token>
Content-Type: application/json

{ "salableAdamId": "<catalogId>" }
```

网上流传的 `subVideoPlaybackInfo` 现在返回 404。`webPlayback` 的 `songList[0]` 返回 `hls-key-cert-url`、`hls-key-server-url`、`widevine-cert-url` 和 6 种 rendition（FairPlay `skd://` / 内联 cbcs / `identity` 明文）。对应路由：`/api/songs/{id}/renditions` 与 `?rendition=` 的清单 / 分片。

**现行管线：`/v1/play/assets`**（一份清单里带三种 KEYFORMAT）：

```
GET https://amp-api.music.apple.com/v1/play/assets
    ?id=536115195&kind=song&includeLicenseUrls=true&hlsEncryption=CBC
Authorization: Bearer <developer token>
X-Apple-Music-User-Token: <media user token>
X-Apple-Store-Front: 143465-1,29          ← 中国区；缺这个头直接 401
Origin: https://music.apple.com
Referer: https://music.apple.com/
```

返回的 master 清单指向 `aod.itunes.apple.com/itunes-assets/HLSMusic211/...`，每个变体的媒体清单里**同时带三种 `EXT-X-KEY`**：

```
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://itunes.apple.com/P1235935788/e1",
     KEYFORMAT="com.apple.streamingkeydelivery"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;charset=UTF-16;base64,vgEA...",
     KEYFORMAT="com.microsoft.playready"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAAOHBzc2g...",
     KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"   ← Widevine PSSH
```

这就是 **Chrome 能播完整版**的原因：Widevine 的 PSSH 就在清单里。**服务端不需要为 Widevine 做任何特殊的事**——只要把清单原样透传，并在 licence 交换时带上 `X-Apple-Renewal: true`（Apple 自己对 Widevine 就是这么做的）。

资产 URL 是**签名且短时效**的，而且必须带账号头才能取（不带会返回 `400 {"errorMessage":"Invalid token"}`），所以 master / media playlist / 分片 / 证书全部由本服务同源代理。

**Widevine 的两个坑**：

1. **session 要用 `tenc` 里的 key id，不是 Apple PSSH 里的。** init 段（`#EXT-X-MAP`）里的 `tenc` 框带着这首歌真正的 key id（16 字节），与 Apple 写在 PSSH 里的 key id **不是同一个**。用错了 Chrome 会报：

   ```
   DecryptingDemuxerStream: no key for key ID 00000000000000000000000000000000;
   will resume decrypting after new usable key is available
   ```

   正确做法是拿 `tenc` 的 key id 自己拼一个 52 字节的 Widevine PSSH 当 initData：

   ```
   00 00 00 34 'pssh' 00 00 00 00 <widevine system id> 00 00 00 14 08 01 12 10 <16 字节 key id>
   ```

   licence 请求里的 `uri` 同样用这个 key id（`data:;base64,<base64(keyId)>`）。

2. **分片时间戳整体偏移约 10 秒。** 第一个 fragment 的 `baseMediaDecodeTime = 438888`、timescale `44100`，即 `9.952108843537415` 秒，而不是 0；直接喂给 `SourceBuffer` 的话 Chrome 会卡在 `readyState = 1`。用 `timestampOffset` 把时间轴挪回来：

   ```js
   buffer.timestampOffset = -baseMediaDecodeTime / timescale;   // -9.952108843537415
   ```

   `/api/songs/{id}/playback` 已经把 `initData`、`keyId`、`timestampOffset` 都算好了，客户端直接用，不必自己解 mp4。

**licence 交换**：客户端把候选 `uri` 拼写都发给服务端（`POST /api/songs/{id}/license`，body 与 Apple 官方播放器一致：`adamId` / `isLibrary` / `user-initiated` / `challenge` / `uri` / `key-system` / `stkn`），服务端依次尝试并带 `X-Apple-Renewal: true`（Widevine）。实测 Apple 对 `uri` 拼写很宽容，但只有 session 的 key id 正确，licence 才解得开。

**为什么必须 MSE + EME**：最初试过「原生 HLS + `skd://`」，Safari 能读出完整时长却报 `Media failed to decode`——原生 HLS 拿不到账号凭据，密钥交换做不成。对照 Apple 自己的网页播放器（`music.apple.com/assets/dev~*.js`）才发现它是完整的 MSE 播放器（`MediaSource` + `SourceBuffer` + EME）。本项目照同一条链路实现（`web/src/audio/mse-player.ts`）：

1. 请求 `/api/songs/{id}/playback`（失败回退旧版 `/api/songs/{id}/renditions`）；
2. `navigator.requestMediaKeySystemAccess(...)` → `setMediaKeys` → `setServerCertificate(...)`；
3. 用清单里的 `skd://` 或按 `tenc` 拼好的 Widevine PSSH 作为 initData 发起 `session.generateRequest(...)`；
4. CDM 给出 challenge → `POST /api/songs/{id}/license` → **服务端**带开发者令牌 + 账号令牌向 Apple 换 licence；
5. `session.update(licence)` → 把 init 段和媒体段喂进 `SourceBuffer` → 正常解码播放。

**账号令牌始终留在服务端**：浏览器只拿到 CDM challenge 和最终 licence，密钥本身由浏览器自带的 CDM 解密，服务端不接触、也无法解密任何音频。

| 浏览器 | key system | 状态 |
|---|---|---|
| Chrome / Edge（新版） | `com.widevine.alpha` | ✅ 新版 `/v1/play/assets` 管线实测通过 |
| Safari（macOS / iOS） | `com.apple.fps` | ✅ 旧版 rendition 管线实测通过；新版管线未自动实测 |
| Edge（旧版） | `com.microsoft.playready` | initData 已备好，未实测 |

### 5. 歌词管线

四级降级，命中越靠前越准：

| 级别 | 来源 | 粒度 | 是否真实逐字 |
|---|---|---|---|
| ① | `amll-dev/amll-ttml-db` 社区词库（`am-lyrics/{appleId}.ttml`） | 逐字 | ✅ 真逐字 |
| ② | Apple `/v1/catalog/{sf}/songs/{id}/lyrics` | 行级 | ❌ 服务端按标点切块合成 |
| ③ | lrclib.net | 行级 | ❌ 合成 |
| ④ | 无 | — | — |

响应里用两个字段区分：`timing: 'word' | 'line'`（渲染粒度）与 `exact: boolean`（时间轴是否来自真实逐字）。

### 6. 本机目标分析

`/System/Applications/Music.app`（69 MB 单体 Mach-O）用 `strings` 做了静态提取；线上 web bundle 用 REA（`rea analyze-javascript-application`）做了全量 AST 分析，证据 ID `ev_b1006bf3f485cea8c3d5cafe245b091c4db13369b0018cc583bf58fda80bb23b`（1,016,417 AST 节点 / 543 图节点 / 606 findings）。

---

## 项目结构

```
applemusic-api/
├── LICENSE                  # AGPL-3.0 全文
├── NOTICE                   # 第三方来源与许可
├── .env.example
├── package.json             # npm workspaces + 顶层脚本
├── server/
│   └── src/
│       ├── index.ts               # Fastify 启动、静态托管、错误处理
│       ├── config.ts              # 配置 + .env 读取 + AES-256-GCM
│       ├── db.ts                  # node:sqlite 表结构
│       ├── sessions.ts            # 会话读写（令牌加解密落盘）
│       ├── admin-auth.ts          # 管理员会话
│       ├── openapi.ts             # OpenAPI 3.1 文档 + Swagger UI（54 路径）
│       ├── apple/
│       │   ├── developer-token.ts # WebPlayKid 抓取 / 缓存 / 自动刷新
│       │   ├── amp-client.ts      # amp-api 客户端（401 重抓、429 退避、分页）
│       │   ├── normalize.ts       # JSON:API → 扁平 DTO（含调色板）
│       │   ├── media.ts           # 旧版 webPlayback 解析、清单重写、分片代理、缓存
│       │   ├── play-assets.ts     # 新版 /v1/play/assets 管线、清单重写、tenc/PSSH 解析
│       │   ├── storefronts.ts     # 国家 → itua 映射（X-Apple-Store-Front 头）
│       │   ├── lyrics.ts          # 四级歌词管线 + 逐字合成
│       │   └── cookie.ts          # Cookie / 裸令牌 / JSON 解析
│       └── routes/
│           ├── catalog.ts  library.ts  media.ts  auth.ts  admin.ts
└── web/
    └── src/
        ├── audio/
        │   ├── AudioProvider.tsx   # 全局唯一 <audio> + 源选择 + 降级
        │   └── mse-player.ts       # MSE + EME 播放器（FairPlay / Widevine / PlayReady）
        ├── lib/         # types / api / store / format / authorize / palette
        ├── components/  # Icons / PlayerBar / LyricsPanel / NowPlaying / Sidebar
        │                # lyrics/LyricStage(AMLL) · lyrics/FluidBackground(Pixi)
        ├── pages/       # Browse / Search / Charts / Album / Artist / Playlist / Library / Login / Admin
        └── styles/      # tokens / base / layout / components / pages
```

数据库表：`sessions` / `developer_token` / `admin_sessions` / `request_log` / `app_settings`。

---

## 已验证与未验证

**已用真实线上数据验证：**

- 目录：搜索、专辑（10 曲）、艺人（20 热门 / 16 专辑）、歌单（75 曲）、排行榜、流派（32 个）
- 封面 `GET /api/cover/album/536114662?size=500` → 真实 JPEG（106,778 B）
- 试听 `GET /api/songs/536115195/file` → 真实 M4A（AAC-LC，998,561 B）
- 播放计划 `GET /api/songs/536115195/playback` → 3 个变体 × 3 种 key format，含算好的 `initData`（按 `tenc` key id 拼的 Widevine PSSH）、`keyId`、`timestampOffset = -9.952108843537415`
- CDM 证书：`?keySystem=com.widevine.alpha` → 200（705 B）；`?keySystem=com.apple.fps` → 200（2,598 B）
- `manifest.m3u8` → 200；`media.m3u8?variant=1` → 200，30 段，三种 `EXT-X-KEY` 原样透传；`media.m3u8?rendition=0` → 200
- 分片代理 `segment.mp4?variant=1&offset=0&length=1557` → 200（`ftyp`+`moov` 合法）；`media.mp4` → 206，`Content-Range: bytes 0-2047/10242745`
- licence 交换 `POST /api/songs/536115195/license` → 200（FairPlay / Widevine 均可）
- **完整版播放（Chrome 157 / macOS，Widevine，新版管线）**：`requestMediaKeySystemAccess` → 证书 705 B → `generateRequest('cenc', <tenc PSSH>)` → challenge → licence → `session.update` → `readyState = 4`、`canplaythrough`、`playing`，播放位置 0.94 → 50.94 s 持续推进，无 console error
- **完整版播放（Safari 17 / macOS，FairPlay，旧版 rendition 管线）**：`com.apple.fps` 全链路跑通——证书包 → `generateRequest('skd', …)` → challenge(9,432 B) → licence(200) → `session.update` → 时长 297.25 s，播放位置持续推进，无解码错误
- 歌词：词库真逐字（67 行）、Apple 行级合成逐字（32 行）、`/api/lyrics/{id}/ttml` → 200
- 错误路径：无效令牌 → 401、垃圾 Cookie → 400、未登录访问受限接口 → 401、后台错误密码 → 401
- OpenAPI：54 路径，`/docs` 200

**尚未验证：**

- **Safari 上的新版 `/v1/play/assets` 管线**：只做过旧版 rendition 管线的端到端实测。
- **PlayReady 路径**：`com.microsoft.playready` 的 initData 已在播放计划里备好，但本机没有带 PlayReady CDM 的浏览器，未做端到端实测。
- **管理后台页面截图验收**：后台 API 均已用 curl 验证，页面本身未做浏览器截图验收。
- `/api/favorites`：Apple 已下线 `/v1/me/favorites`，路由保留但可能返回 5xx。

---

## 许可

本项目整体以 **AGPL-3.0-only** 发布（`LICENSE`），原因是前端依赖了 AGPL-3.0 的组件：

| 组件 | 许可 | 用途 |
|---|---|---|
| [`@applemusic-like-lyrics/react`](https://github.com/amll-dev/applemusic-like-lyrics) | AGPL-3.0-only | 逐字歌词渲染（`LyricStage`） |
| [`@applemusic-like-lyrics/core`](https://github.com/amll-dev/applemusic-like-lyrics) | AGPL-3.0-only | 歌词 / 背景渲染引擎 |
| [`pixi.js`](https://pixijs.com)（v8） | MIT | AMLL 的 WebGL 渲染后端 |
| [`Mengobs/MusicPlayer`](https://github.com/Mengobs/MusicPlayer) | MIT | 仅借鉴交互与配色思路（未复制代码） |
| [`amll-ttml-db`](https://github.com/amll-dev/amll-ttml-db) | CC0-1.0 | 逐字歌词词库（服务端运行时拉取） |
| `@xmldom/xmldom` | MIT | 服务端解析 TTML |

要点：

- **AGPL 的传染性**：因为直接依赖 AGPL 组件，整个项目（含服务端）按 AGPL-3.0 分发。完整第三方清单与出处见 [`NOTICE`](./NOTICE)。
- **不打包 MusicKit JS**：它的文件头写明仅限 Apple 开发者使用、禁止 re-host，本项目只使用原生 `<audio>` + 自建 MSE 播放器。
- **`Mengobs/MusicPlayer` 的 `TestAudio/` 音频文件有独立版权，本项目未取用任何音频素材。**
- 若需要闭源分发，只能移除 AMLL 依赖并自行实现歌词渲染（届时 AGPL 传染链断开）。

---

## 边界与合规

- **不打包、不再分发 MusicKit JS**。它的文件头明确写明仅限 Apple 开发者使用、禁止 re-host。本项目用自建的 MSE 播放器 + 浏览器自带 CDM。
- **不提供任何绕过 DRM 的能力**。服务端只负责转发与**代持凭据**做 licence 交换（凭据加密落盘、明文不出机器），音频解密 100% 发生在浏览器自带的 CDM 里；服务端没有任何解密逻辑，也拿不到 key。
- **不代替用户输入凭据**。密码与 Cookie 始终由用户本人在浏览器输入并直接提交给本机后端。
- **开发者令牌是公开的客户端标识**，不是密钥；账号令牌才是敏感数据，已加密存储。
- 未经授权，请勿将本项目用于大规模抓取或公开再分发受版权保护的音频。

---

## 参考

- [`JObersi10/apple-music-tv`](https://github.com/JObersi10/apple-music-tv) — `docs/apple-music-api.md`，最完整的公开逆向记录
- [`zachomedia/apple-music-webplayer`](https://github.com/zachomedia/apple-music-webplayer) — 基于 MusicKit JS 的网页播放器
- [`Myp3a/apple-music-api`](https://github.com/Myp3a/apple-music-api) — Python 实现
- Apple Music Web 客户端 bundle：`https://music.apple.com/assets/index~*.js`
