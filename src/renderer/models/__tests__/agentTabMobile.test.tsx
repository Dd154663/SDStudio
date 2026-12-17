// 환경설정 「에이전트」 탭의 모바일 경계: MCP 연결(스위치·토큰·주소)은 PC 전용이라 모바일에서는 조회도, 그리기도 하지 않는다.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

const mockBackend: any = {};
jest.mock('../index', () => ({
  get backend() {
    return mockBackend;
  },
  get taskQueueService() {
    return { isGenerationHost: true, agentRunState: () => ({ running: false, byAgent: false, used: 0 }) };
  },
  isMobile: true,
}));
jest.mock('../AppService', () => ({ appState: { pushMessage: jest.fn(), confirmAsync: jest.fn(async () => true) } }));

import ConfigAgentTab from '../../componenets/ConfigAgentTab';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

test('모바일: MCP 상태·토큰을 읽지 않고 연결 구획이 없다, 앱 안 대화 구획은 나온다', async () => {
  const TOKEN = 'secret-token-abcdef';
  mockBackend.agentStatus = jest.fn(async () => ({
    available: true,
    enabled: true,
    state: 'on',
    url: 'http://127.0.0.1:1/mcp',
    port: 1,
    hasToken: true,
  }));
  mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: 'http://127.0.0.1:1/mcp', token: TOKEN }));
  mockBackend.agentStdioConfigs = jest.fn();
  mockBackend.agentChatState = jest.fn(async () => ({
    profiles: [],
    activeId: null,
    keyStorage: 'encrypted',
    instructions: { extra: '', custom: '', customBase: '' },
  }));
  mockBackend.agentSettings = jest.fn(async () => null);

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => root.render(<ConfigAgentTab />));
  await act(async () => {
    await Promise.resolve();
  });

  expect(mockBackend.agentStatus).not.toHaveBeenCalled();
  expect(mockBackend.agentConnectionInfo).not.toHaveBeenCalled();
  expect(container.querySelector('[data-agent-section="connection"]')).toBeNull();
  expect(container.querySelector('[data-agent-token-masked], [data-agent-url], [data-agent-copy-command]')).toBeNull();
  expect(container.innerHTML).not.toContain(TOKEN);
  expect(container.querySelector('[data-agent-section="api"]')).not.toBeNull();

  await act(async () => root.unmount());
  container.remove();
});
