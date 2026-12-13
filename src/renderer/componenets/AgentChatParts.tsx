// 앱 안 대화 — 대화 화면의 공용 부품(PC 전용, 숨김 스위치 뒤).
// 두 화면이 같은 부품으로 대화 하나(models/agentChat/chatApp 의 agentChatSession)를 함께 본다:
// 상단 탭의 대화형(AgentChatTab)과 프로젝트 위에 띄우는 위젯형(AgentChatWindow).
// 대화는 턴이 끝날 때마다 앱 설정 폴더에 저장된다(최근 20개, 넘으면 오래된 것부터 자동 삭제).
// 지우기는 되살릴 수 없어 그 줄에서 한 번 더 묻는다.
// 답 아래의 「이 답변의 편집 N건 되돌리기」는 앱의 보통 되돌리기를 N번 부른다(조건·실행은 models/agentChat/turnUndo).
// 입력 칸 아래 한 줄은 이 대화의 사용량과 「예상」 비용이다(제공자가 돌려준 토큰 수 × 가격표 — 실제 청구와 다를 수 있다).
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { FaChevronRight } from 'react-icons/fa';
import { AGENT_CHAT_CONVERSATION_MAX } from '../../shared/agentChat';
import type { AgentChatConversationMeta } from '../../shared/agentChat';
import { AGENT_SELECTABLE_PERMISSION_MODES } from '../../shared/agentSettings';
import type { AgentPermissionMode } from '../../shared/agentSettings';
import { appState } from '../models/AppService';
import { AGENT_MODE_INFO, agentModeDescription } from '../models/agent/agentPermission';
import { agentChatControls, agentChatSession } from '../models/agentChat/chatApp';
import type { ChatEntry } from '../models/agentChat/chatSession';
import { formatAgentChatCost } from '../models/agentChat/cost';
import { agentChatRunCard } from '../models/agentChat/runCard';
import { agentToolLabel } from '../models/agentChat/toolDisplay';
import { AgentChatMarkdown } from './AgentChatMarkdown';
import type { TurnUndoBlock } from '../models/agentChat/turnUndo';

export const AGENT_CHAT_WINDOW_TEXT = {
  title: '에이전트 대화',
  tabLabel: '에이전트',
  newChat: '새 대화',
  minimize: '접기',
  restore: '펼치기',
  close: '닫기',
  toWidget: '위젯으로 보기',
  toWidgetTip: '대화를 작은 창으로 띄우고 이전 탭으로 돌아갑니다.',
  toTab: '탭으로',
  toTabTip: '이 창을 닫고 「에이전트」 탭에서 이어 갑니다.',
  listHide: '목록 접기',
  listShow: '목록 펼치기',
  placeholder: '메시지 입력(Enter 전송, Shift+Enter 줄바꿈)',
  send: '보내기',
  stop: '중지',
  resumeContinue: '계속',
  resumeRetry: '다시 시도',
  empty: '이 창에 열린 프로젝트를 읽고 편집할 수 있습니다. 쓸 프로필과 권한 모드는 입력 칸 아래에서 바꿉니다.',
  profilePick: '프로필',
  profilePickTip: '쓸 프로필을 고릅니다. 제공자나 모델이 달라지면 다음 글부터 새 대화로 시작합니다.',
  modePick: '권한 모드',
  generationOn: '생성 맡기기 켜짐',
  generationOnTip: '에이전트가 이미지 생성을 시작하고 멈출 수 있습니다. 환경설정 「에이전트」 탭에서 설정합니다.',
  runTitle: (done: number, total: number) => `생성 중 ${done}/${total}`,
  runEnded: (made: number) => `생성 끝남 · ${made}장`,
  runRemaining: (n: number) => `남은 예약 ${n}장`,
  runLimit: (used: number, limit: number) => `에이전트 한도 ${used}/${limit}장`,
  runStop: '정지',
  runClose: '닫기',
  profileFailed: '프로필을 바꾸지 못했습니다.',
  modeFailed: '권한 모드를 바꾸지 못했습니다.',
  copy: '복사',
  copied: '복사됨',
  toolRunning: '실행 중',
  toolOk: '완료',
  toolError: '실패',
  toolStopped: '중지됨',
  toolEdit: '편집',
  toolPreview: '미리보기 · 바뀐 것 없음',
  toolHeld: '승인 대기',
  toolGroupRunning: '도구 실행 중',
  toolGroupDone: (count: number, edits: number, errors: number) =>
    `도구 ${count}개 사용` + (edits ? ` · 편집 ${edits}건` : '') + (errors ? ` · 실패 ${errors}건` : ''),
  toolDetailName: '도구',
  toolDetailArgs: '보낸 값',
  toolDetailResult: '결과',
  toolDetailReason: '사유',
  toolDetailImages: (count: number) => `이미지 ${count}장`,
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
export const AGENT_CHAT_HEAD_BTN = 'btn text-xs back-gray px-1.5 py-0.5 rounded disabled:opacity-50';
const HEAD_BTN = AGENT_CHAT_HEAD_BTN;
/** 대화형(넓은 화면)에서 본문과 입력 칸이 맞추는 가운데 단의 폭 */
const WIDE_COLUMN = 'mx-auto w-full max-w-[760px]';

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
        className="text-sm text-default select-text"
        data-agent-chat-entry="assistant"
        {...(entry.streaming ? { 'data-agent-chat-streaming': '' } : {})}
      >
        <AgentChatMarkdown text={entry.text} />
        {!entry.streaming && entry.text && <CopyButton text={entry.text} />}
      </div>
    );
  }
  if (entry.kind === 'tool') return <ToolGroup entries={[entry]} />;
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

