// 앱 안 대화 — 대화 화면의 공용 부품(PC 와 Android 6 이상. 모바일에서 달라지는 것은 isMobile 로 갈라 PC 모양은 그대로 둔다).
// 두 화면이 같은 부품으로 대화 하나(models/agentChat/chatApp 의 agentChatSession)를 함께 본다:
// 상단 탭의 대화형(AgentChatTab)과 프로젝트 위에 띄우는 위젯형(AgentChatWindow).
// 대화는 턴이 끝날 때마다 앱 설정 폴더에 저장된다(최근 20개, 넘으면 오래된 것부터 자동 삭제).
// 지우기는 되살릴 수 없어 그 줄에서 한 번 더 묻는다.
// 답 아래의 「이 답변의 편집 N건 되돌리기」는 앱의 보통 되돌리기를 N번 부른다(조건·실행은 models/agentChat/turnUndo).
// 입력 칸 아래 한 줄은 이 대화의 사용량과 「예상」 비용이다(제공자가 돌려준 토큰 수 × 가격표 — 실제 청구와 다를 수 있다).
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { watchAutomation } from '../models/agentChat/automationEvents';
import { observer } from 'mobx-react-lite';
import {
  FaArrowUp,
  FaCheck,
  FaChevronDown,
  FaChevronRight,
  FaCodeBranch,
  FaCopy,
  FaImage,
  FaPlus,
  FaStop,
  FaTimes,
  FaTrash,
  FaUndo,
} from 'react-icons/fa';
import { AGENT_CHAT_ATTACHMENT_MIME_TYPES, AGENT_CHAT_ATTACHMENTS_PER_MESSAGE, AGENT_CHAT_CONVERSATION_MAX } from '../../shared/agentChat';
import type { AgentChatConversationMeta } from '../../shared/agentChat';
import { AGENT_SELECTABLE_PERMISSION_MODES, agentModeIgnoresHuman } from '../../shared/agentSettings';
import { isMobile } from '../models';
import type { AgentPermissionMode } from '../../shared/agentSettings';
import { appState } from '../models/AppService';
import { AGENT_MODE_INFO, agentModeDescription } from '../models/agent/agentPermission';
import { confirmAgentBypass } from '../models/agentBypassConfirm';
import { prepareChatAttachment } from '../models/agentChat/attachImage';
import type { ChatAttachmentFailure } from '../models/agentChat/attachImage';
import { agentChatControls, agentChatSession } from '../models/agentChat/chatApp';
import type { ChatAttachmentInput, ChatEntry } from '../models/agentChat/chatSession';
import { formatAgentChatCost } from '../models/agentChat/cost';
import { agentChatRunCard } from '../models/agentChat/runCard';
import { agentToolLabel } from '../models/agentChat/toolDisplay';
import { AgentChatMarkdown } from './AgentChatMarkdown';
import Tooltip from './Tooltip';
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
  // 모바일 키보드의 Enter 는 줄바꿈이고 보내기는 버튼으로 한다
  placeholderMobile: '메시지 입력',
  send: '보내기',
  stop: '중지',
  resumeContinue: '계속',
  resumeRetry: '다시 시도',
  empty: '이 창에 열린 프로젝트를 읽고 편집할 수 있습니다. 쓸 프로필과 권한 모드는 입력 칸 아래에서 바꿉니다.',
  profilePick: '프로필',
  profileNone: '프로필 선택',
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
  rewind: '대화 되돌리기',
  rewindTip: '이 글을 보내기 전으로 대화를 되돌리고, 글을 입력 상자에 다시 넣습니다. 프로젝트에 한 편집은 되돌리지 않습니다.',
  rewindAsk: '이 글부터 뒤의 대화를 지웁니다.',
  rewindYes: '되돌리기',
  rewindNo: '취소',
  branch: '새 대화로 갈라내기',
  branchTipUser: '이 글을 보내기 전까지의 대화를 새 대화로 복사하고, 글을 입력 상자에 넣습니다. 지금 대화는 대화 목록에 그대로 남습니다.',
  branchTipAnswer: '이 답변까지의 대화를 새 대화로 복사해 엽니다. 지금 대화는 대화 목록에 그대로 남습니다.',
  branchFailed: '새 대화로 갈라내지 못했습니다.',
  attach: '이미지 붙이기',
  attachTip: '이미지 붙이기(붙여넣기나 끌어다 놓기도 됩니다)',
  attachRemove: '빼기',
  attachedLabel: (n: number) => `이미지 ${n}`,
  attachTooMany: (max: number) => `이미지는 글 하나에 ${max}장까지 붙일 수 있습니다.`,
  attachFailed: {
    type: 'PNG, JPEG, WebP 이미지만 붙일 수 있습니다.',
    'too-large': '한 장이 20MB를 넘는 이미지는 붙일 수 없습니다.',
    decode: '이미지로 열리지 않는 파일입니다.',
  } as Record<ChatAttachmentFailure, string>,
  resumeWithoutImages: '이미지를 빼고 다시 시도',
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
  // 사용량 줄: 마지막 요청 한 번의 크기 → 이번 답(보낸 글 한 번) → 대화 누적 순서. 합친 수치에는 무엇의 합인지 이름을 붙인다
  lastCall: (input: number) => `마지막 요청 ${input.toLocaleString()}토큰`,
  turn: (calls: number, hit: boolean, percent: string, cost: string) =>
    `이번 답: 요청 ${calls.toLocaleString()}번 · 캐시 ${hit ? 'Y' : 'N'}(${percent})` + (cost ? ` · ${cost}` : ''),
  costEstimate: (cost: string) => `대화 누적 ${cost}`,
  costPartial: (cost: string) => `대화 누적 ${cost} 이상`,
  costUnknown: '대화 누적 비용 모름(가격 미등록)',
  lastCallTip: (p: { input: number; newInput: number; cacheRead: number; cacheWrite: number; output: number }) =>
    `마지막 요청(모델을 한 번 부른 것): 입력 ${p.input.toLocaleString()}토큰(새 입력 ${p.newInput.toLocaleString()} · 캐시 읽기 ${p.cacheRead.toLocaleString()} · 캐시 쓰기 ${p.cacheWrite.toLocaleString()}) · 출력 ${p.output.toLocaleString()}토큰. 제공자가 응답에 알려 준 값입니다.`,
  turnTip: (p: { calls: number; input: number; cacheRead: number; output: number }) =>
    `이번 답(마지막으로 보낸 글에 답하느라 모델을 ${p.calls.toLocaleString()}번 부른 것의 합): 입력 ${p.input.toLocaleString()}토큰 가운데 캐시 읽기 ${p.cacheRead.toLocaleString()} · 출력 ${p.output.toLocaleString()}토큰. 요청마다 대화 전체를 다시 보내므로 입력은 요청 수만큼 겹쳐 셉니다.`,
  usageTip: (p: { input: number; cacheRead: number; cacheWrite: number; output: number }) =>
    `대화 누적(이 대화에서 모델을 부른 것 전부의 합): 새 입력 ${p.input.toLocaleString()} · 캐시 읽기 ${p.cacheRead.toLocaleString()} · 캐시 쓰기 ${p.cacheWrite.toLocaleString()} · 출력 ${p.output.toLocaleString()} 토큰`,
  costTip: (p: { input: string; cacheRead: string; cacheWrite: string; output: string }) =>
    `대화 누적 예상 비용: 새 입력 ${p.input} · 캐시 읽기 ${p.cacheRead} · 캐시 쓰기 ${p.cacheWrite} · 출력 ${p.output}. 실제 청구와 다를 수 있습니다.`,
  list: '목록',
  listBack: '대화로 돌아가기',
  listTitle: '저장된 대화',
  listEmpty: '저장된 대화가 없습니다. 글을 보내면 그 대화가 저장됩니다.',
  listNote: `대화는 이 PC의 앱 설정 폴더에 최근 ${AGENT_CHAT_CONVERSATION_MAX}개까지 저장됩니다. 넘으면 가장 오래 쓰지 않은 대화부터 자동으로 지워집니다. 백업, 동기화, 내보내기에는 들어가지 않습니다.`,
  listNoteMobile: `대화는 이 기기의 앱 설정 폴더에 최근 ${AGENT_CHAT_CONVERSATION_MAX}개까지 저장됩니다. 넘으면 가장 오래 쓰지 않은 대화부터 자동으로 지워집니다. 백업, 동기화, 내보내기에는 들어가지 않습니다.`,
  listRunning: '대화가 진행 중일 때는 다른 대화를 열 수 없습니다.',
  listCurrent: '열려 있음',
  listDelete: '지우기',
  listDeleteAsk: '지울까요? 되살릴 수 없습니다.',
  listDeleteYes: '지우기',
  listDeleteNo: '취소',
  listItemMeta: (when: string, size: string) => `${when} · ${size}`,
  undoTurn: (count: number) => `이 답변의 편집 ${count}건 되돌리기`,
  undoTurnDone: (count: number) => `이 답변의 편집 ${count}건을 되돌렸습니다.`,
  undoTurnBlocked: (count: number, reason: string) => `이 답변의 편집 ${count}건: ${reason}`,
  undoTurnPlain: (count: number) => `되돌리기 기록이 없는 일 ${count}건(만들기, 예약 등)은 되돌릴 수 없습니다.`,
} as const;

