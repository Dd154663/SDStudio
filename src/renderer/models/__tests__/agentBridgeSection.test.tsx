// AI 에이전트 A0 — 도구 다리 등록 조건(스위치 없으면 미등록)과 환경설정 「에이전트」 탭(ConfigAgentTab) 렌더.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { AGENT_UNAVAILABLE_STATUS, AgentStatus } from '../../../shared/agentPreview';

const mockBackend: any = {};
// 「생성 맡기기」의 쓴 장수(시작 도구 묶음 파트 2) — 큐 서비스의 agentRunState·resetAgentRunUsage·isGenerationHost 만 본다
const mockQueue: any = { isGenerationHost: true, used: 0 };
mockQueue.agentRunState = jest.fn(() => ({ running: false, byAgent: false, used: mockQueue.used }));
mockQueue.resetAgentRunUsage = jest.fn(() => {
  mockQueue.used = 0;
});
jest.mock('../index', () => ({
  get backend() {
    return mockBackend;
  },
  get taskQueueService() {
    return mockQueue;
  },
  isMobile: false,
}));
const mockAppState: any = {};
jest.mock('../AppService', () => ({ appState: mockAppState }));

import { contextSettingsOf, startAgentBridge, stopAgentBridgeForTest } from '../agent/agentBridge';
import { BOOST_SCOPE_LABEL } from '../boostMode';
import ConfigAgentTab, {
  AGENT_SECTION_TEXT,
  AGENT_STAGE_NOTES,
  AgentTabSections,
  agentGenerationStartWarningText,
  agentGenerationWarningKind,
  maskAgentToken,
  showAgentSubNav,
} from '../../componenets/ConfigAgentTab';
import { AGENT_BYPASS_CONFIRM } from '../agentBypassConfirm';
import { AGENT_MODE_INFO, agentModeDescription } from '../agent/agentPermission';
import { PROMPT_STYLE_MODES } from '../agent/promptStyleCheck';
import { runInAction } from 'mobx';
import { AGENT_ACTIVITY_TEXT, agentActivityLog } from '../agentActivity';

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

describe('환경설정 「에이전트」 탭', () => {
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
    await act(async () => root.render(<ConfigAgentTab />));
    expect(container.innerHTML).toBe('');
    expect(mockBackend.agentConnectionInfo).not.toHaveBeenCalled();
  });

  test('backend에 기능이 없거나(구 모의 객체) 조회가 실패해도 DOM 없음', async () => {
    await act(async () => root.render(<ConfigAgentTab />));
    expect(container.innerHTML).toBe('');
  });

  test('처음 켜기 → 확인 창 한 번 → 켜기 호출, 거절하면 켜지 않음', async () => {
    mockBackend.agentStatus = jest.fn(async () => OFF_FRESH);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentSetEnabled = jest.fn(async () => ON);
    await act(async () => root.render(<ConfigAgentTab />));
    expect(q('[data-setting-group]')!.getAttribute('data-setting-group')).toBe(AGENT_SECTION_TEXT.title);
    // 토큰이 없으면 첫 묶음만
    expect(container.querySelectorAll('[data-setting-group]')).toHaveLength(1);
    expect(q('[data-agent-state]')!.textContent).toBe(AGENT_SECTION_TEXT.stateOff);
    expect(q('[data-agent-url]')).toBeNull();

    mockAppState.confirmAsync.mockResolvedValueOnce(false);
    const sw = q('#agent-connection-enabled') as HTMLInputElement;
    await act(async () => Simulate.change(sw, { target: { checked: true } as any }));
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).toContain('AI 제공자에게 보냅니다');
    // A3 파트 3: 쓰기 공개 — 「읽기만」이 아니라 권한 모드에 따라 고칠 수 있고 되돌리기로 돌아간다
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).not.toContain('읽기만');
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).toContain('씬·프리셋 편집, 프로젝트 만들기, 이미지 정리, 생성 예약 같은 작업을 할 수 있습니다');
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).toContain('되돌리기');
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.description);
    expect(container.textContent).not.toMatch(/읽기만|읽기 전용|아무것도 편집하지/);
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
    await act(async () => root.render(<ConfigAgentTab />));
    const sw = q('#agent-connection-enabled') as HTMLInputElement;
    await act(async () => Simulate.change(sw, { target: { checked: true } as any }));
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(mockBackend.agentSetEnabled).toHaveBeenLastCalledWith(true);
  });

  test('연결 명령 복사 문자열·토큰 복사·다시 만들기(확인 후)', async () => {
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentRegenerateToken = jest.fn(async () => ON);
    await act(async () => root.render(<ConfigAgentTab />));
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
    await act(async () => root.render(<ConfigAgentTab />));
    expect(q('[data-agent-connect-desktop]')).toBeNull();
    expect(mockBackend.agentCreateDesktopExtension).not.toHaveBeenCalled();
  });

  test('「Claude 데스크톱에 연결」 = 탭의 유일한 색 버튼, 누르면 만들기 호출·결과 알림', async () => {
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentCreateDesktopExtension = jest.fn(async () => ({
      ok: true,
      filePath: 'C:/tmp/SDStudio-Claude-Desktop.mcpb',
      opened: true,
    }));
    await act(async () => root.render(<ConfigAgentTab />));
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
    await act(async () => root.render(<ConfigAgentTab />));
    const btn = q('[data-agent-connect-desktop]') as HTMLButtonElement;
    await act(async () => Simulate.click(btn));
    expect(btn.disabled).toBe(true);
    await act(async () => release({ ok: false, error: 'x' }));
    expect(btn.disabled).toBe(false);
  });

  test('열지 못함 + 사유', async () => {
    mockBackend.agentStatus = jest.fn(async () => ({ ...ON, state: 'error', error: '포트 39217를 다른 프로그램이 쓰고 있어 열지 못했습니다.' }));
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    await act(async () => root.render(<ConfigAgentTab />));
    expect(q('[data-agent-state]')!.textContent).toContain(AGENT_SECTION_TEXT.stateError);
    expect(q('[data-agent-state]')!.textContent).toContain('다른 프로그램');
  });
});

