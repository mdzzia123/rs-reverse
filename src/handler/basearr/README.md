# 任务收集

## ticket.sxhm.com（运行时方案）

`sxhm-investigation.js` 中包含对 https://ticket.sxhm.com/quickticket/index.html
的研究记录。该站点 cookie 键名以 `P` 结尾（yrLQQyDMDE1ZP），实际有效 cookie 长 471
字符（约 350 字节加密数据），basearr 估算 250~280 字节，远大于现有 lens=166 适配器。

考虑到静态结构还原需要的工作量较大且容易随瑞数升级失效，仓库根目录新增了
`sxhm/` 工程，使用真实 Chrome + puppeteer-core 跑一遍瑞数 JS 直接拿 cookie，
对 html/JS 动态变化天然鲁棒。详见 [`sxhm/README.md`](../../../sxhm/README.md)。

如果后续要在 rs-reverse 这边补静态适配，仍需在浏览器/sdenv 中抓取真实 basearr 字节
序列后再补全 `getBasearr` 实现。


# U12116655340

代码还原： numToNumarr4(r2mkaTime + runTime - startTime)

## U23183655340

第11代码生成runTime
第13代码生成startTime

# U13184655340

numToNumarr8(Math.floor((config.random || Math.random()) * 1048575) * 4294967296 + ((currentTime & 4294967295) >>> 0))

## U0696016610065535

第37代码生成currentTime

# U28124720

## U1380655328330

第3代码生成
