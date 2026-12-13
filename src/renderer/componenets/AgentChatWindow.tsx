// 앱 안 대화 — 임시 대화 창(PC 전용, 숨김 스위치 뒤). 정식 자리는 뒤에 정한다.
// 떠 있는 작은 창: 머리를 끌어 옮기고, 접으면 머리만 남는다. 대화상자 스택(appState.dialogs)에 올리지 않는다 —
// 에이전트의 확인 창(z-confirm)이 이 창 위에 뜬다. 층위는 z-widget(모달·환경설정보다 아래).
// 대화는 메모리에만 있다(models/agentChat/chatSession). 창을 닫아도 대화는 남고, 「새 대화」가 지운다.
// 아래 한 줄은 이 대화의 사용량과 「예상」 비용이다(제공자가 돌려준 토큰 수 × 가격표 — 실제 청구와 다를 수 있다).
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { isMobile } from '../models';
import { agentChatSession, agentChatWindow } from '../models/agentChat/chatApp';
import type { ChatEntry } from '../models/agentChat/chatSession';
import { formatAgentChatCost } from '../models/agentChat/cost';

export const AGENT_CHAT_WINDOW_TEXT = {
  title: '에이전트 대화',
  newChat: '새 대화',
  minimize: '접기',
  restore: '펼치기',
  close: '닫기',
  placeholder: '메시지 입력(Enter 전송, Shift+Enter 줄바꿈)',
  send: '보내기',
  stop: '중지',
  resumeContinue: '계속',
  resumeRetry: '다시 시도',
  empty: '이 창에 열린 프로젝트를 읽고 편집할 수 있습니다. 권한 모드는 환경설정 「에이전트」 탭에서 정합니다.',
  toolRunning: '실행 중',
  toolOk: '완료',
  toolError: '실패',
  costEstimate: (cost: string) => `예상 ${cost}`,
  costPartial: (cost: string) => `예상 ${cost} 이상`,
  costUnknown: '비용 모름(가격 미등록)',
  usage: (input: number, cached: number, output: number) =>
    `새 입력 ${input.toLocaleString()} · 캐시 ${cached.toLocaleString()} · 출력 ${output.toLocaleString()}`,
  usageTip: (p: { input: number; cacheRead: number; cacheWrite: number; output: number }) =>
    `새 입력 ${p.input.toLocaleString()} · 캐시 읽기 ${p.cacheRead.toLocaleString()} · 캐시 쓰기 ${p.cacheWrite.toLocaleString()} · 출력 ${p.output.toLocaleString()} 토큰`,
  costTip: (p: { input: string; cacheRead: string; cacheWrite: string; output: string }) =>
    `예상 비용: 새 입력 ${p.input} · 캐시 읽기 ${p.cacheRead} · 캐시 쓰기 ${p.cacheWrite} · 출력 ${p.output}. 실제 청구와 다를 수 있습니다.`,
} as const;

const T = AGENT_CHAT_WINDOW_TEXT;
const WIDTH = 400;
const HEAD_BTN = 'btn text-xs back-gray px-1.5 py-0.5 rounded disabled:opacity-50';

function EntryView({ entry }: { entry: ChatEntry }) {
  if (entry.kind === 'user') {
    return (
      <div className="flex justify-end" data-agent-chat-entry="user">
        <div className="max-w-[85%] rounded-lg bg-[var(--c-sky-bg)] text-[var(--c-sky-fg)] px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words select-text">
          {entry.text}
        </div>
      </div>
    );
  }
  if (entry.kind === 'assistant') {
    return (
      <div
        className="text-sm text-default whitespace-pre-wrap break-words select-text"
        data-agent-chat-entry="assistant"
        {...(entry.streaming ? { 'data-agent-chat-streaming': '' } : {})}
      >
        {entry.text}
      </div>
    );
  }
  if (entry.kind === 'tool') {
    const stateText = entry.state === 'running' ? T.toolRunning : entry.state === 'ok' ? T.toolOk : T.toolError;
    return (
      <div className="text-xs text-muted font-mono" data-agent-chat-entry="tool" data-agent-chat-tool-state={entry.state}>
        {entry.name} · {stateText}
      </div>
    );
  }
  return (
    <div
      className={
        'text-xs break-words select-text ' + (entry.tone === 'error' ? 'text-amber-600 dark:text-amber-400' : 'text-faint')
      }
      data-agent-chat-entry="notice"
    >
      {entry.text}
    </div>
  );
}