describe('「에이전트」 탭 — 묶음·다른 도구 문안·하위 구획', () => {
  let root: Root;
  let container: HTMLDivElement;
  const writeText = jest.fn(async (_t: string) => {});
  const CODEX = '[mcp_servers.sdstudio]\ncommand = "C:\\SD\\SDStudio.exe"';
  const JSON_TEXT = '{\n  "mcpServers": {}\n}';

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
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
  const groups = () =>
    Array.from(container.querySelectorAll('[data-setting-group]')).map((g) => g.getAttribute('data-setting-group'));

  test('묶음 넷의 순서, 색 버튼은 하나, 하위 탐색 줄 없음(구획 하나), 문안 블록과 복사', async () => {
    mockBackend.agentStdioConfigs = jest.fn(async () => ({ ok: true, codexToml: CODEX, mcpServersJson: JSON_TEXT }));
    await act(async () => root.render(<ConfigAgentTab />));
    expect(groups()).toEqual([
      AGENT_SECTION_TEXT.title,
      AGENT_SECTION_TEXT.desktopGroup,
      AGENT_SECTION_TEXT.otherToolsGroup,
      AGENT_SECTION_TEXT.tokenGroup,
    ]);
    expect(container.querySelectorAll('.back-sky')).toHaveLength(1);
    expect(q('[data-agent-subnav]')).toBeNull();
    expect(q('[data-agent-section="connection"]')).not.toBeNull();
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.connectDesktopScope);
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.regenerateNote);
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.snippetNote);
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.codexHint);
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.mcpServersHint);
    expect(mockBackend.agentStdioConfigs).toHaveBeenCalledTimes(1);
    expect(q('pre[data-agent-snippet="codex"]')!.textContent).toBe(CODEX);
    expect(q('pre[data-agent-snippet="mcpServers"]')!.textContent).toBe(JSON_TEXT);
    // 회색 복사 버튼 → 문안 그대로
    const copyCodex = q('[data-agent-copy-snippet="codex"]')!;
    expect(copyCodex.className).toContain('back-gray');
    await act(async () => Simulate.click(copyCodex));
    expect(writeText).toHaveBeenLastCalledWith(CODEX);
    await act(async () => Simulate.click(q('[data-agent-copy-snippet="mcpServers"]')!));
    expect(writeText).toHaveBeenLastCalledWith(JSON_TEXT);
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(AGENT_SECTION_TEXT.copiedMcpServers, 'success');
    // 「다른 도구」 묶음 안에 Claude Code 명령 복사(회색)
    const other = container.querySelector(`[data-setting-group="${AGENT_SECTION_TEXT.otherToolsGroup}"]`)!;
    expect(other.contains(q('[data-agent-copy-command]'))).toBe(true);
    expect(container.textContent).not.toContain(TOKEN);
  });

  test('문안을 못 만들면 블록 자리에 사유, 버튼 없음', async () => {
    mockBackend.agentStdioConfigs = jest.fn(async () => ({ ok: false, error: '도구 목록을 받지 못해 설정을 만들지 못했습니다.' }));
    await act(async () => root.render(<ConfigAgentTab />));
    expect(q('[data-agent-snippet-error]')!.textContent).toBe('도구 목록을 받지 못해 설정을 만들지 못했습니다.');
    expect(q('pre[data-agent-snippet]')).toBeNull();
    expect(q('[data-agent-copy-snippet]')).toBeNull();
  });

  test('문안 요청이 던져도 깨지지 않는다', async () => {
    mockBackend.agentStdioConfigs = jest.fn(async () => {
      throw new Error('x');
    });
    await act(async () => root.render(<ConfigAgentTab />));
    expect(q('[data-agent-snippet-error]')!.textContent).toBe(AGENT_SECTION_TEXT.snippetFailed);
  });

  test('토큰이 없으면 문안을 요청하지 않는다, 탭이 안 보이면(active false) 요청하지 않고 보일 때 요청', async () => {
    mockBackend.agentStatus = jest.fn(async () => OFF_FRESH);
    mockBackend.agentStdioConfigs = jest.fn(async () => ({ ok: true, codexToml: CODEX, mcpServersJson: JSON_TEXT }));
    await act(async () => root.render(<ConfigAgentTab />));
    expect(mockBackend.agentStdioConfigs).not.toHaveBeenCalled();

    mockBackend.agentStatus = jest.fn(async () => ON);
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<ConfigAgentTab active={false} />));
    expect(mockBackend.agentStdioConfigs).not.toHaveBeenCalled();
    await act(async () => root.render(<ConfigAgentTab active={true} />));
    expect(mockBackend.agentStdioConfigs).toHaveBeenCalledTimes(1);
    // 성공한 뒤에는 다시 열어도 다시 부르지 않는다
    await act(async () => root.render(<ConfigAgentTab active={false} />));
    await act(async () => root.render(<ConfigAgentTab active={true} />));
    expect(mockBackend.agentStdioConfigs).toHaveBeenCalledTimes(1);
  });

  test('하위 구획: 하나면 탐색 줄 없음, 둘이면 .seg-group 줄과 전환', async () => {
    const one = [{ key: 'a', label: '가', render: () => <p>본문 가</p> }];
    const two = [...one, { key: 'b', label: '나', render: () => <p>본문 나</p> }];
    expect(showAgentSubNav(one)).toBe(false);
    expect(showAgentSubNav(two)).toBe(true);
    await act(async () => root.render(<AgentTabSections sections={one} />));
    expect(q('[data-agent-subnav]')).toBeNull();
    expect(container.textContent).toBe('본문 가');
    await act(async () => root.unmount());
    root = createRoot(container);
    await act(async () => root.render(<AgentTabSections sections={two} />));
    const nav = q('[data-agent-subnav]')!;
    expect(nav.className).toContain('seg-group');
    const items = Array.from(nav.querySelectorAll('button'));
    expect(items.map((b) => b.textContent)).toEqual(['가', '나']);
    expect(items[0].className).toContain('seg-on');
    expect(container.textContent).toContain('본문 가');
    await act(async () => Simulate.click(items[1]));
    expect(container.textContent).toContain('본문 나');
    expect(container.textContent).not.toContain('본문 가');
  });
});

