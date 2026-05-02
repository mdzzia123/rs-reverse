// 陕西历史博物馆售票（ticket.sxhm.com）适配研究记录
//
// 该站点的 basearr 长度估算 250~280 字节，远大于现有所有 lens 适配器，
// 完整还原静态结构需要更大工作量；为了让用户能马上用，在仓库根目录的
// `sxhm/` 目录里提供了一套 **基于真实 Chrome + puppeteer-core 的运行时方案**。
// 该方案不依赖任何 basearr 静态结构，因此 html / 外链JS / cd / nsd 每次都换
// 也能稳定拿到 cookie。具体使用方式见 `sxhm/README.md`。
//
// 本文件保留为研究记录 + 占位适配器：当用户在 rs-reverse 这边用
//   -u https://ticket.sxhm.com/...
// 调用时，会被此文件拦截并提示去用 `sxhm/` 工程，避免误用默认适配器输出
// 无效 cookie。
//
// ## 站点基本信息
//
// 1. 入口链接：https://ticket.sxhm.com/quickticket/index.html
// 2. 微信授权链接：
//    https://ticket.sxhm.com/api/account/wechat-public/authorize?returnUrl=...
// 3. 必须使用以下UA才能正常加载（来自微信WindowsWechat客户端）：
//    Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)
//    Chrome/132.0.0.0 Safari/537.36 NetType/WIFI MicroMessenger/7.0.20.1781(0x6700143B)
//    WindowsWechat(0x63090a13) UnifiedPCWindowsWechat(0xf254186b) XWEB/19481 Flue
//
// ## 瑞数指纹
//
// 1. 第一次请求返回 HTTP 412，html中含 $_ts.nsd / $_ts.cd，外链JS：
//    /a81aJz2uxLiW/CapfpTaUzL7q.4892924.js（首字母与id等都会变化，下同）。
// 2. 服务端 Set-Cookie: yrLQQyDMDE1ZO=...（持久化cookie，可由cookie框架管理）。
// 3. 客户端基于第一次返回的html+js计算 yrLQQyDMDE1ZP cookie，再次请求index.html
//    返回 HTTP 200 的真实页面。
// 4. 第二次返回的html+js是后续接口请求时新一轮 yrLQQyDMDE1ZP 计算的基础，
//    与 makecode-high 流程一致。
// 5. 内层虚拟机代码长度约 290KB，存在 push("gger;") 干扰debugger，
//    属于额外debugger版本（hasDebug=true）。
//
// ## 当前已分析到的关键值
//
// 通过 makecode 后初始化parser可得到 gv.keys，关键值（每次请求会变）：
//   gv.keys[2]  长度16字节（用于xor）
//   gv.keys[7]  cookie前缀大字典，第6项是 'yrLQQyDMDE1Z'，对应cookie名前缀，
//               与该站点cookie键 yrLQQyDMDE1ZO/ZP 完全吻合。
//   gv.keys[16] 加密初始向量(16字节)
//   gv.keys[17] mode1加密key(16字节)
//   gv.keys[19] = '59021290'（基础数组中的某个固定数）
//   gv.keys[21] = '1777703253'（r2mkaTime）
//   gv.keys[22] 加密文本，用于encryptMode2
//   gv.keys[24] = '4'（标志位，与len123等模板一致）
//
// ## 与现有适配器的差异
//
// 用户提供的真实有效cookie示例：
//   yrLQQyDMDE1ZP=004u7LFtmX_ykFJf9SuMLsJVJBwqHBm2VQ7s1Qf_Lgq0sjUsz0NTR56lf8j
//                  644utLKGJ1dsy8aIZ2tle016KRYus070QEIujIJGZoDgWaL7z4i9wV69WBV
//                  31sY5vSOjDEMM7O7JqZqn0Gws_qCBhG7tR5GlZpoHABYgch_q5mVtCqCf1H
//                  xZn.El5T2Z5sTqNcu2UUn4MPOfXepxt3qw02ruS25u.dWkGucU9ax6MuFmJ
//                  jzoF9UARchKuBVKtznyHEACEjK7PjX3MCAIL.c2xyAPIY5lQ8kc.OSngKHV
//                  avKrYQbfRowZ.rMznifuc5_zSJl6UXLrAssHV04HTwGEwHNaPH4JLL_JJoh
//                  yADCZyaT86qV5emt11tlXAfsvGTxCDcG3knJkPprFBLLu0kpkXvCOEnTVJn
//                  F3bI1rj80PcSLEqevBX4TsFa8E7V10EZdxg3aHHRFSJRmMzyDx4Nr_3qja
//
// 该值长度 471 字符，去掉首字母'0'后约350字节解密数据。扣除mode1的16字节IV、
// 4字节uuid前缀、外层key[2] xor的8字节时间戳和16字节key、可能的1字节
// hasDebug标志，估算 basearr 长度约为 250~280 字节。
//
// 现有 len103 / len123 / len127 / len133 / len157 / len163 / len166 等适配器
// 的最大 basearr 长度仅 166，差距明显，因此 sxhm 需要更大的basearr结构。
//
// ## lastWord
//
// 用户给出的cookie键以 'P' 结尾（yrLQQyDMDE1ZP），因此 lastWord='P'。
// 测试现有所有 lastWord='P' 模板（len103下两个变体）会得到 HTTP 400（明确拒绝）；
// lastWord='T' 模板返回 HTTP 412（继续挑战），都不是预期的 HTTP 200。
// 这进一步证实需要全新的 basearr 结构。
//
// ## 后续工作建议
//
// 1. 用 `makecode-high` 拿到第二次请求的动态代码，逐段拆解 basearr 生成函数
//    （搜索 r2mKa0 字符串及其消费者，结合 functionsNameSort 排序结果）。
// 2. 比对相同nsd多次运行下生成的basearr差异，定位时间戳/随机数填充位置。
// 3. 与浏览器实际 basearr 抓取结果对照，得到 lens / flag / 是否包含 hostname /
//    pathname / hasDebug 等参数。
// 4. 推荐参考 sdenv 框架直接补浏览器环境运行原JS生成cookie，再用本框架还原。
//
// 在以上工作完成前，禁止使用默认适配器对该站点生成cookie，避免无效cookie
// 干扰使用者。
function getBasearr() {
  throw new Error([
    '当前 ticket.sxhm.com 站点暂未在 rs-reverse 这边完成 basearr 静态适配。',
    '推荐使用仓库根目录的 sxhm/ 工程（基于 puppeteer-core 真实运行瑞数 JS）',
    '直接拿 cookie：cd sxhm && npm install && node index.js。详见 sxhm/README.md。',
  ].join('\n'));
}

Object.assign(getBasearr, {
  adapt: ['TVBaUlxNF0pBUVQXWlZU'],
  'TVBaUlxNF0pBUVQXWlZU': {
    lastWord: 'P',
    hasDebug: true,
    devUrl: 'UU1NSUoDFhZNUFpSXE0XSkFRVBdaVlQWSExQWlJNUFpSXE0WUFddXEEXUU1UVQ==',
  },
});

module.exports = getBasearr;
