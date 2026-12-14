import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ProjectVisibility, DistributionType } from '@cncopy/shared';
import AssetList, { type AssetRow } from './AssetList';

const baseAsset: AssetRow = {
  id: 1,
  name: 'app-windows-x64.zip',
  size: 1048576,
  content_type: 'application/zip',
  digest: 'a'.repeat(64),
  distributions: [],
};

describe('AssetList 校验值展示', () => {
  it('存在 digest 时展示 SHA-256 与复制按钮', () => {
    render(
      <AssetList
        assets={[baseAsset]}
        githubVisibility={ProjectVisibility.PUBLIC}
        downloadOrigin="https://dl.example.cn"
      />,
    );
    expect(screen.getByText(/SHA-256:/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制' })).toBeInTheDocument();
  });

  it('digest 为空时隐藏 SHA-256', () => {
    render(
      <AssetList
        assets={[{ ...baseAsset, digest: null }]}
        githubVisibility={ProjectVisibility.PUBLIC}
        downloadOrigin="https://dl.example.cn"
      />,
    );
    expect(screen.queryByText(/SHA-256:/)).not.toBeInTheDocument();
  });
});

describe('AssetList 渠道跳转 + SEO 归因', () => {
  const withGithub: AssetRow = {
    ...baseAsset,
    distributions: [
      {
        id: 1,
        assetId: 1,
        type: DistributionType.GITHUB,
        provider: 'NONE',
        url: null,
        accessCode: null,
        status: 'READY',
        sortOrder: 0,
      },
    ],
  };

  it('隐藏人工禁用的渠道，并按资产展示授权要求', () => {
    const props = {
      githubVisibility: ProjectVisibility.PUBLIC,
      downloadOrigin: 'https://dl.example.cn',
    };
    const asset = (status: 'DISABLED' | 'AUTH_REQUIRED'): AssetRow => ({
      ...baseAsset,
      distributions: [{ ...withGithub.distributions[0]!, status }],
    });
    const view = render(<AssetList {...props} assets={[asset('DISABLED')]} />);
    expect(screen.queryByRole('link', { name: /GitHub/ })).toBeNull();
    view.rerender(<AssetList {...props} assets={[asset('AUTH_REQUIRED')]} />);
    expect(screen.getByRole('link', { name: /GitHub 官方下载（需授权）/ })).toBeVisible();
  });

  it('无 ref 时 GitHub 跳转不带 ref 参数', () => {
    render(
      <AssetList
        assets={[withGithub]}
        githubVisibility={ProjectVisibility.PUBLIC}
        downloadOrigin="https://dl.example.cn"
      />,
    );
    const link = screen.getByRole('link', { name: /GitHub 官方下载/ });
    expect(link.getAttribute('href')).toBe('/go/github/1');
  });

  it('带 ref 时透传到 GitHub 跳转链接 ?ref=', () => {
    render(
      <AssetList
        assets={[withGithub]}
        githubVisibility={ProjectVisibility.PUBLIC}
        downloadOrigin="https://dl.example.cn"
        sourceRef="backup-guide"
      />,
    );
    const link = screen.getByRole('link', { name: /GitHub 官方下载/ });
    expect(link.getAttribute('href')).toBe('/go/github/1?ref=backup-guide');
  });
});