describe('「에이전트」 탭 — 「권한」·「프롬프트」 구획(A3 파트 1)', () => {
  let root: Root;
  let container: HTMLDivElement;
  const SETTINGS = {
    permissionMode: 'edit-auto',
    promptStyle: 'guided',
    generationStart: false,
    generationScope: 'free',
    generationLimit: 500,
  };

  beforeEach(() => {
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    for (const k of Object.keys(mockBackend)) delete mockBackend[k];
    mockAppState.pushMessage = jest.fn();
    mockAppState.confirmAsync = jest.fn(async () => true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentStdioConfigs = jest.fn(async () => ({ ok: false, error: 'x' }));
    mockBackend.agentSettings = jest.fn(async () => ({ ...SETTINGS }));
    mockBackend.agentSetSettings = jest.fn(async (patch: any) => ({ ...SETTINGS, ...patch }));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
  const navItems = () => Array.from(q('[data-agent-subnav]')!.querySelectorAll('button'));
  const openSection = async (label: string) => {
    await act(async () => Simulate.click(navItems().find((b) => b.textContent === label)!));
  };
  const radios = (name: string) =>
    Array.from(container.querySelectorAll(`input[type="radio"][name="${name}"]`)) as HTMLInputElement[];

  test('구획 셋 + .seg-group 택일 줄, 처음은 「연결」', async () => {
    await act(async () => root.render(<ConfigAgentTab />));
    const nav = q('[data-agent-subnav]')!;
    expect(nav.className).toContain('seg-group');
    expect(navItems().map((b) => b.textContent)).toEqual([
      AGENT_SECTION_TEXT.connectionSection,
      AGENT_SECTION_TEXT.permissionSection,
      AGENT_SECTION_TEXT.promptSection,
    ]);
    expect(q('[data-agent-section="connection"]')).not.toBeNull();
    expect(container.querySelectorAll('.back-sky')).toHaveLength(1);
  });

  test('설정 조회가 실패하거나 없으면 「연결」만(빈 자리 없음)', async () => {
    mockBackend.agentSettings = jest.fn(async () => null);
    await act(async () => root.render(<ConfigAgentTab />));
    expect(q('[data-agent-subnav]')).toBeNull();
    await act(async () => root.unmount());
    root = createRoot(container);
    mockBackend.agentSettings = jest.fn(async () => {
      throw new Error('x');
    });
    await act(async () => root.render(<ConfigAgentTab />));
    expect(q('[data-agent-subnav]')).toBeNull();
  });

  test('스위치 없음 → 설정 조회도 하지 않는다', async () => {
    mockBackend.agentStatus = jest.fn(async () => AGENT_UNAVAILABLE_STATUS);
    await act(async () => root.render(<ConfigAgentTab />));
    expect(container.innerHTML).toBe('');
    expect(mockBackend.agentSettings).not.toHaveBeenCalled();
  });

  test('「권한」: 모드 셋(계획·편집 자동·자동 — 확인 없음, 덩어리 1 파트 1-3), 이름은 AGENT_MODE_INFO·설명은 MCP 연결 문구, 건별 승인은 연결한 도구 쪽이라는 안내, 색 단추 없음', async () => {
    await act(async () => root.render(<ConfigAgentTab />));
    await openSection(AGENT_SECTION_TEXT.permissionSection);
    expect(q('[data-agent-section="permission"]')).not.toBeNull();
    const r = radios('agentPermissionMode');
    expect(r.map((x) => x.value)).toEqual(['plan', 'edit-auto', 'auto', 'bypass']);
    expect(r.find((x) => x.checked)!.value).toBe('edit-auto');
    for (const mode of ['plan', 'edit-auto', 'auto'] as const) {
      const row = q(`[data-agent-choice="${mode}"]`)!;
      expect(row.textContent).toContain(AGENT_MODE_INFO[mode].label);
      expect(row.textContent).toContain(agentModeDescription(mode, 'mcp'));
    }
    // 편집 자동은 MCP 문구(삭제·이미지 생성은 하지 않음 — 묶음 3 파트 3-2 에서 「생성」을 「이미지 생성」으로) — 「먼저 묻습니다」는 보이지 않는다
    expect(q('[data-agent-choice="edit-auto"]')!.textContent).toContain('삭제와 이미지 생성 시작은 하지 않습니다');
    expect(container.textContent).not.toContain(AGENT_MODE_INFO['edit-auto'].description);
    // 「확인」은 고를 수 없다 — 건별 승인은 연결한 도구의 권한 설정이 맡는다(양쪽에서 두 번 묻지 않음)
    expect(q('[data-agent-choice="confirm"]')).toBeNull();
    expect(container.textContent).not.toContain(AGENT_MODE_INFO.confirm.description);
    expect(q('[data-agent-host-approval]')!.textContent).toBe(AGENT_SECTION_TEXT.permissionHostApproval);
    expect(AGENT_STAGE_NOTES.modeNotes).toEqual({});
    expect(container.querySelectorAll('[data-agent-choice-note]')).toHaveLength(0);
    expect(container.textContent).not.toContain('준비 중');
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.permissionHumanOnly);
    // 편집 도구가 접속점에 나왔으므로(A3 파트 3) 「아직 연결되지 않음」 안내는 없다
    expect(AGENT_STAGE_NOTES.editToolsPending).toBeNull();
    expect(q('[data-agent-stage-note]')).toBeNull();
    expect(container.querySelectorAll('.back-sky')).toHaveLength(0);
  });

  test('「권한」의 「최근 한 일」(A3 파트 4): 기록이 없으면 묶음 없음, 생기면 열린 채 줄이 보인다(단추·색 단추 없음)', async () => {
    runInAction(() => {
      agentActivityLog.items = [];
    });
    await act(async () => root.render(<ConfigAgentTab />));
    await openSection(AGENT_SECTION_TEXT.permissionSection);
    expect(q(`[aria-label="${AGENT_ACTIVITY_TEXT.recentGroup}"]`)).toBeNull();
    expect(q('[data-agent-activity-list]')).toBeNull();
    expect(container.textContent).not.toContain(AGENT_ACTIVITY_TEXT.recentNote);
    await act(async () => {
      agentActivityLog.add({
        project: '프로젝트',
        tool: 'scene_prompt_edit',
        label: '에이전트: 씬 프롬프트 편집: A',
        changedCount: 2,
        targets: ['A'],
      });
    });
    expect(q(`[aria-label="${AGENT_ACTIVITY_TEXT.recentGroup}"]`)).not.toBeNull();
    const rows = () => Array.from(container.querySelectorAll('[data-agent-activity]'));
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('프로젝트');
    expect(rows()[0].textContent).toContain('씬 프롬프트 편집: A');
    expect(rows()[0].textContent).not.toContain('에이전트:');
    expect(rows()[0].textContent).toContain(AGENT_ACTIVITY_TEXT.changed(2));
    expect(rows()[0].textContent).toMatch(/\d\d:\d\d/);
    expect(container.textContent).toContain(AGENT_ACTIVITY_TEXT.recentNote);
    await act(async () => {
      agentActivityLog.add({ project: '프로젝트', tool: 'prompt_insert', label: '에이전트: 일괄 삽입 3개 씬', changedCount: 3, targets: ['A', 'B', 'C'] });
    });
    expect(rows()).toHaveLength(2);
    expect(rows()[0].getAttribute('data-agent-activity')).toBe('prompt_insert');
    const list = q('[data-agent-activity-list]')!;
    expect(list.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelectorAll('.back-sky')).toHaveLength(0);
    runInAction(() => {
      agentActivityLog.items = [];
    });
  });

  test('고르면 바로 backend 변경 호출, 결과 값으로 표시', async () => {
    await act(async () => root.render(<ConfigAgentTab />));
    await openSection(AGENT_SECTION_TEXT.permissionSection);
    const plan = radios('agentPermissionMode').find((x) => x.value === 'plan')!;
    await act(async () => Simulate.change(plan));
    expect(mockBackend.agentSetSettings).toHaveBeenCalledWith({ permissionMode: 'plan' });
    expect(radios('agentPermissionMode').find((x) => x.checked)!.value).toBe('plan');
    expect(mockAppState.pushMessage).not.toHaveBeenCalled();
  });

  test('저장 실패(던짐·없음) → 오류 알림 후 되돌림', async () => {
    await act(async () => root.render(<ConfigAgentTab />));
    await openSection(AGENT_SECTION_TEXT.permissionSection);
    mockBackend.agentSetSettings.mockRejectedValueOnce(new Error('disk'));
    await act(async () => Simulate.change(radios('agentPermissionMode').find((x) => x.value === 'plan')!));
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(AGENT_SECTION_TEXT.settingsFailed, 'error');
    expect(radios('agentPermissionMode').find((x) => x.checked)!.value).toBe('edit-auto');

    mockBackend.agentSetSettings.mockResolvedValueOnce(null);
    await act(async () => Simulate.change(radios('agentPermissionMode').find((x) => x.value === 'plan')!));
    expect(mockAppState.pushMessage).toHaveBeenCalledTimes(2);
    expect(radios('agentPermissionMode').find((x) => x.checked)!.value).toBe('edit-auto');
  });

  test('「프롬프트」: 방식 셋, 이름·설명은 PROMPT_STYLE_MODES, 안내, 고르면 저장·실패면 되돌림', async () => {
    await act(async () => root.render(<ConfigAgentTab />));
    await openSection(AGENT_SECTION_TEXT.promptSection);
    expect(q('[data-agent-section="prompt"]')).not.toBeNull();
    const r = radios('agentPromptStyle');
    expect(r.map((x) => x.value)).toEqual(PROMPT_STYLE_MODES.map((m) => m.mode));
    expect(r.find((x) => x.checked)!.value).toBe('guided');
    for (const m of PROMPT_STYLE_MODES) {
      const row = q(`[data-agent-choice="${m.mode}"]`)!;
      expect(row.textContent).toContain(m.label);
      expect(row.textContent).toContain(m.description);
    }
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.promptStyleNote);
    expect(container.querySelectorAll('.back-sky')).toHaveLength(0);

    await act(async () => Simulate.change(radios('agentPromptStyle').find((x) => x.value === 'strict')!));
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ promptStyle: 'strict' });
    expect(radios('agentPromptStyle').find((x) => x.checked)!.value).toBe('strict');

    mockBackend.agentSetSettings.mockRejectedValueOnce(new Error('x'));
    await act(async () => Simulate.change(radios('agentPromptStyle').find((x) => x.value === 'natural')!));
    expect(radios('agentPromptStyle').find((x) => x.checked)!.value).toBe('strict');
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(AGENT_SECTION_TEXT.settingsFailed, 'error');
  });

  test('구획 전환은 key로 — 「권한」을 보다가 다시 그려도 그대로', async () => {
    await act(async () => root.render(<ConfigAgentTab active={true} />));
    await openSection(AGENT_SECTION_TEXT.permissionSection);
    await act(async () => root.render(<ConfigAgentTab active={false} />));
    await act(async () => root.render(<ConfigAgentTab active={true} />));
    expect(q('[data-agent-section="permission"]')).not.toBeNull();
  });

  test('「생성 맡기기」는 「권한 모드」 아래·「최근 한 일」 위, 색 단추 없음', async () => {
    runInAction(() => {
      agentActivityLog.items = [];
    });
    await act(async () => {
      agentActivityLog.add({ project: 'P', tool: 'scene_prompt_edit', label: '에이전트: x', changedCount: 1, targets: ['A'] });
    });
    await act(async () => root.render(<ConfigAgentTab />));
    await openSection(AGENT_SECTION_TEXT.permissionSection);
    const titles = Array.from(container.querySelectorAll('[aria-label]')).map((e) => e.getAttribute('aria-label'));
    const iMode = titles.indexOf(AGENT_SECTION_TEXT.permissionGroup);
    const iGen = titles.indexOf(AGENT_SECTION_TEXT.generationGroup);
    const iRecent = titles.indexOf(AGENT_ACTIVITY_TEXT.recentGroup);
    expect(iMode).toBeGreaterThanOrEqual(0);
    expect(iGen).toBeGreaterThan(iMode);
    expect(iRecent).toBeGreaterThan(iGen);
    expect(container.querySelectorAll('.back-sky')).toHaveLength(0);
    await act(async () => {
      runInAction(() => {
        agentActivityLog.items = [];
      });
    });
  });

  test('소스 검사 — 렌더러의 에이전트 도구 폴더는 설정 변경을 부르지 않는다', () => {
    const fs = jest.requireActual('fs') as typeof import('fs');
    const path = jest.requireActual('path') as typeof import('path');
    const dir = path.join(__dirname, '..', 'agent');
    for (const f of fs.readdirSync(dir).filter((x: string) => /\.tsx?$/.test(x))) {
      const src = fs.readFileSync(path.join(dir, f), 'utf-8');
      expect({ f, hit: /agentSetSettings|setSettings|agent-set-settings/.test(src) }).toEqual({ f, hit: false });
    }
  });
});

