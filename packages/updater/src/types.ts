export type PlatformKey = 'linux-amd64' | 'linux-arm64';

export interface ReleaseAssetInfo {
  name: string;
  sha256: string;
  size: number;
}

export interface ReleaseManifest {
  schemaVersion: 1;
  version: string;
  channel: string;
  minUpdaterVersion: string;
  publishedAt?: string;
  commit?: string;
  notes?: string;
  assets: Partial<Record<PlatformKey, ReleaseAssetInfo>>;
}

export interface ReleaseMetadata {
  version: string;
  tag: string;
  name: string;
  notes: string;
  publishedAt: string;
  prerelease: boolean;
  assets: Array<{
    name: string;
    size: number;
    downloadUrl: string;
  }>;
}

export interface UpdateProvider {
  getLatestRelease(channel: string): Promise<ReleaseMetadata | null>;
  getRelease(version: string): Promise<ReleaseMetadata | null>;
  downloadAsset(
    downloadUrl: string,
    destination: string,
    options?: { maxBytes?: number },
  ): Promise<void>;
}

export type UpdateTaskStatus =
  | 'idle'
  | 'downloading'
  | 'verifying'
  | 'extracting'
  | 'backing_up'
  | 'migrating'
  | 'switching'
  | 'restarting'
  | 'completed'
  | 'failed';

export interface RollbackSnapshot {
  name: string;
  sha256: string;
  createdAt: string;
}

export interface RollbackPreview {
  compatible: boolean;
  reason: string;
  snapshot: RollbackSnapshot | null;
  snapshotError: string;
}

export interface UpdateTaskState {
  id: string;
  action: 'apply' | 'rollback';
  targetVersion: string;
  fromVersion: string;
  status: UpdateTaskStatus;
  progress: number;
  message: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  backupPath?: string;
  checks?: Record<string, string>;
  restoreSnapshot?: RollbackSnapshot;
  safetyBackup?: string;
  restoredAt?: string;
}

export interface UpdateRuntimeState {
  schemaVersion: 1;
  currentVersion: string;
  previousVersion?: string;
  pendingVersion?: string;
  generation: number;
  crashCount: number;
  lastBootAt?: string;
  autoRolledBackFrom?: string;
  task?: UpdateTaskState;
}

export interface InstalledVersionInfo {
  version: string;
  dirName: string;
  isCurrent: boolean;
  isPrevious: boolean;
  installedAt?: string;
  commit?: string;
  hasWeb: boolean;
  hasAdmin: boolean;
  hasGateway: boolean;
}

export interface CheckUpdateResult {
  configured: boolean;
  currentVersion: string;
  platform: PlatformKey;
  latestVersion: string | null;
  updateAvailable: boolean;
  notes: string;
  publishedAt: string | null;
  requiresManualAction: boolean;
  reason?: string;
}

export interface VersionInfo {
  version: string;
  commit: string;
  platform: PlatformKey;
  runtimeDir: string;
  runtimeManaged: boolean;
  generation: number;
  previousVersion?: string;
  autoRolledBackFrom?: string;
}
