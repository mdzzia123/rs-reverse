#!/usr/bin/env node
/**
 * ticket.sxhm.com 瑞数 cookie 自动获取（动态适配版）
 *
 * 工作原理：
 *   1. 启动一个独立的 chrome 进程（开启 --remote-debugging-port），
 *      然后用 puppeteer.connect 远程连过去。
 *      —— 与 puppeteer.launch 直接拉起 chrome 不同，先启动再 connect 这种
 *      方式不会触发瑞数的早期 automation 检测，第二次请求才能拿到 200。
 *   2. 第一次 GET html 返回 412 + Set-Cookie: yrLQQyDMDE1ZO，外链JS。
 *   3. JS 跑完后 location.href = "?<rand>=ts#..." 触发第二次同URL请求，
 *      此时浏览器自动带上 ZO + 新生成的 ZP cookie，服务端校验通过返回 200。
 *   4. 监听 page.cookies 直到 ZO + ZP 都出现且 ZP 长度稳定（~471 字符），
 *      把这一刻的 document.cookie 直接拿来用。
 *
 * 因为 cookie 是浏览器在该 session 内即时生成的，所以对 html/JS 每次都换、
 * 内层vmp版本升级等动态行为完全鲁棒，不依赖任何 basearr 静态适配。
 *
 * 用法：
 *   1. 直接拿 cookie：
 *        node index.js
 *      程序会输出 JSON，包含 ua / cookieHeader / headers / cookies 字段。
 *
 *   2. 复用浏览器内的 fetch 调业务接口（推荐，避免 cookie 一次性失效）：
 *        const { withSxhmContext } = require('./index');
 *        await withSxhmContext({ token }, async (ctx) => {
 *          const r = await ctx.fetch('/api/sale/v1/notice/list?orgId=...');
 *          console.log(r.status, r.body);
 *        });
 *
 *   3. 命令行简易调用 API：
 *        node index.js --api '/api/sale/v1/notice/list?orgId=1877338246092816384' \
 *                      --token '<JWT>'
 *
 * 重要前置：本机需要安装 Chrome / Chromium，可通过 CHROME_PATH 指定路径。
 */

const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/132.0.0.0 Safari/537.36 NetType/WIFI MicroMessenger/7.0.20.1781(0x6700143B) ' +
  'WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf254186b) XWEB/19481 Flue';

const ENTRY_URL = 'https://ticket.sxhm.com/quickticket/index.html';

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/local/bin/google-chrome',
    '/usr/local/bin/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    try { if (fs.existsSync(p)) return p; } catch (_) {}
  }
  throw new Error('未找到本地Chrome/Chromium，请设置 CHROME_PATH 环境变量');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function waitForCdp(port, timeoutMs = 15000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get({ host: '127.0.0.1', port, path: '/json/version', timeout: 1000 }, res => {
        let data = '';
        res.on('data', c => data += c);
        res.on('end', () => {
          try {
            const info = JSON.parse(data);
            if (info && info.webSocketDebuggerUrl) {
              return resolve(info.webSocketDebuggerUrl);
            }
          } catch (_) {}
          retry();
        });
      });
      req.on('error', retry);
      req.on('timeout', () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) return reject(new Error('chrome CDP 启动超时'));
      setTimeout(tick, 200);
    };
    tick();
  });
}

/**
 * 启动 chrome 进程（不通过 puppeteer.launch，避免被瑞数 JS 早期检测）。
 * 通过 CDP 远程调试端口暴露给 puppeteer.connect。
 */
