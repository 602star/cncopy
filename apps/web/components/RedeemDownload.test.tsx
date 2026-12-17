import { webcrypto } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup,fireEvent, render, screen, waitFor } from '@testing-library/react';
import RedeemDownload from './RedeemDownload';
import { readDownloadSession, storeDownloadSession } from '@/lib/download-session';

vi.mock('@/lib/fingerprint', () => ({ getBrowserFingerprint: async () => null }));
const api = vi.fn();
const props = { assetId: 1, downloadOrigin: 'https://dl.test', sourceRef: 'guide' };
const ticket = 'test-ticket-1234567890';
const expires = new Date(Date.now() + 300_000).toISOString();
const free = {
  enabled: true,
  windowDays: 7,
  maxUses: 2,
  maxFileMb: 100,
  turnstileEnabled: false,
  turnstileSiteKey: '',
};
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
function reply(data: object, status = 200) {
  api.mockResolvedValueOnce(Response.json(data, { status }));
}
beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('fetch', api);
});
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  api.mockReset();
  vi.unstubAllGlobals();
});

it('查余量不消耗兑换码，签发时携带来源并在刷新后恢复相同链接', async () => {
  const view = render(<RedeemDownload {...props} />);
  click('高速直链下载');
  click('查余量');
  expect(screen.getByText(/请先输入兑换码/)).toBeVisible();
  click('兑换');
  expect(screen.getByText('请输入兑换码')).toBeVisible();
  expect(api).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: ' demo-code ' } });
  reply({ remaining_uses: 2, max_uses: 3, enabled: true, in_window: true, code_prefix: 'demo' });
  click('查余量');
  expect(await screen.findByText(/剩余 2\/3 次/)).toBeVisible();
  expect(api.mock.calls[0]![0]).toBe('/api/redeem/status');
  reply({ ticket, expires_at: expires, max_requests: 16 });
  click('兑换');
  expect(await screen.findByText('兑换成功')).toBeVisible();
  expect(JSON.parse(api.mock.calls[1]![1].body)).toEqual({
    asset_id: 1,
    code: 'demo-code',
    ref: 'guide',
  });
  // 兑换成功先渲染，随后 useEffect 才会将票据写入 sessionStorage。
  await waitFor(() => expect(readDownloadSession(1)?.ticket).toBe(ticket));
  view.unmount();
  reply({
    valid: true,
    state: 'ended',
    is_range: true,
    expires_at: expires,
    remaining_requests: 15,
  });
  render(<RedeemDownload {...props} />);
  expect(await screen.findByRole('status')).toHaveTextContent('分段传输已结束');
  expect(screen.getByRole('link', { name: '下载文件' })).toHaveAttribute(
    'href',
    'https://dl.test/d/' + ticket,
  );
  expect(api.mock.calls.map(([url]) => url)).toEqual([
    '/api/redeem/status',
    '/api/redeem',
    '/api/download/status',
  ]);
});

it('恢复遇到网络错误时可以重试，失效票据不自动重新扣次', async () => {
  storeDownloadSession(1, { ticket, expiresAt: expires, source: 'free' });
  api.mockRejectedValueOnce(new Error('offline'));
  render(<RedeemDownload {...props} />);
  const retry = await screen.findByRole('button', { name: '重试恢复' });
  reply({ valid: false });
  fireEvent.click(retry);
  await waitFor(() => expect(readDownloadSession(1)).toBeNull());
  expect(api.mock.calls.every(([url]) => url === '/api/download/status')).toBe(true);
  click('取消');
  expect(screen.getByRole('button', { name: '高速直链下载' })).toBeEnabled();
});