/** 답변 글(마크다운 원문)을 복사한다. 누른 뒤 잠깐 「복사됨」으로 바뀐다. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="mt-1 text-xs text-faint hover:text-[var(--c-text-muted)] select-none"
      onClick={() => {
        void Promise.resolve()
          .then(() => navigator.clipboard.writeText(text))
          .then(() => setCopied(true))
          .catch(() => {});
      }}
      data-agent-chat-copy
    >
      {copied ? T.copied : T.copy}
    </button>
  );
}

type ToolEntry = Extract<ChatEntry, { kind: 'tool' }>;

const TOOL_STATE_TEXT: Record<ToolEntry['state'], string> = {
  running: T.toolRunning,
  ok: T.toolOk,
  error: T.toolError,
  stopped: T.toolStopped,
};
const BADGE = 'flex-none rounded-full px-1.5 text-[11px] leading-[1.5] whitespace-nowrap';
const THUMB = 'flex-none h-[22px] w-[22px] rounded object-cover';

/** 줄 끝의 표시 하나(실패·중지됨·미리보기·승인 대기·편집) — 상태가 표시보다 앞선다. */
function toolBadgeOf(entry: ToolEntry): { text: string; className: string } | null {
  if (entry.state === 'error') return { text: T.toolError, className: 'bg-[var(--c-red-bg)] text-[var(--c-red-fg)]' };
  if (entry.state === 'stopped') return { text: T.toolStopped, className: 'bg-[var(--c-gray-bg)] text-[var(--c-gray-fg)]' };
  if (entry.flag === 'preview') return { text: T.toolPreview, className: 'bg-[var(--c-sky-bg)] text-[var(--c-sky-fg)]' };
  if (entry.flag === 'held') return { text: T.toolHeld, className: 'bg-[var(--c-yellow-bg)] text-[var(--c-yellow-fg)]' };
  if (entry.flag === 'edit') return { text: T.toolEdit, className: 'bg-[var(--c-green-bg)] text-[var(--c-green-fg)]' };
  return null;
}

/**
 * 도구 호출 한 줄 — 한국어 이름과 대상, 줄 끝에 표시와 작은 그림. 누르면 원래 이름·보낸 값·결과가 펼쳐진다.
 * 실패한 줄은 사유가 바로 보이게 처음부터 펼쳐 둔다.
 */
const ToolRow = observer(({ entry }: { entry: ToolEntry }) => {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const open = userOpen ?? entry.state === 'error';
  const badge = toolBadgeOf(entry);
  const thumbs = entry.thumbs ?? [];
  const mark =
    entry.state === 'running' ? (
      <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[var(--c-line-strong)] border-t-[var(--c-sky-fg)] animate-spin motion-reduce:animate-none" />
    ) : entry.state === 'ok' ? (
      '✓'
    ) : entry.state === 'error' ? (
      '×'
    ) : (
      '■'
    );
  return (
    <div
      className="border-b line-color last:border-b-0"
      data-agent-chat-entry="tool"
      data-agent-chat-tool-state={entry.state}
      {...(entry.flag ? { 'data-agent-chat-tool-flag': entry.flag } : {})}
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 px-2.5 py-1 text-left text-xs hover:bg-[var(--c-hover)]"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        data-agent-chat-tool-toggle
      >
        <span className="flex-none w-3.5 text-center text-muted" title={TOOL_STATE_TEXT[entry.state]}>
          {mark}
        </span>
        <span className="max-w-[55%] flex-none truncate text-default" data-agent-chat-tool-label="">
          {agentToolLabel(entry.name)}
        </span>
        <span className="min-w-0 flex-1 truncate text-muted" data-agent-chat-tool-target="">
          {entry.target ?? ''}
        </span>
        {badge && (
          <span className={`${BADGE} ${badge.className}`} data-agent-chat-tool-badge="">
            {badge.text}
          </span>
        )}
        {thumbs.slice(0, 4).map((src, i) => (
          <img key={i} src={src} alt="" className={THUMB} />
        ))}
      </button>
      {open && <ToolDetail entry={entry} />}
    </div>
  );
});