async function launchChrome({ headless = true, userDataDir, useXvfb = false, extraArgs = [] }) {
  const chromePath = findChrome();
  const port = await getFreePort();
  const dataDir = userDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'sxhm-chrome-'));
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${dataDir}`,
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--lang=zh-CN',
    '--window-size=1366,768',
    '--disable-features=IsolateOrigins,site-per-process',
    ...extraArgs,
  ];
  if (headless) args.push('--headless=new');

  let cmd, cmdArgs;
  if (!headless && useXvfb) {
    cmd = 'xvfb-run';
    cmdArgs = ['-a', chromePath, ...args];
  } else {
    cmd = chromePath;
    cmdArgs = args;
  }

  const child = spawn(cmd, cmdArgs, {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: '/dev/null' },
    detached: false,
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {}); // suppress dbus/gpu errors
  child.on('exit', () => {});

  await waitForCdp(port);
  return {
    port,
    chromePath,
    child,
    userDataDir: dataDir,
    close: async () => {
      try { child.kill('SIGTERM'); } catch (_) {}
      // give it a moment, then clean up profile
      await new Promise(r => setTimeout(r, 300));
      try { child.kill('SIGKILL'); } catch (_) {}
      if (!userDataDir) {
        try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch (_) {}
      }
    },
  };
}

async function configurePage(page, ua) {
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.setUserAgentOverride', {
    userAgent: ua,
    acceptLanguage: 'zh-CN,zh;q=0.9',
    platform: 'Win32',
    userAgentMetadata: {
      brands: [
        { brand: 'Not(A:Brand', version: '99' },
        { brand: 'Google Chrome', version: '132' },
        { brand: 'Chromium', version: '132' },
      ],
      fullVersionList: [
        { brand: 'Not(A:Brand', version: '99.0.0.0' },
        { brand: 'Google Chrome', version: '132.0.0.0' },
        { brand: 'Chromium', version: '132.0.0.0' },
      ],
      fullVersion: '132.0.0.0',
      platform: 'Windows',
      platformVersion: '10.0.0',
      architecture: 'x86',
      bitness: '64',
      model: '',
      mobile: false,
      wow64: false,
    },
  });
  // 注意：不要在这里 evaluateOnNewDocument 重写 navigator 任何字段。
  //
  // 瑞数 JS 会检测 Object.getOwnPropertyDescriptor(Navigator.prototype, '...')
  // 的 toString，一旦发现属性被 redefine 过会直接拒绝（返回 400）。
  // 只通过 CDP 的 setUserAgentOverride 修改 UA / sec-ch-ua 已经足够。
}

/**
 * 等到瑞数 cookie 完成最终签发。
 *
 * 该站点的 yrLQQyDMDE1ZP 会被前端先后写入两次：
 *   - 第一次（约 t≈2s）：长度约 320 的中间值
 *   - 第二次（约 t≈2.7s）：长度约 470 的最终值
 * 真正向服务端验证通过的就是这个 470+ 长度的版本。我们等长度稳定再返回。
 */
async function waitForFinalRsCookie(page, { timeoutMs = 30000, minLen = 460, stableMs = 800 } = {}) {
  const start = Date.now();
  let lastZpVal = null;
  let lastChange = Date.now();
  while (Date.now() - start < timeoutMs) {
    const cookies = await page.cookies('https://ticket.sxhm.com/');
    const zo = cookies.find(c => /^yrLQQ.+ZO$/.test(c.name));
    const zp = cookies.find(c => /^yrLQQ.+ZP$/.test(c.name));
    if (zo && zp && zp.value.length >= minLen) {
      if (zp.value !== lastZpVal) {
        lastZpVal = zp.value;
        lastChange = Date.now();
      } else if (Date.now() - lastChange >= stableMs) {
        return { zo, zp, cookies };
      }
    } else if (zp && zp.value !== lastZpVal) {
      lastZpVal = zp.value;
      lastChange = Date.now();
    }
    await new Promise(r => setTimeout(r, 100));
  }
  const cookies = await page.cookies('https://ticket.sxhm.com/');
  throw new Error(
    `等待瑞数最终cookie超时(${timeoutMs}ms)，当前cookies：` +
    JSON.stringify(cookies.map(c => `${c.name}(${c.value.length})`))
  );
}

/**
 * 打开一个完整的浏览器上下文，已加载 ticket.sxhm.com 入口、瑞数 cookie 已就绪。
 * 调用方在 callback 中可继续做 page.evaluate / 后续fetch等操作。
 *
 * @param {object} opts
 * @param {string} [opts.ua]
 * @param {string} [opts.token]    JWT，写入 localStorage 并拼到 hash
 * @param {string} [opts.url]      入口url，默认 ENTRY_URL
 * @param {boolean} [opts.headless=true]
 * @param {boolean} [opts.useXvfb=false]
 * @param {number} [opts.timeoutMs=30000]
 */
async function withSxhmContext(opts, callback) {
  const ua = opts.ua || DEFAULT_UA;
  const url = opts.url || ENTRY_URL;
  const chrome = await launchChrome({
    headless: opts.headless !== false,
    useXvfb: !!opts.useXvfb,
  });
  let browser;
  try {
    browser = await puppeteer.connect({
      browserURL: `http://127.0.0.1:${chrome.port}`,
      defaultViewport: { width: 1366, height: 768 },
    });
    const pages = await browser.pages();
    const page = pages[0] || await browser.newPage();
    await configurePage(page, ua);

    // 不在 goto 之前 evaluateOnNewDocument 写 token——同样会触发瑞数检测。
    // token 会在瑞数验证通过、页面真正加载之后再注入到 localStorage / hash。

    await page.goto(url, { waitUntil: 'load', timeout: opts.timeoutMs || 30000 }).catch(() => {});
    const { zo, zp, cookies } = await waitForFinalRsCookie(page, { timeoutMs: opts.timeoutMs || 30000 });
    const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');

    if (opts.token) {
      // 瑞数已经放行，现在再写 storage / 改 hash 就不会触发拒绝
      await page.evaluate(t => {
        try { localStorage.setItem('token', t); } catch (_) {}
        try { sessionStorage.setItem('token', t); } catch (_) {}
      }, opts.token).catch(() => {});
      const noticeUrl = url.includes('#')
        ? url.replace(/(#.*)$/, m => /token=/.test(m) ? m : `${m}&token=${encodeURIComponent(opts.token)}`)
        : `${url}#token=${encodeURIComponent(opts.token)}`;
      await page.evaluate(u => { try { history.replaceState(null, '', u); } catch (_) {} }, noticeUrl).catch(() => {});
    }

    const ctx = {
      page,
      browser,
      ua,
      cookies,
      cookieHeader,
      headers: {
        'User-Agent': ua,
        Cookie: cookieHeader,
        Referer: ENTRY_URL,
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      // 在浏览器上下文里发请求，cookie/UA 自动带
      fetch: async (urlPath, init = {}) => {
        return await page.evaluate(async (u, init, token) => {
          const headers = Object.assign({}, init.headers || {});
          if (token && !headers.token && !headers.Authorization) {
            headers.token = token;
            headers.Authorization = `Bearer ${token}`;
          }
          const res = await fetch(u, { method: init.method || 'GET', headers, body: init.body, credentials: 'include' });
          return { status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() };
        }, urlPath, init, opts.token || null);
      },
    };

    return await callback(ctx);
  } finally {
    try { if (browser) await browser.disconnect(); } catch (_) {}
    await chrome.close();
  }
}

/**
 * 简化用法：拿一份 yrLQQyDMDE1ZO + yrLQQyDMDE1ZP 并断开浏览器。
 * 注意：拿出去给外部 curl/axios 使用时，cookie 容易失效（瑞数对单一会话有上下文校验）。
 * 推荐用 withSxhmContext + ctx.fetch 在浏览器内调接口。
 */
async function getRsCookies(opts = {}) {
  return await withSxhmContext(opts, async ctx => ({
    ua: ctx.ua,
    cookies: ctx.cookies,
    cookieHeader: ctx.cookieHeader,
    headers: ctx.headers,
  }));
}

module.exports = { getRsCookies, withSxhmContext, DEFAULT_UA, ENTRY_URL };

// CLI
if (require.main === module) {
  const argv = parseArgv(process.argv.slice(2));
  const opts = {
    ua: argv.ua,
    token: argv.token,
    url: argv.url,
    headless: !argv.headed,
    useXvfb: !!argv.xvfb,
    timeoutMs: argv.timeout ? parseInt(argv.timeout, 10) : 30000,
  };

  (async () => {
    if (argv.api) {
      // 在浏览器上下文里发 api 请求并打印响应
      await withSxhmContext(opts, async ctx => {
        const r = await ctx.fetch(argv.api);
        console.log(JSON.stringify({
          ua: ctx.ua,
          cookieHeader: ctx.cookieHeader,
          api: argv.api,
          status: r.status,
          headers: r.headers,
          body: r.body,
        }, null, 2));
      });
    } else {
      const r = await getRsCookies(opts);
      console.log(JSON.stringify({
        ua: r.ua,
        cookies: r.cookies.map(c => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.expires })),
        cookieHeader: r.cookieHeader,
        headers: r.headers,
      }, null, 2));
    }
  })().catch(err => {
    console.error('FAIL:', err.stack || err.message);
    process.exit(1);
  });
}

function parseArgv(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) { out[key] = next; i++; }
      else out[key] = true;
    }
  }
  return out;
}
