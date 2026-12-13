import { SystemUpdater } from '@cncopy/updater';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/**
 * 返回当前实际运行版本与构建标识（不含敏感凭据或宿主机私密路径），
 * 供后台更新重启后轮询核对版本是否生效（需管理员会话鉴权）。
 */
export const GET = defineApi({
  handler: () => {
    const updater = new SystemUpdater();
    const info = updater.getVersionInfo();
    return ok({
      version: info.version,
      commit: info.commit,
      platform: info.platform,
      runtimeManaged: info.runtimeManaged,
      generation: info.generation,
      previousVersion: info.previousVersion ?? null,
      autoRolledBackFrom: info.autoRolledBackFrom ?? null,
    });
  },
});
