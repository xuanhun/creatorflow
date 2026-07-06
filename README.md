# creatorflow
One-Stop Smart Content Creation Platform

## 功能 1：自媒体平台自动登录

当前版本提供一个基于 Playwright 的登录态获取工具，用无头或有头浏览器打开各个平台管理后台，并把登录后的浏览器状态保存到本地 `.auth/*.storage-state.json`。后续发布、数据读取、素材上传等自动化流程可以复用这些登录态。

## 功能 2：视频号视频下载

参考 `ltaoo/wx_channels_download` 的分享链接解析流程，新增了视频号分享链接解析和下载能力：先通过腾讯元宝解析视频号分享链接，再请求视频号预览接口获取可播放视频地址，最后下载到本地文件。

### 安装

```bash
npm install
npx playwright install chromium
```

### 配置账号

复制 `.env.example` 为 `.env`，按平台填写账号密码。很多平台会启用二维码、短信、滑块、人机校验等流程，因此建议第一次使用有头模式完成验证并保存登录态。

```bash
cp .env.example .env
```

### 查看支持的平台

```bash
npm run login -- --help
npm run platforms
npm run build --silent && node dist/cli.js wechat-channels --help
```

内置平台 ID：

- `douyin`
- `toutiao`
- `xiaohongshu`
- `kuaishou`
- `bilibili`

### 登录并保存状态

第一次建议使用可见浏览器，方便扫码或完成二次验证：

```bash
npm run login -- --platform douyin --headed
```

有头模式默认会等待你在终端按 Enter 后再保存登录态，适合二维码、短信、滑块、人机验证等流程。

服务器或定时任务可以使用无头模式：

```bash
npm run login -- --platform douyin --headless
```

成功后会生成类似 `.auth/douyin.storage-state.json` 的文件。业务自动化脚本可以通过 Playwright 的 `storageState` 复用登录态：

```ts
const context = await browser.newContext({
  storageState: ".auth/douyin.storage-state.json"
});
```

### 扩展平台

在 `src/platforms.ts` 新增平台配置即可。若平台支持稳定的账号密码表单，可以补充 `selectors.username`、`selectors.password`、`selectors.submit`，并通过环境变量提供：

```bash
CREATORFLOW_<PLATFORM>_USERNAME=
CREATORFLOW_<PLATFORM>_PASSWORD=
```

对扫码、短信、滑块等登录方式，不配置 selectors 时工具会打开登录页；你完成验证并在终端确认后，再保存浏览器登录态。

### 下载视频号视频

视频号分享链接解析需要一个已登录 `yuanbao.tencent.com` 的 Cookie。可以复制浏览器请求中的 `Cookie` 请求头，写入 `.env`：

```bash
CREATORFLOW_YUANBAO_COOKIE="..."
```

然后运行：

```bash
npm run build --silent
npm run wechat-channels -- \
  --url "https://weixin.qq.com/sph/..." \
  --output downloads
```

可选参数：

- `--quality auto|h265|h264|default`：默认 `auto`，优先选择 H265，其次 H264，再回退默认地址。
- `--resolve-only`：只打印解析出的元数据和可播放地址，不下载。
- `--cookie "..."`：临时传入腾讯元宝 Cookie，优先级高于 `CREATORFLOW_YUANBAO_COOKIE`。

也可以直接传入已知的视频直链，此时不需要 Cookie：

```bash
npm run wechat-channels -- --url "https://finder.video.qq.com/..." --output downloads/video.mp4
```
