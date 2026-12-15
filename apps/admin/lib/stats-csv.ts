import type { readStats } from './stats';
/** RFC 4180 转义，并避免来自来源地址/教程标题的表格公式被执行。 */
function cell(value: unknown): string {
  let text = String(value ?? '');
  if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
export function statsCsv(data: ReturnType<typeof readStats>, siteLabel: string): string {
  const rows: unknown[][] = [];
  const add = (...values: unknown[]) => rows.push(values);
  add('统计范围', siteLabel);
  add('时区', data.scope.timezone);
  add('开始时间', data.scope.from ?? '全部留存数据');
  add('结束时间（不含）', data.scope.to);
  add('指标', '值');
  add('下载请求总数', data.downloads.total);
  add('独立来源IP', data.downloads.uniqueVisitors);
  add('请求成功', data.downloads.completed);
  add('整文件传输成功', data.downloads.fullTransfers);
  add('外部渠道跳转', data.redirects);
  add('免费直链领取', data.freeDirect.grants);
  add('兑换成功', data.redeems.success);
  add('兑换失败', data.redeems.failed);
  add('发送字节', data.downloads.bytesSent);
  add('缓存节省字节', data.downloads.cacheHitBytes);
  add('回源字节', data.downloads.originBytes);
  add('广告曝光', data.ads.views);
  add('广告点击', data.ads.clicks);
  add('当前邮箱账号', data.accounts.total);
  add('当前版本订阅账号', data.accounts.subscribed);
  add('当前绑码账号', data.accounts.bound);
  add();
  add(
    '站点运营排行',
    '站点编号',
    '域名',
    '直链请求',
    '请求成功',
    '成功率',
    '整文件传输',
    '外部跳转',
    '兑换成功',
    '发送字节',
  );
  data.siteRanking.forEach((row, index) =>
    add(
      index + 1,
      row.siteId,
      row.domain,
      row.total,
      row.completed,
      row.successRate === null ? '' : (row.successRate * 100).toFixed(1) + '%',
      row.fullTransfers,
      row.redirects,
      row.redeems,
      row.bytesSent,
    ),
  );
  add();
  add('下载结果', '请求数');
  for (const row of data.outcomes) add(row.outcome ?? '未知', row.count);
  add();
  add('日期（上海）', '请求数');
  for (const row of data.trend) add(row.date, row.count);
  add();
  add('渠道事件', '次数');
  for (const row of data.redirectChannels) add(row.channel, row.count);
  add();
  add('缓存模式', '请求数');
  for (const row of data.cacheModes) add(row.cache_mode ?? '未知', row.count);
  add();
  add('设备类型', '请求数');
  for (const row of data.deviceTypes) add(row.user_agent_class ?? '未知', row.count);
  add();
  add('国家/地区', '请求数');
  for (const row of data.countries) add(row.country ?? '未知', row.count);
  add();
  add('城市', '请求数');
  for (const row of data.cities) add(row.city ?? '未知', row.count);
  add();
  add('运营商/ASN', '请求数');
  for (const row of data.asnOrgs) add(row.asn_org ?? '未知', row.count);
  add();
  add('来源页面', '次数');
  for (const row of data.referrers) add(row.referrer ?? '未知', row.count);
  add();
  add('Top 资产', '请求数');
  for (const row of data.topAssets) add(row.name, row.count);
  add();
  add(
    '兑换码发行渠道',
    '本期发行',
    '截至期末已核销',
    '核销次数',
    '核销率',
    '发送字节',
    '单码均流量',
  );
  for (const row of data.redeemChannels)
    add(
      row.channel,
      row.totalCodes,
      row.redeemedCodes,
      row.totalUses,
      row.redeemRate,
      row.bytesSent,
      row.avgBytesPerRedeemed,
    );
  add();
  add('教程转化阶段', '会话数');
  const funnel = data.conversions.funnel;
  for (const [label, count] of [
    ['教程访问', funnel.visits],
    ['点击下载入口', funnel.clicked],
    ['领取直链', funnel.issued],
    ['发起直链请求', funnel.started],
    ['整文件请求成功', funnel.succeeded],
    ['GitHub跳转', funnel.github],
    ['网盘跳转', funnel.pan],
  ])
    add(label, count);
  add();
  add(
    '教程',
    '站点编号',
    '地址标识',
    '访问',
    '点击入口',
    '领取',
    '发起请求',
    '整文件请求成功',
    '访问至成功比例',
    '样本少',
  );
  for (const row of data.conversions.guides)
    add(
      row.title,
      row.siteId,
      row.slug,
      row.visits,
      row.clicked,
      row.issued,
      row.started,
      row.succeeded,
      row.conversionRate,
      row.lowSample ? '是' : '否',
    );
  add();
  add('免费直链领取后行为', '链接数');
  const free = data.conversions.freeDirect;
  for (const [label, count] of [
    ['领取', free.issued],
    ['已发起', free.started],
    ['整文件请求成功', free.succeeded],
    ['过期未发起', free.expiredUnused],
    ['有效期内待下载', free.pendingUnused],
    ['过期链接总数', free.settled],
    ['过期链接未发起占比', free.unusedRate ?? '样本不足'],
  ])
    add(label, count);
  add();
  add('失败原因', '请求数');
  for (const row of data.conversions.failures) add(row.reason, row.count);
  return `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}`;
}
