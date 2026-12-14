import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import CopyCode from './CopyCode';

interface Node {
  tagName?: string;
  type: string;
  children?: Node[];
  value?: string;
  properties?: Record<string, unknown>;
}

function plain(node: Node): string {
  return node.value ?? node.children?.map(plain).join('') ?? '';
}

function element(tagName: string, children: Node[], properties = {}): Node {
  return { type: 'element', tagName, children, properties };
}

// 从已解析的标题生成锚点，避免把代码块内的 # 当作章节，重复标题也能分别跳转。
function guideNavigation() {
  return (root: Node) => {
    const links: Node[] = [];
    let characters = 0;
    let words = 0;
    for (const child of root.children ?? []) {
      const text = plain(child);
      characters +=
        text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0;
      words += text.match(/[a-z0-9]+/gi)?.length ?? 0;
      if (!/^h[1-3]$/.test(child.tagName ?? '') || !text.trim()) continue;
      const id = 'guide-section-' + (links.length + 1);
      child.properties = { ...child.properties, id, className: ['scroll-mt-24'] };
      links.push(
        element('li', [element('a', [{ type: 'text', value: text }], { href: '#' + id })], {
          className: child.tagName === 'h3' ? ['ml-4'] : [],
        }),
      );
    }
    const minutes = Math.max(1, Math.ceil(characters / 400 + words / 220));
    const intro = [
      element('span', [{ type: 'text', value: '预计阅读 ' + minutes + ' 分钟' }], {
        className: ['text-sm', 'text-[var(--color-muted-foreground)]'],
      }),
    ];
    if (links.length >= 2) {
      intro.push(
        element(
          'nav',
          [element('strong', [{ type: 'text', value: '本文目录' }]), element('ol', links)],
          {
            ariaLabel: '本文目录',
            className: ['my-5', 'border-y', 'border-[var(--color-border)]', 'py-4'],
          },
        ),
      );
    }
    root.children?.unshift(...intro);
  };
}

export function ReleaseBody({ body, guide = false }: { body: string; guide?: boolean }) {
  return (
    <div className="markdown-body">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={guide ? [guideNavigation] : []}
        components={{
          pre: ({ node, children, ...props }) => (
            <div>
              <div className="flex justify-end">
                <CopyCode text={node ? plain(node).replace(/\n$/, '') : ''} />
              </div>
              <pre {...props}>{children}</pre>
            </div>
          ),
        }}
      >
        {body}
      </ReactMarkdown>
    </div>
  );
}
