// 앱 안 대화 — 대화형 화면(상단 탭 「에이전트」, PC 전용, 숨김 스위치 뒤).
// 탭 전체를 대화에 쓴다: 왼쪽에 저장된 대화 목록(접을 수 있다), 가운데에 대화, 아래에 입력 칸.
// 위젯형(AgentChatWindow)과 같은 부품으로 같은 대화를 본다(AgentChatParts) — 이 탭이 열려 있는 동안 위젯은 숨는다.
import { useEffect, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { agentChatControls, agentChatSession, agentChatWindow } from '../models/agentChat/chatApp';
import {
  AGENT_CHAT_HEAD_BTN,
  AGENT_CHAT_WINDOW_TEXT,
  AgentChatComposer,
  AgentChatConversations,
  AgentChatTranscript,
} from './AgentChatParts';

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

  const hasList = session.conversations !== null;
  const newChat = (
    <button
      type="button"
      className={AGENT_CHAT_HEAD_BTN}
      disabled={!session.hasConversation}
      onClick={() => session.reset()}
      data-agent-chat-new
    >
      {T.newChat}
    </button>
  );

  return (
    <div className="h-full min-h-0 flex" data-agent-chat-tab="">
      {hasList && listShown && (
        <div className="flex-none w-60 min-h-0 flex flex-col border-r line-color" data-agent-chat-tab-list="">
          <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-2 space-y-2" data-agent-chat-conversations="">
            <AgentChatConversations />
          </div>
        </div>
      )}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        <div className="flex items-center gap-1.5 px-2.5 py-1.5 border-b line-color" data-agent-chat-head="">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-default truncate">{T.title}</div>
            {session.profileLabel && <div className="text-xs text-faint truncate">{session.profileLabel}</div>}
          </div>
          {hasList && (
            <button type="button" className={AGENT_CHAT_HEAD_BTN} onClick={() => setListShown(!listShown)} data-agent-chat-list-toggle>
              {listShown ? T.listHide : T.listShow}
            </button>
          )}
          {newChat}
        </div>
        <AgentChatTranscript wide stamp={isActive} />
        <AgentChatComposer wide />
      </div>
    </div>
  );
});

export default AgentChatTab;
