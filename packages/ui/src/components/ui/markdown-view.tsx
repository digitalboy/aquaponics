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
        "space-y-2 text-sm leading-relaxed text-slate-800 break-words",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-3 mb-1.5 text-base font-semibold text-slate-900">{children}</h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-2.5 mb-1 text-sm font-semibold text-slate-900">{children}</h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-2 mb-1 text-sm font-medium text-slate-900">{children}</h3>
          ),
          p: ({ children }) => <p className="leading-relaxed">{children}</p>,
          strong: ({ children }) => (
            <strong className="font-semibold text-slate-950">{children}</strong>
          ),
          em: ({ children }) => <em className="text-slate-600 italic">{children}</em>,
          ul: ({ children }) => (
            <ul className="my-1.5 list-disc space-y-1 pl-5">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1.5 list-decimal space-y-1 pl-5">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-3 border-emerald-500 bg-emerald-50/60 py-1 pr-2 pl-3 text-slate-700">
              {children}
            </blockquote>
          ),
          code: ({ className: codeClassName, children }) => {
            const isBlock = Boolean(codeClassName?.includes("language-"));
            if (isBlock) {
              return (
                <code className="block overflow-x-auto rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100">
                  {children}
                </code>
              );
            }
            return (
              <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-emerald-800">
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full border-collapse text-left text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-slate-200 bg-slate-50 px-2.5 py-1.5 font-semibold text-slate-700">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-slate-100 px-2.5 py-1.5 text-slate-700">
              {children}
            </td>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-emerald-700 underline underline-offset-2 hover:text-emerald-800"
            >
              {children}
            </a>
          ),
          hr: () => <hr className="my-2.5 border-slate-200" />,
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
