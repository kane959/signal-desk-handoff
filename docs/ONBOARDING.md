# 维护者 Onboarding

这份文档面向第一次接手公开交接包的维护者。它只描述仓库中已经存在并经过测试的路径。

## 10 秒入口

- 启动命令是 `node server.js`。
- 客户页是 `http://127.0.0.1:8787/`。
- 管理页是 `http://127.0.0.1:8787/admin`。
- 回归命令是 `npm test`。
- 服务入口是 `server.js` 的 `createApp()`。
- 核心状态机是 `lib/desk.js` 的 `createDesk()`。

## 静态结构

```text
server.js
├─ public/              静态客户页和管理页
├─ lib/desk.js          卡密、订单、SQLite 事务和状态转换
├─ lib/provider.js      虚构号码与示例套餐
├─ test/desk.test.js    核心状态机测试
├─ test/server.test.js  HTTP 边界测试
└─ docs/                架构、测试和本接管文档
```

## 控制流

```mermaid
graph TD
    subgraph UI [前端层]
        Customer[public/app.js] --> HTTP[server.js]
        Admin[public/admin.js] --> HTTP
    end
    subgraph API [接口层]
        HTTP --> Routes[server.js routes]
        Routes --> Body[bodyOf]
    end
    subgraph Service [业务逻辑层]
        Routes --> Desk[lib/desk.js createDesk]
        Desk --> Provider[lib/provider.js previewProvider]
    end
    subgraph Storage [数据存储层]
        Desk --> SQLite[(preview.sqlite)]
        Desk --> Crypto[Node crypto AES-256-GCM/HMAC]
    end
```

## 核心调用链

1. `server.js` 先检查回环来源、请求方法、请求体大小和速率限制。
2. `/api/redeem` 调用 `desk.redeem()`。
3. `lib/desk.js` 在 SQLite 事务中锁定卡密并创建 `pending` 订单。
4. `allocate(plan)` 调用 `previewProvider()` 返回保留的虚构号码。
5. 成功结果加密后写入订单，卡密转为 `redeemed`。
6. 未知结果保留为 `review`，避免自动重复分配。

## 文件地图与维护等级

| 路径 | 职责 | 等级 | 修改准则 |
| --- | --- | --- | --- |
| `server.js` | HTTP 路由、来源检查、限流和静态文件 | 🔴 高 | 先补 HTTP 集成测试，再改边界行为 |
| `lib/desk.js` | 卡密和订单状态机、加密、事务 | 🔴 高 | 保持状态约束，覆盖成功、拒单、未知和过期路径 |
| `lib/provider.js` | 本地 provider 和套餐 fixture | 🟡 中 | 只能返回虚构号段，不能引入真实外部服务 |
| `public/app.js` | 客户页状态呈现和重试 | 🟡 中 | 变更后复验幂等读取和 `review` 提示 |
| `public/admin.js` | 管理页库存操作 | 🟡 中 | 维持本地绑定和人工核对路径 |
| `test/` | 回归门禁 | 🟢 低 | 每个边界修复至少添加一个可重复测试 |

## 认知债自检

- **解释度** 通过。`createDesk()` 的输入是数据库路径、密钥、目录和分配回调，输出是卡密与订单状态机接口。
- **追踪度** 通过。请求从 `server.js` 进入 `createDesk()`，结果经过 `previewProvider()`，再写入 SQLite，号码字段在落盘前加密。
- **可排查性** 通过。优先检查 `bodyOf()`、`redeem()` 的事务边界和 `allocate()` 结果契约，使用 `npm test` 与 `node --test test/server.test.js` 验证。

## 接手探针

- 如果请求体超过 4096 字节，`bodyOf()` 会返回 413，调用方是否仍能显示可恢复错误？
- 如果两个请求同时兑换同一张卡，`cards.state='available'` 的条件更新是否仍只允许一个请求成功？
- 如果 provider 返回未知结果，为什么必须保留 `review` 而不是自动重试？任何修改都要先说明重复分配的风险。
