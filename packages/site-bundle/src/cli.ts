import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDb, createPool, projects, sites, upsertSiteContentJson } from '@cncopy/db';
import { exportSiteBundle, serializeSiteBundle } from './export';
import { importSiteBundle, type OnConflictMode } from './import';
import { validateSiteBundle } from './validate';
import { contentSlug, readSiteContentFile } from './io';
import { serializeSiteContent } from './content';

/**
 * site-bundle CLI(§6.1)。
 *
 * 用法:
 *   tsx src/cli.ts export    <domainOrId> [--out file.json]
 *   tsx src/cli.ts import    <file.json>  [--on-conflict error|update]
 *   tsx src/cli.ts validate  <file.json>
 *   tsx src/cli.ts template  [--out file.json]
 *   tsx src/cli.ts content-backfill
 *
 * 通过根 package.json 便捷脚本调用: pnpm site:export / import / validate / template。
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const templatePath = path.join(here, '..', 'assets', 'template.site-bundle.json');

/** 从 cwd(经 pnpm --filter 后为 package 目录)向上定位仓库根。 */
function findRepoRoot(start: string): string {
  let dir = path.resolve(start);
  for (let i = 0; i < 12; i += 1) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(start);
}

/** 相对路径统一以仓库根为基准(与 @cncopy/db 的 resolveDbFile 语义一致)。 */
function repoResolve(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(findRepoRoot(process.cwd()), p);
}

function usage(): string {
  return [
    '用法:',
    '  site:export   <domainOrId> [--out file.json]',
    '  site:import   <file.json>  [--on-conflict error|update]',
    '  site:validate <file.json>',
    '  site:template [--out file.json]',
    '  site:content-backfill',
  ].join('\n');
}

function parseArgv(args: string[]): { positional: string[]; out?: string; onConflict?: OnConflictMode } {
  const positional: string[] = [];
  let out: string | undefined;
  let onConflict: OnConflictMode | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === '--') continue; // 跳过 pnpm 注入的 `--` 参数分隔符
    if (a === '--out') {
      out = args[i + 1];
      i += 1;
    } else if (a === '--on-conflict') {
      const v = args[i + 1];
      if (v === 'error' || v === 'update') onConflict = v;
      else throw new Error(`无效 --on-conflict: ${v}(应为 error|update)`);
      i += 1;
    } else if (a.startsWith('--out=')) {
      out = a.slice('--out='.length);
    } else if (a.startsWith('--on-conflict=')) {
      const v = a.slice('--on-conflict='.length);
      if (v === 'error' || v === 'update') onConflict = v;
      else throw new Error(`无效 --on-conflict: ${v}(应为 error|update)`);
    } else {
      positional.push(a);
    }
  }
  return { positional, out, onConflict };
}

function output(text: string, out?: string): void {
  if (out) {
    const abs = repoResolve(out);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf-8');
    console.log(`written: ${abs}`);
  } else {
    process.stdout.write(text);
  }
}

async function cmdExport(args: string[]): Promise<void> {
  const { positional, out } = parseArgv(args);
  const ref = positional[0];
  if (!ref) throw new Error('export 需要 domain 或 siteId');

  const pool = createPool();
  try {
    const db = createDb(pool);
    const n = Number(ref);
    const bundle = await exportSiteBundle(
      db,
      Number.isInteger(n) ? { siteId: n } : { domain: ref },
      'cli',
    );
    output(serializeSiteBundle(bundle), out);
  } finally {
    pool.close();
  }
}

function cmdImport(args: string[]): void {
  const { positional, onConflict } = parseArgv(args);
  const file = positional[0];
  if (!file) throw new Error('import 需要 bundle 文件路径');

  const raw = JSON.parse(readFileSync(repoResolve(file), 'utf8')) as unknown;
  const valid = validateSiteBundle(raw);
  if (!valid.ok) {
    console.error('校验失败:');
    for (const e of valid.errors) console.error(`  ${e.path}: ${e.message}`);
    process.exitCode = 1;
    return;
  }

  const pool = createPool();
  try {
    const db = createDb(pool);
    const result = importSiteBundle(db, valid.bundle, { onConflict });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    pool.close();
  }
}

function cmdValidate(args: string[]): void {
  const { positional } = parseArgv(args);
  const file = positional[0];
  if (!file) throw new Error('validate 需要 bundle 文件路径');

  const raw = JSON.parse(readFileSync(repoResolve(file), 'utf8')) as unknown;
  const result = validateSiteBundle(raw);
  if (!result.ok) {
    console.error('校验失败:');
    for (const e of result.errors) console.error(`  ${e.path}: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const b = result.bundle;
  console.log(
    JSON.stringify({
      ok: true,
      project: b.project.key,
      site: b.site.domain,
      hosts: b.hosts.length,
      faq: b.content.faq.length,
      features: b.content.home.features.length,
    }),
  );
}

function cmdTemplate(args: string[]): void {
  const { out } = parseArgv(args);
  const text = readFileSync(templatePath, 'utf8');
  output(text, out);
}

/**
 * content-backfill：把 `content/sites/**` 存量内容一次性导入 `site_contents` 表。
 * 用于「内容入 DB」迁移；文件系统仍作为回滚副本（双写由 admin 内容保存路径承担）。
 * 注意：重复运行会用文件内容覆盖 DB 记录（文件被当作最近一次回滚副本），属幂等收敛。
 */
async function cmdContentBackfill(): Promise<void> {
  const pool = createPool();
  try {
    const db = createDb(pool);
    const siteRows = await db
      .select({ id: sites.id, domain: sites.domain, slug: sites.slug, project_id: sites.project_id })
      .from(sites);
    const projRows = await db.select({ id: projects.id, key: projects.key }).from(projects);
    const keyById = new Map(projRows.map((p) => [p.id, p.key]));

    let imported = 0;
    let failed = 0;
    for (const s of siteRows) {
      const slug = contentSlug(s.slug, keyById.get(s.project_id) ?? String(s.id));
      try {
        const content = readSiteContentFile(slug);
        await upsertSiteContentJson(db, s.id, serializeSiteContent(content));
        imported += 1;
        console.log(`[ok] #${s.id} ${s.domain} <- ${slug}`);
      } catch (e) {
        failed += 1;
        console.error(`[fail] #${s.id} ${s.domain}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    console.log(JSON.stringify({ imported, failed, total: siteRows.length }));
    if (failed > 0) process.exitCode = 1;
  } finally {
    pool.close();
  }
}

async function main(): Promise<void> {
  const sub = process.argv[2];
  const rest = process.argv.slice(3);
  switch (sub) {
    case 'export':
      await cmdExport(rest);
      break;
    case 'import':
      cmdImport(rest);
      break;
    case 'validate':
      cmdValidate(rest);
      break;
    case 'template':
      cmdTemplate(rest);
      break;
    case 'content-backfill':
      await cmdContentBackfill();
      break;
    default:
      console.error(`未知子命令: ${sub ?? '(none)'}\n\n${usage()}`);
      process.exitCode = 2;
  }
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
