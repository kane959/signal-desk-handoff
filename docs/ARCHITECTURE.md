# Architecture

    Browser
      └─ server.js
           ├─ same-origin and rate-limit checks
           └─ lib/desk.js
                ├─ SQLite card and order state
                ├─ encrypted phone field
                └─ allocate(plan) callback

公开版的 callback 指向 previewProvider。它延迟片刻后返回保留的虚构号码和 20 分钟有效期。实现没有网络客户端，也没有环境变量读取。

## 扩展点

- 用测试替身替换 allocate，覆盖成功、拒单、超时和不确定结果。
- 用已授权的自有库存服务实现同样的结果契约。
- 保留人工核对路径。未知响应不能自动重复操作。
- 保留卡密摘要、号码加密、来源限制和限额检查。

