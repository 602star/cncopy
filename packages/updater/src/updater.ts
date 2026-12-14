import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveDbFile, snapshotDbTo } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';
import { safeExtractTarGzAsync } from './archive';

const execFileAsync = promisify(execFile);
import {
  compareSemver,
  detectPlatform,
  normalizeVersion,
  parseSemver,
  sha256File,
  verifyManifestSignature,
} from './crypto';
import { GitHubReleaseProvider } from './provider';
import {
  acquireUpdateLock,
  atomicSwitchCurrent,
  ensureRuntimeLayout,
  listInstalledVersions,
  pruneOldReleases,
  readUpdateState,
  writeUpdateState,
} from './runtime';
import type {
  CheckUpdateResult,
  InstalledVersionInfo,
  PlatformKey,
  ReleaseManifest,
  RollbackPreview,
  UpdateProvider,
  UpdateRuntimeState,
  UpdateTaskState,
  VersionInfo,
} from './types';

const logger = createLogger('updater');

export interface SystemUpdaterConfig {
  runtimeDir: string;
  currentVersion: string;
  currentCommit: string;
  platform: PlatformKey;
  channel: string;
  publicKeysPem: string[];
  keepReleases: number;
  provider: UpdateProvider | null;
  onRestartRequested?: () => void;
  /** 可注入用于单测；默认使用 @cncopy/db 的 snapshotDbTo。 */
  backupDatabase?: (version: string) => Promise<string | undefined>;
  checkRollbackDatabase?: (dirName: string) => Promise<RollbackPreview>;
  /** 可注入用于单测；默认执行新版本中的 admin/run-migrate.mjs。 */
  runReleaseMigrations?: (releaseDir: string) => Promise<void>;
}

/**
 * 加载镜像内置或环境变量配置的 Ed25519 公钥列表（支持多把公钥轮换）。
 */
export function loadTrustedPublicKeys(): string[] {
  const keys: string[] = [];
  const envKey = (process.env.UPDATE_PUBLIC_KEY ?? '').trim();
  if (envKey) {
    keys.push(envKey.replace(/\\n/g, '\n'));
  }

  const keyFile = (process.env.UPDATE_PUBLIC_KEY_FILE ?? '/app/update-public-key.pem').trim();
  if (keyFile && existsSync(keyFile)) {
    const content = readFileSync(keyFile, 'utf8').trim();
    if (content) {
      // 支持单个 PEM 或 JSON 数组（密钥轮换）
      if (content.startsWith('[')) {
        try {
          const parsed = JSON.parse(content) as unknown[];
          for (const item of parsed) {
            if (typeof item === 'string' && item.trim()) keys.push(item.trim());
          }
        } catch {
          // ignore malformed JSON
        }
      } else {
        keys.push(content);
      }
    }
  }
  return keys;
}

export function createDefaultUpdater(overrides?: Partial<SystemUpdaterConfig>): SystemUpdaterConfig {
  const runtimeDir = (process.env.APP_RUNTIME_DIR ?? '/app/runtime').trim();
  const repoSlug = (process.env.UPDATE_GITHUB_REPO ?? '').trim();
  let provider: UpdateProvider | null = null;
  if (repoSlug.includes('/')) {
    const [owner, repo] = repoSlug.split('/', 2);
    if (owner && repo) {
      const apiBaseUrl = (process.env.UPDATE_GITHUB_API_URL ?? '').trim() || undefined;
      provider = new GitHubReleaseProvider({ owner, repo, apiBaseUrl });
    }
  }

  let currentVersion = (process.env.APP_VERSION ?? '').trim();
  let currentCommit = (process.env.APP_COMMIT ?? 'dev').trim();
  const metaPath = path.join(runtimeDir, 'current', 'meta.json');
  if (existsSync(metaPath)) {
    try {
      const meta = JSON.parse(readFileSync(metaPath, 'utf8')) as {
        version?: string;
        commit?: string;
      };
      // 持久化 runtime/current/meta.json 代表 Web 一键更新后的真实运行版本，
      // 必须优先于镜像构建期固化的 ENV APP_VERSION。
      if (meta.version) currentVersion = meta.version;
      if (meta.commit) currentCommit = meta.commit;
    } catch {
      // ignore
    }
  }
  if (!currentVersion) currentVersion = '0.1.0';

  return {
    runtimeDir,
    currentVersion: normalizeVersion(currentVersion),
    currentCommit,
    platform: detectPlatform(),
    channel: (process.env.UPDATE_CHANNEL ?? 'stable').trim() || 'stable',
    publicKeysPem: loadTrustedPublicKeys(),
    keepReleases: Math.max(2, Number(process.env.UPDATE_KEEP_RELEASES ?? '3') || 3),
    provider,
    ...overrides,
  };
}

