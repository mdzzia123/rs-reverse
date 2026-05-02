# 任务收集

## ticket.sxhm.com（待完成）

`sxhm-investigation.js` 中包含对 https://ticket.sxhm.com/quickticket/index.html
的研究记录。该站点cookie键名以 `P` 结尾（yrLQQyDMDE1ZP），并且用户提供的实际cookie
长度约 471 字符（约 350 字节加密数据），明显超过当前 lens=166 适配器最大长度。

后续需要在浏览器/sdenv中抓取真实 basearr 字节序列后再补全 `getBasearr` 实现。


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
