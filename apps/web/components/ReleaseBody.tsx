import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

interface ReleaseBodyProps {
  body: string;
}

/** 教程 / Release 正文 Markdown 渲染。支持 GFM 表格/任务列表/删除线等。
 *  排版样式见 globals.css 的 .markdown-body（不依赖 @tailwindcss/typography）。 */
export function ReleaseBody({ body }: ReleaseBodyProps) {
  return (
    <div className="markdown-body">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {body}
      </ReactMarkdown>
    </div>
  );
}