import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { finished } from 'node:stream/promises';
import path from 'node:path';
import { buildLocalUrl, parseLocalUrl } from '@cncopy/shared';

/**
 * 手动上传资产的本机磁盘存储（依据手动上传功能设计 §存储）。
 *
 * 文件布局：{UPLOAD_ROOT}/{projectId}/{32hex}{ext}；上传先写 `.tmp-*` 临时文件，
 * 全程流式写盘 + 同步计算 sha256 与字节数，超限即中断并清理临时文件，成功后
 * 原子 rename 到最终路径。原始文件名只用于提取安全扩展名，绝不参与落盘路径
 * （防路径穿越/碰撞）。
 *
 * 仅由 admin 的 nodejs 运行时 API 使用；对象存储后端为 V2，通过 BlobStore 接口预留。
 */

/** 随机文件名前缀：16 字节 → 32 hex。 */
const HEX_BYTES = 16;

/** 相对仓库根（pnpm-workspace.yaml 所在目录）定位，与 @cncopy/db resolveDbFile 同基准。 */
function findRepoRoot(start: string): string {
  let dir = path.resolve(start);
  for (let i = 0; i < 12; i++) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(start);
}

/** 解析 UPLOAD_ROOT：相对路径以仓库根为基准，缺省 ./data/uploads。 */
export function resolveUploadRoot(): string {
  const raw = (process.env.UPLOAD_ROOT ?? '').trim();
  const root = findRepoRoot(process.cwd());
  if (!raw) return path.join(root, 'data', 'uploads');
  return path.isAbsolute(raw) ? raw : path.resolve(root, raw);
}

/** 从原始文件名提取安全扩展名；非法返回空串（不落盘时忽略）。 */
function safeExtension(originalName: string): string {
  const base = path.basename(originalName.replace(/\\/g, '/'));
  const ext = path.extname(base).toLowerCase();
  if (!/^\.[a-z0-9][a-z0-9.-]{0,30}$/.test(ext)) return '';
  return ext;
}

export interface StoredBlob {
  fileName: string;
  localUrl: string;
  size: number;
  /** sha256 十六进制摘要。 */
  digest: string;
  contentType: string | null;
}

export interface PutStreamInput {
  projectId: number;
  /** 原始文件名，仅用于提取扩展名。 */
  originalName: string;
  contentType: string | null;
  /** 上传字节流（Node Readable 或任意 AsyncIterable<Uint8Array>）。 */
  stream: AsyncIterable<Uint8Array>;
  maxBytes: number;
}

export class UploadTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`upload exceeds ${maxBytes} bytes`);
    this.name = 'UploadTooLargeError';
  }
}

export interface BlobStore {
  readonly root: string;
  putStream(input: PutStreamInput): Promise<StoredBlob>;
  /** 将 local:// URL 解析为绝对磁盘路径；非法/越界返回 null。 */
  resolve(localUrl: string): string | null;
  /** 删除 local:// URL 对应文件；返回是否确实删除了文件。 */
  remove(localUrl: string): Promise<boolean>;
}

export class LocalDiskBlobStore implements BlobStore {
  readonly root: string;

  constructor(root?: string) {
    this.root = root ?? resolveUploadRoot();
  }

  private dirFor(projectId: number): string {
    return path.join(this.root, String(projectId));
  }

  resolve(localUrl: string): string | null {
    const parsed = parseLocalUrl(localUrl);
    if (!parsed) return null;
    const abs = path.resolve(this.dirFor(parsed.projectId), parsed.fileName);
    const rootAbs = path.resolve(this.root);
    if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) return null;
    return abs;
  }

  async putStream(input: PutStreamInput): Promise<StoredBlob> {
    const { projectId, originalName, contentType, stream, maxBytes } = input;
    const dir = this.dirFor(projectId);
    mkdirSync(dir, { recursive: true });

    const ext = safeExtension(originalName);
    const fileName = randomBytes(HEX_BYTES).toString('hex') + ext;
    const tmp = path.join(dir, `.tmp-${randomBytes(8).toString('hex')}`);
    const final = path.join(dir, fileName);

    const hash = createHash('sha256');
    const ws = createWriteStream(tmp);
    let size = 0;

    try {
      for await (const chunk of stream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buf.length;
        if (size > maxBytes) {
          throw new UploadTooLargeError(maxBytes);
        }
        hash.update(buf);
        if (!ws.write(buf)) {
          await once(ws, 'drain');
        }
      }
      ws.end();
      await finished(ws);
    } catch (err) {
      // 中断并等待底层写流关闭（释放文件句柄）后，再清理临时文件，
      // 避免 rmSync 与流内未完成的写盘竞态产生 ENOENT。
      ws.destroy();
      await new Promise<void>((resolve) => ws.once('close', resolve));
      rmSync(tmp, { force: true });
      throw err;
    }

    renameSync(tmp, final);

    return {
      fileName,
      localUrl: buildLocalUrl(projectId, fileName),
      size,
      digest: hash.digest('hex'),
      contentType,
    };
  }

  async remove(localUrl: string): Promise<boolean> {
    const abs = this.resolve(localUrl);
    if (!abs || !existsSync(abs)) return false;
    rmSync(abs, { force: true });
    return true;
  }
}