export class SystemUpdater {
  private readonly cfg: SystemUpdaterConfig;

  constructor(config?: Partial<SystemUpdaterConfig>) {
    this.cfg = createDefaultUpdater(config);
  }

  getVersionInfo(): VersionInfo {
    const runtimeManaged = existsSync(path.join(this.cfg.runtimeDir, 'current'));
    const state = readUpdateState(this.cfg.runtimeDir, this.cfg.currentVersion);
    return {
      version: this.cfg.currentVersion,
      commit: this.cfg.currentCommit,
      platform: this.cfg.platform,
      runtimeDir: this.cfg.runtimeDir,
      runtimeManaged,
      generation: state.generation,
      previousVersion: state.previousVersion,
      autoRolledBackFrom: state.autoRolledBackFrom,
    };
  }

  getStatus(): UpdateRuntimeState {
    return readUpdateState(this.cfg.runtimeDir, this.cfg.currentVersion);
  }

  listVersions(): InstalledVersionInfo[] {
    return listInstalledVersions(this.cfg.runtimeDir);
  }

  async checkForUpdate(channel = this.cfg.channel): Promise<CheckUpdateResult> {
    if (!this.cfg.provider) {
      return {
        configured: false,
        currentVersion: this.cfg.currentVersion,
        platform: this.cfg.platform,
        latestVersion: null,
        updateAvailable: false,
        notes: '',
        publishedAt: null,
        requiresManualAction: false,
        reason: '未配置 UPDATE_GITHUB_REPO，无法检查远程更新',
      };
    }

    const latest = await this.cfg.provider.getLatestRelease(channel);
    if (!latest) {
      return {
        configured: true,
        currentVersion: this.cfg.currentVersion,
        platform: this.cfg.platform,
        latestVersion: null,
        updateAvailable: false,
        notes: '',
        publishedAt: null,
        requiresManualAction: false,
        reason: '当前发布源暂无可用版本',
      };
    }

    if (!parseSemver(latest.version) || !parseSemver(this.cfg.currentVersion)) {
      return {
        configured: true,
        currentVersion: this.cfg.currentVersion,
        platform: this.cfg.platform,
        latestVersion: latest.version,
        updateAvailable: false,
        notes: latest.notes,
        publishedAt: latest.publishedAt || null,
        requiresManualAction: true,
        reason: '版本号不符合 SemVer 规范，请人工核对',
      };
    }

    const cmp = compareSemver(latest.version, this.cfg.currentVersion);
    return {
      configured: true,
      currentVersion: this.cfg.currentVersion,
      platform: this.cfg.platform,
      latestVersion: latest.version,
      updateAvailable: cmp > 0,
      notes: latest.notes,
      publishedAt: latest.publishedAt || null,
      requiresManualAction: false,
    };
  }

