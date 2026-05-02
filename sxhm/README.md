# ticket.sxhm.com 瑞数 cookie 自动化工程（动态适配）

针对 `https://ticket.sxhm.com/quickticket/index.html`（陕西历史博物馆售票），
该站点用了瑞数 vmp 额外 debugger 版本，html 与外链 JS 都是动态变化的（每次
访问 nsd / cd / JS 文件名 / 文件内容都不同）。本工程不去硬还原 basearr 静态
结构，而是直接驱动一个真实的 Chrome 把瑞数 JS 跑一遍，通过验证后把
`yrLQQyDMDE1ZO` + `yrLQQyDMDE1ZP` 两个 cookie 抓出来给你用。

因为 **完全不依赖任何静态结构**，所以瑞数下次升级 / cd 字段换格式 / JS 改算法
都不会影响这套方案。

## 关键发现（解决 412 / 400 的关键）

走通后回看，正向能工作的最小条件是 **三件事必须同时满足**：

1. **必须用真实的 Chrome / Chromium，且不能用 `puppeteer.launch` 拉起。**
   `puppeteer.launch` 会在浏览器初始化阶段注入若干 CDP 可见的痕迹，瑞数
   会感知到，第二次请求直接返回 400。
   正确做法是 `child_process.spawn` 启动 chrome（`--remote-debugging-port`
   暴露 CDP），然后 `puppeteer.connect({ browserURL })` 远程连接进去。
   `--headless`、`--headless=new`、`--headless=old`、非 headless（xvfb）四种
   模式都已经验证可用。

2. **不要 `evaluateOnNewDocument` 去 redefine `navigator.webdriver`、
   `navigator.platform` 等任何字段。**
   瑞数会扫 `Object.getOwnPropertyDescriptor(Navigator.prototype, '...').get.toString()`，
   一旦发现有人改写过就把请求打回 400。我们只需要通过 CDP 的
   `Network.setUserAgentOverride` 改 UA + sec-ch-ua + accept-language，剩下
   保持 chrome 默认即可。

3. **必须用微信 PC 客户端的 UA。**
   服务端会校验 UA 一定包含 `MicroMessenger / WindowsWechat / XWEB / Flue`，
   普通 Chrome UA 一开始就会被拒。

## 文件组成

```
sxhm/
├── package.json
├── index.js     - 核心SDK，导出 getRsCookies / withSxhmContext，可作模块或CLI使用
├── demo.js      - 端到端示例，包含进入 notice 页 + 调 api + 复用 cookie 的全流程演示
└── README.md    - 当前文档
```

## 安装

需要本机已经安装 Chrome / Chromium（通过 `CHROME_PATH` 指定路径，或放在常见目录）：

```bash
cd sxhm
npm install
```

依赖只有 `puppeteer-core` 一个，本工程不会主动下载 chromium。

## 使用方式

### 方式一：CLI 直接拿 cookie

```bash
node index.js
```

会打印形如：

```json
{
  "ua": "Mozilla/5.0 (Windows NT 10.0; ...) MicroMessenger/7.0.20.1781 ...",
  "cookies": [
    { "name": "yrLQQyDMDE1ZO", "value": "60..." },
    { "name": "yrLQQyDMDE1ZP", "value": "0Xr..." }
  ],
  "cookieHeader": "yrLQQyDMDE1ZP=...; yrLQQyDMDE1ZO=...",
  "headers": { "User-Agent": "...", "Cookie": "..." }
}
```

注意：拿到外部 curl / axios 里用的 cookie，瑞数会针对单一会话做上下文校验，
连续几次后就会失效；推荐用方式二、三在浏览器内部继续做后续业务请求。

### 方式二：CLI 直接调 API（推荐，cookie 不会"漏出"）

```bash
node index.js --api '/api/sale/v1/notice/list?orgId=1877338246092816384' \
              --token 'eyJhbGciOiJSUzI1NiJ9...'
```

会在浏览器里发 fetch，自动带上 cookie / UA / 必要的同源头，并打印 status + body。

