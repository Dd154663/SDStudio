// 앱 안 대화 — 생성 진행 카드: 에이전트가 시작한 생성일 때만 나오고, 「정지」는 큐를 멈추며, 끝나면 결과 한 줄로 남는다.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';

const mockBackend: any = {};
jest.mock('../index', () => ({
  get backend() {
    return mockBackend;
  },
  isMobile: false,
}));
jest.mock('../AppService', () => ({ appState: { pushMessage: jest.fn() } }));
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

import { AGENT_CHAT_WINDOW_TEXT, AgentChatComposer, AgentChatTranscript } from '../../componenets/AgentChatParts';
import { AgentChatRunCardState, agentChatRunCard } from '../agentChat/runCard';
import type { AgentChatRunPort, AgentChatRunSnapshot } from '../agentChat/runCard';
import { agentChatSession } from '../agentChat/chatApp';
import { createAgentChatRunPort } from '../agentChatRunApp';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const T = AGENT_CHAT_WINDOW_TEXT;

function fakePort(first: Partial<AgentChatRunSnapshot> = {}) {
  let snap: AgentChatRunSnapshot = { running: false, byAgent: false, done: 0, total: 0, used: 0, ...first };
  let listener: (() => void) | null = null;
  let remaining = 0;
  const port: AgentChatRunPort = {
    snapshot: () => snap,
    remaining: jest.fn(() => remaining),
    stop: jest.fn(),
    subscribe: (fn) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
  };
  return {
    port,
    set: (next: Partial<AgentChatRunSnapshot>, left?: number) => {
      snap = { ...snap, ...next };
      if (left !== undefined) remaining = left;
      listener?.();
    },
    listening: () => listener !== null,
  };
}

describe('진행 카드의 상태', () => {
  test('에이전트가 시작한 실행만 따라간다. 끝나면 이 실행에서 나간 장과 남은 예약을 남긴다', () => {
    const state = new AgentChatRunCardState();
    const f = fakePort({ used: 10 });
    state.attach(f.port);
    expect(state.phase).toBe('idle');

    // 사람이 시작한 생성에는 나오지 않는다
    f.set({ running: true, byAgent: false, done: 1, total: 8 });
    expect(state.phase).toBe('idle');
    f.set({ running: false });
    expect(state.phase).toBe('idle');

    f.set({ running: true, byAgent: true, done: 0, total: 4, limit: 500, scene: 'angry', project: 'P' });
    expect(state).toMatchObject({ phase: 'running', done: 0, total: 4, limit: 500, used: 10, made: 0, scene: 'angry', project: 'P' });
    f.set({ done: 3, used: 13, scene: 'curious' });
    expect(state).toMatchObject({ phase: 'running', done: 3, made: 3, scene: 'curious' });
    // 도는 동안에는 큐를 훑지 않는다
    expect(f.port.remaining).not.toHaveBeenCalled();

    f.set({ running: false, byAgent: false }, 5);
    expect(state).toMatchObject({ phase: 'ended', made: 3, remaining: 5 });
    // 정지 뒤에 끝난 요청도 센다
    f.set({ used: 14 });
    expect(state.made).toBe(4);
    // 사람이 누적을 초기화해도 음수가 되지 않는다
    f.set({ used: 0 });
    expect(state.made).toBe(0);

    state.dismiss();
    expect(state.phase).toBe('idle');
  });

  test('「정지」는 도는 동안에만 큐를 멈춘다. 도는 카드는 치워지지 않는다. 떼면 알림을 끊는다', () => {
    const state = new AgentChatRunCardState();
    const f = fakePort();
    state.attach(f.port);
    state.stop();
    expect(f.port.stop).not.toHaveBeenCalled();
    f.set({ running: true, byAgent: true, total: 2 });
    state.dismiss();
    expect(state.phase).toBe('running');
    state.stop();
    expect(f.port.stop).toHaveBeenCalledTimes(1);
    state.attach(null);
    expect(f.listening()).toBe(false);
    expect(state.phase).toBe('idle');
  });

  test('큐 창: 에이전트 실행일 때만 맨 앞 작업의 씬과 프로젝트를 읽고, 「정지」는 큐의 stop', () => {
    const listeners = new Map<string, () => void>();
    let run = { running: true, byAgent: false, used: 2 } as { running: boolean; byAgent: boolean; used: number; limit?: number };
    const task = { projectKey: 'proj', params: { scene: { name: 'angry' }, session: { name: 'other' } } };
    const queue: any = {
      agentRunState: () => run,
      statsAllTasks: () => ({ done: 1, total: 6 }),
      pendingImageCount: jest.fn(() => 5),
      queue: { isEmpty: () => false, peek: jest.fn(() => task) },
      stop: jest.fn(),
      addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
      removeEventListener: (name: string) => listeners.delete(name),
    };
    const port = createAgentChatRunPort(queue);
    expect(port.snapshot()).toEqual({ running: true, byAgent: false, done: 1, total: 6, used: 2, limit: undefined, scene: undefined, project: undefined });
    expect(queue.queue.peek).not.toHaveBeenCalled();
    expect(queue.pendingImageCount).not.toHaveBeenCalled();
    run = { running: true, byAgent: true, used: 2, limit: 500 };
    expect(port.snapshot()).toMatchObject({ byAgent: true, limit: 500, scene: 'angry', project: 'proj' });
    expect(port.remaining()).toBe(5);
    const off = port.subscribe(() => {});
    expect([...listeners.keys()].sort()).toEqual(['complete', 'progress', 'start', 'stop']);
    off();
    expect(listeners.size).toBe(0);
    port.stop();
    expect(queue.stop).toHaveBeenCalledTimes(1);
  });
});

