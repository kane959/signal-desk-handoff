# Signal Desk Public Handoff

这是 Signal Desk 的公开交接版，供接手开发者阅读、复用和本地验收。

公开版只运行本地模拟模式。它不连接第三方服务，不购买真实号码，不接收短信，也不处理验证码。页面返回的是保留号段中的虚构号码，演示成本为零。

## 快速开始

需要 Node.js 24 或更高版本。

    node server.js

然后打开 http://127.0.0.1:8787/。本地管理页是 http://127.0.0.1:8787/admin。

管理页没有登录保护，只能绑定回环地址使用。不要把这个演示服务暴露到公网。

## 代码结构

| 路径 | 作用 |
| --- | --- |
| lib/desk.js | 卡密、订单状态、SQLite 事务、并发和过期处理 |
| lib/provider.js | 本地虚构号码和示例套餐目录 |
| server.js | 仅绑定回环地址的本地 HTTP 应用 |
| public/ | 客户兑换页和管理页 |
| test/ | Node.js 后端测试 |
| start-preview.cmd | Windows 本地启动入口 |

## 复用接口

核心库通过 createDesk 的 allocate(plan) 回调接收分配结果。结果契约是：

    { phone: '+12025550147', expires: 1730000000000, cost: 0, ref: null }

公开版只提供本地实现。若接手者有合法的自有库存系统，应单独设计接口、权限、日志、限额和失败恢复测试。不要把这个项目用于第三方账户的验证码代收、转发或规避账户验证。

## 测试

    node --test

测试使用内存数据库和虚构数据。运行服务后，浏览器可以生成固定套餐卡或自选套餐卡，再在客户页兑换。

## 交接资料

请先阅读 HANDOFF.md，再阅读 docs/ARCHITECTURE.md 和 docs/TESTING.md。

