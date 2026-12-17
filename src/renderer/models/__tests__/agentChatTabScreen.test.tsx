// 앱 안 대화 — 대화형 탭(AgentChatTab)과 위젯형 창(AgentChatWindow)이 같은 대화를 함께 보는지,
// 탭이 보이는 동안 위젯이 숨는지, 「탭으로」가 위젯을 닫고 탭을 여는지.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { runInAction } from 'mobx';

const mockBackend: any = {};
jest.mock('../index', () => ({
  get backend() {
    return mockBackend;
  },
  isMobile: false,
}));
const mockAppState: any = {};
jest.mock('../AppService', () => ({ appState: mockAppState }));
const mockPrepare = jest.fn();
jest.mock('../agentChat/attachImage', () => ({ prepareChatAttachment: (...a: any[]) => mockPrepare(...a) }));
jest.mock('../agentChat/toolRunner', () => ({
  createInAppToolRunner: () => async () => ({ content: [] }),
  inAppToolDefs: () => [],
}));
jest.mock('../agentChat/systemPrompt', () => ({
  buildInAppSystemPrompt: () => 'sys',
  defaultInAppSystemPrompt: () => 'DEFAULT PROMPT',
  defaultInAppSystemPromptMark: () => 'mark-default',
  agentChatPromptMark: () => 'mark',
}));

import { AgentChatTab } from '../../componenets/AgentChatTab';
import { AGENT_CHAT_WINDOW_TEXT, agentChatCacheRateText } from '../../componenets/AgentChatParts';
import { AgentChatWindow } from '../../componenets/AgentChatWindow';
import { agentChatControls, agentChatSession, agentChatWindow } from '../agentChat/chatApp';
import { AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import { DEFAULT_AGENT_SETTINGS } from '../../../shared/agentSettings';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const T = AGENT_CHAT_WINDOW_TEXT;
const META = {
  id: 'c1234567-aaaa',
  title: '첫 대화',
  createdAt: 1,
  updatedAt: new Date(2026, 11, 13, 9, 5).getTime(),
  provider: 'anthropic' as const,
  model: 'claude-opus-5-5',
  profileName: 'Claude',
  bytes: 2048,
};
const SAVED = JSON.stringify({
  v: 1,
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  profileLabel: 'Claude · claude-opus-5-5',
  mark: 'mark',
  lastInput: 1200,
  entries: [
    { kind: 'user', text: '안녕' },
    { kind: 'assistant', text: '안녕하세요.' },
  ],
  messages: [
    { role: 'user', content: '안녕' },
    { role: 'assistant', content: [{ type: 'text', text: '안녕하세요.' }] },
  ],
});

let root: Root;
let container: HTMLDivElement;
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const qa = (sel: string) => Array.from(container.querySelectorAll(sel)) as HTMLElement[];
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
};

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  for (const k of Object.keys(mockBackend)) delete mockBackend[k];
  mockBackend.agentChatConversationList = jest.fn(async () => [META]);
  mockBackend.agentChatConversationLoad = jest.fn(async () => ({ meta: META, payload: SAVED }));
  mockBackend.agentChatConversationSave = jest.fn(async () => ({ ok: false, reason: 'unavailable', message: '' }));
  mockBackend.agentChatConversationDelete = jest.fn(async () => []);
  mockBackend.agentChatState = jest.fn(async () => null);
  mockAppState.pushMessage = jest.fn();
  mockAppState.confirmAsync = jest.fn(async () => true);
  mockPrepare.mockReset();
  mockPrepare.mockImplementation(async (_file: Blob, name?: string) =>
    name === 'bad.gif'
      ? { ok: false, reason: 'type' }
      : {
          ok: true,
          attachment: {
            ...(name ? { name } : {}),
            original: { mimeType: 'image/png', data: `ORIG_${name}` },
            model: { mimeType: 'image/jpeg', data: `MODEL_${name}` },
            thumb: 'data:image/jpeg;base64,THUMB',
          },
        },
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  act(() => {
    agentChatSession.reset();
    agentChatWindow.close();
    agentChatWindow.setTabOpener(null);
    runInAction(() => {
      agentChatControls.profiles = [];
      agentChatControls.activeId = null;
      agentChatControls.settings = null;
    });
  });
});

