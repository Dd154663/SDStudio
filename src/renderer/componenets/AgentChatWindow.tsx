// 앱 안 대화 — 임시 대화 창(PC 전용, 숨김 스위치 뒤). 정식 자리는 뒤에 정한다.
// 떠 있는 작은 창: 머리를 끌어 옮기고, 접으면 머리만 남는다. 대화상자 스택(appState.dialogs)에 올리지 않는다 —
// 에이전트의 확인 창(z-confirm)이 이 창 위에 뜬다. 층위는 z-widget(모달·환경설정보다 아래).
// 대화는 턴이 끝날 때마다 앱 설정 폴더에 저장된다(models/agentChat/chatSession — 최근 20개, 넘으면 오래된 것부터 자동 삭제).
// 「목록」에서 저장된 대화를 다시 열어 이어 가거나 지운다. 지우기는 되살릴 수 없어 그 줄에서 한 번 더 묻는다.
// 답 아래의 「이 답변의 편집 N건 되돌리기」는 앱의 보통 되돌리기를 N번 부른다(조건·실행은 models/agentChat/turnUndo).
// 아래 한 줄은 이 대화의 사용량과 「예상」 비용이다(제공자가 돌려준 토큰 수 × 가격표 — 실제 청구와 다를 수 있다).
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { isMobile } from '../models';
import { AGENT_CHAT_CONVERSATION_MAX } from '../../shared/agentChat';
import type { AgentChatConversationMeta } from '../../shared/agentChat';
import { agentChatSession, agentChatWindow } from '../models/agentChat/chatApp';
import type { ChatEntry } from '../models/agentChat/chatSession';
import { formatAgentChatCost } from '../models/agentChat/cost';
import type { TurnUndoBlock } from '../models/agentChat/turnUndo';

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
  list: '목록',
  listBack: '대화로 돌아가기',
  listTitle: '저장된 대화',
  listEmpty: '저장된 대화가 없습니다. 글을 보내면 그 대화가 저장됩니다.',
  listNote: `대화는 이 PC의 앱 설정 폴더에 최근 ${AGENT_CHAT_CONVERSATION_MAX}개까지 저장됩니다. 넘으면 가장 오래 쓰지 않은 대화부터 자동으로 지워집니다. 백업, 동기화, 내보내기에는 들어가지 않습니다.`,
  listRunning: '대화가 진행 중일 때는 다른 대화를 열 수 없습니다.',
  listCurrent: '열려 있음',
  listDelete: '지우기',
  listDeleteAsk: '지울까요? 되살릴 수 없습니다.',
  listDeleteYes: '지우기',
  listDeleteNo: '취소',
  listItemSub: (when: string, model: string, size: string) => `${when} · ${model} · ${size}`,
  undoTurn: (count: number) => `이 답변의 편집 ${count}건 되돌리기`,
  undoTurnDone: (count: number) => `이 답변의 편집 ${count}건을 되돌렸습니다.`,
  undoTurnBlocked: (count: number, reason: string) => `이 답변의 편집 ${count}건: ${reason}`,
  undoTurnPlain: (count: number) => `되돌리기 기록이 없는 일 ${count}건(만들기, 예약 등)은 되돌릴 수 없습니다.`,
} as const;

export const AGENT_CHAT_UNDO_BLOCK_TEXT: Record<TurnUndoBlock, string> = {
  'other-project': '편집한 프로젝트가 지금 열려 있지 않아 되돌릴 수 없습니다.',
  buried: '그 뒤에 다른 편집이 있어 여기서는 되돌릴 수 없습니다.',
  gone: '되돌리기 기록에 남아 있지 않습니다.',
};

