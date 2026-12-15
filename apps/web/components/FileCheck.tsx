'use client';
import { useEffect, useRef, useState } from 'react';
import { sha256 } from '@noble/hashes/sha256';
const valid = /^(?:sha256:)?[a-f0-9]{64}$/i;
export default function FileCheck({ digest }: { digest: string | null }) {
  const official = digest && valid.test(digest.trim()) ? digest.trim() : '';
  const [expected, setExpected] = useState(official);
  const [actual, setActual] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const job = useRef(0);
  useEffect(
    () => () => {
      job.current++;
    },
    [],
  );
  async function calculate(file?: File) {
    const id = ++job.current;
    setActual('');
    setError(false);
    setProgress(file ? 0 : null);
    if (!file) return;
    const hash = sha256.create();
    try {
      const chunk = 2 * 1024 * 1024;
      for (let start = 0; start < file.size; start += chunk) {
        const bytes = await file.slice(start, start + chunk).arrayBuffer();
        if (job.current !== id) return;
        hash.update(new Uint8Array(bytes));
        setProgress(Math.floor((100 * (start + bytes.byteLength)) / file.size));
      }
      setActual(Array.from(hash.digest(), (v) => v.toString(16).padStart(2, '0')).join(''));
    } catch {
      if (job.current === id) setError(true);
    } finally {
      hash.destroy();
      if (job.current === id) setProgress(null);
    }
  }
  return (
    <div className="space-y-2 rounded border p-3 text-sm">
      <label className="block">
        本地校验 SHA-256（文件不会上传）
        <input
          className="block max-w-full py-2"
          type="file"
          onChange={(e) => {
            void calculate(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </label>
      {!official && (
        <label>
          未提供官方 SHA-256，可粘贴可信摘要
          <input
            className="w-full border p-2 bg-transparent"
            value={expected}
            onChange={(e) => setExpected(e.target.value.trim())}
          />
        </label>
      )}
      {progress !== null && (
        <p>
          计算中 {progress}%{' '}
          <button type="button" className="underline" onClick={() => calculate()}>
            取消
          </button>
        </p>
      )}
      {error && <p role="alert">读取失败，请重新选择文件。</p>}
      {actual && (
        <p role="status" className="break-all">
          <code>{actual}</code>
          <br />
          <strong>
            {!expected
              ? '只计算了摘要，尚未比对'
              : !valid.test(expected)
                ? '请输入 64 位十六进制 SHA-256'
                : actual === expected.toLowerCase().replace(/^sha256:/, '')
                  ? '校验一致'
                  : '校验不一致，请勿安装'}
          </strong>
        </p>
      )}
    </div>
  );
}
