#!/usr/bin/env node
/**
 * 图片体积审计脚本（体验打磨项：图片链路优化前先摸清现状）。
 *
 * 产出三块报告，全部只读、不联网下载：
 *  1. 本地图片体积：扫描 apps/web/public 与 content/ 下的图片文件，列出 > 阈值(默认 200KB) 的候选。
 *  2. 站点 heroImage 填充情况：content/sites 下各站点的 site-content.json 的 heroImage 字段。
 *  3. 内容中的远程图片 URL：content/ 下 JSON 里出现的 http(s) 图片链接（需人工核对体积）。
 *
 * 用法：node scripts/audit-images.mjs [thresholdBytes]
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

// 仓库根 = 脚本所在目录的上一级（scripts/ → 仓库根），跨 Windows/Unix 正确解析盘符。
const ROOT = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const THRESHOLD = Number(process.argv[2]) || 200 * 1024;

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.svg', '.ico']);
const REMOTE_IMG_RE = /https?:\/\/[^\s"'<>]+?\.(?:png|jpe?g|webp|avif|gif|svg)(?:\?[^\s"'<>]*)?/gi;

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === '.next' || e.name === '.turbo') continue;
      walk(p, out);
    } else if (IMAGE_EXT.has(extname(e.name).toLowerCase())) {
      out.push(p);
    }
  }
  return out;
}

function fmt(n) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

// 1. 本地图片体积
console.log('=== 1. 本地图片体积（> ' + fmt(THRESHOLD) + '）===');
const local = walk(join(ROOT, 'apps/web/public')).concat(walk(join(ROOT, 'content')));
const big = local
  .map((p) => ({ p, size: statSync(p).size }))
  .filter((x) => x.size > THRESHOLD)
  .sort((a, b) => b.size - a.size);
if (big.length === 0) {
  console.log('  ✓ 未发现超阈值本地图片。');
} else {
  for (const x of big) {
    console.log(`  ${fmt(x.size).padStart(8)}  ${x.p.replace(ROOT + '/', '')}`);
  }
}
console.log(`  共扫描本地图片 ${local.length} 个。\n`);

// 2. heroImage 填充情况
console.log('=== 2. 站点 heroImage 填充情况 ===');
const sitesDir = join(ROOT, 'content/sites');
let sites;
try {
  sites = readdirSync(sitesDir);
} catch {
  sites = [];
}
for (const slug of sites) {
  const file = join(sitesDir, slug, 'site-content.json');
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const hero = data?.hero?.heroImage ?? data?.heroImage ?? '';
    const status = typeof hero === 'string' && hero.trim() ? `已配置: ${hero}` : '未配置(建议补一张首屏 hero 图，并确认 CLS 预留)';
    console.log(`  ${slug}: ${status}`);
  } catch {
    console.log(`  ${slug}: 读取失败`);
  }
}
console.log('');

// 3. 内容中的远程图片 URL
console.log('=== 3. 内容中的远程图片 URL（需人工核对体积）===');
let remoteCount = 0;
for (const slug of sites) {
  const file = join(sitesDir, slug, 'site-content.json');
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  const urls = [...new Set(raw.match(REMOTE_IMG_RE) ?? [])];
  if (urls.length === 0) continue;
  console.log(`  ${slug}:`);
  for (const u of urls) {
    remoteCount += 1;
    console.log(`    - ${u}`);
  }
}
if (remoteCount === 0) console.log('  ✓ 未在 content 中引用远程图片。');
console.log('');
console.log('提示：站点 logo / og:image 存于数据库 sites.logo_url 与 seo_json，本脚本不读库；如需审计请另用 sqlite 查询。');