  /**
   * 同步/异步执行更新任务。默认在后台异步执行并持久化进度，不阻塞 HTTP 请求。
   */
  async startApplyUpdate(
    targetVersion?: string,
    options?: { waitForCompletion?: boolean; allowSameVersion?: boolean },
  ): Promise<UpdateTaskState> {
    if (!this.cfg.provider) {
      throw new Error('UPDATE_GITHUB_REPO is not configured');
    }
    if (!this.cfg.publicKeysPem.length) {
      throw new Error('No trusted Ed25519 public key configured for manifest verification');
    }

    const lock = acquireUpdateLock(this.cfg.runtimeDir);
    const taskId = crypto.randomUUID();
    const initialTask: UpdateTaskState = {
      id: taskId,
      action: 'apply',
      targetVersion: targetVersion ? normalizeVersion(targetVersion) : 'latest',
      fromVersion: this.cfg.currentVersion,
      status: 'downloading',
      progress: 5,
      message: '正在获取发布元数据…',
      startedAt: new Date().toISOString(),
    };

    const persistTask = (patch: Partial<UpdateTaskState>, statePatch?: Partial<UpdateRuntimeState>) => {
      const current = readUpdateState(this.cfg.runtimeDir, this.cfg.currentVersion);
      const nextTask: UpdateTaskState = {
        ...(current.task?.id === taskId ? current.task : initialTask),
        ...patch,
      };
      writeUpdateState(this.cfg.runtimeDir, {
        ...current,
        ...statePatch,
        task: nextTask,
      });
      return nextTask;
    };

    try {
      this.ensureIdle();
      persistTask(initialTask);
    } catch (err) {
      lock.release();
      throw err;
    }

    const run = async (): Promise<UpdateTaskState> => {
      const workDir = path.join(this.cfg.runtimeDir, 'tmp', `update-${taskId}`);
      try {
        ensureRuntimeLayout(this.cfg.runtimeDir);
        mkdirSync(workDir, { recursive: true });

        const release = targetVersion
          ? await this.cfg.provider!.getRelease(targetVersion)
          : await this.cfg.provider!.getLatestRelease(this.cfg.channel);
        if (!release) {
          throw new Error(`Release not found: ${targetVersion ?? 'latest'}`);
        }

        const resolvedVersion = normalizeVersion(release.version);
        if (!parseSemver(resolvedVersion)) {
          throw new Error(`Invalid release version: ${resolvedVersion}`);
        }
        if (
          !options?.allowSameVersion &&
          parseSemver(this.cfg.currentVersion) &&
          compareSemver(resolvedVersion, this.cfg.currentVersion) <= 0
        ) {
          throw new Error(
            `Target version ${resolvedVersion} is not newer than current ${this.cfg.currentVersion}`,
          );
        }

        persistTask({
          targetVersion: resolvedVersion,
          progress: 15,
          message: `正在下载 v${resolvedVersion} 清单与签名…`,
        });

        const manifestAsset = release.assets.find((a) => a.name === 'manifest.json');
        const sigAsset = release.assets.find((a) => a.name === 'manifest.json.sig');
        if (!manifestAsset || !sigAsset) {
          throw new Error('Release is missing manifest.json or manifest.json.sig');
        }

        const manifestPath = path.join(workDir, 'manifest.json');
        const sigPath = path.join(workDir, 'manifest.json.sig');
        await this.cfg.provider!.downloadAsset(manifestAsset.downloadUrl, manifestPath, {
          maxBytes: 1024 * 1024,
        });
        await this.cfg.provider!.downloadAsset(sigAsset.downloadUrl, sigPath, {
          maxBytes: 64 * 1024,
        });

        persistTask({
          status: 'verifying',
          progress: 25,
          message: '正在验证 Ed25519 发布签名…',
        });

        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as ReleaseManifest;
        const signature = readFileSync(sigPath, 'utf8').trim();
        if (manifest.schemaVersion !== 1) {
          throw new Error(`Unsupported manifest schemaVersion: ${String(manifest.schemaVersion)}`);
        }
        if (normalizeVersion(manifest.version) !== resolvedVersion) {
          throw new Error(
            `Manifest version mismatch: expected ${resolvedVersion}, got ${manifest.version}`,
          );
        }
        if (!verifyManifestSignature(manifest, signature, this.cfg.publicKeysPem)) {
          throw new Error('Manifest Ed25519 signature verification failed');
        }

        const platformAsset = manifest.assets[this.cfg.platform];
        if (!platformAsset) {
          throw new Error(`Release does not contain package for platform ${this.cfg.platform}`);
        }
        const remotePkg = release.assets.find((a) => a.name === platformAsset.name);
        if (!remotePkg) {
          throw new Error(`Release asset missing on provider: ${platformAsset.name}`);
        }

        persistTask({
          status: 'downloading',
          progress: 35,
          message: `正在下载更新包 ${platformAsset.name}…`,
        });

        const archivePath = path.join(workDir, platformAsset.name);
        await this.cfg.provider!.downloadAsset(remotePkg.downloadUrl, archivePath, {
          maxBytes: Math.max(platformAsset.size * 2, 512 * 1024 * 1024),
        });

        persistTask({
          status: 'verifying',
          progress: 60,
          message: '正在校验安装包 SHA256 摘要…',
        });

        const actualSha256 = await sha256File(archivePath);
        if (actualSha256.toLowerCase() !== platformAsset.sha256.toLowerCase()) {
          throw new Error(
            `SHA256 mismatch: expected ${platformAsset.sha256}, got ${actualSha256}`,
          );
        }

        persistTask({
          status: 'extracting',
          progress: 70,
          message: '正在安全解压并校验目录结构…',
        });

        const stageDir = path.join(workDir, 'unpacked');
        await safeExtractTarGzAsync(archivePath, stageDir);

        // 校验必需产物
        const adminEntry = path.join(stageDir, 'admin', 'apps', 'admin', 'server.js');
        const webEntry = path.join(stageDir, 'web', 'apps', 'web', 'server.js');
        if (!existsSync(adminEntry) || !existsSync(webEntry)) {
          throw new Error('Release package missing required admin or web standalone server.js');
        }

        if (existsSync(path.join(this.cfg.runtimeDir, 'image-id'))) {
          const meta = JSON.parse(readFileSync(path.join(stageDir, 'meta.json'), 'utf8'));
          if (meta.version !== resolvedVersion) throw new Error('Release version does not match signed manifest');
          for (const entry of ['gateway/gateway', 'meta.json', 'admin/apps/admin/run-migrate.mjs']) {
            if (!existsSync(path.join(stageDir, entry))) throw new Error(`Release package missing ${entry}`);
          }
        }

        // 若目标版本目录已存在（例如 allowSameVersion 重装当前版本），使用独立后缀目录避免原地删除正在运行的 current 目录
        let releaseDirName = `v${resolvedVersion}`;
        let finalReleaseDir = path.join(this.cfg.runtimeDir, 'releases', releaseDirName);
        if (existsSync(finalReleaseDir)) {
          releaseDirName = `v${resolvedVersion}-${taskId.slice(0, 8)}`;
          finalReleaseDir = path.join(this.cfg.runtimeDir, 'releases', releaseDirName);
        }
        renameSync(stageDir, finalReleaseDir);

        // 保留宿主机持久化 /app/content 挂载，避免更新包覆盖用户站点内容
        const sharedContentDir = (process.env.APP_CONTENT_DIR ?? '/app/content').trim();
        if (sharedContentDir && existsSync(sharedContentDir)) {
          for (const svc of ['admin', 'web']) {
            const svcContent = path.join(finalReleaseDir, svc, 'content');
            if (existsSync(svcContent)) {
              rmSync(svcContent, { recursive: true, force: true });
            }
            symlinkSync(sharedContentDir, svcContent);
          }
        }

        persistTask({
          status: 'backing_up',
          progress: 80,
          message: '正在创建更新前 SQLite 数据库快照…',
        });

        const backupPath = await this.performPreUpdateBackup(resolvedVersion);

        persistTask({
          status: 'migrating',
          progress: 88,
          message: '正在执行新版本数据库迁移…',
          backupPath,
        });

        await this.performReleaseMigrations(finalReleaseDir);

        persistTask({
          status: 'switching',
          progress: 94,
          message: '正在原子切换运行时版本…',
        });

        const prevState = readUpdateState(this.cfg.runtimeDir, this.cfg.currentVersion);
        atomicSwitchCurrent(this.cfg.runtimeDir, releaseDirName);
        pruneOldReleases(this.cfg.runtimeDir, this.cfg.keepReleases);

        const nextGeneration = prevState.generation + 1;
        const doneTask = persistTask(
          {
            status: 'restarting',
            progress: 96,
            message: `已安装 v${resolvedVersion}，正在重启服务生效…`,
            backupPath,
          },
          {
            previousVersion: this.cfg.currentVersion,
            currentVersion: resolvedVersion,
            pendingVersion: resolvedVersion,
            generation: nextGeneration,
            crashCount: 0,
            autoRolledBackFrom: undefined,
          },
        );

        logger.info('update_applied_scheduling_restart', {
          from: this.cfg.currentVersion,
          to: resolvedVersion,
          generation: nextGeneration,
        });

        this.scheduleRestart();
        return doneTask;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logger.error('update_apply_failed', { taskId, error: message });
        return persistTask({
          status: 'failed',
          message: `更新失败：${message}`,
          error: message,
          finishedAt: new Date().toISOString(),
        });
      } finally {
        rmSync(workDir, { recursive: true, force: true });
        lock.release();
      }
    };

    if (options?.waitForCompletion) {
      return await run();
    }
    void run();
    return initialTask;
  }

