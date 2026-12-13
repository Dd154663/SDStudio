// 앱 안 대화 — 화면 두 곳의 렌더 확인: 환경설정 「API」 구획(ConfigAgentChatSection)과 임시 대화 창(AgentChatWindow).
// 키는 저장 요청으로만 나가고 화면 상태에는 「등록됨 / 없음」만 남는다.
// 모델 불러오기(목록 → 선택·직접 입력), 접어 둔 「고급」, 캐시 보관 시간, 대화 창의 예상 비용 줄.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import { AGENT_CHAT_DEFAULT_INSTRUCTIONS, AGENT_CHAT_DEFAULT_OPTIONS } from '../../../shared/agentChat';
import type { AgentChatState } from '../../../shared/agentChat';

const mockBackend: any = {};
jest.mock('../index', () => ({
  get backend() {
    return mockBackend;
  },
  isMobile: false,
}));
const mockAppState: any = {};
jest.mock('../AppService', () => ({ appState: mockAppState }));
// 실제 도구 실행기·시스템 지시는 이 테스트의 대상이 아니다(등록부 전체를 끌어오지 않게)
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

import ConfigAgentChatSection, { AGENT_CHAT_SECTION_TEXT } from '../../componenets/ConfigAgentChatSection';
import { AgentChatWindow, AGENT_CHAT_WINDOW_TEXT } from '../../componenets/AgentChatWindow';
import {
  AGENT_CHAT_INSTRUCTIONS_TEXT,
  ConfigAgentChatInstructionsLoader,
} from '../../componenets/ConfigAgentChatInstructions';
import { agentChatSession, agentChatWindow } from '../agentChat/chatApp';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const SECRET = 'mock-secret-key-123456';
const EMPTY: AgentChatState = {
  profiles: [],
  activeId: null,
  keyStorage: 'encrypted',
  instructions: AGENT_CHAT_DEFAULT_INSTRUCTIONS,
};
const ONE: AgentChatState = {
  profiles: [
    {
      id: 'p1',
      name: 'Claude',
      provider: 'anthropic',
      preset: 'claude',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-opus-5-5',
      hasKey: true,
      options: AGENT_CHAT_DEFAULT_OPTIONS,
    },
  ],
  activeId: 'p1',
  keyStorage: 'encrypted',
  instructions: AGENT_CHAT_DEFAULT_INSTRUCTIONS,
};

let root: Root;
let container: HTMLDivElement;
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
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
  // 대화 저장은 기본 「기능 없음」 — 저장을 보는 테스트만 바꿔 끼운다
  mockBackend.agentChatConversationList = jest.fn(async () => null);
  mockBackend.agentChatConversationLoad = jest.fn(async () => null);
  mockBackend.agentChatConversationSave = jest.fn(async () => ({ ok: false, reason: 'unavailable', message: '' }));
  mockBackend.agentChatConversationDelete = jest.fn(async () => null);
  mockAppState.pushMessage = jest.fn();
  mockAppState.confirmAsync = jest.fn(async () => true);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  act(() => {
    agentChatSession.reset();
    agentChatWindow.close();
  });
});

