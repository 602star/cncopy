import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ReleaseBody } from './ReleaseBody';
import Announcement from './Announcement';
import CappedSlot, { claimAd } from './CappedSlot';

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('教程目录忽略代码里的标题，重复标题分别定位，复制保留缩进', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  try {
    const body = '## **安装**\n\n~~~sh\n# 示例\n  echo ok\n~~~\n\n## 安装';
    render(<ReleaseBody guide body={body} />);
    expect(screen.getByText('预计阅读 1 分钟')).toBeVisible();
    expect(screen.getAllByRole('link').map((l) => l.getAttribute('href'))).toEqual([
      '#guide-section-1',
      '#guide-section-2',
    ]);
    expect(document.getElementById('guide-section-2')).toHaveTextContent('安装');
    fireEvent.click(screen.getByRole('button', { name: '复制代码' }));
    expect(await screen.findByText('已复制')).toBeVisible();
    expect(writeText).toHaveBeenCalledWith('# 示例\n  echo ok');
  } finally {
    Reflect.deleteProperty(navigator, 'clipboard');
  }
});

it('公告按时显示，记住关闭操作，新内容不受影响，过期自动隐藏', () => {
  vi.useFakeTimers();
  const notice = {
    text: '维护',
    start: new Date(Date.now() + 1000).toISOString(),
    end: new Date(Date.now() + 2000).toISOString(),
  };
  const view = render(<Announcement siteId={1} notice={notice} />);
  expect(screen.queryByText('维护')).toBeNull();
  act(() => vi.advanceTimersByTime(1000));
  fireEvent.click(screen.getByLabelText('关闭公告'));
  view.unmount();
  const next = render(<Announcement siteId={1} notice={notice} />);
  expect(screen.queryByText('维护')).toBeNull();
  next.rerender(<Announcement siteId={1} notice={{ ...notice, text: '更新' }} />);
  expect(screen.getByText('更新')).toBeVisible();
  act(() => vi.advanceTimersByTime(1000));
  expect(screen.queryByText('更新')).toBeNull();
});

const ad = {
  campaignId: 1,
  placementId: 1,
  slotKey: 'home',
  reservedHeight: null,
  imageUrl: '/img',
  alt: '素材',
  targetUrl: '',
};
it('活动按站点跨广告位共享滚动窗口，未配置的弹窗保留每日一次', () => {
  const capped = { ...ad, frequencyCap: { max_impressions: 2, window_minutes: 1 } };
  expect(claimAd(capped, 1, false, 100)).toBe(true);
  expect(claimAd({ ...capped, placementId: 2 }, 1, true, 200)).toBe(true);
  expect(claimAd(capped, 1, true, 60099)).toBe(false);
  expect(claimAd(capped, 2, false, 60099)).toBe(true);
  expect(claimAd(capped, 1, true, 60100)).toBe(true);
  expect(claimAd(ad, 1, true, 1)).toBe(true);
  expect(claimAd(ad, 1, true, 86400000)).toBe(false);
  expect(claimAd(ad, 1, true, 86400001)).toBe(true);
});

it('达到频控时投放备用素材，只给实际展示的素材计曝光', () => {
  vi.useFakeTimers();
  const fetch = vi.fn().mockResolvedValue({});
  vi.stubGlobal('fetch', fetch);
  const capped = { ...ad, frequencyCap: { max_impressions: 1, window_minutes: 1 } };
  claimAd(capped, 1, false);
  render(
    <CappedSlot
      siteId={1}
      slot={{
        format: 'banner',
        slotKey: 'home',
        reservedHeight: null,
        ads: [capped],
        alternatives: [{ ...ad, campaignId: 2, placementId: 2, alt: '备用' }],
      }}
    />,
  );
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByAltText('备用')).toBeVisible();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0]![1].body)).toEqual({ placementId: 2, event: 'rendered' });
});
