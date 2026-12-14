# 自动发卡接入

## 启用

部署前按现有流程备份 SQLite 并执行迁移 `0028_site_operations`。本地开发可用 `pnpm --filter @cncopy/db migrate`。旧批次只有摘要，仍由人工渠道管理。

1. 分别运行两次 `openssl rand -hex 32`，将不同的随机值写入部署环境。Admin 和 Web 共用 `CARD_DERIVATION_SECRET` 和原有的 `REDEEM_CODE_PEPPER`。Web 另需 `CARD_SIGNING_SECRET`。缺少配置时接口返回 503。
2. 在兑换码管理中新建批次，选中「自动发卡 API 专用批次」，或向 `POST /api/redeem-batches` 提交 `auto_issue: true`。记录站点 ID 和批次 ID。创建结果中的 `codes` 为空数组。
3. 在平台受信环境生成批次密钥，只把结果交给对应发卡服务的后端。主密钥和派生密钥不得交给外部平台或浏览器。持有批次密钥的一方能领取该批次全部库存。

```js
import { createHmac } from 'node:crypto';

const siteId = 1, batchId = 42;
const batchKey = createHmac('sha256', process.env.CARD_SIGNING_SECRET)
  .update(`issue-v1:${siteId}:${batchId}`)
  .digest('hex');
```

数据库只存种子、前缀和兑换摘要。派生密钥与原兑换码 pepper 需要单独备份，替换或遗失会影响库存和订单重试。更换签名主密钥后需重新分发批次密钥。

## 已支付订单调用

在发卡服务端确认支付成功后，请求对应站点主域名的 `POST /api/cards/issue`。第三方平台仅支持固定回调格式时，需由适配服务验证其支付回调，再发起下列请求。示例使用 Node.js，签名密钥按十六进制字符串的 UTF-8 字节使用。

```js
import { createHmac } from 'node:crypto';

export async function issue(orderId) {
  const key = 'shop:' + orderId;
  const body = JSON.stringify({ batch_id: 42, order_id: key });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', process.env.BATCH_KEY)
    .update([timestamp, key, body].join('\n'))
    .digest('hex');
  const response = await fetch('https://demo.example.cn/api/cards/issue', {
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': key,
      'X-Timestamp': timestamp,
      'X-Signature': signature,
    },
    body,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result.code;
}
```

- 时间戳为 Unix 秒，允许前后 300 秒。请求体上限 4096 字节，签名后不能重排 JSON。每站点每 IP 每个 Web 进程限 120 次/分钟。
- 订单号和幂等键各自全局唯一，长度 1 到 128，允许英文字母、数字、下划线、点、冒号及连字符。多渠道应加上渠道前缀。多件订单为每件商品生成独立编号。
- 成功返回 200 和 `{batch_id, order_id, code}`。超时后保留站点、批次、订单号与幂等键，重新生成时间戳与签名并重试，仍返回原码。请勿记录响应体。禁用或过期后重试也不会换发新码。
- 401 表示签名或时间戳无效。409 的 `order_conflict` 表示编号被其他请求占用，`out_of_stock` 表示没有可分配的码。429 应退避重试。503 的 `key_mismatch` 表示当前密钥与生成批次时不一致，须先恢复配置。
- 发放与兑换分别计数。API 库存排除已发、已使用、禁用及不在有效期内的码。可发比例低于 10% 时，下一轮巡检触发低库存告警。补货时新建专用批次并切换批次编号与密钥，旧订单重试仍用原批次。