/** 캐시율 글 — 읽은 것이 있는데 반올림하면 0 이 되는 경우는 「1% 미만」. */
export function agentChatCacheRateText(hit: boolean, rate: number): string {
  const percent = Math.round(rate * 100);
  return hit && percent < 1 ? '1% 미만' : `${percent}%`;
}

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
export const AGENT_CHAT_HEAD_BTN = 'btn text-sm back-gray px-2.5 py-1 rounded-md disabled:opacity-50';
/** 아이콘 하나짜리 버튼(28px, 마우스를 올리면 옅은 덮개) — 창 머리의 접기·닫기, 목록의 휴지통 */
export const AGENT_CHAT_ICON_BTN = 'setting-icon-btn disabled:opacity-50';
/** 모바일 머리의 글자 버튼 — 손가락으로 누르기 좋은 높이(36px) */
export const AGENT_CHAT_MOBILE_HEAD_BTN = 'btn flex-none text-sm back-gray px-3 h-9 rounded-md disabled:opacity-50';
const HEAD_BTN = AGENT_CHAT_HEAD_BTN;
// 모바일은 아이콘 버튼을 36px 로 키운다(PC 는 28px 그대로)
const ICON_BTN = AGENT_CHAT_ICON_BTN + (isMobile ? ' !h-9 !w-9' : '');
/** 대화형(넓은 화면)에서 본문과 입력 칸이 맞추는 가운데 단의 폭 */
const WIDE_COLUMN = 'mx-auto w-full max-w-[760px]';