it('免费领取耗尽时提供网盘，领取成功展示本周期剩余数', async () => {
  render(<RedeemDownload {...props} hasPan freeDirect={free} purchaseUrl="https://store.test" />);
  click('高速直链下载');
  reply(
    { error: 'FREE_DIRECT_QUOTA_EXCEEDED', window_days: 7, limit: 2, next_available_at: expires },
    403,
  );
  click(/免费试用/);
  expect(await screen.findByText(/免费高速体验已达上限/)).toBeVisible();
  expect(screen.getByRole('link', { name: /去网盘/ })).toHaveAttribute('href', '#pan-downloads');
  click('取消');
  click('高速直链下载');
  reply({ ticket, expires_at: expires, max_requests: 16, remaining: 1, limit: 2, window_days: 7 });
  click(/免费试用/);
  expect(await screen.findByText(/每周剩余 1\/2/)).toBeVisible();
  await waitFor(() => expect(readDownloadSession(1)?.source).toBe('free'));
  expect(api.mock.calls.every(([url]) => url === '/api/free-ticket')).toBe(true);
});

it('兑换失败显示原因，不保留票据，清空后可重新输入', async () => {
  render(<RedeemDownload {...props} />);
  click('高速直链下载');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'old' } });
  reply({ error: 'ISSUANCE_EXPIRED' }, 409);
  click('兑换');
  fireEvent.click(await screen.findByRole('button', { name: /重新获取/ }));
  expect(screen.getByRole('textbox')).toHaveValue('');
  expect(readDownloadSession(1)).toBeNull();
});

const failure = {
  valid: true,
  expires_at: expires,
  remaining_requests: 15,
  state: 'failed',
  outcome: 'UPSTREAM_ERROR',
  attempt_id: 'f1',
  attempt_updated_at: new Date().toISOString(),
  is_range: false,
  alternatives: [
    { id: 1, channel: 'github', label: 'GitHub 官方下载', automatic: true, accessCode: null },
    { id: 2, channel: 'pan', label: '网盘', automatic: false, accessCode: 'abcd' },
  ],
};

it('刷新后恢复失败记录只展示手动渠道，不重新启动倒计时', async () => {
  storeDownloadSession(1, { ticket, expiresAt: expires, source: 'free' });
  reply(failure);
  render(<RedeemDownload {...props} />);
  expect(await screen.findByRole('link', { name: 'GitHub 官方下载' })).toHaveAttribute(
    'href',
    '/go/github/1?ref=guide',
  );
  expect(screen.getByRole('link', { name: /提取码 abcd/ })).toHaveAttribute(
    'href',
    '/go/pan/2?ref=guide',
  );
  expect(screen.queryByText('取消切换')).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});

it.each([
  ['UPSTREAM_ERROR', false, true],
  ['CLIENT_ABORT', false, false],
  ['DIGEST_FAIL', false, false],
  ['WAITER_TIMEOUT', true, false],
])('当前请求失败 %s，分段 %s，自动切换 %s', async (outcome, is_range, automatic) => {
  render(<RedeemDownload {...props} />);
  click('高速直链下载');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'demo' } });
  reply({ ticket, expires_at: expires, max_requests: 16 });
  click('兑换');
  const link = await screen.findByRole('link', { name: '下载文件' });
  link.addEventListener('click', (event) => event.preventDefault());
  reply({ ...failure, attempt_updated_at: new Date().toISOString(), outcome, is_range });
  fireEvent.click(link);
  expect(await screen.findByRole('link', { name: 'GitHub 官方下载' })).toBeVisible();
  expect(!!screen.queryByText('取消切换')).toBe(automatic);
  if (automatic) {
    click('取消切换');
    expect(screen.getByText(/可选择备用渠道/)).toBeVisible();
  }
  expect(api.mock.calls.map(([url]) => url)).toEqual(['/api/redeem', '/api/download/status']);
});

it('刷新后等待最后一次额度结算，返还后原链接恢复可用', async () => {
  storeDownloadSession(1, { ticket, expiresAt: expires, source: 'free' });
  reply({ ...failure, state: 'settling', pending_requests: 1, remaining_requests: 0 });
  reply({ ...failure, refunded: true, pending_requests: 0, remaining_requests: 1 });
  render(<RedeemDownload {...props} />);
  expect(await screen.findByText(/本次额度已返还/)).toBeVisible();
  expect(screen.getByRole('link', { name: '重试此链接' })).toHaveAttribute(
    'href',
    expect.stringContaining(ticket),
  );
  expect(screen.queryByText('重新获取')).toBeNull();
});
