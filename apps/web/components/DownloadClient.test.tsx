import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ProjectVisibility } from '@cncopy/shared';
import DownloadClient from './DownloadClient';

const replace = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
const props = {
  releases: ['v1', 'v2'].map((tag) => ({ tag, prerelease: false, name: null, publishedAt: null })),
  tag: 'v1',
  assets: ['app-windows-x64.exe', 'app-linux-arm64.deb'].map((name, id) => ({
    id,
    name,
    size: 100,
    digest: null,
    content_type: null,
    distributions: [],
  })),
  githubVisibility: ProjectVisibility.PUBLIC,
  downloadOrigin: 'https://demo.test',
};

beforeEach(() => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Windows NT 10.0; Win64; x64');
  history.replaceState(null, '', '/download?ref=guide#files');
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('Windows 上保留明确的 Linux ARM64 筛选，用户可覆盖并分享', () => {
  render(<DownloadClient {...props} initialPlatform="linux" initialArch="arm64" />);
  expect(screen.getByText('app-linux-arm64.deb')).toBeVisible();
  expect(screen.queryByText('app-windows-x64.exe')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  fireEvent.click(screen.getByRole('button', { name: '全部架构' }));
  expect(screen.getByText('app-windows-x64.exe')).toBeVisible();
  fireEvent.change(screen.getByRole('combobox', {name: '版本'}), { target: { value: 'v2' } });
  expect(replace).toHaveBeenCalledWith('/download?ref=guide&platform=all&arch=all&tag=v2#files', {
    scroll: false,
  });
});

it('无筛选时检测系统，明确选择全部后可以再次自动检测', () => {
  render(<DownloadClient {...props} />);
  expect(screen.getByText('app-windows-x64.exe')).toBeVisible();
  expect(screen.queryByText('app-linux-arm64.deb')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  fireEvent.click(screen.getByRole('button', { name: '检测当前系统' }));
  expect(location.search).toBe('?ref=guide');
  expect(screen.getByRole('button', { name: 'Windows' })).toHaveAttribute('aria-pressed', 'true');
});

it('没有匹配文件时回退显示全部，明确筛选则显示空态', () => {
  render(<DownloadClient {...props} assets={props.assets.slice(1)} />);
  expect(screen.getByText(/已回退显示全部/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Windows' }));
  expect(screen.getByText(/没有符合筛选条件/)).toBeVisible();
  expect(screen.queryByText('暂无下载文件')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
  expect(screen.getByText('app-linux-arm64.deb')).toBeVisible();
});

it('同平台多文件优先展示安装包，可以展开和收起其他格式', () => {
  const assets = ['app-windows-x64.exe', 'app-windows-x64.zip'].map((name, id) => ({
    ...props.assets[0]!,
    name,
    id,
  }));
  render(<DownloadClient {...props} assets={assets} />);
  expect(screen.getByText('app-windows-x64.exe')).toBeVisible();
  const toggle = screen.getByRole('button', { name: /其他格式/ });
  fireEvent.click(toggle);
  expect(screen.getByText('app-windows-x64.zip')).toBeVisible();
  fireEvent.click(toggle);
  expect(screen.queryByText('app-windows-x64.zip')).toBeNull();
});

it.each([
  ['win-x64.exe', 'Get-FileHash'],
  ['app-macos.dmg', 'shasum'],
  ['app-linux-arm64.deb', 'sha256sum'],
])('选择 %s 时显示匹配系统的校验指引', (name, command) => {
  const assets = [{ ...props.assets[0]!, name, digest: 'a'.repeat(64) }];
  render(<DownloadClient {...props} initialPlatform="all" assets={assets} />);
  fireEvent.click(screen.getByRole('button', { name: '校验与安装指引' }));
  expect(screen.getByRole('region')).toHaveTextContent(command);
  fireEvent.click(screen.getByRole('button', { name: '关闭' }));
  expect(screen.queryByRole('region')).toBeNull();
});

it('冻结的 Intel Mac UA 优先使用 ARM Client Hints', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Macintosh; Intel Mac OS X');
  const hints = { getHighEntropyValues: async () => ({ platform: 'macOS', architecture: 'arm', bitness: '64' }) };
  Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: hints });
  try {
    const assets = ['app-macos-x64.dmg', 'app-macos-arm64.dmg'].map((name, id) => ({ ...props.assets[0]!, name, id }));
    render(<DownloadClient {...props} assets={assets} />);
    expect(await screen.findByRole('button', { name: 'ARM64', pressed: true })).toBeVisible();
    expect(screen.getByText('app-macos-arm64.dmg')).toBeVisible();
    expect(screen.queryByText('app-macos-x64.dmg')).toBeNull();
  } finally { Reflect.deleteProperty(navigator, 'userAgentData'); }
});

it('用户已手动切换时忽略延迟返回的 Client Hints', async () => {
  const { act } = await import('@testing-library/react');
  const hints = { getHighEntropyValues: async () => ({ platform: 'Linux', architecture: 'arm' }) };
  Object.defineProperty(navigator, 'userAgentData', { configurable: true, value: hints });
  try {
    render(<DownloadClient {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Windows' }));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Windows', pressed: true })).toBeVisible();
  } finally { Reflect.deleteProperty(navigator, 'userAgentData'); }
});
