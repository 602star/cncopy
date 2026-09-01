import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { ProjectVisibility } from '@cncopy/shared';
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
