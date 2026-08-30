/** 标准页正文:按空行拆分为段落渲染(纯文本)。 */
export default function StandardPageBody({ body }: { body: string }) {
  const paragraphs = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) return null;
  return (
    <div className="space-y-4">
      {paragraphs.map((p, i) => (
        <p key={i} className="leading-relaxed text-[var(--color-foreground)] whitespace-pre-line">
          {p}
        </p>
      ))}
    </div>
  );
}
