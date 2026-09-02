import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyAsset, isDownloadableAsset } from './asset-classifier';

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

test('android arm64 .apk', () => {
  assert.deepEqual(classifyAsset('app-arm64-v8a-release.apk'), {
    platform: 'android',
    arch: 'arm64',
  });
});

test('android x86_64 .apk', () => {
  assert.deepEqual(classifyAsset('app-x86_64-production-release.apk'), {
    platform: 'android',
    arch: 'x64',
  });
});

test('android universal .apk (no arch token)', () => {
  assert.deepEqual(classifyAsset('app-release.apk'), { platform: 'android', arch: 'other' });
});

test('android armeabi-v7a .apk maps to arm32', () => {
  assert.deepEqual(classifyAsset('app-armeabi-v7a-release.apk'), {
    platform: 'android',
    arch: 'arm32',
  });
});

test('android armeabi-v7a production .apk maps to arm32', () => {
  assert.deepEqual(classifyAsset('app-armeabi-v7a-production-release.apk'), {
    platform: 'android',
    arch: 'arm32',
  });
});

test('isDownloadableAsset filters config/docs/checksums', () => {
  assert.equal(isDownloadableAsset('app-release.apk'), true);
  assert.equal(isDownloadableAsset('Setup-x64.exe'), true);
  assert.equal(isDownloadableAsset('docker-compose.yml'), false);
  assert.equal(isDownloadableAsset('docker-compose.rootless.yml'), false);
  assert.equal(isDownloadableAsset('example.env'), false);
  assert.equal(isDownloadableAsset('prometheus.yml'), false);
  assert.equal(isDownloadableAsset('README.md'), false);
  assert.equal(isDownloadableAsset('checksums.sha256'), false);
});
