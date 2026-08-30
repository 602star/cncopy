import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface ReleaseBodyProps {
  body: string;
}

/** GitHub Release 正文 Markdown 渲染。支持 GFM 表格/任务列表/删除线等。 */
export function ReleaseBody({ body }: ReleaseBodyProps) {
  return (
    <div className="prose prose-sm max-w-none prose-headings:text-[var(--color-foreground)] prose-p:text-[var(--color-foreground)] prose-a:text-[var(--color-primary)] prose-a:no-underline hover:prose-a:underline prose-code:rounded prose-code:bg-[var(--color-border)] prose-code:px-1 prose-code:py-0.5 prose-code:text-sm prose-code:before:content-none prose-code:after:content-none prose-pre:rounded-lg prose-pre:bg-[var(--color-code-background)] prose-pre:text-[var(--color-code-foreground)] prose-img:rounded-lg prose-li:text-[var(--color-foreground)] prose-strong:text-[var(--color-foreground)]">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {body}
      </ReactMarkdown>
    </div>
  );
}