function EntryView({ entry }: { entry: ChatEntry }) {
  if (entry.kind === 'user') {
    return (
      <div className="flex flex-col items-end" data-agent-chat-entry="user">
        {!!entry.images?.length && (
          <div className="mb-1 flex max-w-[85%] flex-wrap justify-end gap-1" data-agent-chat-user-images="">
            {entry.images.map((image) =>
              image.thumb ? (
                <img
                  key={image.n}
                  src={image.thumb}
                  alt={T.attachedLabel(image.n)}
                  title={image.name ? `${T.attachedLabel(image.n)} · ${image.name}` : T.attachedLabel(image.n)}
                  className="h-16 w-16 rounded-md border line-color object-cover"
                  draggable={false}
                />
              ) : (
                <span
                  key={image.n}
                  className="flex h-16 w-16 items-center justify-center rounded-md border line-color text-xs text-faint"
                >
                  {T.attachedLabel(image.n)}
                </span>
              ),
            )}
          </div>
        )}
        {entry.text && (
          <div
            className="max-w-[85%] rounded-lg bg-[var(--c-sky-bg)] text-[var(--c-sky-fg)] px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words select-text"
            data-agent-chat-user-text=""
          >
            {entry.text}
          </div>
        )}
        <EntryActions entry={entry} />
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
        {!entry.streaming && entry.text && <EntryActions entry={entry} />}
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

/** 글 아래의 작은 버튼(복사·대화 되돌리기·갈라내기)이 함께 쓰는 모양 */
const ENTRY_ACTION = 'btn-ghost inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted select-none disabled:opacity-50';

/**
 * 글 하나 아래의 버튼 줄 — 「복사」와, 그 줄에서 할 수 있으면 「대화 되돌리기」(사용자 글)·「새 대화로 갈라내기」(사용자 글과 턴의 마지막 답).
 * 대화 되돌리기는 뒤의 대화를 지우므로 그 자리에서 한 번 더 묻는다. 둘 다 프로젝트에 한 편집은 건드리지 않는다(턴마다의 「편집 되돌리기」가 따로 있다).
 */
const EntryActions = observer(({ entry }: { entry: Extract<ChatEntry, { kind: 'user' | 'assistant' }> }) => {
  const session = agentChatSession;
  const [asking, setAsking] = useState(false);
  const cut = session.reading ? null : session.conversationCutOf(entry.key);
  const user = entry.kind === 'user';
  useEffect(() => {
    if (!cut?.rewind) setAsking(false);
  }, [cut?.rewind]);
  return (
    <div
      className={'mt-1 flex flex-wrap items-center gap-x-1 gap-y-0.5 ' + (user ? 'justify-end' : '-ml-1.5')}
      data-agent-chat-entry-actions=""
    >
      {asking && cut?.rewind ? (
        <>
          <span className="px-1 text-xs text-amber-600 dark:text-amber-400">{T.rewindAsk}</span>
          <button
            type="button"
            className={ENTRY_ACTION + ' text-red-500 dark:text-red-400'}
            onClick={() => {
              setAsking(false);
              session.rewindConversation(entry.key);
            }}
            data-agent-chat-rewind-yes
          >
            {T.rewindYes}
          </button>
          <button type="button" className={ENTRY_ACTION} onClick={() => setAsking(false)} data-agent-chat-rewind-no>
            {T.rewindNo}
          </button>
        </>
      ) : (
        <>
          {entry.text && <CopyButton text={entry.text} />}
          {cut?.rewind && (
            <button type="button" className={ENTRY_ACTION} title={T.rewindTip} onClick={() => setAsking(true)} data-agent-chat-rewind>
              <FaUndo size={10} />
              <span>{T.rewind}</span>
            </button>
          )}
          {cut?.branch && (
            <button
              type="button"
              className={ENTRY_ACTION}
              title={user ? T.branchTipUser : T.branchTipAnswer}
              onClick={() => {
                void session.branchConversation(entry.key).then((ok) => {
                  if (!ok) appState.pushMessage(T.branchFailed, 'error');
                });
              }}
              data-agent-chat-branch
            >
              <FaCodeBranch size={10} />
              <span>{T.branch}</span>
            </button>
          )}
        </>
      )}
    </div>
  );
});

/** 글(답변은 마크다운 원문)을 복사한다. 누른 뒤 잠깐 「복사됨」으로 바뀐다. */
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
      className={ENTRY_ACTION}
      onClick={() => {
        void Promise.resolve()
          .then(() => navigator.clipboard.writeText(text))
          .then(() => setCopied(true))
          .catch(() => {});
      }}
      data-agent-chat-copy
    >
      {copied ? <FaCheck size={11} /> : <FaCopy size={11} />}
      <span>{copied ? T.copied : T.copy}</span>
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
  const full = (agentChatSession.reading ?? agentChatSession).toolImagesOf(entry.callId);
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
  const current = meta.id === (session.reading ?? session).conversationId;
  const owner = meta.id === session.conversationId;
  const locked = (session.running && !session.automating) || session.busy;
  return (
    <div
      className={'relative rounded-lg ' + (current ? 'list-row-selected' : 'hover-row')}
      data-agent-chat-conversation={meta.id}
      {...(current ? { 'aria-current': 'true' as const } : {})}
    >
      <button
        type="button"
        className="block w-full rounded-lg py-2 pl-3 pr-10 text-left disabled:cursor-default"
        disabled={locked || current}
        title={locked && session.running ? T.listRunning : undefined}
        onClick={() => {
          void session.openConversation(meta.id).then((ok) => {
            if (ok) onOpened?.();
          });
        }}
        data-agent-chat-conversation-open
      >
        <div className="line-clamp-2 break-words text-sm leading-snug text-default">{meta.title}</div>
        <div className="mt-1 truncate text-xs font-normal text-muted">{meta.model}</div>
        <div className="truncate text-xs font-normal text-faint">
          {T.listItemMeta(agentChatWhenText(meta.updatedAt), agentChatSizeText(meta.bytes))}
          {current && <span> · {T.listCurrent}</span>}
          {owner && session.automating && <span className="text-default"> · 자동화 중</span>}
        </div>
      </button>
      {!asking && (
        <div className="absolute right-1.5 top-1.5">
          <Tooltip content={T.listDelete}>
            <button
              type="button"
              className={ICON_BTN + ' text-red-500 dark:text-red-400'}
              disabled={session.busy || (owner && session.running) || !!session.reading}
              onClick={() => setAsking(true)}
              data-agent-chat-conversation-delete
            >
              <FaTrash size={13} />
            </button>
          </Tooltip>
        </div>
      )}
      {asking && (
        <div className="flex items-center gap-1.5 px-3 pb-2">
          <span className="min-w-0 flex-1 text-xs text-amber-600 dark:text-amber-400">{T.listDeleteAsk}</span>
          <button
            type="button"
            className={HEAD_BTN}
            disabled={session.busy || (owner && session.running) || !!session.reading}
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
      )}
    </div>
  );
});

/**
 * 저장된 대화 목록 — 위에 제목(과 onNew 가 있으면 「새 대화」 버튼), 가운데 줄들(여기만 스크롤), 맨 아래에 보관 안내.
 * 목록을 아직 읽지 못했으면 아무것도 내지 않는다. 높이는 부모가 준다(h-full).
 */
export const AgentChatConversations = observer(({ onOpened, onNew }: { onOpened?: () => void; onNew?: () => void }) => {
  const session = agentChatSession;
  const conversations = session.conversations;
  if (conversations === null) return null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex-none space-y-2.5 px-3 pb-2 pt-3">
        <div className="text-sm font-semibold text-default">{T.listTitle}</div>
        {onNew && (
          <button
            type="button"
            className="btn-ghost flex w-full items-center justify-center gap-2 rounded-lg border line-color px-3 py-2 text-sm text-default disabled:opacity-50"
            disabled={!session.hasConversation || session.automating || !!session.reading}
            onClick={onNew}
            data-agent-chat-new
          >
            <span>{T.newChat}</span>
            <FaPlus size={11} />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-2" data-agent-chat-conversations="">
        {session.storeMessage && (
          <p className="px-1 text-xs text-amber-600 dark:text-amber-400" data-agent-chat-store-message="">
            {session.storeMessage}
          </p>
        )}
        {conversations.length === 0 && <p className="px-1 text-xs text-faint">{T.listEmpty}</p>}
        {conversations.map((meta) => (
          <ConversationRow key={meta.id} meta={meta} onOpened={onOpened} />
        ))}
      </div>
      <p className="flex-none border-t line-color px-3 py-2 text-xs leading-relaxed text-faint">{isMobile ? T.listNoteMobile : T.listNote}</p>
    </div>
  );
});

/**
 * 대화 본문 — 줄들, 진행 한 줄, 「계속」·「다시 시도」. 새 줄이 생기거나 받는 중인 답이 늘면 맨 아래로 따라간다.
 * hidden = 자리만 숨김(스크롤 위치를 지키려고 떼지 않는다). stamp = 다시 보일 때 맨 아래로 맞추려고 주는 값.
 */
export const AgentChatTranscript = observer(
  ({ wide, hidden, stamp }: { wide?: boolean; hidden?: boolean; stamp?: unknown }) => {
    const session = agentChatSession.reading ?? agentChatSession;
    const listRef = useRef<HTMLDivElement | null>(null);
    const entryCount = session.entries.length;
    const lastEntry = entryCount ? session.entries[entryCount - 1] : null;
    const lastStamp = lastEntry
      ? `${lastEntry.key}:${lastEntry.kind === 'tool' ? lastEntry.state : lastEntry.kind === 'assistant' ? lastEntry.text.length : ''}`
      : '';

    useEffect(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    }, [session, entryCount, lastStamp, session.progress, hidden, stamp, agentChatRunCard.phase]);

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
          {!agentChatSession.reading && !session.running && session.recovery && (
            <div className="min-w-0 space-y-1 break-words rounded-lg border line-color p-2 text-sm text-default">
              <strong>중단된 자동화 · {session.recovery.project || '프로젝트 없음'}</strong>
              {session.recovery.jobId && <p className="text-xs text-body">작업 번호 {session.recovery.jobId}</p>}
              <p>{session.recovery.status}</p>
              <p>{session.recoverySummary ?? '원래 프로젝트를 열어 주세요.'}</p>
              <p className="text-xs text-body">자동화 모드를 직접 켜면 기존 사용량을 반영해 저장 결과만 검수합니다. 생성과 편집은 다시 실행하지 않습니다.</p>
              <button type="button" className={HEAD_BTN} disabled={session.busy || !session.recoverySummary}
                onClick={() => void session.reviewRecovery()}>검수 이어가기</button>
            </div>
          )}
          {!agentChatSession.reading && !session.running && !session.recovery && session.resume && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className={HEAD_BTN} onClick={() => void session.resumeTurn()} data-agent-chat-resume>
                {session.resume === 'continue' ? T.resumeContinue : T.resumeRetry}
              </button>
              {session.canDropImages && (
                <button
                  type="button"
                  className={HEAD_BTN}
                  onClick={() => void session.retryWithoutImages()}
                  data-agent-chat-drop-images
                >
                  {T.resumeWithoutImages}
                </button>
              )}
            </div>
          )}
          {!agentChatSession.reading && <RunCard />}
        </div>
      </div>
    );
  },
);

