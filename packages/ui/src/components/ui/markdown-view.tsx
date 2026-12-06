import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../../lib/utils";

export interface MarkdownViewProps {
  content: string;
  className?: string;
}

/**
 * 清洗 LLM 中文输出中常见的 Markdown 边界空格问题（CommonMark 规范中 `**文本 **`
 * 或 `*文本 *` 闭合星号前带空格会导致加粗/斜体失效），避免中文排版错乱。
 */
function normalizeCjkMarkdown(raw: string): string {
  return raw
    .replace(/\*\*([^\s*][^*]*?)\s+\*\*/g, "**$1**")
    .replace(/(^|[^*])\*([^\s*][^*]*?)\s+\*([^*]|$)/g, "$1*$2*$3");
}

export function MarkdownView({ content, className }: MarkdownViewProps) {
  const normalized = normalizeCjkMarkdown(content);

  return (
    <div
      className={cn(
        "space-y-2 text-sm leading-relaxed text-foreground break-words",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-3 mb-1.5 text-base font-semibold text-foreground">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-2.5 mb-1 text-sm font-semibold text-foreground">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-2 mb-1 text-sm font-medium text-foreground">{children}</h3>
          ),
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          strong: ({ children }) => (
            <strong className="font-semibold text-foreground">{children}</strong>
          ),
          em: ({ children }) => <em className="text-muted-foreground italic">{children}</em>,
          ul: ({ children }) => (
            <ul className="my-1.5 list-disc space-y-1 pl-5">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1.5 list-decimal space-y-1 pl-5">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-3 border-primary bg-accent/60 py-1 pr-2 pl-3 text-muted-foreground">
              {children}
            </blockquote>
          ),
          code: ({ className: codeClassName, children }) => {
            const isBlock = Boolean(codeClassName?.includes("language-"));
            if (isBlock) {
              return (
                <code className="block overflow-x-auto rounded-lg border border-border bg-muted p-3 font-mono text-xs text-foreground">
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-primary">
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-border bg-muted px-2.5 py-1.5 font-semibold text-foreground">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-border/60 px-2.5 py-1.5 text-foreground/90">
              {children}
            </td>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline underline-offset-2 hover:text-primary/80"
            >
              {children}
            </a>
          ),
          hr: () => <hr className="my-2.5 border-border" />,
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