export const AgentChatWindow = observer(() => {
  const session = agentChatSession;
  const win = agentChatWindow;
  const [input, setInput] = useState('');
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [viewH, setViewH] = useState(() => window.innerHeight);

  useEffect(() => {
    const onResize = () => setViewH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  const entryCount = session.entries.length;
  const lastEntry = entryCount ? session.entries[entryCount - 1] : null;
  // 받는 중인 답은 글이 늘 때마다 아래로 따라간다
  const lastStamp = lastEntry
    ? `${lastEntry.key}:${lastEntry.kind === 'tool' ? lastEntry.state : lastEntry.kind === 'assistant' ? lastEntry.text.length : ''}`
    : '';

  // 새 줄이 생기면 맨 아래로
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entryCount, lastStamp, session.progress, win.minimized, win.open]);

  if (isMobile || !win.open) return null;

  const place = pos ?? { x: Math.max(8, window.innerWidth - WIDTH - 16), y: 56 };

  const onHeadDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button,label,input')) return;
    drag.current = { dx: e.clientX - place.x, dy: e.clientY - place.y };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onHeadMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    const x = Math.min(Math.max(0, e.clientX - drag.current.dx), Math.max(0, window.innerWidth - 80));
    const y = Math.min(Math.max(32, e.clientY - drag.current.dy), Math.max(32, window.innerHeight - 40));
    setPos({ x, y });
  };
  const onHeadUp = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* 이미 풀림 */
    }
  };

  const submit = () => {
    const text = input.trim();
    if (!text || session.running) return;
    setInput('');
    void session.send(text);
  };

  const usage = session.usage;
  const cost = session.cost;
  const cacheRead = usage.cacheReadTokens ?? 0;
  const cacheWrite = usage.cacheWriteTokens ?? 0;
  const costText =
    cost.total > 0
      ? (session.costUnknown ? T.costPartial : T.costEstimate)(formatAgentChatCost(cost.total))
      : session.costUnknown
        ? T.costUnknown
        : '';
  const usageTip =
    T.usageTip({ input: usage.inputTokens, cacheRead, cacheWrite, output: usage.outputTokens }) +
    (cost.total > 0
      ? '\n' +
        T.costTip({
          input: formatAgentChatCost(cost.input),
          cacheRead: formatAgentChatCost(cost.cacheRead),
          cacheWrite: formatAgentChatCost(cost.cacheWrite),
          output: formatAgentChatCost(cost.output),
        })
      : '');

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 한글 조합 중의 Enter 는 보내지 않는다
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
    e.stopPropagation();
  };

  return (
    <div
      className="titlebar-no-drag fixed z-[var(--z-widget)] flex flex-col bg-[var(--c-surface-2)] rounded-lg shadow-xl border line-color"
      style={{
        left: place.x,
        top: place.y,
        width: `min(${WIDTH}px, calc(100vw - 16px))`,
        ...(win.minimized ? {} : { height: Math.max(240, Math.min(600, viewH - place.y - 16)) }),
      }}
      data-agent-chat-window=""
    >
      <div
        className="flex items-center gap-1.5 px-2 py-1.5 border-b line-color cursor-move select-none"
        onPointerDown={onHeadDown}
        onPointerMove={onHeadMove}
        onPointerUp={onHeadUp}
        onPointerCancel={onHeadUp}
        data-agent-chat-head=""
      >
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-default truncate">{T.title}</div>
          {session.profileLabel && <div className="text-xs text-faint truncate">{session.profileLabel}</div>}
        </div>
        <button
          type="button"
          className={HEAD_BTN}
          disabled={!session.hasConversation}
          onClick={() => session.reset()}
          data-agent-chat-new
        >
          {T.newChat}
        </button>
        <button type="button" className={HEAD_BTN} onClick={() => win.setMinimized(!win.minimized)} data-agent-chat-minimize>
          {win.minimized ? T.restore : T.minimize}
        </button>
        <button type="button" className={HEAD_BTN} onClick={() => win.close()} data-agent-chat-close>
          {T.close}
        </button>
      </div>
      {!win.minimized && (
        <>
          <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2" data-agent-chat-list="">
            {entryCount === 0 && <p className="text-xs text-faint">{T.empty}</p>}
            {session.entries.map((entry) => (
              <EntryView key={entry.key} entry={entry} />
            ))}
            {session.running && session.progress && (
              <div className="text-xs text-faint" data-agent-chat-progress="">
                {session.progress}
              </div>
            )}
            {!session.running && session.resume && (
              <button type="button" className={HEAD_BTN} onClick={() => void session.resumeTurn()} data-agent-chat-resume>
                {session.resume === 'continue' ? T.resumeContinue : T.resumeRetry}
              </button>
            )}
          </div>
          <div className="border-t line-color p-2 space-y-1.5">
            <textarea
              className="w-full gray-input text-sm resize-none"
              rows={3}
              value={input}
              placeholder={T.placeholder}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={onKeyDown}
              data-agent-chat-input
            />
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-xs text-faint" title={session.hasUsage ? usageTip : undefined} data-agent-chat-usage="">
                {session.hasUsage && (
                  <>
                    {costText && (
                      <span className="text-muted" data-agent-chat-cost="">
                        {costText}
                        {' · '}
                      </span>
                    )}
                    {T.usage(usage.inputTokens, cacheRead + cacheWrite, usage.outputTokens)}
                  </>
                )}
              </span>
              {session.running ? (
                <button type="button" className="btn text-sm back-gray px-3 py-1 rounded" onClick={() => session.stop()} data-agent-chat-stop>
                  {T.stop}
                </button>
              ) : (
                <button
                  type="button"
                  className="px-3 py-1 text-sm back-sky rounded clickable disabled:opacity-50"
                  disabled={!input.trim()}
                  onClick={submit}
                  data-agent-chat-send
                >
                  {T.send}
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
});

export default AgentChatWindow;