function Both({ tab }: { tab: boolean }) {
  return (
    <>
      <AgentChatTab isActive={tab} />
      <AgentChatWindow />
    </>
  );
}

describe('대화형 탭', () => {
  test('왼쪽 목록에서 저장된 대화를 열면 본문에 줄이 보이고, 「목록 접기」로 목록을 숨긴다', async () => {
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(mockBackend.agentChatConversationList).toHaveBeenCalled();
    expect(q('[data-agent-chat-tab-list]')).not.toBeNull();
    expect(q('[data-agent-chat-conversation="c1234567-aaaa"]')!.textContent).toContain('첫 대화');
    // 「새 대화」는 목록 맨 위에 있고(대화가 비어 있으면 누를 수 없다), 지우기는 줄마다 휴지통 아이콘 하나
    expect(qa('[data-agent-chat-new]')).toHaveLength(1);
    expect((q('[data-agent-chat-tab-list] [data-agent-chat-new]') as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-agent-chat-conversation-delete]')!.getAttribute('aria-label')).toBe(T.listDelete);
    expect(q('[data-agent-chat-conversation-delete]')!.textContent).toBe('');

    await act(async () => Simulate.click(q('[data-agent-chat-conversation-open]')!));
    await flush();
    expect(qa('[data-agent-chat-entry]').map((e) => e.getAttribute('data-agent-chat-entry'))).toEqual(['user', 'assistant', 'notice']);
    // 대화를 열어도 왼쪽 목록은 그대로 있다
    expect(q('[data-agent-chat-tab-list]')).not.toBeNull();
    expect(q('[data-agent-chat-head]')!.textContent).toContain('Claude · claude-opus-5-5');

    // 열려 있는 대화의 줄은 고른 줄로 표시된다
    expect(q('[data-agent-chat-conversation="c1234567-aaaa"]')!.getAttribute('aria-current')).toBe('true');
    expect(q('[data-agent-chat-conversation="c1234567-aaaa"]')!.textContent).toContain(T.listCurrent);

    // 접기 손잡이는 목록과 본문 사이의 띠에 있다
    const toggle = q('[data-agent-chat-tab-gutter] [data-agent-chat-list-toggle]')!;
    expect(toggle.getAttribute('aria-label')).toBe(T.listHide);
    await act(async () => Simulate.click(toggle));
    expect(q('[data-agent-chat-tab-list]')).toBeNull();
    expect(q('[data-agent-chat-list-toggle]')!.getAttribute('aria-label')).toBe(T.listShow);

    // 접힌 동안에는 띠에 「새 대화」가 있다
    expect(qa('[data-agent-chat-new]')).toHaveLength(1);
    expect(q('[data-agent-chat-tab-gutter] [data-agent-chat-new]')!.getAttribute('aria-label')).toBe(T.newChat);
    await act(async () => Simulate.click(q('[data-agent-chat-new]')!));
    expect(qa('[data-agent-chat-entry]')).toHaveLength(0);

    // 접힌 띠는 어디를 눌러도 펼친다. 펼친 목록의 「새 대화」도 같은 일을 한다
    await act(async () => Simulate.click(q('[data-agent-chat-tab-gutter]')!));
    expect(q('[data-agent-chat-tab-list]')).not.toBeNull();
    await act(async () => Simulate.click(q('[data-agent-chat-conversation-open]')!));
    await flush();
    expect(qa('[data-agent-chat-entry]').length).toBeGreaterThan(0);
    await act(async () => Simulate.click(q('[data-agent-chat-tab-list] [data-agent-chat-new]')!));
    expect(qa('[data-agent-chat-entry]')).toHaveLength(0);
  });

  test('저장 기능이 없으면 목록 열과 목록 버튼이 없다', async () => {
    mockBackend.agentChatConversationList = jest.fn(async () => null);
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(q('[data-agent-chat-tab-list]')).toBeNull();
    expect(q('[data-agent-chat-list-toggle]')).toBeNull();
    expect(q('[data-agent-chat-input]')).not.toBeNull();
  });
});

describe('대화형 탭과 위젯형 창', () => {
  test('탭이 보이는 동안 위젯은 숨고, 탭을 떠나면 같은 대화로 다시 보인다', async () => {
    await act(async () => root.render(<Both tab={false} />));
    await act(async () => agentChatWindow.show());
    await flush();
    expect(q('[data-agent-chat-window]')).not.toBeNull();

    await act(async () => root.render(<Both tab />));
    await flush();
    expect(agentChatWindow.tabActive).toBe(true);
    expect(q('[data-agent-chat-window]')).toBeNull();
    expect(agentChatWindow.open).toBe(true);
    // 탭에서 연 대화가
    await act(async () => Simulate.click(q('[data-agent-chat-tab] [data-agent-chat-conversation-open]')!));
    await flush();

    // 탭을 떠나면 위젯에 그대로 보인다
    await act(async () => root.render(<Both tab={false} />));
    await flush();
    expect(agentChatWindow.tabActive).toBe(false);
    const win = q('[data-agent-chat-window]')!;
    expect(win.querySelector('[data-agent-chat-entry="user"] [data-agent-chat-user-text]')!.textContent).toBe('안녕');
    expect(win.querySelector('[data-agent-chat-entry="assistant"] [data-agent-chat-md]')!.textContent).toBe('안녕하세요.');
  });

  test('위젯의 「탭으로」: 탭을 여는 함수가 있을 때만 보이고, 누르면 위젯을 닫고 탭을 연다', async () => {
    await act(async () => root.render(<AgentChatWindow />));
    await act(async () => agentChatWindow.show());
    expect(q('[data-agent-chat-to-tab]')).toBeNull();

    const opener = jest.fn();
    await act(async () => agentChatWindow.setTabOpener(opener));
    await act(async () => Simulate.click(q('[data-agent-chat-to-tab]')!));
    expect(opener).toHaveBeenCalledTimes(1);
    expect(agentChatWindow.open).toBe(false);
    expect(q('[data-agent-chat-window]')).toBeNull();
  });
});

describe('도구 호출 묶음', () => {
  const THUMB = 'data:image/jpeg;base64,QUJD';
  const WITH_TOOLS = JSON.stringify({
    v: 1,
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    profileLabel: 'Claude · claude-opus-5-5',
    mark: 'mark',
    lastInput: 1200,
    entries: [
      { kind: 'user', text: '고쳐 줘' },
      {
        kind: 'tool',
        callId: 't1',
        name: 'image_view',
        state: 'ok',
        target: 'angry',
        args: '{\n "scene": "angry"\n}',
        result: '시트 1장',
        imageCount: 1,
        thumbs: [THUMB],
      },
      { kind: 'tool', callId: 't2', name: 'scene_prompt_edit', state: 'ok', target: 'angry', flag: 'edit' },
      { kind: 'tool', callId: 't3', name: 'scene_read', state: 'error', target: 'angy', result: '씬을 찾을 수 없습니다.' },
      { kind: 'assistant', text: '고쳤습니다.' },
      { kind: 'tool', callId: 't4', name: 'old_tool', state: 'ok' },
    ],
    messages: [{ role: 'user', content: '고쳐 줘' }],
  });

  test('연속된 호출은 한 묶음으로 접혀 있고, 머리와 줄을 눌러 상세를 본다', async () => {
    mockBackend.agentChatConversationLoad = jest.fn(async () => ({ meta: META, payload: WITH_TOOLS }));
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-conversation-open]')!));
    await flush();

    const groups = qa('[data-agent-chat-tool-group]');
    expect(groups).toHaveLength(2);
    const [first, second] = groups;
    expect(first.getAttribute('data-agent-chat-tool-group-open')).toBe('false');
    expect(first.querySelector('[data-agent-chat-tool-group-summary]')!.textContent).toBe(T.toolGroupDone(3, 1, 1));
    expect(second.querySelector('[data-agent-chat-tool-group-summary]')!.textContent).toBe(T.toolGroupDone(1, 0, 0));
    // 접힌 머리에 작은 그림이 보인다
    expect(first.querySelector('[data-agent-chat-tool-group-toggle] img')!.getAttribute('src')).toBe(THUMB);
    // 줄은 접혀 있어도 자리만 숨긴다
    const rows = Array.from(first.querySelectorAll('[data-agent-chat-entry="tool"]')) as HTMLElement[];
    expect(rows.map((r) => r.getAttribute('data-agent-chat-tool-state'))).toEqual(['ok', 'ok', 'error']);
    expect(rows[0].parentElement!.className).toContain('hidden');

    await act(async () => Simulate.click(first.querySelector('[data-agent-chat-tool-group-toggle]')!));
    expect(first.getAttribute('data-agent-chat-tool-group-open')).toBe('true');
    expect(rows[0].parentElement!.className).not.toContain('hidden');
    expect(first.querySelector('[data-agent-chat-tool-group-toggle] img')).toBeNull();

    // 줄: 한국어 이름과 대상, 표시
    expect(rows.map((r) => r.querySelector('[data-agent-chat-tool-label]')!.textContent)).toEqual(['이미지 보기', '씬 프롬프트 편집', '씬 읽기']);
    expect(rows.map((r) => r.querySelector('[data-agent-chat-tool-target]')!.textContent)).toEqual(['angry', 'angry', 'angy']);
    expect(rows.map((r) => r.querySelector('[data-agent-chat-tool-badge]')?.textContent ?? '')).toEqual(['', T.toolEdit, T.toolError]);
    expect(rows[0].querySelector('[data-agent-chat-tool-toggle] img')!.getAttribute('src')).toBe(THUMB);
    // 표에 없는 도구는 원래 이름
    expect(second.querySelector('[data-agent-chat-tool-label]')!.textContent).toBe('old_tool');

    // 실패한 줄은 처음부터 펼쳐져 사유가 보인다
    expect(rows[2].querySelector('[data-agent-chat-tool-detail]')!.textContent).toContain(T.toolDetailReason);
    expect(rows[2].querySelector('[data-agent-chat-tool-result]')!.textContent).toBe('씬을 찾을 수 없습니다.');
    expect(rows[0].querySelector('[data-agent-chat-tool-detail]')).toBeNull();

    // 줄을 누르면 원래 이름·보낸 값·결과·그림
    await act(async () => Simulate.click(rows[0].querySelector('[data-agent-chat-tool-toggle]')!));
    const detail = rows[0].querySelector('[data-agent-chat-tool-detail]')!;
    expect(detail.querySelector('[data-agent-chat-tool-name]')!.textContent).toBe('image_view');
    expect(detail.querySelector('[data-agent-chat-tool-args]')!.textContent).toBe('{\n "scene": "angry"\n}');
    expect(detail.querySelector('[data-agent-chat-tool-result]')!.textContent).toBe('시트 1장');
    expect(detail.textContent).toContain(T.toolDetailImages(1));
    expect(detail.querySelector('[data-agent-chat-tool-images] img')!.getAttribute('src')).toBe(THUMB);
    await act(async () => Simulate.click(rows[0].querySelector('[data-agent-chat-tool-toggle]')!));
    expect(rows[0].querySelector('[data-agent-chat-tool-detail]')).toBeNull();
  });

  test('도는 동안에는 펼쳐 있고 끝나면 접힌다. 표시: 미리보기, 승인 대기, 중지됨', async () => {
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    const push = (entry: Record<string, unknown>) => act(async () => runInAction(() => (agentChatSession as any).push(entry)));
    await push({ kind: 'tool', callId: 'r1', name: 'delete', state: 'ok', target: 'a 외 2개', flag: 'preview' });
    await push({ kind: 'tool', callId: 'r2', name: 'queue_edit', state: 'ok', flag: 'held' });
    await push({ kind: 'tool', callId: 'r3', name: 'image_view', state: 'running', target: 'curious' });
    const group = q('[data-agent-chat-tool-group]')!;
    expect(qa('[data-agent-chat-tool-group]')).toHaveLength(1);
    expect(group.getAttribute('data-agent-chat-tool-group-open')).toBe('true');
    expect(group.querySelector('[data-agent-chat-tool-group-summary]')!.textContent).toBe(T.toolGroupRunning);
    expect(qa('[data-agent-chat-tool-badge]').map((b) => b.textContent)).toEqual([T.toolPreview, T.toolHeld]);

    await act(async () =>
      runInAction(() => {
        const entry = agentChatSession.entries.find((e) => e.kind === 'tool' && e.callId === 'r3') as any;
        entry.state = 'stopped';
      }),
    );
    expect(group.getAttribute('data-agent-chat-tool-group-open')).toBe('false');
    expect(group.querySelector('[data-agent-chat-tool-group-summary]')!.textContent).toBe(T.toolGroupDone(3, 0, 0));
    expect(qa('[data-agent-chat-tool-badge]').map((b) => b.textContent)).toEqual([T.toolPreview, T.toolHeld, T.toolStopped]);
  });
});

