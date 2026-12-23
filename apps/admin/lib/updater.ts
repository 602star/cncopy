import { SystemUpdater } from '@cncopy/updater';
import { SETTINGS_KEYS } from '@cncopy/db';
import { getSetting } from './settings';

/**
 * 构造 SystemUpdater 实例，优先读取数据库 settings 表中的更新通道与保留版本数，
 * 未配置时自动回退环境变量与默认值。
 */
export async function createSystemUpdater(): Promise<SystemUpdater> {
  const [rawChannel, rawKeep] = await Promise.all([
    getSetting(SETTINGS_KEYS.UPDATE_CHANNEL),
    getSetting(SETTINGS_KEYS.UPDATE_KEEP_RELEASES),
  ]);
  const channel =
    rawChannel.trim() === 'prerelease' || rawChannel.trim() === 'stable'
      ? rawChannel.trim()
      : undefined;
  const keepNum = Number(rawKeep);
  const keepReleases =
    Number.isInteger(keepNum) && keepNum >= 2 && keepNum <= 20 ? keepNum : undefined;
  return new SystemUpdater({
    ...(channel ? { channel } : {}),
    ...(keepReleases ? { keepReleases } : {}),
  });
}
