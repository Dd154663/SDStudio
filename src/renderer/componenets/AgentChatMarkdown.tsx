// 앱 안 대화 — 답변 글의 마크다운 표시. 구조는 models/agentChat/markdown 이 뽑고, 여기서는 그 구조를 React 요소로 그린다.
// 글자는 모두 글 노드로 들어간다(HTML 을 그대로 넣지 않는다 — 글에 든 태그는 글자로 보인다).
// 링크는 누를 수 없는 글자로 보이고, 주소가 글과 다르면 괄호 안에 함께 적는다(모델이 쓴 주소를 앱이 열지 않는다).
import { memo, useMemo } from 'react';
import { parseAgentChatMarkdown } from '../models/agentChat/markdown';
import type { MdBlock, MdInline, MdList } from '../models/agentChat/markdown';

const INLINE_CODE = 'rounded bg-[var(--c-zone)] px-1 font-mono text-[0.92em]';

function plainOf(nodes: MdInline[]): string {
  return nodes.map((n) => ('v' in n ? n.v : plainOf(n.c))).join('');
}

function Inline({ nodes }: { nodes: MdInline[] }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.t) {
          case 'text':
            return <span key={i}>{n.v}</span>;
          case 'code':
            return (
              <code key={i} className={INLINE_CODE}>
                {n.v}
              </code>
            );
          case 'bold':
            return (
              <strong key={i} className="font-semibold">
                <Inline nodes={n.c} />
              </strong>
            );
          case 'italic':
            return (
              <em key={i}>
                <Inline nodes={n.c} />
              </em>
            );
          case 'strike':
            return (
              <s key={i}>
                <Inline nodes={n.c} />
              </s>
            );
          default:
            return (
              <span key={i} data-agent-chat-md-link="">
                <Inline nodes={n.c} />
                {plainOf(n.c) !== n.href && <span className="text-faint"> ({n.href})</span>}
              </span>
            );
        }
      })}
    </>
  );
}

function List({ list }: { list: MdList }) {
  const items = list.items.map((item, i) => (
    <li key={i}>
      <Inline nodes={item.c} />
      {item.sub && <List list={item.sub} />}
    </li>
  ));
  return list.ordered ? (
    <ol className="list-decimal space-y-0.5 pl-5" start={list.start}>
      {items}
    </ol>
  ) : (
    <ul className="list-disc space-y-0.5 pl-5">{items}</ul>
  );
}

const HEADING_CLASS = ['', 'text-base font-semibold', 'text-base font-semibold', 'text-sm font-semibold', 'text-sm font-semibold'];

function Block({ block }: { block: MdBlock }) {
  switch (block.t) {
    case 'p':
      return (
        <p className="m-0 whitespace-pre-wrap">
          <Inline nodes={block.c} />
        </p>
      );
    case 'h':
      return (
        <div className={HEADING_CLASS[block.level]} role="heading" aria-level={block.level}>
          <Inline nodes={block.c} />
        </div>
      );
    case 'code':
      return (
        <pre className="m-0 overflow-x-auto whitespace-pre rounded bg-[var(--c-zone)] p-2 font-mono text-xs" data-agent-chat-md-code={block.lang}>
          {block.v}
        </pre>
      );
    case 'list':
      return <List list={block} />;
    case 'quote':
      return (
        <blockquote className="m-0 space-y-1.5 border-l-2 line-color pl-2.5 text-muted">
          {block.c.map((b, i) => (
            <Block key={i} block={b} />
          ))}
        </blockquote>
      );
    case 'table':
      return (
        <div className="overflow-x-auto">
          <table className="border-collapse text-xs">
            <thead>
              <tr>
                {block.head.map((cell, i) => (
                  <th key={i} className="border line-color px-2 py-1 text-left font-semibold">
                    <Inline nodes={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, i) => (
                    <td key={i} className="border line-color px-2 py-1 align-top">
                      <Inline nodes={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    default:
      return <hr className="border-0 border-t line-color" />;
  }
}

export const AgentChatMarkdown = memo(({ text }: { text: string }) => {
  const blocks = useMemo(() => parseAgentChatMarkdown(text), [text]);
  return (
    <div className="space-y-1.5 break-words" data-agent-chat-md="">
      {blocks.map((block, i) => (
        <Block key={i} block={block} />
      ))}
    </div>
  );
});

export default AgentChatMarkdown;