### 方式三：作为 Node 模块嵌入到自己的代码

```js
const { withSxhmContext } = require('./sxhm');

await withSxhmContext({
  url: 'https://ticket.sxhm.com/quickticket/index.html#pages/index/notice?orgId=1877338246092816384',
  token: 'eyJhbGciOiJSUzI1NiJ9...',  // 微信授权回调拿到的JWT
  headless: true,                   // 默认 true，可改成 false（需要 xvfb-run）
}, async ctx => {
  // ctx.cookies / ctx.cookieHeader / ctx.headers 可直接复用
  console.log('cookie:', ctx.cookieHeader);

  // ctx.fetch 在浏览器上下文里发请求，cookie/UA 自动带，token 也会自动加到header
  const res = await ctx.fetch('/api/sale/v1/notice/list?orgId=1877338246092816384');
  console.log(res.status, res.body);

  // ctx.page 是 puppeteer page 对象，可继续做点击/输入等交互
  await ctx.page.click(...);
});
```

### 方式四：完整 demo 跑一遍

```bash
node demo.js <token> [orgId]
```

会演示「进入 notice 页 → 抓 spa 自身发起的 api 调用 → 在浏览器内 refetch 同一批
api → 把可复用的 cookie 字符串导出到 stdout」整个链路。

## API 参考

### `getRsCookies(opts)` => `{ ua, cookies, cookieHeader, headers }`

启动一次 chrome 拿到瑞数 cookie 后立刻关闭，适合纯粹要 cookie 的场景。

### `withSxhmContext(opts, async (ctx) => {...})`

启动 chrome、等瑞数验证完成后把上下文 `ctx` 交给回调，回调结束自动清理。
`ctx` 字段：

| 字段 | 说明 |
|---|---|
| `ctx.cookies` | puppeteer 风格的 cookie 数组 |
| `ctx.cookieHeader` | 拼好的 `name1=v1; name2=v2` 字符串 |
| `ctx.headers` | 包含 UA + Cookie + Referer + Accept-Language 的 header 对象 |
| `ctx.page` | puppeteer Page，可继续 page.evaluate / page.click |
| `ctx.browser` | puppeteer Browser |
| `ctx.fetch(path, init?)` | 在浏览器上下文里发请求，自动带 cookie + UA + token |

### `opts` 公共字段

| 字段 | 默认值 | 说明 |
|---|---|---|
| `url` | `https://ticket.sxhm.com/quickticket/index.html` | 入口url |
| `ua` | 微信PC客户端 UA | 自定义 UA |
| `token` | `null` | 写入localStorage + 拼到hash的JWT |
| `headless` | `true` | 是否 `--headless=new` |
| `useXvfb` | `false` | 设 `headless=false` 时，是否走 `xvfb-run` |
| `timeoutMs` | `30000` | 等 chrome / 等 cookie 颁发的超时 |

## FAQ

**Q：为什么我直接 `node index.js` 拿到 cookie 后用 curl 请求 412/400？**
A：瑞数会校验同一会话上下文（IP + UA + cookie + 一些指纹），把 cookie 拿到
chrome 外部用，几次以后就会被打回。生产环境推荐 `withSxhmContext` 把整个业务
请求都放在浏览器上下文里做。

**Q：服务器要求微信PC客户端 UA，我能换成手机 UA 吗？**
A：实测换其它 UA（包括 mobile WeChat UA）会被服务端拒，因为这套站点是给
WindowsWechat 用的二维码扫码后跳转的入口。

**Q：每次都要启动 chrome，性能怎么办？**
A：可以保留长生命周期的 chrome 实例 + 多个 page。本工程封装了"一次性流程"，
长寿命场景可基于 `withSxhmContext` 内部的 `launchChrome` 自行扩展。

**Q：会被反爬识别为爬虫吗？**
A：当前实现已经规避了瑞数已知的 `puppeteer.launch` 痕迹和 navigator 重写痕迹。
**没有**对 IP 做脱敏，请求量大时建议自带代理池。
