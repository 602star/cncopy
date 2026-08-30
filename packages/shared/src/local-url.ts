/**
 * 手动上传资产的 `local://` 内部标记编解码（纯逻辑，无 Node 依赖）。
 *
 * 约定：
 *  - 手动上传资产的 browser_download_url / UPLOAD distribution.url 存为
 *    `local://{projectId}/{fileName}`，其中 fileName 为 `{32hex}{ext}`，不含
 *    任何目录分隔符，落盘于 `{UPLOAD_ROOT}/{projectId}/{fileName}`。
 *  - 该 scheme 不是 http/https，`resolveGithubRedirectUrl` 因 `isSafeHttpUrl`
 *    拒绝而自动隐藏「GitHub 官方直链」；下载网关识别该前缀后直接读本地磁盘。
 *  - 编解码为纯函数，TS(admin/web) 与 Go(gateway) 各自实现、共享同一契约。
 */

export const LOCAL_SCHEME = 'local://';

export interface LocalUrl {
  projectId: number;
  fileName: string;
}

/** 校验 fileName 为安全落盘段：非空、无空白、非 . / ..、不含路径分隔符与控制字符。 */
export function isSafeLocalFileName(name: string): boolean {
  if (!name || name !== name.trim()) return false;
  if (name === '.' || name === '..') return false;
  if (name.includes('/') || name.includes('\\')) return false;
  for (const ch of name) {
    if (ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f) return false;
  }
  return true;
}

/** 由 projectId + 文件名构造 local:// URL。 */
export function buildLocalUrl(projectId: number, fileName: string): string {
  return `${LOCAL_SCHEME}${projectId}/${fileName}`;
}

/**
 * 解析 local:// URL 为 { projectId, fileName }。
 * 任一字段非法（scheme 不符、projectId 非正整数、fileName 不安全）返回 null。
 */
export function parseLocalUrl(url: string | null | undefined): LocalUrl | null {
  if (typeof url !== 'string') return null;
  if (!url.startsWith(LOCAL_SCHEME)) return null;

  const rest = url.slice(LOCAL_SCHEME.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) return null;

  const projectIdStr = rest.slice(0, slash);
  const fileName = rest.slice(slash + 1);
  if (!/^\d+$/.test(projectIdStr)) return null;

  const projectId = Number(projectIdStr);
  if (!Number.isSafeInteger(projectId) || projectId <= 0) return null;
  if (!isSafeLocalFileName(fileName)) return null;

  return { projectId, fileName };
}

/** 是否为 local:// 内部标记（快速判断，不校验内容）。 */
export function isLocalUrl(url: string | null | undefined): boolean {
  return typeof url === 'string' && url.startsWith(LOCAL_SCHEME);
}