interface ChipMenuItem {
  value: string;
  label: string;
  sub?: string;
  /** 이름을 위험 색으로(「권한 무시」) */
  danger?: boolean;
}

/** 위험 글자 색(SPEC — 위험 글자는 이 조합) */
const DANGER_TEXT = 'text-red-500 dark:text-red-400';

const CHIP =
  'btn-ghost flex h-8 min-w-0 items-center gap-1.5 rounded-lg border line-color px-2.5 text-sm text-default disabled:opacity-50' +
  (isMobile ? ' !h-9' : '');
/** 보내기·중지 버튼 크기(모바일은 손가락으로 누르기 좋게 40px) */
const SEND_SIZE = isMobile ? 'h-10 w-11' : 'h-8 w-9';

/** 권한 모드 설명 — 환경설정 화면의 글을 그대로 쓰되, 그 화면의 자리를 가리키는 말(「아래」)만 이 메뉴에 맞게 바꾼다. */
export function agentChatModeNote(mode: AgentPermissionMode): string {
  return agentModeDescription(mode).replace('아래 「생성 맡기기」', '환경설정의 「생성 맡기기」');
}

/**
 * 입력 상자 안 아래 줄의 고르기 둘과 표시 하나 — 쓸 프로필, 권한 모드, 「생성 맡기기 켜짐」.
 * 버튼을 누르면 위로 메뉴가 열리고(줄마다 이름과 설명, 지금 값에 체크), 고르면 바로 저장된다(환경설정 「에이전트」 탭과 같은 값).
 * 「생성 맡기기」는 여기서 바꾸지 않는다(표시만). 대화가 도는 동안에는 바꾸지 못한다. 메뉴를 열 때마다 지금 값을 다시 읽는다.
 */