function two(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

export function agentChatWhenText(at: number): string {
  const d = new Date(at);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 ${two(d.getHours())}:${two(d.getMinutes())}`;
}

export function agentChatSizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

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
  if (entry.kind === 'turnUndo') return <TurnUndoView entry={entry} />;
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

/** 그 턴의 편집 묶음 — 되돌릴 수 있으면 버튼, 아니면 까닭 한 줄. */
const TurnUndoView = observer(({ entry }: { entry: Extract<ChatEntry, { kind: 'turnUndo' }> }) => {
  const session = agentChatSession;
  const plan = session.turnUndoPlanOf(entry);
  return (
    <div className="space-y-0.5" data-agent-chat-entry="turn-undo" data-agent-chat-undo-state={plan?.state ?? 'none'}>
      {plan?.state === 'ready' && (
        <button
          type="button"
          className={HEAD_BTN}
          disabled={session.running || session.busy}
          onClick={() => void session.undoTurn(entry.key)}
          data-agent-chat-undo-turn
        >
          {T.undoTurn(plan.remaining)}
        </button>
      )}
      {plan?.state === 'done' && <div className="text-xs text-faint">{T.undoTurnDone(plan.undone)}</div>}
      {plan?.state === 'blocked' && (
        <div className="text-xs text-faint">
          {T.undoTurnBlocked(plan.remaining || entry.count, AGENT_CHAT_UNDO_BLOCK_TEXT[plan.reason ?? 'gone'])}
        </div>
      )}
      {entry.plain > 0 && <div className="text-xs text-faint">{T.undoTurnPlain(entry.plain)}</div>}
    </div>
  );
});

/** 저장된 대화 한 줄 — 누르면 열고, 「지우기」는 그 줄에서 한 번 더 묻는다(되살릴 수 없다). */
const ConversationRow = observer(({ meta, onOpened }: { meta: AgentChatConversationMeta; onOpened: () => void }) => {
  const session = agentChatSession;
  const [asking, setAsking] = useState(false);
  const current = meta.id === session.conversationId;
  const locked = session.running || session.busy;
  return (
    <div className="rounded border line-color px-2 py-1.5 space-y-1" data-agent-chat-conversation={meta.id}>
      <button
        type="button"
        className="block w-full text-left disabled:opacity-50"
        disabled={locked || current}
        title={session.running ? T.listRunning : undefined}
        onClick={() => {
          void session.openConversation(meta.id).then((ok) => {
            if (ok) onOpened();
          });
        }}
        data-agent-chat-conversation-open
      >
        <div className="text-sm text-default truncate">
          {meta.title}
          {current && <span className="ml-1.5 text-xs text-faint">{T.listCurrent}</span>}
        </div>
        <div className="text-xs text-faint truncate">
          {T.listItemSub(agentChatWhenText(meta.updatedAt), meta.model, agentChatSizeText(meta.bytes))}
        </div>
      </button>
      {asking ? (
        <div className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 text-xs text-amber-600 dark:text-amber-400">{T.listDeleteAsk}</span>
          <button
            type="button"
            className={HEAD_BTN}
            disabled={session.busy || (current && session.running)}
            onClick={() => {
              setAsking(false);
              void session.deleteConversation(meta.id);
            }}
            data-agent-chat-conversation-delete-yes
          >
            {T.listDeleteYes}
          </button>
          <button type="button" className={HEAD_BTN} onClick={() => setAsking(false)} data-agent-chat-conversation-delete-no>
            {T.listDeleteNo}
          </button>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            className={HEAD_BTN}
            disabled={session.busy || (current && session.running)}
            onClick={() => setAsking(true)}
            data-agent-chat-conversation-delete
          >
            {T.listDelete}
          </button>
        </div>
      )}
    </div>
  );
});

export const AgentChatWindow = observer(() => {
  const session = agentChatSession;
  const win = agentChatWindow;
  const [input, setInput] = useState('');
  const [showList, setShowList] = useState(false);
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
    if (!text || session.running || session.busy) return;
    setInput('');
    setShowList(false);
    void session.send(text);
  };
  const conversations = session.conversations;
  const listOpen = showList && conversations !== null;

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
        {conversations !== null && (
          <button
            type="button"
            className={HEAD_BTN}
            onClick={() => {
              const next = !listOpen;
              setShowList(next);
              if (next) void session.refreshConversations();
            }}
            data-agent-chat-list-toggle
          >
            {listOpen ? T.listBack : T.list}
          </button>
        )}
        <button
          type="button"
          className={HEAD_BTN}
          disabled={!session.hasConversation}
          onClick={() => {
            session.reset();
            setShowList(false);
          }}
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
          {listOpen && (
            <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2" data-agent-chat-conversations="">
              <div className="text-sm font-semibold text-default">{T.listTitle}</div>
              <p className="text-xs text-faint">{T.listNote}</p>
              {session.storeMessage && (
                <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-store-message="">
                  {session.storeMessage}
                </p>
              )}
              {conversations!.length === 0 && <p className="text-xs text-faint">{T.listEmpty}</p>}
              {conversations!.map((meta) => (
                <ConversationRow key={meta.id} meta={meta} onOpened={() => setShowList(false)} />
              ))}
            </div>
          )}
          <div
            ref={listRef}
            className={'flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2' + (listOpen ? ' hidden' : '')}
            data-agent-chat-list=""
          >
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
                  disabled={!input.trim() || session.busy}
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