describe('답변 표시', () => {
  const MD = ['**angry** 씬을 고쳤습니다.', '', '- 더한 태그: `furious`', '- <b>태그</b>는 글자로', '', '[문서](https://example.com/doc)'].join('\n');
  const push = (entry: Record<string, unknown>) => act(async () => runInAction(() => (agentChatSession as any).push(entry)));

  test('답변은 마크다운으로 보이고, 글에 든 HTML 은 글자로만 나온다. 링크는 누를 수 없는 글자다', async () => {
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    await push({ kind: 'assistant', text: MD });
    const md = q('[data-agent-chat-entry="assistant"] [data-agent-chat-md]')!;
    expect(md.querySelector('strong')!.textContent).toBe('angry');
    expect(Array.from(md.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['더한 태그: furious', '<b>태그</b>는 글자로']);
    expect(md.querySelector('code')!.textContent).toBe('furious');
    expect(md.querySelector('b')).toBeNull();
    expect(md.querySelector('a')).toBeNull();
    expect(md.querySelector('[data-agent-chat-md-link]')!.textContent).toBe('문서 (https://example.com/doc)');
  });


  test('「복사」는 답변의 원문을 클립보드에 넣는다. 받는 중인 답에는 없다', async () => {
    const writeText = jest.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    await push({ kind: 'assistant', text: '받는 중', streaming: true });
    expect(q('[data-agent-chat-copy]')).toBeNull();
    await act(async () => runInAction(() => agentChatSession.reset()));
    await push({ kind: 'assistant', text: MD });
    const copy = q('[data-agent-chat-copy]')!;
    expect(copy.textContent).toBe(T.copy);
    await act(async () => Simulate.click(copy));
    await flush();
    expect(writeText).toHaveBeenCalledWith(MD);
    expect(q('[data-agent-chat-copy]')!.textContent).toBe(T.copied);
  });
});

describe('입력 칸 아래 줄', () => {
  const profile = (id: string, name: string, model: string) => ({
    id,
    name,
    provider: 'anthropic' as const,
    preset: 'claude' as const,
    baseUrl: 'https://api.anthropic.com/v1',
    model,
    hasKey: true,
    options: AGENT_CHAT_DEFAULT_OPTIONS,
  });
  const PROFILES = [profile('p1', 'Claude', 'claude-opus-5-5'), profile('p2', '가벼운 것', 'claude-haiku-5-5')];
  let chatState: { profiles: typeof PROFILES; activeId: string | null };
  let settings: typeof DEFAULT_AGENT_SETTINGS;

  beforeEach(() => {
    chatState = { profiles: PROFILES, activeId: 'p1' };
    settings = { ...DEFAULT_AGENT_SETTINGS };
    mockBackend.agentChatState = jest.fn(async () => chatState);
    mockBackend.agentChatSetActive = jest.fn(async (id: string) => (chatState = { ...chatState, activeId: id }));
    mockBackend.agentSettings = jest.fn(async () => settings);
    mockBackend.agentSetSettings = jest.fn(async (patch: object) => (settings = { ...settings, ...patch }));
  });

  const open = async (sel: string) => {
    await act(async () => Simulate.click(q(sel)!));
    await flush();
  };
  const menuItems = () => qa('[data-agent-chat-menu-item]').map((item) => item.getAttribute('data-agent-chat-menu-item'));
  const pick = async (sel: string, value: string) => {
    await open(sel);
    await act(async () => Simulate.click(q(`[data-agent-chat-menu-item="${value}"]`)!));
    await flush();
  };
  const profileNow = () => q('[data-agent-chat-profile]')!.getAttribute('data-agent-chat-profile');
  const modeNow = () => q('[data-agent-chat-mode]')!.getAttribute('data-agent-chat-mode');

  test('프로필과 권한 모드를 고르면 바로 저장된다. 「생성 맡기기」를 바꾸는 것은 없다', async () => {
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(q('[data-agent-chat-profile]')!.textContent).toBe('Claude · claude-opus-5-5');
    expect(profileNow()).toBe('p1');
    expect(q('[data-agent-chat-mode]')!.textContent).toBe('편집 허용');
    expect(modeNow()).toBe('edit-auto');
    expect(q('[data-agent-chat-menu]')).toBeNull();

    // 프로필 메뉴: 줄마다 이름과 모델, 지금 것에 체크. 버튼을 다시 누르면 닫힌다
    await open('[data-agent-chat-profile]');
    expect(q('[data-agent-chat-menu]')!.getAttribute('data-agent-chat-menu')).toBe('profile');
    expect(menuItems()).toEqual(['p1', 'p2']);
    expect(qa('[data-agent-chat-menu-item]').map((item) => item.textContent)).toEqual(['Claudeclaude-opus-5-5', '가벼운 것claude-haiku-5-5']);
    expect(qa('[data-agent-chat-menu-item]').map((item) => item.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    await open('[data-agent-chat-profile]');
    expect(q('[data-agent-chat-menu]')).toBeNull();

    // 권한 모드 메뉴: 줄마다 이름과 설명. 설명은 환경설정 화면의 자리를 가리키지 않는다. 바깥을 누르면 닫힌다
    await open('[data-agent-chat-mode]');
    expect(menuItems()).toEqual(['plan', 'edit-auto', 'auto', 'bypass']);
    expect(q('[data-agent-chat-menu-item="auto"]')!.textContent).toContain('전체 허용');
    expect(q('[data-agent-chat-menu-item="auto"]')!.textContent).toContain('환경설정의 「생성 맡기기」');
    expect(q('[data-agent-chat-menu]')!.textContent).not.toContain('아래 「생성 맡기기」');
    await act(async () => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(q('[data-agent-chat-menu]')).toBeNull();
    expect(mockBackend.agentChatSetActive).not.toHaveBeenCalled();
    expect(mockBackend.agentSetSettings).not.toHaveBeenCalled();

    await pick('[data-agent-chat-profile]', 'p2');
    expect(mockBackend.agentChatSetActive).toHaveBeenCalledWith('p2');
    expect(profileNow()).toBe('p2');

    await pick('[data-agent-chat-mode]', 'plan');
    expect(mockBackend.agentSetSettings).toHaveBeenCalledWith({ permissionMode: 'plan' });
    expect(modeNow()).toBe('plan');
    // 이 줄이 보내는 설정 변경은 권한 모드뿐이다
    expect(mockBackend.agentSetSettings.mock.calls.every(([p]: [object]) => Object.keys(p).join() === 'permissionMode')).toBe(true);
    expect(mockAppState.pushMessage).not.toHaveBeenCalled();
  });

  test('저장에 실패하면 고르기 전 값으로 남고 알린다', async () => {
    mockBackend.agentChatSetActive = jest.fn(async () => null);
    mockBackend.agentSetSettings = jest.fn(async () => {
      throw new Error('x');
    });
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    await pick('[data-agent-chat-profile]', 'p2');
    expect(profileNow()).toBe('p1');
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(T.profileFailed, 'error');
    await pick('[data-agent-chat-mode]', 'auto');
    expect(modeNow()).toBe('edit-auto');
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(T.modeFailed, 'error');
  });

  test('「생성 맡기기 켜짐」 표시는 스위치가 켜져 있고 「전체 허용」일 때만', async () => {
    settings = { ...DEFAULT_AGENT_SETTINGS, generationStart: true, permissionMode: 'edit-auto' };
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(q('[data-agent-chat-generation]')).toBeNull();
    await pick('[data-agent-chat-mode]', 'auto');
    expect(q('[data-agent-chat-generation]')!.textContent).toBe(T.generationOn);
    await pick('[data-agent-chat-mode]', 'plan');
    expect(q('[data-agent-chat-generation]')).toBeNull();
  });

  test('설정을 읽지 못하면 고르기를 내지 않는다(입력과 보내기는 그대로). 위젯에도 같은 줄이 있다', async () => {
    mockBackend.agentChatState = jest.fn(async () => null);
    mockBackend.agentSettings = jest.fn(async () => null);
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(q('[data-agent-chat-profile]')).toBeNull();
    expect(q('[data-agent-chat-mode]')).toBeNull();
    expect(q('[data-agent-chat-input]')).not.toBeNull();
    // 「보내기」는 아이콘 버튼이다(이름은 도움말 글과 같다)
    expect(q('[data-agent-chat-send]')!.getAttribute('aria-label')).toBe(T.send);
    expect(q('[data-agent-chat-send]')!.textContent).toBe('');

    mockBackend.agentChatState = jest.fn(async () => chatState);
    mockBackend.agentSettings = jest.fn(async () => settings);
    act(() => agentChatWindow.show());
    await act(async () => root.render(<Both tab={false} />));
    await flush();
    const win = q('[data-agent-chat-window]')!;
    expect(win.querySelector('[data-agent-chat-profile]')).not.toBeNull();
    expect(win.querySelector('[data-agent-chat-mode]')).not.toBeNull();
  });
});

describe('사용량 줄: 마지막 요청과 이번 답', () => {
  const set = (last: Record<string, number> | null, turn: Record<string, number> | null) =>
    act(async () =>
      runInAction(() => {
        (agentChatSession as any).lastCallUsage = last;
        (agentChatSession as any).turnUsage = turn;
      }),
    );

  test('마지막 요청 한 번의 입력 크기와, 이번 답의 캐시 성공 여부(Y/N)·캐시율을 따로 보인다. 없으면 없다', async () => {
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(q('[data-agent-chat-last-call]')).toBeNull();
    expect(q('[data-agent-chat-turn-cache]')).toBeNull();

    // 마지막 요청 = 입력 1,000 / 이번 답 = 요청 여러 번의 합(입력 3,000 가운데 810 을 읽음 = 27%)
    await set(
      { inputTokens: 190, outputTokens: 5, totalTokens: 1005, cacheReadTokens: 810 },
      { inputTokens: 2190, outputTokens: 15, totalTokens: 3015, cacheReadTokens: 810 },
    );
    expect(q('[data-agent-chat-usage] [data-agent-chat-last-call]')!.textContent).toContain((1000).toLocaleString());
    const turn = q('[data-agent-chat-usage] [data-agent-chat-turn-cache]')!;
    expect(turn.getAttribute('data-agent-chat-turn-cache')).toBe('Y');
    expect(turn.textContent).toContain('27%');
    // 합친 입력(3,000)은 줄에 내놓지 않는다(한 번의 크기로 읽히지 않게)
    expect(q('[data-agent-chat-usage]')!.textContent).not.toContain((3000).toLocaleString());

    await set(null, { inputTokens: 500, outputTokens: 5, totalTokens: 505 });
    expect(q('[data-agent-chat-turn-cache]')!.getAttribute('data-agent-chat-turn-cache')).toBe('N');

    await set(null, null);
    expect(q('[data-agent-chat-turn-cache]')).toBeNull();
  });

  test('캐시율 글: 읽은 것이 있는데 0 으로 반올림되면 「1% 미만」', () => {
    expect(agentChatCacheRateText(true, 0.004)).toBe('1% 미만');
    expect(agentChatCacheRateText(false, 0)).toBe('0%');
    expect(agentChatCacheRateText(true, 0.806)).toBe('81%');
    expect(agentChatCacheRateText(true, 1)).toBe('100%');
  });
});