  /**
   * 手动回滚到已安装的某个历史版本。
   */
  private rollbackTarget(targetVersion: string): InstalledVersionInfo {
    const clean = normalizeVersion(targetVersion);
    const installed = this.listVersions();
    const target = installed.find((v) => v.dirName === targetVersion)
      ?? installed.find((v) => v.version === clean && v.isPrevious)
      ?? installed.find((v) => v.version === clean);
    if (!target) {
      throw new Error(`Installed release not found: ${targetVersion}`);
    }
    if (!target.hasAdmin || !target.hasWeb || (!target.hasGateway && existsSync(path.join(this.cfg.runtimeDir, 'image-id')))) {
      throw new Error(`Target release ${target.dirName} is incomplete and cannot be rolled back`);
    }

    if (target.isCurrent) throw new Error('不能回滚到当前运行版本');
    return target;
  }

  private ensureIdle(): void {
    const task = this.getStatus().task;
    if (task?.status === 'restarting') throw new Error('Service verification in progress');
  }

  async previewRollback(targetVersion: string): Promise<RollbackPreview> {
    const target = this.rollbackTarget(targetVersion);
    if (this.cfg.checkRollbackDatabase) return this.cfg.checkRollbackDatabase(target.dirName);
    const controller = process.env.CNCOPY_RUNTIME_CONTROL;
    if (!controller || !existsSync(controller)) {
      throw new Error('请先更新 Docker 启动脚本以启用数据库兼容性检查');
    }
    try {
      const { stdout } = await execFileAsync('python3', [controller, 'preview', target.dirName], {
        env: { ...process.env, APP_RUNTIME_DIR: this.cfg.runtimeDir },
        timeout: 120_000,
      });
      return JSON.parse(stdout) as RollbackPreview;
    } catch {
      throw new Error('无法验证目标版本的迁移文件或数据库，请检查版本完整性');
    }
  }

