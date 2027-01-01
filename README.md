# applemusic-web

一个**以 API 为主**的第三方 Apple Music 网页项目：逆向 Apple Music Web 客户端协议，自建一套可复用的 REST API（52 个路径 + OpenAPI 3.1 文档），并配套一个网页播放器和一个网页版管理后台。

> 定位是「Apple Music 的 API 兼容层 + Web 客户端」。目录数据（搜索、专辑、艺人、歌单、排行榜、歌词、封面）无需账号即可用；完整音频需要连接你自己的 Apple Music 账号，并受 Apple 的 DRM 保护（FairPlay / Widevine / PlayReady 三选一，取决于浏览器的 CDM）——解密只发生在浏览器自带的 CDM 里，服务端不接触密钥。

**许可：AGPL-3.0-only**（因依赖 AMLL 的 AGPL 组件，见 [授权与许可](#授权与许可)）。

---

## 目录

- [逆向结论](#逆向结论)
- [快速开始](#快速开始)
- [API 一览](#api-一览)
- [两种登录方式](#两种登录方式)
- [完整版 vs 试听](#完整版-vs-试听)
- [项目结构](#项目结构)
- [配置项](#配置项)
- [已验证 / 未验证](#已验证--未验证)
- [授权与许可](#授权与许可)
- [边界与合规](#边界与合规)

---

## 逆向结论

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

### 4. 完整音频

关键端点是 **不是** 网上流传的 `subVideoPlaybackInfo`（现在返回 404 空体），而是：

```
POST https://play.music.apple.com/WebObjects/MZPlay.woa/wa/webPlayback
Authorization: Bearer <WebPlayKid JWT>
X-Apple-Music-User-Token: <media-user-token>
Content-Type: application/json

{ "salableAdamId": "<catalogId>" }
```

响应 `songList[0]`：

```json
{
  "songId": "536115195",
  "hls-key-cert-url": "https://s.mzstatic.com/skdtool_2021_certbundle.bin",
  "hls-key-server-url": "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/acquireWebPlaybackLicense",
  "widevine-cert-url": "https://play.itunes.apple.com/WebObjects/MZPlay.woa/wa/widevineCert",
  "assets": [
    { "flavor": "30:cbcp256", "URL": "https://aod-ssl.itunes.apple.com/.../mzaf_A536115195.cphq.aac.wa.m3u8" },
    { "flavor": "34:cbcp64",  "URL": ".../mzaf_A536115195.cpsl.aac.wa.m3u8" }
  ]
}
```

`flavor` 编码 = `<编号>:<编码族><码率>`，本项目实测拿到 6 种 rendition：

| # | flavor | 码率 | `KEYFORMAT` | 密钥怎么来 |
|---|---|---|---|---|
| 0 | `cbcp256` | 256k | `com.apple.streamingkeydelivery` | FairPlay CDM（`skd://` initData） |
| 1 | `ctrp256` | 256k | 无 | cbcs，密钥内联在清单的 `data:` URI 里 |
| 2 | `ibhp256` | 256k | `identity` | 明文 HTTPS 拉 `identityKeyRequest` |
| 3 | `cbcp64` | 64k | `com.apple.streamingkeydelivery` | FairPlay CDM |
| 4 | `ctrp64` | 64k | 无 | cbcs，密钥内联 |
| 5 | `ibhp64` | 64k | `identity` | 明文 HTTPS 拉 `identityKeyRequest` |

FairPlay 那条链路的媒体播放列表长这样：

```
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://itunes.apple.com/afs_536115195_31_a_/v4/...",
     KEYFORMAT="com.apple.streamingkeydelivery",KEYFORMATVERSIONS="1"
#EXT-X-MAP:URI="mzaf_A536115195.cmhq.aac.wa.mp4",BYTERANGE="974@0"
#EXT-X-BYTERANGE:368633@974
mzaf_A536115195.cmhq.aac.wa.mp4
```

四个要点：

1. `skd://` 是 **FairPlay initData**，必须原样送到浏览器的 FairPlay CDM。服务端**不能**用普通 HTTP 取到 key（试过 `itunes.apple.com` / `play.music.apple.com` / `play.itunes.apple.com` 三个候选主机，全部 404）——密钥交换只能由 CDM 完成。
2. 媒体文件名**推不出来**：播放列表叫 `*.cphq.aac.wa.m3u8`，指向的却是 `*.cmhq.aac.wa.mp4`。必须解析 `#EXT-X-MAP` 才能拿到真实文件名。
3. Apple CDN 对 m3u8 和 mp4 都返回 `Access-Control-Allow-Origin: *`，mp4 还支持 Range。
4. `init segment` 里**没有** `pssh`/`senc`/`tenc`——FairPlay 的初始数据不在媒体里，只在播放列表的 `skd://` 行上。

### 5. 完整版播放：为什么必须自己喂分片

最初以为「原生 HLS + `skd://`」就能播。实测（本机 Safari 17）：

```
dur=297.25  rs=1  err=3  msg="Media failed to decode"
```

Safari 能读出完整时长，却解不开——因为原生 HLS 拿不到账号凭据，密钥交换做不成。

对照 Apple 自己的网页播放器（`music.apple.com/assets/dev~*.js`）才发现：它**不是**用原生 HLS，而是一个完整的 **MSE 播放器**（`MediaSource` + `SourceBuffer` + EME），并且用 `com.apple.fps` 驱动 FairPlay CDM，客户端自己向 `acquireWebPlaybackLicense` 发 licence 请求。

本项目照这个协议实现了同样的链路（`web/src/audio/mse-player.ts`）：

1. `GET /api/songs/{id}/renditions` → 挑 `com.apple.streamingkeydelivery` 那条 rendition；
2. `navigator.requestMediaKeySystemAccess('com.apple.fps', …)` → `setMediaKeys` → `setServerCertificate(skdtool_2021_certbundle.bin)`；
3. 用清单里的 `skd://` URI 作为 initData 发起 `session.generateRequest('skd', …)`；
4. CDM 给出 challenge → `POST /api/songs/{id}/license` → **服务端**带开发者令牌 + 账号令牌向 Apple 的密钥服务器换取 licence；
5. `session.update(licence)` → 把 init 段和媒体段喂进 `SourceBuffer` → 正常解码播放。

**账号令牌始终留在服务端**：浏览器只拿到 CDM challenge 和最终 licence，密钥本身由浏览器自带的 CDM 解密，服务端不接触、也无法解密任何音频。

实测日志（Safari，本机）：

```
access-ok → mediakeys-ok → cert-ok(2598 B) → generateRequest-ok
challenge(9432 B) → licence:200 → session.updated → dur=297.25  ct 推进
```

### 5.1 Apple 现行管线：`/v1/play/assets`（三种 KEYFORMAT 一份清单）

后来发现 Apple **现行**的网页播放器已经不用 `webPlayback` 那套 rendition 了，而是走 media API 的 *play asset*：

```
GET https://amp-api.music.apple.com/v1/play/assets
    ?id=536115195&kind=song&includeLicenseUrls=true&hlsEncryption=CBC
Authorization: Bearer <developer token>
X-Apple-Music-User-Token: <media user token>
X-Apple-Store-Front: 143465-1,29          ← 缺这个头直接 401
Origin: https://music.apple.com
Referer: https://music.apple.com/
```

返回的 master 清单指向 `aod.itunes.apple.com/itunes-assets/HLSMusic211/...`，而**每个变体的媒体清单里同时带三种 KEYFORMAT**：

```
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://itunes.apple.com/P1235935788/e1",
     KEYFORMAT="com.apple.streamingkeydelivery"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;charset=UTF-16;base64,vgEA...",
     KEYFORMAT="com.microsoft.playready"
#EXT-X-KEY:METHOD=SAMPLE-AES,URI="data:text/plain;base64,AAAAOHBzc2g...",
     KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed"   ← Widevine PSSH
```

这就是 **Chrome 能播完整版**的原因：Widevine 的 PSSH 就在清单里，`com.widevine.alpha` 是 Chrome 内置的 key system。**服务端不需要为 Widevine 做任何特殊的事**——只要把清单原样透传、并在 licence 交换时带上 `X-Apple-Renewal: true`（Apple 自己对 Widevine 就是这么做的）。

资产 URL 是**签名且短时效**的，而且必须带账号头才能取（不带会返回 `400 {"errorMessage":"Invalid token"}`），所以 master / media playlist / 分片全部由本服务同源代理。

### 5.2 Widevine 的两个坑（实测踩出来的）

**坑一：session 要用 `tenc` 里的 key id，不是 Apple PSSH 里的。**

init 段（`#EXT-X-MAP`）里的 `tenc` 框带着这首歌真正的 key id（16 字节）；而 Apple 写在 PSSH 里的那个 key id 跟它**不是同一个**。解码器是按 `tenc` 的 key id 向 CDM 要密钥的，用错了就永远解不开：

```
DecryptingDemuxerStream: no key for key ID 00000000000000000000000000000000;
will resume decrypting after new usable key is available
```

正确做法是自己按 `tenc` 的 key id 拼一个 52 字节的 Widevine PSSH 当 initData（就是 Apple `generatePSSH(keyId)` 的那份字节）：

```
00 00 00 34 'pssh' 00 00 00 00 <widevine system id> 00 00 00 14 08 01 12 10 <16 字节 key id>
```

licence 请求里的 `uri` 同样用这个 key id：`data:;base64,<base64(keyId)>`。

**坑二：媒体分片的时间戳整体偏移了约 10 秒。**

Apple 这套资产的第一个 fragment 的 `baseMediaDecodeTime` 是 `438888 / 44100 = 9.952108843537415` 秒，而不是 0。直接喂给 `SourceBuffer`，Chrome 会一直卡在 `readyState = 1`（`HAVE_METADATA`）等一个永远不会到达的 t=0 的数据。用 `SourceBuffer.timestampOffset` 把整条时间轴挪回来即可：

```js
buffer.timestampOffset = -baseMediaDecodeTime / timescale;   // -9.952108843537415
```

服务端已经在 `/api/songs/{id}/playback` 里把这两件事算好了（`initData`、`keyId`、`timestampOffset`），客户端直接用，不用自己解 mp4。

### 5.3 licence 交换：`uri` 的拼写没文档

Apple 的 licence 服务器认的 `uri` 有好几种拼法（`data:;base64,<pssh>` / `data:;base64,<keyId>` / 裸 base64 / `skd://…`），用错一个就换不到 licence。实测下来 **Apple 对 `uri` 相当宽容**（各种拼写都返回 200 并给出 licence），但**只有在 session 请求的 key id 正确时**，拿到的 licence 才解得开。

所以本项目的做法是：客户端把候选拼写都发过来，服务端依次尝试直到 Apple 给出 licence：

```
POST /api/songs/{id}/license
{ "challenge": "<base64>", "uris": ["data:;base64,<keyId>", "..."], "keySystem": "com.widevine.alpha" }
```

请求体格式与 Apple 官方播放器一致（`adamId` / `isLibrary` / `user-initiated` / `challenge` / `uri` / `key-system` / `stkn`），Widevine 时带 `X-Apple-Renewal: true`。

### 5.4 结论

**解密只发生在浏览器自带的 CDM 里**，服务端只代持凭据做 licence 交换。三种 key system 各自的浏览器：

| 浏览器 | key system | 本项目实测 |
|---|---|---|
| Chrome / Edge（新版） | `com.widevine.alpha` | ✅ 完整版播放 |
| Safari（macOS / iOS） | `com.apple.fps` | ✅ 完整版播放 |
| Edge（旧版） | `com.microsoft.playready` | 清单里已备好 header，未实测 |

没有任何 DRM 绕过：服务端拿不到 key，也没有解密逻辑；没有 key system 的浏览器会**明确提示**并回落到 30 秒试听，而不是静默降级。

### 6. 歌词管线

四级降级，命中越靠前越准：

| 级别 | 来源 | 粒度 | 是否真实逐字 |
|---|---|---|---|
| ① | `amll-dev/amll-ttml-db` 社区词库（`am-lyrics/{appleId}.ttml`） | 逐字 | ✅ 真逐字 |
| ② | Apple `GET /v1/catalog/{sf}/songs/{id}/lyrics` | 行级 | ❌ 服务端按标点切块合成 |
| ③ | lrclib.net | 行级 | ❌ 合成 |
| ④ | 无 | — | — |

响应里用两个字段区分：

- `timing: 'word' | 'line'` —— 渲染粒度；
- `exact: boolean` —— 时间轴是否来自真实逐字。

原始 TTML 也可以直接取：`GET /api/lyrics/{songId}/ttml`。

### 7. 本机目标分析

`/System/Applications/Music.app`（69 MB 单体 Mach-O）用 `strings` 做了静态提取；线上 web bundle 用 REA（`rea analyze-javascript-application`）做了全量 AST 分析，证据 ID `ev_b1006bf3f485cea8c3d5cafe245b091c4db13369b0018cc583bf58fda80bb23b`（1,016,417 AST 节点 / 543 图节点 / 606 findings）。

---

## 快速开始

要求 **Node.js 24+**（用到了内置 `node:sqlite`）。

```bash
git clone https://github.com/Tom6814/applemusic-api.git && cd applemusic-api
npm install

# 后端
npm run dev:server      # http://127.0.0.1:8787

# 前端（另开一个终端）
npm run dev:web          # http://127.0.0.1:5173，代理到 8787
```

生产模式：

```bash
npm run build            # 构建前端到 web/dist
npm start                # 后端同时托管 API 和静态页面
```

接口文档：

- `http://127.0.0.1:8787/docs` —— Swagger UI
- `http://127.0.0.1:8787/api/openapi.json` —— OpenAPI 3.1 JSON

---

## API 一览

所有路径以 `/api` 为前缀。完整定义见 `/api/openapi.json`。

### 目录（无需账号）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/search?term=&types=` | 搜索，`types=songs,albums,playlists` |
| GET | `/api/albums/{id}` | 专辑详情 |
| GET | `/api/albums/{id}/tracks` | 专辑曲目 |
| GET | `/api/artists/{id}` | 艺人详情（带 `views=`） |
| GET | `/api/artists/{id}/albums` | 艺人专辑 |
| GET | `/api/artists/{id}/top-songs` | 艺人热门歌曲 |
| GET | `/api/playlists/{id}` | 歌单详情 |
| GET | `/api/playlists/{id}/tracks` | 歌单曲目 |
| GET | `/api/charts?types=songs` | 排行榜 |
| GET | `/api/genres` | 流派 |
| GET | `/api/recommendations` | 推荐 |
| GET | `/api/suggestions?term=` | 搜索建议 |
| GET | `/api/lyrics/{songId}?title=&artist=` | 同步歌词（词库逐字 → Apple 行级 → lrclib；含 `timing`/`exact` 字段） |

### 媒体

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/cover/{kind}/{id}?size=500` | 封面（`kind` = song/album/artist/playlist） |
| GET | `/api/artwork?url=&size=` | 按模板 URL 取封面 |
| GET | `/api/songs/{id}/file` | **30 秒试听**（无 DRM，无需账号） |
| GET | `/api/songs/{id}/file?full=1` | **完整音频**（需账号；FairPlay 加密 fMP4） |
| GET | `/api/songs/{id}/stream` | 播放信息（renditions / key server / manifest URL） |
| GET | `/api/songs/{id}/renditions` | 旧版 `webPlayback` 的各 rendition（`KEYFORMAT`、分段数、时长、媒体清单 URL） |
| **GET** | **`/api/songs/{id}/playback`** | **播放计划**：变体、三种 key format 的 initData、keyId、timestampOffset、证书与 licence 地址 |
| **GET** | **`/api/songs/{id}/certificate?keySystem=`** | **CDM 证书**（Widevine 设备证书 / FairPlay 证书包，同源代理） |
| GET | `/api/songs/{id}/manifest.m3u8` | HLS master manifest（指向本服务的媒体清单） |
| GET | `/api/songs/{id}/media.m3u8?variant=0` | 新版资产的媒体清单（三种 `EXT-X-KEY` 原样透传） |
| GET | `/api/songs/{id}/media.m3u8?rendition=0` | 旧版 rendition 的媒体清单（`skd://` 原样透传） |
| GET | `/api/songs/{id}/segment.mp4?variant=&offset=&length=` | 单个字节段（分片代理） |
| GET | `/api/songs/{id}/segment.mp4?rendition=&offset=&length=` | 同上（旧版 rendition） |
| **POST** | **`/api/songs/{id}/license`** | **licence 交换**（FairPlay / Widevine / PlayReady；令牌不出服务端） |
| GET | `/api/songs/{id}/media.mp4` | 底层 fragmented MP4（支持 Range） |
| GET | `/api/lyrics/{songId}/ttml` | 原始 TTML 歌词 |

### 账号与库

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
| GET | `/api/library/playlists/{id}/tracks` | 歌单曲目 |

### 管理后台

需 `x-am-admin-token` header（登录后由 `/api/admin/login` 下发）。

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/admin/login` | 管理员登录（默认密码 `admin`，可用 `AM_ADMIN_PASSWORD` 覆盖） |
| GET | `/api/admin/overview` | 概览：账号数、会话数、令牌状态 |
| GET/POST | `/api/admin/sessions` | 会话列表 / 新增 |
| PATCH/DELETE | `/api/admin/sessions/{id}` | 修改 / 删除会话 |
| GET | `/api/admin/session` | 当前管理员会话 |
| POST | `/api/admin/token/refresh` | 强制重抓开发者令牌 |
| GET/DELETE | `/api/admin/logs` | 请求日志 / 清空 |
| POST | `/api/admin/logs/prune` | 清理旧日志 |
| GET/PUT | `/api/admin/settings` | 应用设置 |

### 快速调用示例

```bash
# 搜索
curl 'http://127.0.0.1:8787/api/search?term=周杰伦&types=songs,albums'

# 专辑曲目
curl 'http://127.0.0.1:8787/api/albums/536114662/tracks'

# 封面
curl -o cover.jpg 'http://127.0.0.1:8787/api/cover/album/536114662?size=500'

# 试听（无需账号）
curl -o preview.m4a 'http://127.0.0.1:8787/api/songs/536115195/file'

# 完整音频（需已登录账号）
curl -o full.mp4 -D- 'http://127.0.0.1:8787/api/songs/536115195/file?full=1'
```

---

## 两种登录方式

后台和播放器都提供双通道登录，**两种都可以**：

### A. 弹窗授权（推荐）

前端 `web/src/lib/authorize.ts`：

1. `GET /api/auth/developer-token` 拿到 WebPlayKid JWT。
2. 构造 `authorize.music.apple.com/woa?...&a=<base64(thirdPartyInfo)>&referrer=<referrer>`，用 `window.open` 打开**顶层弹窗**（该端点 `X-Frame-Options: DENY`，iframe 一定失败）。
3. 弹窗内完成 Apple 账号登录并授权。
4. 通过 `window.opener.postMessage` 收回 JSON-RPC `authorize` 消息，取 `params[0]` 即 `media-user-token`。
5. `POST /api/auth/login` 提交。

### B. 粘贴 Cookie

1. 在浏览器登录 music.apple.com。
2. DevTools → Network → 任一 `amp-api.music.apple.com` 请求 → 复制 `media-user-token` 的值。
3. 也可以直接粘贴整段 Cookie 文本（`media-user-token=...; itua=...`）或裸令牌。
4. 粘贴到登录页的「粘贴 Cookie」标签提交。

`parseCookieInput` 三种格式都能识别；解析失败返回 400 并给出明确提示。

**存储**：`media-user-token` 用 **AES-256-GCM** 加密后落盘 SQLite（密钥由 `AM_SESSION_SECRET` 经 SHA-256 派生）。明文不会出现在日志或任何 API 响应里。

---

## 完整版 vs 试听

播放器里两种源的区别：

| | 试听 | 完整版 |
|---|---|---|
| 端点 | `GET /api/songs/{id}/file` | MSE + EME：`/api/songs/{id}/playback` + `/manifest.m3u8` + `/media.m3u8` + `/segment.mp4` |
| 需要账号 | 否 | 是 |
| 加密 | 无（普通 AAC-LC m4a） | cbcs（FairPlay / PlayReady / Widevine 三选一） |
| 长度 | 30 秒 | 整首 |
| 谁能播 | 任何浏览器 | 需要浏览器自带 CDM：Chrome/Edge 用 Widevine，Safari 用 FairPlay |

完整版的密钥交换**只能**由浏览器内置的 CDM 完成——服务端拿不到 key（用普通 HTTP 请求 `skd://` 派生的各主机一律 404）。所以播放链路是：

- **Chrome / Edge**：MSE 播放器接管 `com.widevine.alpha`，用清单里的 Widevine PSSH 发起 `generateRequest`，challenge 交给服务端换 licence，浏览器 CDM 解密 → **整首播放**。
- **Safari（macOS / iOS）**：接管 `com.apple.fps`，initData 是清单里的 `skd://` → **整首播放**。
- **没有 CDM 的浏览器**（Firefox、纯 Chromium 内核等）：`requestMediaKeySystemAccess` 失败，播放器会**明确提示**并回落到 30 秒试听，而不是静默降级。

服务端**不提供**任何绕过 DRM 的能力：解密只发生在浏览器自带的 CDM 里，服务端既拿不到 key，也没有解密逻辑。

---

## 项目结构

```
applemusic-web/
├── LICENSE                  # AGPL-3.0 全文
├── NOTICE                   # 第三方来源与许可
├── server/
│   └── src/
│       ├── index.ts               # Fastify 启动、静态托管、错误处理
│       ├── config.ts              # 配置 + AES-256-GCM encrypt/decrypt
│       ├── db.ts                  # node:sqlite 表结构
│       ├── sessions.ts            # 会话读写（令牌加解密落盘）
│       ├── admin-auth.ts          # 管理员会话
│       ├── openapi.ts             # OpenAPI 3.1 文档 + Swagger UI（52 路径）
│       ├── apple/
│       │   ├── developer-token.ts # WebPlayKid 抓取 / 缓存 / 自动刷新
│       │   ├── amp-client.ts      # amp-api 客户端（401 重抓、429 退避、分页）
│       │   ├── normalize.ts       # JSON:API → 扁平 DTO（含调色板）
│       │   ├── media.ts           # 旧版 webPlayback 解析、清单重写、分片代理、缓存
│       │   ├── play-assets.ts     # 新版 /v1/play/assets 管线、清单重写、tenc/PSSH 解析
│       │   ├── storefronts.ts     # 国家 → itua 映射（X-Apple-Store-Front 头）
│       │   ├── lyrics.ts          # 词库/Apple/lrclib 四级歌词管线 + 逐字合成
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

## 配置项

全部通过环境变量。复制 `.env.example` 为 `.env` 即可，后端启动时自动读取（零依赖实现，真实环境变量优先级更高）。

| 变量 | 默认值 | 说明 |
|---|---|---|
| `AM_HOST` | `127.0.0.1` | 监听地址 |
| `AM_PORT` | `8787` | 监听端口 |
| `AM_STOREFRONT` | `cn` | 默认商店区域 |
| `AM_SESSION_SECRET` | `dev-only-insecure-secret-change-me` | **必须改**：加密密钥 + 会话签名 |
| `AM_ADMIN_PASSWORD` | `admin` | 管理后台密码 |
| `AM_DATA_DIR` | `./data` | SQLite 存放目录 |
| `AM_API_HOST` | `amp-api.music.apple.com` | 目录 API 主机 |
| `AM_PLAY_HOST` | `play.music.apple.com` | 播放服务主机 |
| `AM_WEB_ORIGIN` | `https://music.apple.com` | 抓开发者令牌用的站点 |
| `AM_CLIENT_VERSION` | `2646.4.0-external` | 上报给 Apple 的客户端版本号 |

---

## 已验证 / 未验证

**已用真实线上数据验证：**

- 搜索、专辑（10 曲）、艺人（20 热门 / 16 专辑）、歌单（75 曲）、排行榜、流派（32 个）
- 封面：`GET /api/cover/album/536114662?size=500` → 真实 JPEG（106,778 B）
- 试听文件：`GET /api/songs/536115195/file` → 真实 M4A（AAC-LC，998,561 B）
- 完整音频解析：`GET /api/songs/536115195/stream` → 6 个 rendition + key server + cert URL
- rendition 清单：`GET /api/songs/536115195/renditions` → 6 条（3 种 `KEYFORMAT`）、30 段/条、时长 297.25 s
- **播放计划**：`GET /api/songs/536115195/playback` → 3 个变体 × 3 种 key format，外加服务端算好的 `initData`（含按 `tenc` key id 拼的 Widevine PSSH）、`keyId`、`timestampOffset = -9.952108843537415`
- **CDM 证书**：`GET /api/songs/536115195/certificate?keySystem=com.widevine.alpha` → 200，705 B（Apple 的 Widevine 设备证书）；`?keySystem=com.apple.fps` → 2,598 B 证书包
- HLS manifest：`GET /api/songs/536115195/manifest.m3u8` → 200，`Content-Type: application/vnd.apple.mpegurl`
- 媒体清单：`GET /api/songs/536115195/media.m3u8?variant=1` → 200，30 段，**三种 `EXT-X-KEY` 原样透传**（FairPlay / PlayReady / Widevine）
- 媒体清单（旧版）：`GET /api/songs/536115195/media.m3u8?rendition=0` → 200，30 段，`skd://` 原样透传
- 分片代理：`GET /api/songs/536115195/segment.mp4?variant=1&offset=0&length=1557` → 200，1,557 B（`ftyp`+`moov` 合法）
- 媒体文件：`GET /api/songs/536115195/media.mp4` → 206，`Content-Range: bytes 0-2047/10242745`（10 MB 完整 fMP4）
- **licence 交换**：`POST /api/songs/536115195/license` → 200，Apple 返回 base64 licence（FairPlay / Widevine 均可）
- **完整版播放（Safari 17 / macOS）**：MSE + EME `com.apple.fps` 全链路跑通——`requestMediaKeySystemAccess` → 证书加载 → `generateRequest('skd', …)` → challenge(9432 B) → licence(200) → `session.update` → 时长 297.25 s、播放位置持续推进、无解码错误
- **完整版播放（Google Chrome 157 / macOS，Widevine）**：MSE + EME `com.widevine.alpha` 全链路跑通——`requestMediaKeySystemAccess('com.widevine.alpha')` → 设备证书 705 B → `generateRequest('cenc', <tenc key id 拼的 PSSH>)` → challenge(3,905 B) → licence(200, 691 B) → `session.update` → `readyState = 4`、`canplaythrough`、`playing`，播放位置 0.94 → 50.94 s 持续推进（缓冲 0→89.9 s 随播放滚动）
- 歌词：`GET /api/lyrics/1010728767` → 词库真逐字（67 行）；`GET /api/lyrics/536115195` → Apple 行级合成逐字（32 行）；`GET /api/lyrics/{id}/ttml` → 200
- 错误路径：无效令牌 → 401、垃圾 Cookie → 400、未登录访问受限接口 → 401、后台错误密码 → 401
- OpenAPI：52 路径，`/docs` 200

**尚未自动化验证（受环境限制）：**

- **管理后台页面截图**。后台所有 API 均已用 curl 验证通过，页面本身未做浏览器截图验收。
- **PlayReady 路径**。`com.microsoft.playready` 的 initData（PlayReady header）已经在播放计划里备好，但本机没有带 PlayReady CDM 的浏览器，未做端到端实测。

---

## 授权与许可

本项目整体以 **AGPL-3.0-only** 发布（`LICENSE`），原因是前端依赖了 AGPL-3.0 的组件：

| 组件 | 许可 | 用途 |
|---|---|---|
| [`@applemusic-like-lyrics/react`](https://github.com/amll-dev/applemusic-like-lyrics) | AGPL-3.0-only | 逐字歌词渲染（`LyricStage`） |
| [`@applemusic-like-lyrics/core`](https://github.com/amll-dev/applemusic-like-lyrics) | AGPL-3.0-only | 歌词/背景渲染引擎 |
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
- **不提供任何绕过 DRM 的能力**。服务端只负责转发与**代持凭据**做 licence 交换（凭据加密落盘、明文不出机器），音频解密 100% 发生在浏览器自带的 FairPlay CDM 里；服务端没有任何解密逻辑，也拿不到 key。
- **不代替用户输入凭据**。密码与 Cookie 始终由用户本人在浏览器输入并直接提交给本机后端。
- **开发者令牌是公开的客户端标识**，不是密钥；账号令牌才是敏感数据，已加密存储。
- 未经授权，请勿将本项目用于大规模抓取或公开再分发受版权保护的音频。

---

## 参考

- `JObersi10/apple-music-tv` — `docs/apple-music-api.md`，最完整的公开逆向记录
- `zachomedia/apple-music-webplayer` — 基于 MusicKit JS 的网页播放器
- `Myp3a/apple-music-api` — Python 实现
- Apple Music Web 客户端 bundle：`https://music.apple.com/assets/index~*.js`
