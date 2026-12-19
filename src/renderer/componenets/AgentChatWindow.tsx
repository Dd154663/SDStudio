// 앱 안 대화 — 위젯형 대화 창(PC 전용). 프로젝트 화면 위에 띄워 같이 본다.
// 떠 있는 작은 창: 머리를 끌어 옮기고, 접으면 머리만 남는다. 대화상자 스택(appState.dialogs)에 올리지 않는다 —
// 에이전트의 확인 창(z-confirm)이 이 창 위에 뜬다. 층위는 z-widget(모달·환경설정보다 아래).
// 본문·입력 칸·목록은 대화형 탭(AgentChatTab)과 같은 부품이고 같은 대화를 본다(AgentChatParts).
// 「에이전트」 탭이 열려 있는 동안에는 이 창을 그리지 않는다(같은 대화가 두 군데 보이지 않게). 「탭으로」는 이 창을 닫고 탭을 연다.
import { useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { FaChevronDown, FaMinus, FaTimes } from 'react-icons/fa';
import { isMobile } from '../models';
import { agentChatSession, agentChatWindow } from '../models/agentChat/chatApp';
import {
  AGENT_CHAT_ICON_BTN,
  AGENT_CHAT_WINDOW_TEXT,
  AgentChatComposer,
  AgentChatConversations,
  AgentChatTranscript,
} from './AgentChatParts';
import Tooltip from './Tooltip';

export { AGENT_CHAT_UNDO_BLOCK_TEXT, AGENT_CHAT_WINDOW_TEXT, agentChatSizeText, agentChatWhenText } from './AgentChatParts';

const T = AGENT_CHAT_WINDOW_TEXT;
const WIDTH = 400;
// 좁은 창 머리에 글자 버튼 셋과 아이콘 버튼 둘이 들어가야 해 좌우 여백만 조금 줄인다
const HEAD_BTN = 'btn text-sm back-gray px-2 py-1 rounded-md disabled:opacity-50';

export const AgentChatWindow = observer(() => {
  const session = agentChatSession;
  const win = agentChatWindow;
  const [showList, setShowList] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const [viewH, setViewH] = useState(() => window.innerHeight);

  useEffect(() => {
    const onResize = () => setViewH(window.innerHeight);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (isMobile || !win.open || win.tabActive) return null;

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

  const conversations = session.conversations;
  const listOpen = showList && conversations !== null;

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
          {(session.reading ?? session).profileLabel && <div className="text-xs text-faint truncate">{(session.reading ?? session).profileLabel}</div>}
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
          disabled={!session.hasConversation || session.automating || !!session.reading}
          onClick={() => {
            session.reset();
            setShowList(false);
          }}
          data-agent-chat-new
        >
          {T.newChat}
        </button>
        {win.canOpenTab && (
          <button type="button" className={HEAD_BTN} title={T.toTabTip} onClick={() => win.toTab()} data-agent-chat-to-tab>
            {T.toTab}
          </button>
        )}
        <Tooltip content={win.minimized ? T.restore : T.minimize}>
          <button type="button" className={AGENT_CHAT_ICON_BTN} onClick={() => win.setMinimized(!win.minimized)} data-agent-chat-minimize>
            {win.minimized ? <FaChevronDown size={12} /> : <FaMinus size={12} />}
          </button>
        </Tooltip>
        <Tooltip content={T.close}>
          <button type="button" className={AGENT_CHAT_ICON_BTN} onClick={() => win.close()} data-agent-chat-close>
            <FaTimes size={13} />
          </button>
        </Tooltip>
      </div>
      {!win.minimized && (
        <>
          {listOpen && (
            <div className="flex-1 min-h-0">
              <AgentChatConversations onOpened={() => setShowList(false)} />
            </div>
          )}
          <AgentChatTranscript hidden={listOpen} />
          <AgentChatComposer onSent={() => setShowList(false)} />
        </>
      )}
    </div>
  );
});

export default AgentChatWindow;
