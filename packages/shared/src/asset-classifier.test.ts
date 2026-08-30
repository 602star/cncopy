import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyAsset } from './asset-classifier';

test('windows x64 .exe', () => {
  assert.deepEqual(classifyAsset('Setup-x64.exe'), { platform: 'windows', arch: 'x64' });
});

test('macos arm64 .dmg', () => {
  assert.deepEqual(classifyAsset('MyApp-1.0-arm64.dmg'), { platform: 'macos', arch: 'arm64' });
});

test('linux amd64 .AppImage', () => {
  assert.deepEqual(classifyAsset('myapp_1.0_linux_amd64.AppImage'), {
    platform: 'linux',
    arch: 'x64',
  });
});

test('macos universal .pkg', () => {
  assert.deepEqual(classifyAsset('myapp-universal.pkg'), { platform: 'macos', arch: 'universal' });
});

test('linux x86_64 .deb', () => {
  assert.deepEqual(classifyAsset('myapp-1.0-x86_64.deb'), { platform: 'linux', arch: 'x64' });
});

test('windows win32 maps to x86', () => {
  assert.deepEqual(classifyAsset('myapp-win32-setup.exe'), { platform: 'windows', arch: 'x86' });
});

test('linux i686 .AppImage', () => {
  assert.deepEqual(classifyAsset('myapp-i686.AppImage'), { platform: 'linux', arch: 'x86' });
});

test('linux amd64 .tar.gz (underscore-delimited)', () => {
  assert.deepEqual(classifyAsset('myapp_1.0_linux_amd64.tar.gz'), {
    platform: 'linux',
    arch: 'x64',
  });
});

test('filename with path separators', () => {
  assert.deepEqual(classifyAsset('C:\\downloads\\app-x64.msi'), {
    platform: 'windows',
    arch: 'x64',
  });
});

test('non-asset filename', () => {
  assert.deepEqual(classifyAsset('README.md'), { platform: 'other', arch: 'other' });
});

test('empty filename', () => {
  assert.deepEqual(classifyAsset(''), { platform: 'other', arch: 'other' });
});