  async startRollback(targetVersion: string, restoreSha256?: string): Promise<UpdateTaskState> {
    const lock = acquireUpdateLock(this.cfg.runtimeDir);
    try {
      this.ensureIdle();
      const target = this.rollbackTarget(targetVersion);
      const preview = await this.previewRollback(target.dirName);
      if (restoreSha256 !== undefined) {
        if (!preview.snapshot || preview.snapshot.sha256 !== restoreSha256) {
          throw new Error('快照已变更或不可用，请重新检查');
        }
      } else if (!preview.compatible) {
        throw new Error('当前数据库无法保留：' + preview.reason);
      }
      const prevState = readUpdateState(this.cfg.runtimeDir, this.cfg.currentVersion);
      atomicSwitchCurrent(this.cfg.runtimeDir, target.dirName);

      const nextGeneration = prevState.generation + 1;
      const task: UpdateTaskState = {
        id: crypto.randomUUID(),
        action: 'rollback',
        targetVersion: target.version,
        fromVersion: this.cfg.currentVersion,
        status: 'restarting',
        progress: 96,
        message: `正在回滚到 v${target.version}，等待服务验收…`,
        startedAt: new Date().toISOString(),
        restoreSnapshot: restoreSha256 !== undefined ? preview.snapshot! : undefined,
      };

      writeUpdateState(this.cfg.runtimeDir, {
        ...prevState,
        previousVersion: this.cfg.currentVersion,
        currentVersion: target.version,
        pendingVersion: undefined,
        generation: nextGeneration,
        crashCount: 0,
        task,
      });

      logger.info('rollback_applied_scheduling_restart', {
        from: this.cfg.currentVersion,
        to: target.version,
        generation: nextGeneration,
      });

      this.scheduleRestart();
      return task;
    } finally {
      lock.release();
    }
  }

