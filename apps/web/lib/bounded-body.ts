/** 按实际读取字节执行上限，也覆盖未声明 Content-Length 的分块请求。 */
export async function readBoundedBody(request: Request, limit: number) {
  if (Number(request.headers.get('content-length')) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const bytes = new Uint8Array(limit);
  let used = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, used));
      if (used + value.byteLength > limit) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, used);
      used += value.byteLength;
    }
  } catch {
    return '';
  } finally {
    reader.releaseLock();
  }
}
