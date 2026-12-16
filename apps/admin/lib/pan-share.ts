import type { PanProvider } from '@cncopy/shared/enums';
import { isSafeHttpUrl } from '@cncopy/shared/redirect';

// 只用于浏览器快捷入口和类型提示，不改变服务端巡检域名范围。每组首项为网盘首页。
const hosts: Partial<Record<PanProvider, string[]>> = {
  QUARK: ['pan.quark.cn'],
  BAIDU: ['pan.baidu.com', 'yun.baidu.com'],
  ALIYUN: ['www.alipan.com', 'alipan.com', 'www.aliyundrive.com', 'aliyundrive.com'],
  UC: ['drive.uc.cn'],
  GUANGYA: ['www.guangyapan.com', 'guangyapan.com', 'pan.guangyapan.com'],
  WUKONG: ['pan.wkbrowser.com'],
  XUNLEI: ['pan.xunlei.com'],
  TERABOX: ['www.terabox.com', 'terabox.com'],
};

export function panHome(provider: PanProvider) {
  const host = hosts[provider]?.[0];
  return host ? 'https://' + host + '/' : null;
}

export function validPanUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^https?:\/\/[^/\s\\]/i.test(value) &&
    !/[\s\\]/.test(value) &&
    value.match(/https?:\/\//gi)?.length === 1 &&
    isSafeHttpUrl(value)
  );
}

type Share = { url: string; provider?: PanProvider; code?: string };
export function parsePanShare(text: string): Share | { error: string } {
  if ((text.match(/https?:\/\//gi)?.length ?? 0) > 1) {
    return { error: '检测到多个链接，请每次只粘贴一条分享。' };
  }
  // 某些客户端复制的文案在地址和提取码之间没有空格。
  const content = text.trim().replace(/(提取码|访问码|密码|口令)\s*[:：]/g, ' $1：');
  const match = content.match(/https?:\/\/[^\s<>"“”「」【】（），。；！、]+/i);
  const url = match?.[0]
    .replace(/[.,;]+$/, '')
    .replace(/\)$/, (end) => (match[0].includes('(') ? end : ''));
  if (!validPanUrl(url)) return { error: '请填写完整的 http 或 https 分享链接。' };

  const { hostname, searchParams } = new URL(url);
  const provider = (Object.keys(hosts) as PanProvider[]).find((p) => hosts[p]?.includes(hostname));
  // 只从分享文案和明确的密码参数提取，避免将 URL 中的文件名或令牌当作提取码。
  const label = content
    .replace(url, ' ')
    .match(/(?:提取码|访问码|密码|口令|\bpasscode\b|\bpassword\b)\s*[:：=]?\s*([a-z0-9_-]+)/i);
  const code = label?.[1] || searchParams.get('pwd') || searchParams.get('password') || undefined;
  return { url, provider, code };
}

// 每个含链接的行开始一条分享，跟在链接后的独立提取码行归入同一条。
// 不拆分同一行的多个地址，避免将某个密码配给错误的链接。
export function parsePanBatch(text: string) {
  const blocks: string[] = [];
  for (const line of text.trim().split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (
      !blocks.length ||
      (/https?:\/\//i.test(line) && /https?:\/\//i.test(blocks[blocks.length - 1]!))
    )
      blocks.push(line);
    else blocks[blocks.length - 1] += '\n' + line;
  }
  return blocks.map(parsePanShare);
}