describe('환경설정 「API」 구획', () => {
  test('기능이 없으면(상태 null) 아무것도 그리지 않는다', async () => {
    mockBackend.agentChatState = jest.fn(async () => null);
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    expect(container.innerHTML).toBe('');
  });

  test('프로필을 추가하면 키는 저장 요청으로만 나가고 화면에는 「키 등록됨」만 남는다', async () => {
    mockBackend.agentChatState = jest.fn(async () => EMPTY);
    mockBackend.agentChatSaveProfile = jest.fn(async () => ({ ok: true, state: ONE, profileId: 'p1', keyCleared: false }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    expect(container.textContent).toContain(AGENT_CHAT_SECTION_TEXT.empty);
    expect((q('[data-agent-chat-open]') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => Simulate.click(q('[data-agent-chat-add]')!));
    const key = q('[data-agent-chat-key]') as HTMLInputElement;
    expect(key.type).toBe('password');
    await act(async () => Simulate.change(key, { target: { value: SECRET } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-save]')!));
    await flush();

    expect(mockBackend.agentChatSaveProfile).toHaveBeenCalledWith({
      name: 'Claude',
      provider: 'anthropic',
      preset: 'claude',
      baseUrl: 'https://api.anthropic.com/v1',
      model: 'claude-opus-5-5',
      apiKey: SECRET,
      options: AGENT_CHAT_DEFAULT_OPTIONS,
    });
    // 저장 뒤: 폼이 닫히고 키 글자는 화면 어디에도 없다
    expect(q('[data-agent-chat-form]')).toBeNull();
    expect(container.innerHTML).not.toContain(SECRET);
    expect(container.textContent).toContain(AGENT_CHAT_SECTION_TEXT.keyOn);
    expect((q('[data-agent-chat-open]') as HTMLButtonElement).disabled).toBe(false);
  });

  test('모델 불러오기: 입력한 키·주소로 목록을 받아 최신순으로 보이고, 고르면 모델 칸에 들어간다', async () => {
    mockBackend.agentChatState = jest.fn(async () => EMPTY);
    mockBackend.agentChatModels = jest.fn(async () => ({
      ok: true,
      status: 200,
      body: JSON.stringify({
        data: [
          { id: 'claude-old-1', display_name: 'Old', created_at: '2025-01-01T00:00:00Z' },
          { id: 'claude-new-9', display_name: 'New', created_at: '2026-11-01T00:00:00Z' },
        ],
      }),
    }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-add]')!));
    expect(q('[data-agent-chat-model-list]')).toBeNull();
    await act(async () => Simulate.change(q('[data-agent-chat-key]')!, { target: { value: SECRET } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-load-models]')!));
    await flush();

    const sent = mockBackend.agentChatModels.mock.calls[0][0];
    expect(sent).toMatchObject({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', apiKey: SECRET });
    expect(sent.profileId).toBeUndefined();
    const list = q('[data-agent-chat-model-list]') as HTMLSelectElement;
    expect(Array.from(list.options).map((o) => o.value)).toEqual(['', 'claude-new-9', 'claude-old-1']);
    await act(async () => Simulate.change(list, { target: { value: 'claude-new-9' } } as any));
    expect((q('[data-agent-chat-model]') as HTMLInputElement).value).toBe('claude-new-9');
    // 목록에 없는 이름도 직접 입력할 수 있다
    await act(async () => Simulate.change(q('[data-agent-chat-model]')!, { target: { value: 'my-own-model' } } as any));
    expect((q('[data-agent-chat-model]') as HTMLInputElement).value).toBe('my-own-model');
    // 키는 암호 칸에만 있다(목록·안내 글로 새지 않는다)
    expect(container.textContent).not.toContain(SECRET);
  });

  test('모델 목록을 못 받으면 사유를 보이고 직접 입력은 그대로 된다. 저장된 프로필은 프로필 id 로 요청한다', async () => {
    mockBackend.agentChatState = jest.fn(async () => ONE);
    mockBackend.agentChatModels = jest.fn(async () => ({ ok: false, reason: 'network', message: '연결 실패' }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === AGENT_CHAT_SECTION_TEXT.edit)!;
    await act(async () => Simulate.click(editBtn));
    await flush();
    // 편집을 열면 바로 한 번 받아 본다 — 키는 보내지 않고 프로필 id 만
    const sent = mockBackend.agentChatModels.mock.calls[0][0];
    expect(sent.profileId).toBe('p1');
    expect('apiKey' in sent).toBe(false);
    expect(q('[data-agent-chat-models-error]')!.textContent).toBe(AGENT_CHAT_SECTION_TEXT.modelsFailed('연결 실패'));
    expect((q('[data-agent-chat-model]') as HTMLInputElement).disabled).toBe(false);
  });

  test('「고급」은 접혀 있고, 캐시 보관 시간은 Claude 에서만 밖에 보인다. 바꾼 값이 저장 요청에 실린다', async () => {
    mockBackend.agentChatState = jest.fn(async () => ONE);
    mockBackend.agentChatModels = jest.fn(async () => ({ ok: false, reason: 'network', message: 'x' }));
    mockBackend.agentChatSaveProfile = jest.fn(async () => ({ ok: true, state: ONE, profileId: 'p1', keyCleared: false }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === AGENT_CHAT_SECTION_TEXT.edit)!;
    await act(async () => Simulate.click(editBtn));
    await flush();
    const advanced = q('[data-agent-chat-advanced]') as HTMLDetailsElement;
    expect(advanced.open).toBe(false);
    expect(advanced.contains(q('[data-agent-chat-option="cacheTtl"]'))).toBe(false);
    expect(advanced.contains(q('[data-agent-chat-option="effort"]'))).toBe(true);
    // Claude 가격표에 있는 모델
    expect(q('[data-agent-chat-price-note]')!.textContent).toContain(AGENT_CHAT_SECTION_TEXT.priceKnown(4, 20));

    await act(async () => Simulate.change(q('[data-agent-chat-option="cacheTtl"]')!, { target: { value: '1h' } } as any));
    await act(async () => Simulate.change(q('[data-agent-chat-option="effort"]')!, { target: { value: 'low' } } as any));
    await act(async () => Simulate.change(q('[data-agent-chat-option="maxTokens"]')!, { target: { value: '4096' } } as any));
    await act(async () => Simulate.change(q('[data-agent-chat-option="stream"]')!, { target: { checked: false } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveProfile.mock.calls[0][0].options).toEqual({
      ...AGENT_CHAT_DEFAULT_OPTIONS,
      cacheTtl: '1h',
      effort: 'low',
      maxTokens: 4096,
      stream: false,
    });

    // OpenAI 호환으로 바꾸면 캐시 보관 시간·추론 명시는 사라지고 penalty 칸이 생긴다
    await act(async () => Simulate.click(editBtn.isConnected ? editBtn : Array.from(container.querySelectorAll('button')).find((b) => b.textContent === AGENT_CHAT_SECTION_TEXT.edit)!));
    await flush();
    await act(async () => Simulate.change(q('[data-agent-chat-provider]')!, { target: { value: 'openai-compatible' } } as any));
    expect(q('[data-agent-chat-option="cacheTtl"]')).toBeNull();
    expect(q('[data-agent-chat-option="thinking"]')).toBeNull();
    expect(q('[data-agent-chat-option="frequencyPenalty"]')).not.toBeNull();
  });

  test('종류를 OpenAI 로 바꾸면 Responses 형식·정해진 주소·기본 모델이 채워지고 저장 요청에 실린다', async () => {
    mockBackend.agentChatState = jest.fn(async () => EMPTY);
    mockBackend.agentChatSaveProfile = jest.fn(async () => ({ ok: true, state: EMPTY, profileId: 'p2', keyCleared: false }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-add]')!));
    const preset = q('[data-agent-chat-provider]') as HTMLSelectElement;
    expect(Array.from(preset.options).map((o) => o.value)).toEqual([
      'claude',
      'openai',
      'gemini',
      'openrouter',
      'openai-compatible',
      'custom',
    ]);
    // 「외부 프로바이더」는 한 묶음으로 보인다
    const group = preset.querySelector('optgroup')!;
    expect(group.label).toBe(AGENT_CHAT_SECTION_TEXT.presetGroupExternal);
    expect(Array.from(group.querySelectorAll('option')).map((o) => o.value)).toEqual(['openrouter']);
    // Claude: 주소는 정해져 있어 고치지 않는다
    expect((q('[data-agent-chat-url]') as HTMLInputElement).readOnly).toBe(true);

    await act(async () => Simulate.change(preset, { target: { value: 'openai' } } as any));
    const url = q('[data-agent-chat-url]') as HTMLInputElement;
    expect(url.value).toBe('https://api.openai.com/v1');
    expect(url.readOnly).toBe(true);
    expect((q('[data-agent-chat-model]') as HTMLInputElement).value).toBe('gpt-6.3-astra');
    expect((q('[data-agent-chat-name]') as HTMLInputElement).value).toBe('OpenAI');
    expect(q('[data-agent-chat-preset-note]')!.textContent).toBe(AGENT_CHAT_SECTION_TEXT.presetNote.openai);
    expect(q('[data-agent-chat-format]')).toBeNull();
    // Responses 형식: 추론 강도는 xhigh·max 까지, 온도는 있고 벌점 칸과 Claude 전용 칸은 없다
    const effort = q('[data-agent-chat-option="effort"]') as HTMLSelectElement;
    expect(Array.from(effort.options).map((o) => o.value)).toEqual(['default', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(q('[data-agent-chat-option="temperature"]')).not.toBeNull();
    expect(q('[data-agent-chat-option="frequencyPenalty"]')).toBeNull();
    expect(q('[data-agent-chat-option="cacheTtl"]')).toBeNull();
    expect(q('[data-agent-chat-option="thinking"]')).toBeNull();

    await act(async () => Simulate.change(q('[data-agent-chat-key]')!, { target: { value: SECRET } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveProfile).toHaveBeenCalledWith({
      name: 'OpenAI',
      provider: 'openai-responses',
      preset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-6.3-astra',
      apiKey: SECRET,
      options: AGENT_CHAT_DEFAULT_OPTIONS,
    });
  });

  test('종류를 Gemini 로 바꾸면 전용 형식·정해진 주소·기본 모델이 채워지고, 추론 강도는 high 까지만 보인다', async () => {
    mockBackend.agentChatState = jest.fn(async () => EMPTY);
    mockBackend.agentChatSaveProfile = jest.fn(async () => ({ ok: true, state: EMPTY, profileId: 'p3', keyCleared: false }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-add]')!));
    await act(async () => Simulate.change(q('[data-agent-chat-provider]')!, { target: { value: 'gemini' } } as any));
    const url = q('[data-agent-chat-url]') as HTMLInputElement;
    expect(url.value).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(url.readOnly).toBe(true);
    expect((q('[data-agent-chat-model]') as HTMLInputElement).value).toBe('gemini-4-hydrogen');
    expect((q('[data-agent-chat-name]') as HTMLInputElement).value).toBe('Gemini');
    const effort = q('[data-agent-chat-option="effort"]') as HTMLSelectElement;
    expect(Array.from(effort.options).map((o) => o.value)).toEqual(['default', 'low', 'medium', 'high']);
    expect(q('[data-agent-chat-option="temperature"]')).not.toBeNull();
    expect(q('[data-agent-chat-option="frequencyPenalty"]')).toBeNull();
    expect(q('[data-agent-chat-option="cacheTtl"]')).toBeNull();

    await act(async () => Simulate.change(q('[data-agent-chat-key]')!, { target: { value: SECRET } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveProfile).toHaveBeenCalledWith({
      name: 'Gemini',
      provider: 'gemini',
      preset: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      model: 'gemini-4-hydrogen',
      apiKey: SECRET,
      options: AGENT_CHAT_DEFAULT_OPTIONS,
    });
  });

  test('종류를 OpenRouter 로: 주소가 정해지고 모델은 목록에서 고른다. 가격(캐시 포함)이 채워지고 도구를 못 받는 모델이 표시된다', async () => {
    mockBackend.agentChatState = jest.fn(async () => EMPTY);
    mockBackend.agentChatSaveProfile = jest.fn(async () => ({ ok: true, state: EMPTY, profileId: 'p4', keyCleared: false }));
    mockBackend.agentChatModels = jest.fn(async () => ({
      ok: true,
      status: 200,
      body: JSON.stringify({
        data: [
          {
            id: 'anthropic/claude-mock',
            name: 'Anthropic: Claude Mock',
            created: 1790000000,
            pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003', input_cache_write: '0.00000375' },
            supported_parameters: ['tools'],
          },
          { id: 'vendor/no-tools-mock', created: 1770000000, pricing: { prompt: '0.0000001', completion: '0.0000002' }, supported_parameters: [] },
        ],
      }),
    }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-add]')!));
    await act(async () => Simulate.change(q('[data-agent-chat-provider]')!, { target: { value: 'openrouter' } } as any));
    const url = q('[data-agent-chat-url]') as HTMLInputElement;
    expect(url.value).toBe('https://openrouter.ai/api/v1');
    expect(url.readOnly).toBe(true);
    expect((q('[data-agent-chat-model]') as HTMLInputElement).value).toBe('');
    expect((q('[data-agent-chat-name]') as HTMLInputElement).value).toBe('OpenRouter');
    expect(q('[data-agent-chat-preset-note]')!.textContent).toBe(AGENT_CHAT_SECTION_TEXT.presetNote.openrouter);
    expect(q('[data-agent-chat-quick-fill]')).toBeNull();
    // 추론 강도는 xhigh 까지, 벌점 칸이 있다
    const effort = q('[data-agent-chat-option="effort"]') as HTMLSelectElement;
    expect(Array.from(effort.options).map((o) => o.value)).toEqual(['default', 'low', 'medium', 'high', 'xhigh']);
    expect(q('[data-agent-chat-option="frequencyPenalty"]')).not.toBeNull();

    await act(async () => Simulate.change(q('[data-agent-chat-key]')!, { target: { value: SECRET } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-load-models]')!));
    await flush();
    expect(mockBackend.agentChatModels.mock.calls[0][0]).toMatchObject({ provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' });
    const list = q('[data-agent-chat-model-list]') as HTMLSelectElement;
    expect(Array.from(list.options).map((o) => o.textContent)).toEqual([
      AGENT_CHAT_SECTION_TEXT.modelsPick(2),
      'anthropic/claude-mock (Anthropic: Claude Mock)',
      `vendor/no-tools-mock · ${AGENT_CHAT_SECTION_TEXT.noTools}`,
    ]);
    await act(async () => Simulate.change(list, { target: { value: 'anthropic/claude-mock' } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveProfile).toHaveBeenCalledWith({
      name: 'OpenRouter',
      provider: 'openrouter',
      preset: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      model: 'anthropic/claude-mock',
      apiKey: SECRET,
      options: { ...AGENT_CHAT_DEFAULT_OPTIONS, price: { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 } },
    });
  });

  test('「OpenAI 호환」의 주소 빠른 채우기: 서비스를 고르면 주소와 기본 이름만 바뀐다', async () => {
    mockBackend.agentChatState = jest.fn(async () => EMPTY);
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-add]')!));
    expect(q('[data-agent-chat-quick-fill]')).toBeNull();
    await act(async () => Simulate.change(q('[data-agent-chat-provider]')!, { target: { value: 'openai-compatible' } } as any));
    const quick = () => q('[data-agent-chat-quick-fill]') as HTMLSelectElement;
    const url = () => q('[data-agent-chat-url]') as HTMLInputElement;
    const name = () => q('[data-agent-chat-name]') as HTMLInputElement;
    expect(quick().value).toBe('');
    expect(Array.from(quick().options).map((o) => o.value)).toEqual([
      '',
      'deepseek',
      'xai',
      'mistral',
      'groq',
      'together',
      'fireworks',
      'ollama',
      'lmstudio',
    ]);
    await act(async () => Simulate.change(quick(), { target: { value: 'groq' } } as any));
    expect(url().value).toBe('https://api.groq.com/openai/v1');
    expect(url().readOnly).toBe(false);
    expect(name().value).toBe('Groq');
    expect(quick().value).toBe('groq');
    // 다른 서비스로 바꾸면 이름도 따라 바뀐다. 직접 지은 이름은 두고, 주소를 직접 고치면 선택이 풀린다.
    await act(async () => Simulate.change(quick(), { target: { value: 'ollama' } } as any));
    expect(url().value).toBe('http://localhost:11434/v1');
    expect(name().value).toBe('Ollama(이 PC)');
    await act(async () => Simulate.change(name(), { target: { value: '내 서버' } } as any));
    await act(async () => Simulate.change(quick(), { target: { value: 'xai' } } as any));
    expect(name().value).toBe('내 서버');
    expect(url().value).toBe('https://api.x.ai/v1');
    await act(async () => Simulate.change(url(), { target: { value: 'http://127.0.0.1:8080/v1' } } as any));
    expect(quick().value).toBe('');
    // OpenRouter 주소를 직접 입력하면 종류를 바꾸라는 안내
    await act(async () => Simulate.change(url(), { target: { value: 'https://openrouter.ai/api/v1' } } as any));
    expect(q('[data-agent-chat-openrouter-hint]')!.textContent).toBe(AGENT_CHAT_SECTION_TEXT.openrouterHint);
    expect(q('[data-agent-chat-openai-hint]')).toBeNull();
  });

  test('「OpenAI 호환」은 주소를 직접 입력하고, 「커스텀」은 요청 형식까지 직접 고른다', async () => {
    mockBackend.agentChatState = jest.fn(async () => EMPTY);
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-add]')!));
    const preset = () => q('[data-agent-chat-provider]') as HTMLSelectElement;
    const url = () => q('[data-agent-chat-url]') as HTMLInputElement;
    const model = () => q('[data-agent-chat-model]') as HTMLInputElement;

    // Claude → OpenAI 호환: 형식이 바뀌므로 Claude 의 주소·모델은 비운다
    await act(async () => Simulate.change(preset(), { target: { value: 'openai-compatible' } } as any));
    expect(url().value).toBe('');
    expect(url().readOnly).toBe(false);
    expect(model().value).toBe('');
    expect(q('[data-agent-chat-format]')).toBeNull();
    expect(q('[data-agent-chat-option="frequencyPenalty"]')).not.toBeNull();

    // Claude → 커스텀: 형식·주소·모델을 그대로 들고 가고, 주소를 고칠 수 있다
    await act(async () => Simulate.change(preset(), { target: { value: 'claude' } } as any));
    await act(async () => Simulate.change(preset(), { target: { value: 'custom' } } as any));
    const format = () => q('[data-agent-chat-format]') as HTMLSelectElement;
    expect(format().value).toBe('anthropic');
    expect(Array.from(format().options).map((o) => o.value)).toEqual([
      'anthropic',
      'openai-responses',
      'gemini',
      'openai-compatible',
    ]);
    expect(url().value).toBe('https://api.anthropic.com/v1');
    expect(url().readOnly).toBe(false);
    expect(model().value).toBe('claude-opus-5-5');
    expect(q('[data-agent-chat-option="cacheTtl"]')).not.toBeNull();

    // 형식을 바꾸면 주소·모델이 앞 형식의 기본값일 때만 새 형식의 기본값으로
    await act(async () => Simulate.change(format(), { target: { value: 'openai-responses' } } as any));
    expect(url().value).toBe('https://api.openai.com/v1');
    expect(model().value).toBe('gpt-6.3-astra');
    await act(async () => Simulate.change(url(), { target: { value: 'https://gw.example/v1' } } as any));
    await act(async () => Simulate.change(format(), { target: { value: 'openai-compatible' } } as any));
    expect(url().value).toBe('https://gw.example/v1');
    expect(model().value).toBe('');
  });

  test('OpenAI 주소를 Chat Completions 형식으로 쓰는 옛 프로필에는 종류를 바꾸라는 안내가 보인다', async () => {
    const OLD: AgentChatState = {
      ...ONE,
      profiles: [
        {
          id: 'p1',
          name: '옛 OpenAI',
          provider: 'openai-compatible',
          preset: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-x',
          hasKey: true,
          options: AGENT_CHAT_DEFAULT_OPTIONS,
        },
      ],
    };
    mockBackend.agentChatState = jest.fn(async () => OLD);
    mockBackend.agentChatModels = jest.fn(async () => ({ ok: false, reason: 'network', message: 'x' }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    expect(q('[data-agent-chat-profile="p1"]')!.textContent).toContain(AGENT_CHAT_SECTION_TEXT.presetLabel['openai-compatible']);
    const edit = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === AGENT_CHAT_SECTION_TEXT.edit)!;
    await act(async () => Simulate.click(edit));
    await flush();
    expect(q('[data-agent-chat-openai-hint]')!.textContent).toBe(AGENT_CHAT_SECTION_TEXT.openaiHint);
    // 주소를 다른 곳으로 바꾸면 안내는 사라진다
    await act(async () => Simulate.change(q('[data-agent-chat-url]')!, { target: { value: 'http://127.0.0.1:11434/v1' } } as any));
    expect(q('[data-agent-chat-openai-hint]')).toBeNull();
  });

  test('추가 본문이 JSON 객체가 아니면 저장하지 않고 알린다', async () => {
    mockBackend.agentChatState = jest.fn(async () => ONE);
    mockBackend.agentChatModels = jest.fn(async () => ({ ok: false, reason: 'network', message: 'x' }));
    mockBackend.agentChatSaveProfile = jest.fn();
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === AGENT_CHAT_SECTION_TEXT.edit)!;
    await act(async () => Simulate.click(editBtn));
    await flush();
    await act(async () => Simulate.change(q('[data-agent-chat-option="extraBody"]')!, { target: { value: '[1, 2]' } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveProfile).not.toHaveBeenCalled();
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(AGENT_CHAT_SECTION_TEXT.extraBodyInvalid, 'error');
  });

  test('편집에서 주소를 바꾸면 키를 다시 입력하라는 안내가 뜨고, 키 칸은 비어 있다', async () => {
    mockBackend.agentChatState = jest.fn(async () => ONE);
    mockBackend.agentChatModels = jest.fn(async () => ({ ok: false, reason: 'network', message: 'x' }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === AGENT_CHAT_SECTION_TEXT.edit)!;
    await act(async () => Simulate.click(editBtn));
    expect((q('[data-agent-chat-key]') as HTMLInputElement).value).toBe('');
    expect(q('[data-agent-chat-binding-note]')).toBeNull();
    await act(async () =>
      Simulate.change(q('[data-agent-chat-url]')!, { target: { value: 'http://127.0.0.1:18090/v1' } } as any),
    );
    expect(q('[data-agent-chat-binding-note]')).not.toBeNull();
  });

  test('저장 실패 사유는 알림으로, 「대화 창 열기」는 창을 연다', async () => {
    mockBackend.agentChatState = jest.fn(async () => ONE);
    mockBackend.agentChatModels = jest.fn(async () => ({ ok: false, reason: 'network', message: 'x' }));
    mockBackend.agentChatSaveProfile = jest.fn(async () => ({ ok: false, reason: 'invalid-url' }));
    await act(async () => root.render(<ConfigAgentChatSection />));
    await flush();
    const editBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === AGENT_CHAT_SECTION_TEXT.edit)!;
    await act(async () => Simulate.click(editBtn));
    await act(async () => Simulate.click(q('[data-agent-chat-save]')!));
    await flush();
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(AGENT_CHAT_SECTION_TEXT.failure['invalid-url'], 'error');
    expect(q('[data-agent-chat-form]')).not.toBeNull();

    expect(agentChatWindow.open).toBe(false);
    await act(async () => Simulate.click(q('[data-agent-chat-open]')!));
    expect(agentChatWindow.open).toBe(true);
  });
});

describe('환경설정 「지시문」 묶음', () => {
  test('「추가 지시」를 저장하면 그 칸만 보낸다. 고급은 접혀 있고 경고와 「기본값으로 초기화」가 있다', async () => {
    mockBackend.agentChatState = jest.fn(async () => ONE);
    mockBackend.agentChatSaveInstructions = jest.fn(async (input: any) => ({
      ...ONE,
      instructions: { ...AGENT_CHAT_DEFAULT_INSTRUCTIONS, ...input },
    }));
    await act(async () => root.render(<ConfigAgentChatInstructionsLoader />));
    await flush();
    const extra = q('[data-agent-chat-extra-instructions]') as HTMLTextAreaElement;
    expect(extra.value).toBe('');
    expect((q('[data-agent-chat-extra-save]') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => Simulate.change(extra, { target: { value: '존댓말로 답해 주세요.' } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-extra-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveInstructions).toHaveBeenCalledWith({ extra: '존댓말로 답해 주세요.' });
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(AGENT_CHAT_INSTRUCTIONS_TEXT.saved, 'success');

    const details = q('[data-agent-chat-custom-prompt]') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(q('[data-agent-chat-custom-warn]')!.textContent).toBe(AGENT_CHAT_INSTRUCTIONS_TEXT.advancedWarn);
    expect(q('[data-agent-chat-custom-state]')!.getAttribute('data-agent-chat-custom-state')).toBe('default');
    // 처음 값은 기본 안내문
    expect((q('[data-agent-chat-custom-text]') as HTMLTextAreaElement).value).toBe('DEFAULT PROMPT');
    expect(q('[data-agent-chat-custom-reset]')!.textContent).toBe(AGENT_CHAT_INSTRUCTIONS_TEXT.reset);
  });

  test('안내문을 고쳐 저장하면 기본 안내문의 지문을 함께 보내고, 초기화는 확인을 받은 뒤 custom 을 비운다', async () => {
    let cur: AgentChatState = ONE;
    mockBackend.agentChatState = jest.fn(async () => cur);
    mockBackend.agentChatSaveInstructions = jest.fn(async (input: any) => {
      cur = {
        ...cur,
        instructions: {
          extra: cur.instructions.extra,
          custom: input.custom ?? null,
          customBase: input.custom ? input.customBase : '',
        },
      };
      return cur;
    });
    await act(async () => root.render(<ConfigAgentChatInstructionsLoader />));
    await flush();
    const text = q('[data-agent-chat-custom-text]') as HTMLTextAreaElement;
    await act(async () => Simulate.change(text, { target: { value: 'MY PROMPT' } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-custom-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveInstructions).toHaveBeenLastCalledWith({ custom: 'MY PROMPT', customBase: 'mark-default' });
    expect(q('[data-agent-chat-custom-state]')!.getAttribute('data-agent-chat-custom-state')).toBe('custom');
    expect(q('[data-agent-chat-custom-base-changed]')).toBeNull();

    await act(async () => Simulate.click(q('[data-agent-chat-custom-reset]')!));
    await flush();
    expect(mockAppState.confirmAsync).toHaveBeenCalledWith(AGENT_CHAT_INSTRUCTIONS_TEXT.resetConfirm);
    expect(mockBackend.agentChatSaveInstructions).toHaveBeenLastCalledWith({ custom: null });
    expect((q('[data-agent-chat-custom-text]') as HTMLTextAreaElement).value).toBe('DEFAULT PROMPT');
    expect(q('[data-agent-chat-custom-state]')!.getAttribute('data-agent-chat-custom-state')).toBe('default');
  });

  test('기본 안내문이 저장 때와 달라졌으면 알리고, 기본과 같은 글은 편집본으로 저장하지 않는다', async () => {
    mockBackend.agentChatState = jest.fn(async () => ({
      ...ONE,
      instructions: { extra: '', custom: 'OLD EDIT', customBase: 'mark-older' },
    }));
    mockBackend.agentChatSaveInstructions = jest.fn(async () => ONE);
    await act(async () => root.render(<ConfigAgentChatInstructionsLoader />));
    await flush();
    expect(q('[data-agent-chat-custom-base-changed]')!.textContent).toBe(AGENT_CHAT_INSTRUCTIONS_TEXT.baseChanged);
    const text = q('[data-agent-chat-custom-text]') as HTMLTextAreaElement;
    await act(async () => Simulate.change(text, { target: { value: 'DEFAULT PROMPT' } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-custom-save]')!));
    await flush();
    expect(mockBackend.agentChatSaveInstructions).toHaveBeenLastCalledWith({ custom: null });
  });
});

describe('임시 대화 창', () => {
  test('「목록」: 저장 기능이 없으면 버튼이 없고, 있으면 저장된 대화를 열거나 한 번 더 물은 뒤 지운다', async () => {
    await act(async () => root.render(<AgentChatWindow />));
    await act(async () => agentChatWindow.show());
    await flush();
    expect(q('[data-agent-chat-list-toggle]')).toBeNull();
    await act(async () => agentChatWindow.close());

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
    mockBackend.agentChatConversationList = jest.fn(async () => [META]);
    mockBackend.agentChatConversationLoad = jest.fn(async () => ({
      meta: META,
      payload: JSON.stringify({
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
      }),
    }));
    mockBackend.agentChatConversationDelete = jest.fn(async () => []);
    await act(async () => agentChatWindow.show());
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-list-toggle]')!));
    await flush();
    const row = q('[data-agent-chat-conversation="c1234567-aaaa"]')!;
    expect(row.textContent).toContain('첫 대화');
    expect(row.textContent).toContain('claude-opus-5-5');
    expect(row.textContent).toContain(AGENT_CHAT_WINDOW_TEXT.listItemMeta('12월 13일 09:05', '2KB'));
    expect(container.textContent).toContain(AGENT_CHAT_WINDOW_TEXT.listNote);

    // 열기 — 대화 줄이 돌아오고 목록이 닫힌다
    await act(async () => Simulate.click(q('[data-agent-chat-conversation-open]')!));
    await flush();
    expect(q('[data-agent-chat-conversations]')).toBeNull();
    const kinds = Array.from(container.querySelectorAll('[data-agent-chat-entry]')).map((e) => e.getAttribute('data-agent-chat-entry'));
    expect(kinds).toEqual(['user', 'assistant', 'notice']);
    expect(agentChatSession.conversationId).toBe('c1234567-aaaa');

    // 지우기 — 한 번 더 묻는다. 열려 있던 대화면 새 대화가 된다
    await act(async () => Simulate.click(q('[data-agent-chat-list-toggle]')!));
    await flush();
    await act(async () => Simulate.click(q('[data-agent-chat-conversation-delete]')!));
    expect(mockBackend.agentChatConversationDelete).not.toHaveBeenCalled();
    expect(container.textContent).toContain(AGENT_CHAT_WINDOW_TEXT.listDeleteAsk);
    await act(async () => Simulate.click(q('[data-agent-chat-conversation-delete-yes]')!));
    await flush();
    expect(mockBackend.agentChatConversationDelete).toHaveBeenCalledWith('c1234567-aaaa');
    expect(agentChatSession.conversationId).toBeNull();
    expect(container.textContent).toContain(AGENT_CHAT_WINDOW_TEXT.listEmpty);
  });

  test('닫혀 있으면 그리지 않고, 열면 창이 뜬다. 접으면 입력 칸이 사라진다', async () => {
    await act(async () => root.render(<AgentChatWindow />));
    expect(q('[data-agent-chat-window]')).toBeNull();
    await act(async () => agentChatWindow.show());
    expect(q('[data-agent-chat-window]')).not.toBeNull();
    expect(container.textContent).toContain(AGENT_CHAT_WINDOW_TEXT.empty);
    await act(async () => Simulate.click(q('[data-agent-chat-minimize]')!));
    expect(q('[data-agent-chat-input]')).toBeNull();
    await act(async () => Simulate.click(q('[data-agent-chat-close]')!));
    expect(q('[data-agent-chat-window]')).toBeNull();
  });

  test('글을 보내면 제공자에 요청이 가고 답이 줄로 쌓인다(프로필 id 만 넘어간다)', async () => {
    mockBackend.agentChatState = jest.fn(async () => ONE);
    mockBackend.agentChatCancel = jest.fn(async () => {});
    mockBackend.agentChatRequest = jest.fn(async () => ({
      ok: true,
      status: 200,
      body: JSON.stringify({
        content: [{ type: 'text', text: '안녕하세요.' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 12, output_tokens: 3, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 1000 },
      }),
    }));
    await act(async () => root.render(<AgentChatWindow />));
    await act(async () => agentChatWindow.show());
    const input = q('[data-agent-chat-input]') as HTMLTextAreaElement;
    await act(async () => Simulate.change(input, { target: { value: '안녕' } } as any));
    await act(async () => Simulate.click(q('[data-agent-chat-send]')!));
    await flush();
    await flush();

    expect(mockBackend.agentChatRequest).toHaveBeenCalledTimes(1);
    const req = mockBackend.agentChatRequest.mock.calls[0][0];
    expect(req.profileId).toBe('p1');
    // 기본은 스트리밍 요청 — 서버가 통째로 답해도 그대로 읽는다
    expect(Object.keys(req).sort()).toEqual(['body', 'headers', 'profileId', 'requestId', 'stream']);
    expect(req.stream).toBe(true);
    expect(JSON.parse(req.body).stream).toBe(true);
    expect('thinking' in JSON.parse(req.body)).toBe(false);
    expect(req.headers).toEqual({ 'anthropic-version': '2023-06-01' });
    const kinds = Array.from(container.querySelectorAll('[data-agent-chat-entry]')).map((e) => e.getAttribute('data-agent-chat-entry'));
    expect(kinds).toEqual(['user', 'assistant']);
    expect(container.textContent).toContain('안녕하세요.');
    // 새 입력 12 × $4 + 캐시 읽기 20,000 × $0.20 + 캐시 쓰기 1,000 × $5 + 출력 3 × $20 (100만 토큰당) = $0.009108
    expect(q('[data-agent-chat-cost]')!.textContent).toContain(AGENT_CHAT_WINDOW_TEXT.costEstimate('$0.0091'));
    expect(q('[data-agent-chat-usage]')!.textContent).toContain(AGENT_CHAT_WINDOW_TEXT.usage(12, 21_000, 3));
    expect(q('[data-agent-chat-thinking]')).toBeNull();
    expect((q('[data-agent-chat-input]') as HTMLTextAreaElement).value).toBe('');
  });
});
