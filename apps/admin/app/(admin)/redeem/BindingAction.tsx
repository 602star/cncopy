'use client';
import { useState } from 'react';
import { Modal, Input, Button, showToast } from '@cncopy/ui';
import { apiPatch } from '@/lib/api-client';
type CodeItem = { id: number; member_id: number | null };
export default function BindingAction({
  code,
  change,
}: {
  code: CodeItem;
  change: (target: number | null) => void;
}) {
  const [binding, setBinding] = useState<CodeItem | null>(null);
  const [saving, setSaving] = useState(false);
  async function transfer(form: FormData) {
    if (!binding || saving) return;
    setSaving(true);
    try {
      const data = await apiPatch<{ member_id: number | null }>('/api/redeem-codes/' + binding.id, {
        member_id: binding.member_id,
        current_email: form.get('original'),
        target_email: form.get('target') || null,
        reason: form.get('reason'),
      });
      change(data.member_id);
      setBinding(null);
      showToast(data.member_id ? '换绑成功' : '已解除绑定', 'success');
    } catch {
      /* api-client 提示 */
    } finally {
      setSaving(false);
    }
  }

  if (!code.member_id) return null;
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setBinding(code)}>
        解绑 / 换绑
      </Button>
      <Modal
        open={!!binding}
        title={'下载码售后 · #' + binding?.id}
        onClose={() => {
          if (!saving) setBinding(null);
        }}
      >
        {binding && (
          <form
            key={binding.id}
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void transfer(new FormData(e.currentTarget));
            }}
          >
            <p className="text-sm">
              请先核对订单及账号归属。解绑后持完整码即可使用，已领取的临时链接仍有效。剩余次数不变。
            </p>
            <Input label="原绑定邮箱" name="original" type="email" required />
            <Input label="新邮箱（留空表示解绑）" name="target" type="email" />
            <Input
              label="核验依据（请勿填写完整码或邮箱）"
              name="reason"
              minLength={2}
              maxLength={160}
              required
            />
            <label className="text-sm">
              <input type="checkbox" required /> 已核实归属并确认操作
            </label>
            <Button type="submit" loading={saving}>
              确认保存
            </Button>
          </form>
        )}
      </Modal>
    </>
  );
}
