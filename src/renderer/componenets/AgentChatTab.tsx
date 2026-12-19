// 앱 안 대화 — 대화형 화면(상단 탭 「에이전트」, PC 와 Android 6 이상).
// 탭 전체를 대화에 쓴다: 왼쪽에 저장된 대화 목록(접을 수 있다), 가운데에 대화, 아래에 입력 칸.
// 모바일은 한 단: 머리의 「목록」 버튼이 대화 위에 서랍으로 목록을 연다(고르거나 바깥을 누르거나 뒤로 가기면 닫힌다).
// 위젯형(AgentChatWindow, PC 전용)과 같은 부품으로 같은 대화를 본다(AgentChatParts) — 이 탭이 열려 있는 동안 위젯은 숨는다.
import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { FaChevronLeft, FaChevronRight, FaPlus } from 'react-icons/fa';
import { isMobile } from '../models';
import { useBackLayer } from '../models/BackStackService';
import { agentChatControls, agentChatSession, agentChatWindow } from '../models/agentChat/chatApp';
import {
  AGENT_CHAT_HEAD_BTN,
  AGENT_CHAT_MOBILE_HEAD_BTN,
  AGENT_CHAT_WINDOW_TEXT,
  AgentChatComposer,
  AgentChatConversations,
  AgentChatTranscript,
} from './AgentChatParts';
import Tooltip from './Tooltip';

const T = AGENT_CHAT_WINDOW_TEXT;

export const AgentChatTab = observer(({ isActive }: { isActive: boolean }) => {
  const session = agentChatSession;
  const [listShown, setListShown] = useState(true);

  // 이 탭이 보이는 동안 위젯을 숨기고, 보일 때마다 저장된 대화 목록을 다시 읽는다
  useEffect(() => {
    agentChatWindow.setTabActive(isActive);
    if (isActive) {
      void session.refreshConversations();
      void agentChatControls.refresh();
    }
    return () => agentChatWindow.setTabActive(false);
  }, [isActive, session]);

  if (isMobile) return <AgentChatTabMobile isActive={isActive} />;

  const hasList = session.conversations !== null;
  const sideOpen = hasList && listShown;

  return (
    <div className="h-full min-h-0 flex" data-agent-chat-tab="">
      {sideOpen && (
        <div className="flex-none w-64 min-h-0" data-agent-chat-tab-list="">
          <AgentChatConversations onNew={() => session.reset()} />
        </div>
      )}
      {hasList && (
        // 목록과 본문 사이의 띠 — 프리셋 패널·히스토리와 같은 접기 손잡이(화살표 = 목록이 움직일 방향). 접혀 있으면 띠 어디를 눌러도 펼친다.
        <div
          className={'flex-none w-5 flex flex-col items-center border-r line-color' + (listShown ? '' : ' cursor-pointer')}
          onClick={listShown ? undefined : () => setListShown(true)}
          data-agent-chat-tab-gutter=""
        >
          <Tooltip content={listShown ? T.listHide : T.listShow}>
            <button
              type="button"
              className="splitter-toggle-btn"
              onClick={(e) => {
                e.stopPropagation();
                setListShown(!listShown);
              }}
              data-agent-chat-list-toggle
            >
              {listShown ? <FaChevronLeft size={10} /> : <FaChevronRight size={10} />}
            </button>
          </Tooltip>
          {!listShown && (
            <Tooltip content={T.newChat}>
              <button
                type="button"
                className="splitter-toggle-btn disabled:opacity-50"
                disabled={!session.hasConversation || session.automating || !!session.reading}
                onClick={(e) => {
                  e.stopPropagation();
                  session.reset();
                }}
                data-agent-chat-new
              >
                <FaPlus size={10} />
              </button>
            </Tooltip>
          )}
        </div>
      )}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        <div className="flex items-center gap-2 px-4 py-2 border-b line-color" data-agent-chat-head="">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-default truncate">{T.title}</div>
            {(session.reading ?? session).profileLabel && <div className="text-xs text-faint truncate">{(session.reading ?? session).profileLabel}</div>}
          </div>
          {!hasList && (
            <button
              type="button"
              className={AGENT_CHAT_HEAD_BTN}
              disabled={!session.hasConversation || session.automating || !!session.reading}
              onClick={() => session.reset()}
              data-agent-chat-new
            >
              {T.newChat}
            </button>
          )}
        </div>
        <AgentChatTranscript wide stamp={isActive} />
        <AgentChatComposer wide />
      </div>
    </div>
  );
});

/**
 * 모바일 한 단 배치 — 머리 [목록] 제목 [새 대화], 본문(스크롤), 바닥에 붙은 입력 칸.
 * 키보드가 뜨면 웹뷰 높이가 줄어 입력 칸이 키보드 바로 위로 올라온다(앱의 다른 모바일 입력 칸과 같은 방식, 따로 계산하지 않음).
 * 목록 서랍은 이 탭 안에만 덮는다(탭 줄과 하단 바는 가리지 않는다). 탭이 안 보이면 닫는다.
 */
const AgentChatTabMobile = observer(({ isActive }: { isActive: boolean }) => {
  const session = agentChatSession;
  const [drawer, setDrawer] = useState(false);
  const hasList = session.conversations !== null;
  const drawerOpen = drawer && hasList && isActive;

  useEffect(() => {
    if (!isActive) setDrawer(false);
  }, [isActive]);
  // Android 뒤로 가기(와 Esc)는 먼저 서랍을 닫는다
  useBackLayer(drawerOpen, () => setDrawer(false));

  return (
    <div className="relative h-full min-h-0 flex flex-col" data-agent-chat-tab="">
      <div className="flex-none flex items-center gap-2 px-2 py-1.5 border-b line-color" data-agent-chat-head="">
        {hasList && (
          <button
            type="button"
            className={AGENT_CHAT_MOBILE_HEAD_BTN}
            aria-expanded={drawerOpen}
            onClick={() => {
              const next = !drawerOpen;
              setDrawer(next);
              if (next) void session.refreshConversations();
            }}
            data-agent-chat-list-toggle
          >
            {T.list}
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold text-default truncate">{T.title}</div>
          {(session.reading ?? session).profileLabel && <div className="text-xs text-faint truncate">{(session.reading ?? session).profileLabel}</div>}
        </div>
        <button
          type="button"
          className={AGENT_CHAT_MOBILE_HEAD_BTN}
          disabled={!session.hasConversation || session.automating || !!session.reading}
          onClick={() => {
            session.reset();
            setDrawer(false);
          }}
          data-agent-chat-new
        >
          {T.newChat}
        </button>
      </div>
      <AgentChatTranscript stamp={isActive} />
      <div className="flex-none">
        <AgentChatComposer onSent={() => setDrawer(false)} />
      </div>
      {drawerOpen && (
        // 서랍: 어두운 바깥을 누르면 닫힌다. 층은 이 탭 안의 것이라 전역 z 값을 쓰지 않는다.
        <div
          className="absolute inset-0 z-10 flex"
          style={{ backgroundColor: 'rgba(0,0,0,0.35)' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawer(false);
          }}
          data-agent-chat-drawer=""
        >
          <div className="h-full w-[85%] max-w-[340px] min-h-0 bg-[var(--c-zone)] border-r line-color shadow-2xl" data-agent-chat-tab-list="">
            <AgentChatConversations onOpened={() => setDrawer(false)} />
          </div>
        </div>
      )}
    </div>
  );
});

export default AgentChatTab;