function ToolDetail({ entry }: { entry: ToolEntry }) {
  // 이 창에서 받은 호출이면 원본 그림을, 저장된 대화를 다시 연 줄이면 작은 미리보기를 보인다
  const full = agentChatSession.toolImagesOf(entry.callId);
  const images = full.length ? full.map((im) => `data:${im.mimeType};base64,${im.data}`) : (entry.thumbs ?? []);
  const row = (label: string, value: string | undefined, attr: string) =>
    value ? (
      <>
        <dt className="text-faint">{label}</dt>
        <dd className="m-0 min-w-0 whitespace-pre-wrap break-words font-mono text-default select-text" {...{ [attr]: '' }}>
          {value}
        </dd>
      </>
    ) : null;
  return (
    <div className="bg-[var(--c-zone)] px-2.5 pb-2 pl-8 pt-1.5 text-xs" data-agent-chat-tool-detail="">
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1">
        {row(T.toolDetailName, entry.name, 'data-agent-chat-tool-name')}
        {row(T.toolDetailArgs, entry.args, 'data-agent-chat-tool-args')}
        {row(entry.state === 'error' ? T.toolDetailReason : T.toolDetailResult, entry.result, 'data-agent-chat-tool-result')}
        {entry.imageCount ? row(T.toolDetailImages(entry.imageCount), ' ', 'data-agent-chat-tool-image-count') : null}
      </dl>
      {images.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1.5" data-agent-chat-tool-images="">
          {images.map((src, i) => (
            <img key={i} src={src} alt="" className="max-h-[480px] max-w-full rounded object-contain" />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 연속된 도구 호출 묶음 — 도는 동안에는 펼쳐 있고 끝나면 접힌다(머리를 누르면 그 뒤로는 누른 대로).
 * 접혀 있어도 줄은 자리만 숨긴다(떼지 않는다 — 줄마다 펼친 상태가 남는다).
 */
const ToolGroup = observer(({ entries }: { entries: ToolEntry[] }) => {
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const running = entries.some((e) => e.state === 'running');
  const open = userOpen ?? running;
  const edits = entries.filter((e) => e.flag === 'edit').length;
  const errors = entries.filter((e) => e.state === 'error').length;
  const thumbs = entries.flatMap((e) => e.thumbs ?? []).slice(0, 4);
  return (
    <div
      className="overflow-hidden rounded-lg border line-color"
      data-agent-chat-tool-group=""
      data-agent-chat-tool-group-open={open ? 'true' : 'false'}
    >
      <button
        type="button"
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs text-muted hover:bg-[var(--c-hover)]"
        aria-expanded={open}
        onClick={() => setUserOpen(!open)}
        data-agent-chat-tool-group-toggle
      >
        <FaChevronRight className={'flex-none transition-transform motion-reduce:transition-none' + (open ? ' rotate-90' : '')} size={9} />
        <span className="min-w-0 flex-1 truncate" data-agent-chat-tool-group-summary="">
          {running ? T.toolGroupRunning : T.toolGroupDone(entries.length, edits, errors)}
        </span>
        {!open && thumbs.map((src, i) => <img key={i} src={src} alt="" className={THUMB} />)}
      </button>
      <div className={'border-t line-color' + (open ? '' : ' hidden')}>
        {entries.map((e) => (
          <ToolRow key={e.key} entry={e} />
        ))}
      </div>
    </div>
  );
});

/**
 * 생성 진행 카드 — 에이전트가 시작한 생성이 도는 동안 대화 끝에 진행과 「정지」를 보인다. 끝나면 결과 한 줄로 남고
 * 「닫기」를 누르거나 다음 글을 보내면 사라진다. 사람이 시작한 생성에는 나오지 않는다(하단 진행 바가 그 자리다).
 */
const RunCard = observer(() => {
  const run = agentChatRunCard;
  if (run.phase === 'idle') return null;
  const running = run.phase === 'running';
  const ratio = run.total > 0 ? Math.min(1, Math.max(0, run.done / run.total)) : 0;
  const where = [run.project, run.scene].filter(Boolean).join(' · ');
  const sub = running
    ? [where, run.limit > 0 ? T.runLimit(run.used, run.limit) : ''].filter(Boolean).join(' · ')
    : run.remaining > 0
      ? T.runRemaining(run.remaining)
      : '';
  return (
    <div className="flex items-center gap-2.5 rounded-lg border line-color px-2.5 py-2" data-agent-chat-run={run.phase}>
      <div className="min-w-0 flex-1">
        <div className="text-sm text-default" data-agent-chat-run-title="">
          {running ? T.runTitle(run.done, run.total) : T.runEnded(run.made)}
        </div>
        {sub && (
          <div className="truncate text-xs text-muted" data-agent-chat-run-sub="">
            {sub}
          </div>
        )}
        {running && (
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[var(--c-zone)]">
            <div className="h-full rounded-full bg-[var(--c-sky-fg)]" style={{ width: `${Math.round(ratio * 100)}%` }} data-agent-chat-run-bar="" />
          </div>
        )}
      </div>
      {running ? (
        <button type="button" className="btn flex-none rounded px-3 py-1 text-sm back-gray" onClick={() => run.stop()} data-agent-chat-run-stop>
          {T.runStop}
        </button>
      ) : (
        <button type="button" className={HEAD_BTN + ' flex-none'} onClick={() => run.dismiss()} data-agent-chat-run-close>
          {T.runClose}
        </button>
      )}
    </div>
  );
});

type ChatBlock = { key: number; entry: ChatEntry } | { key: number; tools: ToolEntry[] };

/** 줄들을 그릴 단위로 묶는다 — 연속된 도구 줄은 한 묶음(묶음의 key 는 첫 줄의 것이라 줄이 늘어도 바뀌지 않는다). */
export function agentChatBlocksOf(entries: readonly ChatEntry[]): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  for (const entry of entries) {
    const last = blocks[blocks.length - 1];
    if (entry.kind === 'tool') {
      if (last && 'tools' in last) last.tools.push(entry);
      else blocks.push({ key: entry.key, tools: [entry] });
    } else {
      blocks.push({ key: entry.key, entry });
    }
  }
  return blocks;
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
const ConversationRow = observer(({ meta, onOpened }: { meta: AgentChatConversationMeta; onOpened?: () => void }) => {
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
            if (ok) onOpened?.();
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

/** 저장된 대화 목록의 본문(제목·안내·실패 한 줄·줄들). 목록을 아직 읽지 못했으면 아무것도 내지 않는다. */
export const AgentChatConversations = observer(({ onOpened }: { onOpened?: () => void }) => {
  const session = agentChatSession;
  const conversations = session.conversations;
  if (conversations === null) return null;
  return (
    <>
      <div className="text-sm font-semibold text-default">{T.listTitle}</div>
      <p className="text-xs text-faint">{T.listNote}</p>
      {session.storeMessage && (
        <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-chat-store-message="">
          {session.storeMessage}
        </p>
      )}
      {conversations.length === 0 && <p className="text-xs text-faint">{T.listEmpty}</p>}
      {conversations.map((meta) => (
        <ConversationRow key={meta.id} meta={meta} onOpened={onOpened} />
      ))}
    </>
  );
});

/**
 * 대화 본문 — 줄들, 진행 한 줄, 「계속」·「다시 시도」. 새 줄이 생기거나 받는 중인 답이 늘면 맨 아래로 따라간다.
 * hidden = 자리만 숨김(스크롤 위치를 지키려고 떼지 않는다). stamp = 다시 보일 때 맨 아래로 맞추려고 주는 값.
 */
export const AgentChatTranscript = observer(
  ({ wide, hidden, stamp }: { wide?: boolean; hidden?: boolean; stamp?: unknown }) => {
    const session = agentChatSession;
    const listRef = useRef<HTMLDivElement | null>(null);
    const entryCount = session.entries.length;
    const lastEntry = entryCount ? session.entries[entryCount - 1] : null;
    const lastStamp = lastEntry
      ? `${lastEntry.key}:${lastEntry.kind === 'tool' ? lastEntry.state : lastEntry.kind === 'assistant' ? lastEntry.text.length : ''}`
      : '';

    useEffect(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, [entryCount, lastStamp, session.progress, hidden, stamp, agentChatRunCard.phase]);

    return (
      <div
        ref={listRef}
        className={'flex-1 min-h-0 overflow-y-auto px-2.5 py-2' + (hidden ? ' hidden' : '')}
        data-agent-chat-list=""
      >
        <div className={'space-y-2' + (wide ? ` ${WIDE_COLUMN}` : '')}>
          {entryCount === 0 && <p className="text-xs text-faint">{T.empty}</p>}
          {agentChatBlocksOf(session.entries).map((block) =>
            'tools' in block ? <ToolGroup key={block.key} entries={block.tools} /> : <EntryView key={block.key} entry={block.entry} />,
          )}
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
          <RunCard />
        </div>
      </div>
    );
  },
);

/**
 * 입력 칸 아래 줄의 고르기 둘과 표시 하나 — 쓸 프로필, 권한 모드, 「생성 맡기기 켜짐」.
 * 고르면 바로 저장된다(환경설정 「에이전트」 탭과 같은 값). 「생성 맡기기」는 여기서 바꾸지 않는다(표시만).
 * 대화가 도는 동안에는 바꾸지 못한다. 누를 때마다 지금 값을 다시 읽어 환경설정에서 바꾼 것을 따라간다.
 */
const ComposerControls = observer(() => {
  const session = agentChatSession;
  const controls = agentChatControls;
  useEffect(() => {
    void controls.refresh();
  }, [controls]);
  const locked = session.running || session.busy || controls.busy;
  const select = 'app-select app-select-tight h-7 text-xs';
  if (!controls.profiles.length && !controls.settings) return null;
  // 좁은 위젯에서는 프로필 칸이 먼저 줄어들고(글자는 말줄임), 그래도 모자라면 오른쪽 묶음(사용량·「보내기」)이 아랫줄로 내려간다
  return (
    <div className="flex min-w-0 max-w-full items-center gap-1.5" data-agent-chat-controls="">
      {controls.profiles.length > 0 && (
        <select
          className={select + ' min-w-[5rem] max-w-[15rem] shrink truncate'}
          value={controls.activeId ?? ''}
          disabled={locked}
          title={T.profilePickTip}
          aria-label={T.profilePick}
          onMouseDown={() => void controls.refresh()}
          onChange={(e) => {
            void controls.setActiveProfile(e.target.value).then((ok) => {
              if (!ok) appState.pushMessage(T.profileFailed, 'error');
            });
          }}
          data-agent-chat-profile
        >
          {controls.activeId === null && <option value="" />}
          {controls.profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.model}
            </option>
          ))}
        </select>
      )}
      {controls.settings && (
        <select
          className={select + ' flex-none'}
          value={controls.settings.permissionMode}
          disabled={locked}
          title={`${T.modePick}: ${agentModeDescription(controls.settings.permissionMode)}`}
          aria-label={T.modePick}
          onMouseDown={() => void controls.refresh()}
          onChange={(e) => {
            void controls.setPermissionMode(e.target.value as AgentPermissionMode).then((ok) => {
              if (!ok) appState.pushMessage(T.modeFailed, 'error');
            });
          }}
          data-agent-chat-mode
        >
          {AGENT_SELECTABLE_PERMISSION_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {AGENT_MODE_INFO[mode].label}
            </option>
          ))}
        </select>
      )}
      {controls.generationOn && (
        <span
          className="flex-none rounded-full bg-[var(--c-yellow-bg)] px-1.5 text-[11px] leading-[1.6] text-[var(--c-yellow-fg)] whitespace-nowrap"
          title={T.generationOnTip}
          data-agent-chat-generation=""
        >
          {T.generationOn}
        </span>
      )}
    </div>
  );
});

/**
 * 입력 칸 + 아래 줄(프로필·권한 모드 고르기, 「보내기」·「중지」) + 사용량·예상 비용 한 줄.
 * onSent = 글을 보낸 직후(위젯이 목록을 닫는 데 쓴다).
 */
export const AgentChatComposer = observer(({ wide, onSent }: { wide?: boolean; onSent?: () => void }) => {
  const session = agentChatSession;
  const [input, setInput] = useState('');

  const submit = () => {
    const text = input.trim();
    if (!text || session.running || session.busy) return;
    setInput('');
    onSent?.();
    agentChatRunCard.dismiss();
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
    // 앱 단축키가 입력 중인 글자를 가로채지 않게
    e.stopPropagation();
  };

  return (
    <div className="border-t line-color p-2" data-agent-chat-composer="">
      <div className={'space-y-1.5' + (wide ? ` ${WIDE_COLUMN}` : '')}>
        <textarea
          className="w-full gray-input text-sm resize-none"
          rows={3}
          value={input}
          placeholder={T.placeholder}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => void agentChatControls.refresh()}
          data-agent-chat-input
        />
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <ComposerControls />
          <div className="flex min-w-[11rem] flex-1 items-center gap-1.5">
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
      </div>
    </div>
  );
});