  /**
   * 触发优雅重启（递增 generation 让 web/gateway 同步重启，并安排当前进程退出交由 Docker 拉起）。
   */
  requestRestart(): { generation: number } {
    this.ensureIdle();
    if (existsSync(path.join(this.cfg.runtimeDir, 'update.lock'))) throw new Error('Update in progress');
    const prevState = readUpdateState(this.cfg.runtimeDir, this.cfg.currentVersion);
    const nextGeneration = prevState.generation + 1;
    if (existsSync(this.cfg.runtimeDir)) {
      writeUpdateState(this.cfg.runtimeDir, {
        ...prevState,
        generation: nextGeneration,
      });
    }
    this.scheduleRestart();
    return { generation: nextGeneration };
  }

  private scheduleRestart(): void {
    if (this.cfg.onRestartRequested) {
      this.cfg.onRestartRequested();
      return;
    }
    const timer = setTimeout(() => {
      logger.info('exiting_for_container_restart');
      process.exit(0);
    }, 1200);
    timer.unref();
  }

  private async performPreUpdateBackup(targetVersion: string): Promise<string | undefined> {
    if (this.cfg.backupDatabase) {
      return await this.cfg.backupDatabase(targetVersion);
    }
    const dbFile = resolveDbFile();
    if (dbFile === ':memory:' || !existsSync(dbFile)) return undefined;
    const backupDir = path.join(path.dirname(dbFile), 'backups');
    mkdirSync(backupDir, { recursive: true });
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = path.join(backupDir, `pre-update-v${targetVersion}-${ts}.db`);
    await snapshotDbTo(dest);
    return dest;
  }

  private async performReleaseMigrations(releaseDir: string): Promise<void> {
    if (this.cfg.runReleaseMigrations) {
      await this.cfg.runReleaseMigrations(releaseDir);
      return;
    }
    const migrateScript = path.join(releaseDir, 'admin', 'apps', 'admin', 'run-migrate.mjs');
    if (!existsSync(migrateScript)) {
      throw new Error(`New release missing migration script: ${migrateScript}`);
    }
    await execFileAsync(process.execPath, [migrateScript], {
      cwd: path.join(releaseDir, 'admin'),
      env: process.env,
      timeout: 120_000,
    });
  }
}
