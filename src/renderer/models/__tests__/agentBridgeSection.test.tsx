// AI 에이전트 A0 — 도구 다리 등록 조건(스위치 없으면 미등록)과 환경설정 「에이전트 연결(실험)」 구역 렌더.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { AGENT_UNAVAILABLE_STATUS, AgentStatus } from '../../../shared/agentPreview';

const mockBackend: any = {};
jest.mock('../index', () => ({
  get backend() {
    return mockBackend;
  },
  isMobile: false,
}));
const mockAppState: any = {};
jest.mock('../AppService', () => ({ appState: mockAppState }));

import { startAgentBridge, stopAgentBridgeForTest } from '../agent/agentBridge';
import AgentConnectionSection, { AGENT_SECTION_TEXT, maskAgentToken } from '../../componenets/ConfigAgentSection';

const TOKEN = '0123456789abcdef'.repeat(4);
const ON: AgentStatus = {
  available: true,
  enabled: true,
  state: 'on',
  url: 'http://127.0.0.1:39217/mcp',
  port: 39217,
  hasToken: true,
};
const OFF_FRESH: AgentStatus = { ...ON, enabled: false, state: 'off', hasToken: false };

function bridgeBackend(status: AgentStatus) {
  return {
    agentStatus: jest.fn(async () => status),
    agentBridgeReady: jest.fn(async () => {}),
    onAgentToolCall: jest.fn((_cb: any) => () => {}),
    agentSendToolResult: jest.fn(async () => {}),
  };
}

const noDeps = () => ({}) as any;

describe('도구 다리', () => {
  afterEach(() => stopAgentBridgeForTest());

  test('스위치 없음(available false) → 리스너를 걸지 않는다', async () => {
    const b = bridgeBackend(AGENT_UNAVAILABLE_STATUS);
    expect(await startAgentBridge({ backend: b, isMobile: false, getDeps: noDeps })).toBe(false);
    expect(b.onAgentToolCall).not.toHaveBeenCalled();
    expect(b.agentBridgeReady).not.toHaveBeenCalled();
  });

  test('모바일 → 상태 조회도 하지 않는다', async () => {
    const b = bridgeBackend(ON);
    expect(await startAgentBridge({ backend: b, isMobile: true, getDeps: noDeps })).toBe(false);
    expect(b.agentStatus).not.toHaveBeenCalled();
  });

  test('상태 조회 실패 → 미등록', async () => {
    const b = bridgeBackend(ON);
    b.agentStatus.mockRejectedValueOnce(new Error('x'));
    expect(await startAgentBridge({ backend: b, isMobile: false, getDeps: noDeps })).toBe(false);
    expect(b.onAgentToolCall).not.toHaveBeenCalled();
  });

  test('스위치 있음 → 한 번만 등록, 준비 알림, 호출에 답한다', async () => {
    const b = bridgeBackend(ON);
    let handler: any;
    b.onAgentToolCall.mockImplementation((cb: any) => {
      handler = cb;
      return () => {};
    });
    expect(await startAgentBridge({ backend: b, isMobile: false, getDeps: noDeps })).toBe(true);
    expect(await startAgentBridge({ backend: b, isMobile: false, getDeps: noDeps })).toBe(true);
    expect(b.onAgentToolCall).toHaveBeenCalledTimes(1);
    expect(b.agentBridgeReady).toHaveBeenCalledTimes(1);
    handler({ id: 'q1', method: 'tools/list' });
    await new Promise((r) => setTimeout(r, 0));
    expect(b.agentSendToolResult).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'q1', ok: true, result: expect.objectContaining({ tools: expect.any(Array) }) }),
    );
  });
});

