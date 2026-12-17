// 앱 안 대화 — 대화형 탭(AgentChatTab): 저장된 대화 열기, 답변 표시, 입력 칸 아래 줄의 고르기와 저장.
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

describe('대화형 탭', () => {
  test('왼쪽 목록에서 저장된 대화를 열면 본문에 줄이 보이고, 「새 대화」는 비운다. 「목록 접기」로 목록을 숨긴다', async () => {
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(mockBackend.agentChatConversationList).toHaveBeenCalled();
    expect(q('[data-agent-chat-tab-list]')).not.toBeNull();
    expect(q('[data-agent-chat-conversation-delete]')!.getAttribute('aria-label')).toBe(T.listDelete);

    await act(async () => Simulate.click(q('[data-agent-chat-conversation-open]')!));
    await flush();
    expect(qa('[data-agent-chat-entry]').map((e) => e.getAttribute('data-agent-chat-entry'))).toEqual(['user', 'assistant', 'notice']);
    // 대화를 열어도 왼쪽 목록은 그대로 있다
    expect(q('[data-agent-chat-tab-list]')).not.toBeNull();

    // 열려 있는 대화의 줄은 고른 줄로 표시된다
    expect(q('[data-agent-chat-conversation="c1234567-aaaa"]')!.getAttribute('aria-current')).toBe('true');

    const toggle = q('[data-agent-chat-list-toggle]')!;
    expect(toggle.getAttribute('aria-label')).toBe(T.listHide);
    await act(async () => Simulate.click(toggle));
    expect(q('[data-agent-chat-tab-list]')).toBeNull();
    expect(q('[data-agent-chat-list-toggle]')!.getAttribute('aria-label')).toBe(T.listShow);

    expect(q('[data-agent-chat-new]')!.getAttribute('aria-label')).toBe(T.newChat);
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
    expect(profileNow()).toBe('p1');
    expect(modeNow()).toBe('edit-auto');
    expect(q('[data-agent-chat-menu]')).toBeNull();

    // 프로필 메뉴: 지금 것에 체크. 버튼을 다시 누르면 닫힌다
    await open('[data-agent-chat-profile]');
    expect(q('[data-agent-chat-menu]')!.getAttribute('data-agent-chat-menu')).toBe('profile');
    expect(q('[data-agent-chat-menu-item="p1"]')!.getAttribute('aria-checked')).toBe('true');
    expect(q('[data-agent-chat-menu-item="p2"]')!.getAttribute('aria-checked')).toBe('false');
    await open('[data-agent-chat-profile]');
    expect(q('[data-agent-chat-menu]')).toBeNull();

    // 권한 모드 메뉴: 바깥을 누르면 닫힌다
    await open('[data-agent-chat-mode]');
    expect(q('[data-agent-chat-menu]')).not.toBeNull();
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
    expect(q('[data-agent-chat-generation]')).not.toBeNull();
    await pick('[data-agent-chat-mode]', 'plan');
    expect(q('[data-agent-chat-generation]')).toBeNull();
  });

  test('설정을 읽지 못하면 고르기를 내지 않는다(입력과 보내기는 그대로)', async () => {
    mockBackend.agentChatState = jest.fn(async () => null);
    mockBackend.agentSettings = jest.fn(async () => null);
    await act(async () => root.render(<AgentChatTab isActive />));
    await flush();
    expect(q('[data-agent-chat-profile]')).toBeNull();
    expect(q('[data-agent-chat-mode]')).toBeNull();
    expect(q('[data-agent-chat-input]')).not.toBeNull();
    // 「보내기」는 아이콘 버튼이다(이름은 도움말 글과 같다)
    expect(q('[data-agent-chat-send]')!.getAttribute('aria-label')).toBe(T.send);
  });
});

describe('사용량 줄: 마지막 요청과 이번 답', () => {
  test('캐시율 글: 읽은 것이 있는데 0 으로 반올림되면 「1% 미만」', () => {
    expect(agentChatCacheRateText(true, 0.004)).toBe('1% 미만');
    expect(agentChatCacheRateText(false, 0)).toBe('0%');
    expect(agentChatCacheRateText(true, 0.806)).toBe('81%');
    expect(agentChatCacheRateText(true, 1)).toBe('100%');
  });
});