describe('진행 카드의 화면', () => {
  let root: Root;
  let container: HTMLDivElement;
  const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    for (const k of Object.keys(mockBackend)) delete mockBackend[k];
    mockBackend.agentChatState = jest.fn(async () => null);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    act(() => {
      agentChatRunCard.attach(null);
      agentChatSession.reset();
    });
  });

  test('도는 동안: 진행 수, 프로젝트와 씬, 한도, 막대, 「정지」. 끝나면 결과 한 줄과 「닫기」', async () => {
    const f = fakePort();
    act(() => agentChatRunCard.attach(f.port));
    await act(async () =>
      root.render(
        <>
          <AgentChatTranscript />
          <AgentChatComposer />
        </>,
      ),
    );
    expect(q('[data-agent-chat-run]')).toBeNull();

    act(() => f.set({ running: true, byAgent: true, done: 0, total: 4, used: 0, limit: 500, scene: 'angry', project: 'P' }));
    act(() => f.set({ done: 3, used: 3 }));
    const card = q('[data-agent-chat-run]')!;
    expect(card.getAttribute('data-agent-chat-run')).toBe('running');
    expect(q('[data-agent-chat-run-title]')!.textContent).toBe(T.runTitle(3, 4));
    expect(q('[data-agent-chat-run-sub]')!.textContent).toBe(`P · angry · ${T.runLimit(3, 500)}`);
    expect((q('[data-agent-chat-run-bar]') as HTMLElement).style.width).toBe('75%');
    await act(async () => Simulate.click(q('[data-agent-chat-run-stop]')!));
    expect(f.port.stop).toHaveBeenCalledTimes(1);

    // 한도가 없으면 한도 글이 없다
    act(() => f.set({ limit: 0 }));
    expect(q('[data-agent-chat-run-sub]')!.textContent).toBe('P · angry');

    act(() => f.set({ running: false, byAgent: false }, 7));
    expect(q('[data-agent-chat-run]')!.getAttribute('data-agent-chat-run')).toBe('ended');
    expect(q('[data-agent-chat-run-title]')!.textContent).toBe(T.runEnded(3));
    expect(q('[data-agent-chat-run-sub]')!.textContent).toBe(T.runRemaining(7));
    expect(q('[data-agent-chat-run-stop]')).toBeNull();
    await act(async () => Simulate.click(q('[data-agent-chat-run-close]')!));
    expect(q('[data-agent-chat-run]')).toBeNull();
  });
});
