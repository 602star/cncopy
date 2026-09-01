#!/usr/bin/env node
// 生成内部 workspace 依赖方向图，归档到 docs/DEPENDENCY_GRAPH.md。
// 用法：node scripts/dependency-graph.mjs（在仓库根运行）

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const dirs = ['apps', 'packages', 'workers'];
const pkgs = [];

for (const d of dirs) {
  const base = join(root, d);
  if (!existsSync(base)) continue;
  for (const name of readdirSync(base)) {
    const pj = join(base, name, 'package.json');
    if (existsSync(pj)) pkgs.push(JSON.parse(readFileSync(pj, 'utf8')));
  }
}
pkgs.sort((a, b) => a.name.localeCompare(b.name));

const internalDeps = (p) => {
  const set = new Set();
  for (const k of ['dependencies', 'devDependencies']) {
    for (const [dep, v] of Object.entries(p[k] ?? {})) {
      if (v === 'workspace:*') set.add(dep);
    }
  }
  return [...set].sort();
};

const consumers = new Map();
for (const p of pkgs) {
  for (const dep of internalDeps(p)) {
    if (!consumers.has(dep)) consumers.set(dep, []);
    consumers.get(dep).push(p.name);
  }
}

const lines = [];
lines.push('# 依赖方向图（内部 workspace 依赖）');
lines.push('');
lines.push('> 由 `scripts/dependency-graph.mjs` 生成。仅列 `workspace:*` 内部依赖。');
lines.push('> 约定：`packages/shared` 与 `packages/seo` 为叶子包，不得依赖任何内部包（eslint 已强制 shared）。');
lines.push('');
lines.push('| 包 | 依赖的内部包 |');
lines.push('|---:|---|');
for (const p of pkgs) {
  const deps = internalDeps(p);
  lines.push(`| ${p.name} | ${deps.length ? deps.join(', ') : '—'} |`);
}
lines.push('');
lines.push('## 反向依赖检查');
lines.push('');

const leaf = pkgs.filter((p) => internalDeps(p).length === 0).map((p) => p.name);
lines.push(`**叶子包（不依赖任何内部包）**：${leaf.join('、')}。`);
lines.push('');
for (const name of ['@cncopy/shared', '@cncopy/seo', '@cncopy/db']) {
  const who = (consumers.get(name) ?? []).sort();
  lines.push(`**\`${name}\` 消费者**：${who.length ? who.join('、') : '（无）'}。`);
  lines.push('');
}

writeFileSync(join(root, 'docs', 'DEPENDENCY_GRAPH.md'), lines.join('\n') + '\n');
console.log('已写入 docs/DEPENDENCY_GRAPH.md');