const ComposerControls = observer(() => {
  const session = agentChatSession;
  const controls = agentChatControls;
  const [menu, setMenu] = useState<'profile' | 'mode' | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    void controls.refresh();
    return watchAutomation(() => {
      setMenu(null);
      void controls.refresh();
    });
  }, [controls]);
  // 바깥을 누르거나 Esc 를 누르면 닫는다
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  const locked = session.running || session.busy || controls.busy;
  if (!controls.profiles.length && !controls.settings) return null;
  const active = controls.profiles.find((p) => p.id === controls.activeId);
  const automation = controls.settings?.automationId;
  const mode = automation ? undefined : controls.settings?.permissionMode;
  const toggle = (which: 'profile' | 'mode') => {
    if (menu === which) {
      setMenu(null);
      return;
    }
    setMenu(which);
    void controls.refresh();
  };
  const items: ChipMenuItem[] =
    menu === 'profile'
      ? controls.profiles.map((p) => ({ value: p.id, label: p.name, sub: p.model }))
      : menu === 'mode'
        ? AGENT_SELECTABLE_PERMISSION_MODES.map((m) => ({
            value: m,
            label: AGENT_MODE_INFO[m].label,
            sub: agentChatModeNote(m),
            danger: agentModeIgnoresHuman(m),
          }))
        : [];
  const picked = menu === 'profile' ? controls.activeId : mode;
  const pick = (value: string) => {
    const which = menu;
    setMenu(null);
    if (which === 'profile') {
      if (value === controls.activeId) return;
      void controls.setActiveProfile(value).then((ok) => {
        if (!ok) appState.pushMessage(T.profileFailed, 'error');
      });
    } else if (which === 'mode') {
      if (value === mode) return;
      const apply = () =>
        controls.setPermissionMode(value as AgentPermissionMode).then((ok) => {
          if (!ok) appState.pushMessage(T.modeFailed, 'error');
        });
      // 「권한 무시」는 고를 때 한 번 묻는다(환경설정 탭과 같은 확인 창)
      if (agentModeIgnoresHuman(value)) void confirmAgentBypass().then((yes) => (yes ? apply() : undefined));
      else void apply();
    }
  };
  // 좁은 위젯에서는 프로필 버튼이 먼저 줄어든다(글자는 말줄임). 메뉴는 이 줄의 왼쪽 끝에 맞춰 위로 연다(창 밖으로 나가지 않게).
  return (
    <div
      ref={rootRef}
      className={'relative flex min-w-0 max-w-full items-center gap-1.5' + (isMobile ? ' flex-1 flex-wrap' : '')}
      data-agent-chat-controls=""
    >
      {controls.profiles.length > 0 && (
        <button
          type="button"
          className={CHIP + ' max-w-[17rem] shrink'}
          disabled={locked}
          title={T.profilePickTip}
          aria-haspopup="menu"
          aria-expanded={menu === 'profile'}
          onClick={() => toggle('profile')}
          data-agent-chat-profile={controls.activeId ?? ''}
        >
          <span className="min-w-0 truncate">{active ? `${active.name} · ${active.model}` : T.profileNone}</span>
          <FaChevronDown className="flex-none text-faint" size={9} />
        </button>
      )}
      {mode && (
        <button
          type="button"
          className={CHIP + ' flex-none'}
          disabled={locked}
          title={`${T.modePick}: ${agentChatModeNote(mode)}`}
          aria-haspopup="menu"
          aria-expanded={menu === 'mode'}
          onClick={() => toggle('mode')}
          data-agent-chat-mode={mode}
        >
          <span className={agentModeIgnoresHuman(mode) ? DANGER_TEXT : undefined}>{AGENT_MODE_INFO[mode].label}</span>
          <FaChevronDown className="flex-none text-faint" size={9} />
        </button>
      )}
      {automation && <span className="flex-none text-xs text-default">자동화 · 권한 무시</span>}
      {!automation && controls.generationOn && (
        <span
          className="flex-none rounded-full bg-[var(--c-yellow-bg)] px-2 py-0.5 text-xs text-[var(--c-yellow-fg)] whitespace-nowrap"
          title={T.generationOnTip}
          data-agent-chat-generation=""
        >
          {T.generationOn}
        </span>
      )}
      {menu && (
        <div
          role="menu"
          aria-label={menu === 'profile' ? T.profilePick : T.modePick}
          className={
            'absolute bottom-full left-0 z-10 mb-2 max-h-[340px] w-[19rem] overflow-y-auto rounded-xl border line-color bg-[var(--c-surface-2)] p-1.5 shadow-xl ' +
            // 모바일: 메뉴가 줄 왼쪽(첨부 버튼 오른쪽)에서 시작하므로 화면 오른쪽 밖으로 나가지 않게 더 줄인다
            (isMobile ? 'max-w-[calc(100vw-5rem)]' : 'max-w-[calc(100vw-2rem)]')
          }
          data-agent-chat-menu={menu}
        >
          <div className="px-2.5 pb-1 pt-1.5 text-xs text-faint">{menu === 'profile' ? T.profilePick : T.modePick}</div>
          {items.map((item) => {
            const on = item.value === picked;
            return (
              <button
                key={item.value}
                type="button"
                role="menuitemradio"
                aria-checked={on}
                className="btn-ghost flex w-full items-start gap-3 rounded-lg px-2.5 py-2 text-left"
                onClick={() => pick(item.value)}
                data-agent-chat-menu-item={item.value}
              >
                <span className="min-w-0 flex-1">
                  <span className={'block break-words text-sm ' + (item.danger ? DANGER_TEXT : 'text-default')}>{item.label}</span>
                  {item.sub && <span className="mt-0.5 block break-words text-xs leading-relaxed text-muted">{item.sub}</span>}
                </span>
                <FaCheck className={'mt-1 flex-none text-[var(--c-focus-ring)]' + (on ? '' : ' invisible')} size={11} />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
});

/**
 * 입력 상자 — 글 칸과 그 아래 줄(프로필·권한 모드 고르기, 「보내기」·「중지」)이 한 상자 안에 있고, 상자 밑에 사용량·예상 비용 한 줄.
 * 글 칸은 내용에 맞춰 높이가 늘어난다(상한 200px). onSent = 글을 보낸 직후(위젯이 목록을 닫는 데 쓴다).
 */
export const AgentChatComposer = observer(({ wide, onSent }: { wide?: boolean; onSent?: () => void }) => {
  const session = agentChatSession;
  const [input, setInput] = useState('');
  // 대화 되돌리기·갈라내기가 돌려놓은 글을 받는다(이 상자가 뜬 뒤에 생긴 것만)
  const draftStamp = session.draftStamp;
  const seenDraft = useRef(draftStamp);
  useEffect(() => {
    if (seenDraft.current === draftStamp) return;
    seenDraft.current = draftStamp;
    setInput(session.draft);
    inputRef.current?.focus();
  }, [draftStamp]);

  // 보낼 글에 붙인 이미지(보내면 비운다)
  const [pending, setPending] = useState<{ key: number; attachment: ChatAttachmentInput }[]>([]);
  const [preparing, setPreparing] = useState(0);
  const pendingKey = useRef(0);
  const pendingCount = useRef(0);
  pendingCount.current = pending.length;
  const fileRef = useRef<HTMLInputElement | null>(null);

  const addFiles = async (files: readonly File[]) => {
    if (!files.length) return;
    const room = AGENT_CHAT_ATTACHMENTS_PER_MESSAGE - pendingCount.current;
    if (files.length > room) appState.pushMessage(T.attachTooMany(AGENT_CHAT_ATTACHMENTS_PER_MESSAGE), 'error');
    const picked = files.slice(0, Math.max(0, room));
    if (!picked.length) return;
    pendingCount.current += picked.length;
    setPreparing((n) => n + 1);
    const failed = new Set<ChatAttachmentFailure>();
    try {
      for (const file of picked) {
        const res = await prepareChatAttachment(file, file.name || undefined);
        if (!res.ok) {
          failed.add(res.reason);
          continue;
        }
        const key = (pendingKey.current += 1);
        setPending((list) =>
          list.length < AGENT_CHAT_ATTACHMENTS_PER_MESSAGE ? list.concat([{ key, attachment: res.attachment }]) : list,
        );
      }
    } finally {
      setPreparing((n) => n - 1);
    }
    for (const reason of failed) appState.pushMessage(T.attachFailed[reason], 'error');
  };

  const imageFilesOf = (list: FileList | null | undefined): File[] =>
    Array.from(list ?? []).filter((file) => file.type.startsWith('image/') || !file.type);

  const submit = () => {
    const text = input.trim();
    if ((!text && !pending.length) || preparing > 0 || session.running || session.busy) return;
    const images = pending.map((p) => p.attachment);
    setInput('');
    setPending([]);
    onSent?.();
    agentChatRunCard.dismiss();
    void session.send(text, images);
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

  const lastCall = session.lastCall;
  const turnCache = session.turnCache;
  const turnText = turnCache
    ? T.turn(
        Math.max(1, session.turnCalls),
        turnCache.hit,
        agentChatCacheRateText(turnCache.hit, turnCache.rate),
        session.turnCost > 0 ? formatAgentChatCost(session.turnCost) : '',
      )
    : '';
  const totalText = session.hasUsage ? costText : '';
  const lineTip = [
    lastCall ? T.lastCallTip(lastCall) : '',
    turnCache
      ? T.turnTip({
          calls: Math.max(1, session.turnCalls),
          input: turnCache.input,
          cacheRead: turnCache.cacheRead,
          output: session.turnUsage?.outputTokens ?? 0,
        })
      : '',
    session.hasUsage ? usageTip : '',
  ]
    .filter(Boolean)
    .join('\n');

  const usageParts = (
    <>
      {lastCall && <span data-agent-chat-last-call="">{T.lastCall(lastCall.input)}</span>}
      {turnText && (
        <span data-agent-chat-turn-cache={turnCache!.hit ? 'Y' : 'N'}>
          {lastCall ? ' · ' : ''}
          {turnText}
        </span>
      )}
      {totalText && (
        <span className="text-muted" data-agent-chat-cost="">
          {lastCall || turnText ? ' · ' : ''}
          {totalText}
        </span>
      )}
    </>
  );

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 한글 조합 중의 Enter 는 보내지 않는다
    if (!isMobile && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
    // 앱 단축키가 입력 중인 글자를 가로채지 않게
    e.stopPropagation();
  };

  // 글 칸 높이를 내용에 맞춘다
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [input]);

  if (session.reading) return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 p-2 text-sm text-default">
      <span className="min-w-0 break-words">{session.running ? session.progress || '자동화 진행 중' : '자동화 종료'}</span>
      <button type="button" className={HEAD_BTN} disabled={session.busy} onClick={() => session.returnToAutomation()}>원래 대화로</button>
      {session.running
        ? <button type="button" className={HEAD_BTN} onClick={() => session.stop()}>자동 진행 중지</button>
        : <button type="button" className={HEAD_BTN} disabled={session.busy}
            onClick={() => void session.openConversation(session.reading!.conversationId!)}>이 대화에서 계속</button>}
    </div>
  );
  return (
    <div className={'px-2.5 pb-2.5 pt-1.5' + (wide ? ' md:px-4 md:pb-4' : '')} data-agent-chat-composer="">
      <div className={wide ? WIDE_COLUMN : ''}>
        <div
          className="cursor-text rounded-xl border line-color bg-[var(--c-input-bg)] px-2 pb-2 pt-2 focus-within:border-[var(--c-focus-ring)]"
          onClick={(e) => {
            if (e.target === e.currentTarget) inputRef.current?.focus();
          }}
          onDragOver={(e) => {
            if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault();
          }}
          onDrop={(e) => {
            const files = imageFilesOf(e.dataTransfer?.files);
            if (!files.length) return;
            e.preventDefault();
            e.stopPropagation();
            void addFiles(files);
          }}
          data-agent-chat-box=""
        >
          {pending.length > 0 && (
            <div className="mb-1.5 flex flex-wrap gap-1.5 px-1" data-agent-chat-pending="">
              {pending.map((p) => (
                <span
                  key={p.key}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-lg border line-color py-0.5 pl-0.5 pr-0.5"
                  data-agent-chat-pending-item=""
                >
                  {p.attachment.thumb ? (
                    <img src={p.attachment.thumb} alt="" className="h-9 w-9 flex-none rounded-md object-cover" draggable={false} />
                  ) : (
                    <span className="flex h-9 w-9 flex-none items-center justify-center rounded-md text-faint">
                      <FaImage size={13} />
                    </span>
                  )}
                  {p.attachment.name && (
                    <span className="min-w-0 max-w-[140px] truncate text-xs text-muted">{p.attachment.name}</span>
                  )}
                  <button
                    type="button"
                    className={ICON_BTN}
                    aria-label={T.attachRemove}
                    title={T.attachRemove}
                    onClick={() => setPending((list) => list.filter((x) => x.key !== p.key))}
                    data-agent-chat-pending-remove
                  >
                    <FaTimes size={11} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={inputRef}
            className="block w-full resize-none border-0 bg-transparent px-1.5 py-1 text-sm leading-relaxed text-[var(--c-input-text)] outline-none placeholder:text-[var(--c-text-faint)] focus:ring-0"
            rows={2}
            value={input}
            placeholder={isMobile ? T.placeholderMobile : T.placeholder}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={(e) => {
              // 클립보드에 그림이 있으면 붙인 이미지로 받는다(글만 있으면 보통의 붙여넣기)
              const files = imageFilesOf(e.clipboardData?.files);
              if (!files.length) return;
              e.preventDefault();
              void addFiles(files);
            }}
            onFocus={() => void agentChatControls.refresh()}
            data-agent-chat-input
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <Tooltip content={T.attachTip}>
              <button
                type="button"
                className={ICON_BTN}
                aria-label={T.attach}
                disabled={pending.length >= AGENT_CHAT_ATTACHMENTS_PER_MESSAGE}
                onClick={() => fileRef.current?.click()}
                data-agent-chat-attach
              >
                <FaImage size={13} />
              </button>
            </Tooltip>
            <input
              ref={fileRef}
              type="file"
              className="hidden"
              accept={AGENT_CHAT_ATTACHMENT_MIME_TYPES.join(',')}
              multiple
              onChange={(e) => {
                const files = imageFilesOf(e.target.files);
                e.target.value = '';
                void addFiles(files);
              }}
              data-agent-chat-attach-input
            />
            <ComposerControls />
            <span className="min-w-0 flex-1" />
            {session.running ? (
              <Tooltip content={T.stop}>
                <button
                  type="button"
                  className={'btn flex flex-none items-center justify-center rounded-lg back-gray ' + SEND_SIZE}
                  onClick={() => session.stop()}
                  data-agent-chat-stop
                >
                  <FaStop size={11} />
                </button>
              </Tooltip>
            ) : (
              <Tooltip content={T.send}>
                <button
                  type="button"
                  className={'btn-solid-sky flex flex-none items-center justify-center rounded-lg ' + SEND_SIZE}
                  disabled={(!input.trim() && !pending.length) || preparing > 0 || session.busy}
                  onClick={submit}
                  data-agent-chat-send
                >
                  <FaArrowUp size={13} />
                </button>
              </Tooltip>
            )}
          </div>
        </div>
        {isMobile ? (
          // 모바일: 좁은 폭에서 잘리지 않게 줄을 바꾸고, 풀이는 길게 눌러 보는 도움말로(마우스 올림이 없다)
          lineTip ? (
            <Tooltip content={lineTip} placement="top">
              <div className="mt-1 min-h-[1rem] break-words px-1.5 text-xs text-faint" data-agent-chat-usage="">
                {usageParts}
              </div>
            </Tooltip>
          ) : (
            <div className="mt-1 min-h-[1rem] break-words px-1.5 text-xs text-faint" data-agent-chat-usage="">
              {usageParts}
            </div>
          )
        ) : (
          <div className="mt-1 min-h-[1rem] truncate px-1.5 text-xs text-faint" title={lineTip || undefined} data-agent-chat-usage="">
            {usageParts}
          </div>
        )}
      </div>
    </div>
  );
});