describe('「권한」의 「생성 맡기기」(시작 도구 묶음 파트 2)', () => {
  let root: Root;
  let container: HTMLDivElement;
  let current: any;
  const BASE = {
    permissionMode: 'edit-auto',
    promptStyle: 'guided',
    generationStart: false,
    generationScope: 'free',
    generationLimit: 500,
  };

  beforeEach(() => {
    (global as any).IS_REACT_ACT_ENVIRONMENT = true;
    for (const k of Object.keys(mockBackend)) delete mockBackend[k];
    mockAppState.pushMessage = jest.fn();
    mockAppState.confirmAsync = jest.fn(async () => true);
    mockQueue.isGenerationHost = true;
    mockQueue.used = 0;
    mockQueue.agentRunState.mockClear();
    mockQueue.resetAgentRunUsage.mockClear();
    current = { ...BASE };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    mockBackend.agentStatus = jest.fn(async () => ON);
    mockBackend.agentConnectionInfo = jest.fn(async () => ({ url: ON.url, token: TOKEN }));
    mockBackend.agentStdioConfigs = jest.fn(async () => ({ ok: false, error: 'x' }));
    mockBackend.agentSettings = jest.fn(async () => ({ ...current }));
    mockBackend.agentSetSettings = jest.fn(async (patch: any) => {
      current = { ...current, ...patch };
      return { ...current };
    });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
  const open = async () => {
    await act(async () => root.render(<ConfigAgentTab />));
    const nav = Array.from(q('[data-agent-subnav]')!.querySelectorAll('button'));
    await act(async () => Simulate.click(nav.find((b) => b.textContent === AGENT_SECTION_TEXT.permissionSection)!));
  };
  const sw = () => q('#agent-generation-start') as HTMLInputElement;
  const scopeRadio = (v: string) =>
    container.querySelector(`input[type="radio"][name="agentGenerationScope"][value="${v}"]`) as HTMLInputElement;
  const limitInput = () => q('[data-agent-generation-limit]') as HTMLInputElement;
  const setLimit = async (v: string) => {
    await act(async () => Simulate.change(limitInput(), { target: { value: v } as any }));
    await act(async () => Simulate.blur(limitInput()));
  };

  test('문구·범위 셋(이름은 BOOST_SCOPE_LABEL), 자동이 아니면 안내 줄, 쓴 장수', async () => {
    mockQueue.used = 12;
    await open();
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.generationStartLabel);
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.generationStartDescription);
    expect(q('[data-agent-generation-auto-only]')!.textContent).toBe(AGENT_SECTION_TEXT.generationAutoOnly);
    expect(sw().checked).toBe(false);
    expect(sw().disabled).toBe(false);
    for (const scope of ['free', 'purchased', 'anlas'] as const) {
      const row = q(`[data-agent-choice-list="agentGenerationScope"] [data-agent-choice="${scope}"]`)!;
      expect(row.textContent).toContain(BOOST_SCOPE_LABEL[scope]);
      expect(row.textContent).toContain(AGENT_SECTION_TEXT.generationScopeHint[scope]);
    }
    expect(scopeRadio('free').checked).toBe(true);
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.generationScopeNote);
    expect(limitInput().value).toBe('500');
    expect(container.textContent).toContain(AGENT_SECTION_TEXT.generationLimitDescription);
    expect(q('[data-agent-generation-used]')!.textContent).toBe('이번에 앱을 켠 뒤 12장 / 500장');
    // 다시 세기 → 큐 서비스 호출, 화면이 0 으로
    await act(async () => Simulate.click(q('[data-agent-generation-reset]')!));
    expect(mockQueue.resetAgentRunUsage).toHaveBeenCalledTimes(1);
    expect(q('[data-agent-generation-used]')!.textContent).toBe('이번에 앱을 켠 뒤 0장 / 500장');
  });

  test('자동 모드면 안내 줄 없음, 한도 0이면 쓴 장수에 한도 없음, 보조 창이면 안내 한 줄', async () => {
    current = { ...BASE, permissionMode: 'auto', generationLimit: 0 };
    mockQueue.used = 3;
    await open();
    expect(q('[data-agent-generation-auto-only]')).toBeNull();
    expect(q('[data-agent-generation-used]')!.textContent).toBe('이번에 앱을 켠 뒤 3장');
    await act(async () => root.unmount());
    root = createRoot(container);
    mockQueue.isGenerationHost = false;
    await open();
    expect(q('[data-agent-generation-used]')).toBeNull();
    expect(q('[data-agent-generation-reset]')).toBeNull();
    expect(q('[data-agent-generation-used-peer]')!.textContent).toBe(AGENT_SECTION_TEXT.generationUsedPeer);
  });

  test('켤 때만 경고(위험·직접 누름·「다시 보지 않음」 없음), 취소하면 켜지 않음, 끌 때는 묻지 않음', async () => {
    await open();
    mockAppState.confirmAsync.mockResolvedValueOnce(false);
    await act(async () => Simulate.change(sw(), { target: { checked: true } as any }));
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    const arg = mockAppState.confirmAsync.mock.calls[0][0];
    expect(arg).toEqual({
      text: agentGenerationStartWarningText('free', 500),
      confirmText: AGENT_SECTION_TEXT.generationStartConfirmButton,
      danger: true,
      requireClick: true,
    });
    expect(arg.confirmCheck).toBeUndefined();
    expect(mockBackend.agentSetSettings).not.toHaveBeenCalled();
    expect(sw().checked).toBe(false);

    // 확인하면 켠다
    await act(async () => Simulate.change(sw(), { target: { checked: true } as any }));
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(2);
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ generationStart: true });
    expect(sw().checked).toBe(true);

    // 끌 때는 묻지 않는다
    await act(async () => Simulate.change(sw(), { target: { checked: false } as any }));
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(2);
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ generationStart: false });
    expect(sw().checked).toBe(false);
  });

  test('범위: anlas로 바꿀 때만 확인(취소면 그대로), 다른 범위는 바로 저장', async () => {
    await open();
    await act(async () => Simulate.change(scopeRadio('purchased')));
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ generationScope: 'purchased' });
    expect(scopeRadio('purchased').checked).toBe(true);

    mockAppState.confirmAsync.mockResolvedValueOnce(false);
    await act(async () => Simulate.change(scopeRadio('anlas')));
    expect(mockAppState.confirmAsync).toHaveBeenLastCalledWith({
      text: AGENT_SECTION_TEXT.generationAnlasConfirm,
      confirmText: AGENT_SECTION_TEXT.generationAnlasConfirmButton,
      danger: true,
      requireClick: true,
    });
    expect(mockBackend.agentSetSettings).toHaveBeenCalledTimes(1);
    expect(scopeRadio('purchased').checked).toBe(true);

    await act(async () => Simulate.change(scopeRadio('anlas')));
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ generationScope: 'anlas' });
    expect(scopeRadio('anlas').checked).toBe(true);
  });

  test('한도: 줄이면 바로 저장, 500 초과로 늘리거나 0이면 확인(취소면 입력을 되돌림), 틀린 값은 되돌림', async () => {
    await open();
    await setLimit('100');
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ generationLimit: 100 });
    expect(limitInput().value).toBe('100');

    // 500 이하로 늘리는 것은 묻지 않는다
    await setLimit('500');
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ generationLimit: 500 });

    mockAppState.confirmAsync.mockResolvedValueOnce(false);
    await setLimit('800');
    expect(mockAppState.confirmAsync).toHaveBeenLastCalledWith({
      text: AGENT_SECTION_TEXT.generationLimitConfirm(800),
      confirmText: AGENT_SECTION_TEXT.generationLimitConfirmButton,
      danger: true,
      requireClick: true,
    });
    expect(mockBackend.agentSetSettings).toHaveBeenCalledTimes(2);
    expect(limitInput().value).toBe('500');

    await setLimit('0');
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(2);
    expect(mockAppState.confirmAsync.mock.calls[1][0].text).toBe(AGENT_SECTION_TEXT.generationLimitConfirm(0));
    expect(mockBackend.agentSetSettings).toHaveBeenLastCalledWith({ generationLimit: 0 });
    expect(limitInput().value).toBe('0');

    // 틀린 값(범위 밖·소수·빈칸)은 저장하지 않고 되돌린다
    for (const bad of ['100001', '1.5', '', '-3']) {
      await setLimit(bad);
      expect(limitInput().value).toBe('0');
    }
    expect(mockBackend.agentSetSettings).toHaveBeenCalledTimes(3);
  });

  test('순수 판정 agentGenerationWarningKind', () => {
    const cur = { generationStart: false, generationScope: 'free' as const, generationLimit: 500 };
    expect(agentGenerationWarningKind(cur, { generationStart: true })).toBe('start');
    expect(agentGenerationWarningKind({ ...cur, generationStart: true }, { generationStart: true })).toBeNull();
    expect(agentGenerationWarningKind({ ...cur, generationStart: true }, { generationStart: false })).toBeNull();
    expect(agentGenerationWarningKind(cur, { generationScope: 'anlas' })).toBe('anlas');
    expect(agentGenerationWarningKind({ ...cur, generationScope: 'anlas' }, { generationScope: 'anlas' })).toBeNull();
    expect(agentGenerationWarningKind(cur, { generationScope: 'purchased' })).toBeNull();
    expect(agentGenerationWarningKind(cur, { generationLimit: 501 })).toBe('limit');
    expect(agentGenerationWarningKind(cur, { generationLimit: 0 })).toBe('limit');
    expect(agentGenerationWarningKind(cur, { generationLimit: 499 })).toBeNull();
    expect(agentGenerationWarningKind({ ...cur, generationLimit: 100 }, { generationLimit: 500 })).toBeNull();
    expect(agentGenerationWarningKind({ ...cur, generationLimit: 800 }, { generationLimit: 700 })).toBeNull();
    expect(agentGenerationWarningKind({ ...cur, generationLimit: 0 }, { generationLimit: 1000 })).toBeNull();
    expect(agentGenerationWarningKind({ ...cur, generationLimit: 0 }, { generationLimit: 0 })).toBeNull();
    expect(agentGenerationWarningKind(cur, { permissionMode: 'auto' })).toBeNull();
  });

  test('경고 본문 — 한도 0·anlas 갈래', () => {
    const base = agentGenerationStartWarningText('free', 500);
    expect(base.split('\n')).toHaveLength(6);
    expect(base).toContain('(지금: 무료 할당만)');
    expect(base).toContain('· 에이전트가 시작한 생성은 500장까지입니다(설정에서 바꿀 수 있습니다).');
    expect(base).not.toContain('Anlas가 차감됩니다.');
    const none = agentGenerationStartWarningText('purchased', 0);
    expect(none).toContain('· 에이전트가 시작한 생성에 한도가 없습니다.');
    expect(none).toContain('(지금: 추가 충전 할당까지)');
    const anlas = agentGenerationStartWarningText('anlas', 500);
    expect(anlas.split('\n').pop()).toBe('Anlas가 차감됩니다.');
  });

  test('contextSettingsOf가 generation을 실어 준다(칸마다 정규화, 없으면 칸 없음)', () => {
    expect(
      contextSettingsOf({ context: { permissionMode: 'auto', promptStyle: 'guided', generation: { start: true, scope: 'anlas', limit: 0 } } as any }),
    ).toEqual({ mode: 'auto', promptStyle: 'guided', generation: { start: true, scope: 'anlas', limit: 0 } });
    expect(
      contextSettingsOf({ context: { permissionMode: 'auto', promptStyle: 'guided', generation: { start: 'yes', scope: 'x', limit: -1 } } as any }),
    ).toEqual({ mode: 'auto', promptStyle: 'guided', generation: { start: false, scope: 'free', limit: 500 } });
    expect(contextSettingsOf({ context: { permissionMode: 'auto', promptStyle: 'guided' } as any })).toEqual({
      mode: 'auto',
      promptStyle: 'guided',
    });
    expect(contextSettingsOf({ context: { permissionMode: 'auto', promptStyle: 'guided', generation: [1] } as any })).toEqual({
      mode: 'auto',
      promptStyle: 'guided',
    });
  });
});
