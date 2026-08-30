import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalDiskBlobStore, UploadTooLargeError } from './blob-store';

function tmpRoot(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'cncopy-blob-'));
}

async function* chunksOf(buf: Buffer, size: number): AsyncIterable<Uint8Array> {
  for (let i = 0; i < buf.length; i += size) {
    yield buf.subarray(i, i + size);
  }
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

test('putStream 落盘 + sha256 + 字节数 + local://', async () => {
  const root = tmpRoot();
  try {
    const store = new LocalDiskBlobStore(root);
    const payload = Buffer.from('hello cncopy world');
    const blob = await store.putStream({
      projectId: 7,
      originalName: 'app-v1.zip',
      contentType: 'application/zip',
      stream: chunksOf(payload, 4),
      maxBytes: 1024,
    });

    assert.equal(blob.localUrl, `local://7/${blob.fileName}`);
    assert.equal(blob.size, payload.length);
    assert.equal(blob.digest, sha256(payload));
    assert.equal(blob.contentType, 'application/zip');
    assert.match(blob.fileName, /^[0-9a-f]{32}\.zip$/);

    const abs = store.resolve(blob.localUrl);
    assert.ok(abs, 'resolve should succeed');
    assert.ok(abs!.startsWith(path.resolve(root) + path.sep));
    assert.equal(readFileSync(abs!).toString(), payload.toString());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('putStream 超限抛 UploadTooLargeError 且不残留文件', async () => {
  const root = tmpRoot();
  try {
    const store = new LocalDiskBlobStore(root);
    const payload = Buffer.alloc(2048, 1);
    await assert.rejects(
      store.putStream({
        projectId: 1,
        originalName: 'big.bin',
        contentType: 'application/octet-stream',
        stream: chunksOf(payload, 256),
        maxBytes: 1024,
      }),
      UploadTooLargeError,
    );
    const dir = path.join(root, '1');
    const entries = existsSync(dir) ? readdirSync(dir) : [];
    assert.deepEqual(entries.filter((e) => !e.startsWith('.tmp-')), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('resolve 拒绝路径穿越与越界', () => {
  const root = tmpRoot();
  try {
    const store = new LocalDiskBlobStore(root);
    assert.equal(store.resolve('local://7/../etc/passwd'), null);
    assert.equal(store.resolve('local://7/..\\..\\x'), null);
    assert.equal(store.resolve('https://example.com/x'), null);
    assert.equal(store.resolve('not-a-url'), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('remove 清理文件并返回是否删除', async () => {
  const root = tmpRoot();
  try {
    const store = new LocalDiskBlobStore(root);
    const blob = await store.putStream({
      projectId: 3,
      originalName: 'a.txt',
      contentType: 'text/plain',
      stream: chunksOf(Buffer.from('data'), 2),
      maxBytes: 100,
    });
    const abs = store.resolve(blob.localUrl)!;
    assert.ok(existsSync(abs));
    assert.equal(await store.remove(blob.localUrl), true);
    assert.equal(existsSync(abs), false);
    assert.equal(await store.remove(blob.localUrl), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('原始文件名含路径穿越不影响落盘路径', async () => {
  const root = tmpRoot();
  try {
    const store = new LocalDiskBlobStore(root);
    const blob = await store.putStream({
      projectId: 9,
      originalName: '../../evil.exe',
      contentType: null,
      stream: chunksOf(Buffer.from('x'), 1),
      maxBytes: 100,
    });
    // 扩展名从 basename 提取: 'evil.exe' → '.exe'；文件名仍为 32hex + .exe
    assert.match(blob.fileName, /^[0-9a-f]{32}\.exe$/);
    const abs = store.resolve(blob.localUrl)!;
    assert.ok(abs.startsWith(path.resolve(root) + path.sep));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
