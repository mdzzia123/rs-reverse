#!/usr/bin/env node
/**
 * 完整演示：
 *  1. 启动 chrome 跑 ticket.sxhm.com 入口，自动通过瑞数验证。
 *  2. 通过 token 进入 notice 页面，捕获前端调用的所有 /api 请求。
 *  3. 演示用浏览器内 fetch 调用同一批 api（cookie / UA 自动复用）。
 *
 * 用法：
 *   node demo.js <JWT-TOKEN>
 *
 * Token 示例（来自微信授权后回调url）：
 *   eyJhbGciOiJSUzI1NiJ9.eyJzdWIi...
 */

const { spawn } = require('child_process');
const puppeteer = require('puppeteer-core');
const net = require('net');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/132.0.0.0 Safari/537.36 NetType/WIFI MicroMessenger/7.0.20.1781(0x6700143B) ' +
  'WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf254186b) XWEB/19481 Flue';

const TOKEN = process.argv[2];
const ORG_ID = process.argv[3] || '1877338246092816384';

if (!TOKEN) {
  console.error('用法: node demo.js <token> [orgId]');
  process.exit(1);
}

function getFreePort() {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}
function waitForCdp(port) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      http.get(`http://127.0.0.1:${port}/json/version`, r => {
        let s = ''; r.on('data', c => s += c);
        r.on('end', () => { try { JSON.parse(s); resolve(); } catch (_) { retry(); } });
      }).on('error', retry);
      function retry() {
        if (Date.now() - start > 15000) return reject(new Error('CDP timeout'));
        setTimeout(tick, 200);
      }
    };
    tick();
  });
}

(async () => {
  const port = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sxhm-demo-'));
  const child = spawn(process.env.CHROME_PATH || '/usr/local/bin/google-chrome', [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage',
    '--no-first-run', '--no-default-browser-check', '--lang=zh-CN', '--window-size=1366,768',
    '--headless=new',
  ], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: '/dev/null' },
  });
  child.stderr.on('data', () => {});
  await waitForCdp(port);

  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}` });
  const page = (await browser.pages())[0] || await browser.newPage();
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.setUserAgentOverride', {
    userAgent: UA, acceptLanguage: 'zh-CN,zh;q=0.9', platform: 'Win32',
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
      fullVersion: '132.0.0.0', platform: 'Windows', platformVersion: '10.0.0',
      architecture: 'x86', bitness: '64', model: '', mobile: false, wow64: false,
    },
  });

  // 提前监听 api 响应
  const apiCalls = [];
  page.on('response', async resp => {
    const u = resp.url();
    if (u.includes('ticket.sxhm.com') && u.includes('/api/')) {
      let body = '';
      try { body = await resp.text(); } catch (_) {}
      apiCalls.push({
        url: u.replace('https://ticket.sxhm.com', ''),
        status: resp.status(),
        method: resp.request().method(),
        bodyPreview: body.substring(0, 300),
      });
    }
  });

  console.log('====================================================');
  console.log(' Step 1: 进入 ticket.sxhm.com 入口，等待瑞数颁发cookie');
  console.log('====================================================');
  const noticeUrl = `https://ticket.sxhm.com/quickticket/index.html#pages/index/notice?orgId=${ORG_ID}&token=${encodeURIComponent(TOKEN)}`;
  await page.goto(noticeUrl, { waitUntil: 'networkidle2', timeout: 45000 }).catch(e => console.log(' goto warn:', e.message));

  // 等 ZP 长度稳定（>=460 且 1s 内不变）
  let stableSince = 0, lastZp = '';
  for (let i = 0; i < 100; i++) {
    const cookies = await page.cookies('https://ticket.sxhm.com/');
    const zp = cookies.find(c => /^yrLQQ.+ZP$/.test(c.name));
    if (zp && zp.value.length >= 460) {
      if (zp.value === lastZp) {
        if (Date.now() - stableSince > 800) break;
      } else {
        stableSince = Date.now();
        lastZp = zp.value;
      }
    }
    await new Promise(r => setTimeout(r, 100));
  }
  const cookies = await page.cookies('https://ticket.sxhm.com/');
  const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
  cookies.forEach(c => console.log(` ✓ ${c.name} (len=${c.value.length})`));
  console.log(` 当前页面 URL: ${page.url()}`);

  // 让前端有时间发起 spa 接口请求
  await new Promise(r => setTimeout(r, 5000));

  console.log('\n====================================================');
  console.log(' Step 2: 前端在加载过程中实际调用的 /api 接口');
  console.log('====================================================');
  if (apiCalls.length === 0) {
    console.log(' (无)');
  } else {
    apiCalls.forEach((c, i) => {
      console.log(` [${i + 1}] ${c.method} ${c.url} -> ${c.status}`);
      if (c.bodyPreview) console.log(`     ${c.bodyPreview.replace(/\s+/g, ' ').substring(0, 200)}`);
    });
  }

  console.log('\n====================================================');
  console.log(' Step 3: 浏览器上下文中复用 cookie 调任意 /api');
  console.log('====================================================');
  // 拿其中一个 200 接口再 fetch 一遍，验证可以稳定复用
  const candidates = apiCalls.filter(c => c.status >= 200 && c.status < 300).slice(0, 3);
  if (candidates.length === 0) {
    console.log(' (前端没有调到 200 的接口，可能 token 已过期)');
  } else {
    for (const c of candidates) {
      const r = await page.evaluate(async (u, t) => {
        const res = await fetch(u, {
          headers: { token: t, Authorization: `Bearer ${t}` },
          credentials: 'include',
        });
        return { status: res.status, body: (await res.text()).substring(0, 300) };
      }, c.url, TOKEN);
      console.log(` ✓ refetch ${c.url} -> ${r.status}, body: ${r.body.replace(/\s+/g, ' ').substring(0, 200)}`);
    }
  }

  console.log('\n====================================================');
  console.log(' Step 4: 把 cookie 字符串导出（可贴到 Postman / curl）');
  console.log('====================================================');
  console.log(' UA:', UA);
  console.log(' Cookie:', cookieHeader);
  console.log('\n注意：cookie 在浏览器外只能用于若干次同源请求后会被瑞数反向污染。');
  console.log('     生产环境推荐持续使用 withSxhmContext + ctx.fetch 复用浏览器会话。');

  await browser.disconnect();
  child.kill('SIGTERM');
  await new Promise(r => setTimeout(r, 500));
  try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
})().catch(e => { console.error('FAIL:', e.stack || e.message); process.exit(1); });