describe('환경설정 구역', () => {
  let root: Root;
  let container: HTMLDivElement;
  const writeText = jest.fn(async () => {});

  beforeEach(() => {
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    for (const k of Object.keys(mockBackend)) delete mockBackend[k];
    mockAppState.pushMessage = jest.fn();
    mockAppState.confirmAsync = jest.fn(async () => true);
    Object.assign(navigator, { clipboard: { writeText } });
    writeText.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;

  test('스위치 없음 → DOM 없음', async () => {
    mockBackend.agentStatus = jest.fn(async () => AGENT_UNAVAILABLE_STATUS);
    mockBackend.agentConnectionInfo = jest.fn();
    await act(async () => root.render(<AgentConnectionSection />));
    expect(container.innerHTML).toBe('');
    expect(mockBackend.agentConnectionInfo).not.toHaveBeenCalled();
  });

  test('backend 에 기능이 없거나(구 모의 객체) 조회가 실패해도 DOM 없음', async () => {
    await act(async () => root.render(<AgentConnectionSection />));
    expect(container.innerHTML).toBe('');
  });

  test('처음 켜기 → 확인 창 한 번 → 켜기 호출, 거절하면 켜지 않음', async () => {
    mockBackend.agentStatus = jest.fn(async () => OFF_FRESH);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentSetEnabled = jest.fn(async () => ON);
    await act(async () => root.render(<AgentConnectionSection />));
    expect(q('[data-setting-group]')!.getAttribute('data-setting-group')).toBe(AGENT_SECTION_TEXT.title);
    expect(q('[data-agent-state]')!.textContent).toBe(AGENT_SECTION_TEXT.stateOff);
    expect(q('[data-agent-url]')).toBeNull();

    mockAppState.confirmAsync.mockResolvedValueOnce(false);
    const sw = q('#agent-connection-enabled') as HTMLInputElement;
    await act(async () => Simulate.change(sw, { target: { checked: true } as any }));
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).toContain('AI 제공자에게 보냅니다');
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).toContain('읽기만');
    expect(mockBackend.agentSetEnabled).not.toHaveBeenCalled();

    await act(async () => Simulate.change(sw, { target: { checked: true } as any }));
    expect(mockBackend.agentSetEnabled).toHaveBeenCalledWith(true);
    expect(q('[data-agent-state]')!.textContent).toBe(AGENT_SECTION_TEXT.stateOn);
    expect(q('[data-agent-url]')!.textContent).toBe(ON.url);
    expect(q('[data-agent-token-masked]')!.textContent).toBe(maskAgentToken(TOKEN));
    expect(container.textContent).not.toContain(TOKEN);
  });

  test('토큰이 이미 있으면 켤 때 확인 창 없음, 끄기', async () => {
    mockBackend.agentStatus = jest.fn(async () => ({ ...ON, enabled: false, state: 'off' }));
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentSetEnabled = jest.fn(async (v: boolean) => (v ? ON : { ...ON, enabled: false, state: 'off' }));
    await act(async () => root.render(<AgentConnectionSection />));
    const sw = q('#agent-connection-enabled') as HTMLInputElement;
    await act(async () => Simulate.change(sw, { target: { checked: true } as any }));
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(mockBackend.agentSetEnabled).toHaveBeenLastCalledWith(true);
  });

  test('연결 명령 복사 문자열·토큰 복사·다시 만들기(확인 후)', async () => {
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentRegenerateToken = jest.fn(async () => ON);
    await act(async () => root.render(<AgentConnectionSection />));
    await act(async () => Simulate.click(q('[data-agent-copy-command]')!));
    expect(writeText).toHaveBeenLastCalledWith(
      `claude mcp add --transport http sdstudio http://127.0.0.1:39217/mcp --header "Authorization: Bearer ${TOKEN}"`,
    );
    const buttons = Array.from(container.querySelectorAll('button'));
    await act(async () => Simulate.click(buttons.find((b) => b.textContent === AGENT_SECTION_TEXT.copyToken)!));
    expect(writeText).toHaveBeenLastCalledWith(TOKEN);
    await act(async () => Simulate.click(buttons.find((b) => b.textContent === AGENT_SECTION_TEXT.regenerate)!));
    expect(mockAppState.confirmAsync.mock.calls[0][0]).toMatchObject({ danger: true });
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).toContain('끊기고');
    expect(mockBackend.agentRegenerateToken).toHaveBeenCalledTimes(1);
  });

  test('스위치 없음 → 「Claude 데스크톱에 연결」 버튼도 없음', async () => {
    mockBackend.agentStatus = jest.fn(async () => AGENT_UNAVAILABLE_STATUS);
    mockBackend.agentCreateDesktopExtension = jest.fn();
    await act(async () => root.render(<AgentConnectionSection />));
    expect(q('[data-agent-connect-desktop]')).toBeNull();
    expect(mockBackend.agentCreateDesktopExtension).not.toHaveBeenCalled();
  });

  test('「Claude 데스크톱에 연결」 = 구역의 유일한 색 버튼, 누르면 만들기 호출·결과 알림', async () => {
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentCreateDesktopExtension = jest.fn(async () => ({
      ok: true,
      filePath: 'C:/tmp/SDStudio-Claude-Desktop.mcpb',
      opened: true,
    }));
    await act(async () => root.render(<AgentConnectionSection />));
    const btn = q('[data-agent-connect-desktop]')!;
    expect(btn.textContent).toBe(AGENT_SECTION_TEXT.connectDesktop);
    const sky = container.querySelectorAll('.back-sky');
    expect(sky).toHaveLength(1);
    expect(sky[0]).toBe(btn);
    expect(q('[data-agent-copy-command]')!.className).toContain('back-gray');
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.connectDesktopNote);

    await act(async () => Simulate.click(btn));
    expect(mockBackend.agentCreateDesktopExtension).toHaveBeenCalledTimes(1);
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(
      AGENT_SECTION_TEXT.desktopOpened('C:/tmp/SDStudio-Claude-Desktop.mcpb'),
      'success',
    );

    mockBackend.agentCreateDesktopExtension.mockResolvedValueOnce({ ok: true, filePath: 'C:/x.mcpb', opened: false });
    await act(async () => Simulate.click(btn));
    expect(mockAppState.pushMessage.mock.calls.at(-1)[0]).toContain('확장 프로그램 창에 끌어다 놓으세요');

    mockBackend.agentCreateDesktopExtension.mockResolvedValueOnce({ ok: false, error: '도구 목록을 받지 못해' });
    await act(async () => Simulate.click(btn));
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith('도구 목록을 받지 못해', 'error');
    expect(container.textContent).not.toContain(TOKEN);
  });

  test('만드는 동안 버튼 비활성', async () => {
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    let release: (v: any) => void = () => {};
    mockBackend.agentCreateDesktopExtension = jest.fn(() => new Promise((r) => (release = r)));
    await act(async () => root.render(<AgentConnectionSection />));
    const btn = q('[data-agent-connect-desktop]') as HTMLButtonElement;
    await act(async () => Simulate.click(btn));
    expect(btn.disabled).toBe(true);
    await act(async () => release({ ok: false, error: 'x' }));
    expect(btn.disabled).toBe(false);
  });

  test('열지 못함 + 사유', async () => {
    mockBackend.agentStatus = jest.fn(async () => ({ ...ON, state: 'error', error: '포트 39217 를 다른 프로그램이 쓰고 있어 열지 못했습니다.' }));
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    await act(async () => root.render(<AgentConnectionSection />));
    expect(q('[data-agent-state]')!.textContent).toContain(AGENT_SECTION_TEXT.stateError);
    expect(q('[data-agent-state]')!.textContent).toContain('다른 프로그램');
  });
});
