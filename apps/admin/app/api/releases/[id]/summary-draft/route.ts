import { createHash } from 'node:crypto';
import { eq, projects, releases, SETTINGS_KEYS } from '@cncopy/db';
import { defineIdApi, err, ok } from '@/lib/api';
import { getSetting } from '@/lib/settings';

export const runtime = 'nodejs';

function buildTemplateSummary(projectName: string, tag: string, body: string | null): string {
  const lines = (body ?? '')
    .split('\n')
    .map((l) => l.replace(/^[-*#>\s]+/, '').trim())
    .filter((l) => l.length >= 6 && !l.startsWith('http') && !l.startsWith('<!--'));

  const breaking = lines.filter((l) => /(breaking|破坏性|不兼容|deprecated)/i.test(l)).slice(0, 2);
  const features = lines.filter((l) => /(feat|add|new|support|新增|支持|优化)/i.test(l)).slice(0, 3);
  const fixes = lines.filter((l) => /(fix|bug|resolve|修复|解决)/i.test(l)).slice(0, 2);

  const parts: string[] = [`${projectName} ${tag} 版本更新：`];
  if (features.length > 0) parts.push(`新增与优化：${features.join('；')}。`);
  if (fixes.length > 0) parts.push(`问题修复：${fixes.join('；')}。`);
  if (breaking.length > 0) parts.push(`注意事项：${breaking.join('；')}。`);
  if (parts.length === 1) {
    const fallback = lines.slice(0, 2).join('；');
    parts.push(fallback ? `${fallback}。` : '包含常规稳定性改进与问题修复，建议更新。');
  }
  return parts.join('').slice(0, 240);
}

async function generateWithLlm(projectName: string, tag: string, body: string): Promise<string | null> {
  const [dbKey, dbBase, dbModel] = await Promise.all([
    getSetting(SETTINGS_KEYS.AI_OPENAI_API_KEY),
    getSetting(SETTINGS_KEYS.AI_OPENAI_BASE_URL),
    getSetting(SETTINGS_KEYS.AI_OPENAI_MODEL),
  ]);
  const apiKey = (dbKey.trim() || (process.env.OPENAI_API_KEY ?? '').trim());
  if (!apiKey) return null;
  const baseUrl = (
    dbBase.trim() ||
    process.env.OPENAI_BASE_URL ||
    'https://api.openai.com/v1'
  ).replace(/\/+$/, '');
  const model = (dbModel.trim() || process.env.OPENAI_MODEL || 'gpt-4o-mini').trim();
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.3,
        max_tokens: 220,
        messages: [
          {
            role: 'system',
            content: '你是中文软件分发站编辑。请将英文 Release Notes 提炼为 1~2 句简洁客观的中文更新摘要（不超过 180 字），不编造未提及功能。',
          },
          {
            role: 'user',
            content: `软件：${projectName}\n版本：${tag}\n更新日志：\n${body.slice(0, 4000)}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch {
    return null;
  }
}

/**
 * POST /api/releases/[id]/summary-draft — 为指定 Release 生成中文更新摘要草稿（优先可选 LLM，未配置时回退结构化模板）。
 */
export const POST = defineIdApi({
  positive: true,
  handler: async ({ db }, id) => {
    const [row] = await db
      .select({
        id: releases.id,
        tag: releases.tag,
        name: releases.name,
        body: releases.body,
        projectName: projects.name,
      })
      .from(releases)
      .innerJoin(projects, eq(releases.project_id, projects.id))
      .where(eq(releases.id, id))
      .limit(1);

    if (!row) return err('release_not_found', 404);

    const llmText = row.body ? await generateWithLlm(row.projectName, row.tag, row.body) : null;
    const draft = llmText ?? buildTemplateSummary(row.projectName, row.tag, row.body);

    return ok({
      tag: row.tag,
      draft,
      sourceHash: createHash('sha256').update(row.body ?? '').digest('hex'),
      mode: llmText ? 'llm' : 'template',
    });
  },
});
