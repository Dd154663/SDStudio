// AI 에이전트 A3 파트 5 — 확인 모드의 확인 창(models/agentConfirmApp.ts)을 실제 AppState·실제 ConfirmWindow 로 확인한다.
//   · 창이 뜨고 단추 「허용」/「거부」, Enter 로 눌리지 않음, 글은 글자 그대로(HTML 해석 없음)
//   · 45초(가짜 타이머)가 지나면 닫히고 timeout, 취소 신호면 닫히고 cancelled
//   · 다른 창·진행 창이 떠 있거나 에이전트 확인이 대기 중이면 묻지 않고 busy
//   · 사람이 그 위에 다른 창을 연 경우: 에이전트 창이 닫혀도 사람의 창은 그대로
//   · 깜박임: 띄울 때 켜고 답이 나면 끈다
//   · 기존 confirmAsync(닫기 신호 없음)의 창 모양 불변
// 무거운 index.ts 는 mock — AppState 클래스와 확인 창은 실제 것.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { configure } from 'mobx';

configure({ enforceActions: 'never' });

const mockBackend: any = { agentRequestAttention: jest.fn(async () => {}) };
jest.mock('..', () => ({
  get backend() {
    return mockBackend;
  },
  isMobile: false,
}));
jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../../componenets/UtilComponents', () => ({ DropdownSelect: () => null }));

import { appState } from '../AppService';
import ConfirmWindow from '../../componenets/ConfirmWindow';
import { backStackService } from '../BackStackService';
import { createAgentConfirmRunner, requestAgentConfirm } from '../agentConfirmApp';
import { AGENT_CONFIRM_TIMEOUT_MS } from '../../../shared/agentPreview';
import type { AgentConfirmRequest } from '../agent/agentActions';

let root: Root;
let container: HTMLDivElement;

const req = (text = '연결된 도구(에이전트)가 다음을 하려고 합니다.', signal?: AbortSignal): AgentConfirmRequest => ({
  tool: 'scene_prompt_edit',
  title: '씬 프롬프트 편집',
  summary: '씬 1개의 프롬프트 1곳 편집',
  text,
  ...(signal ? { signal } : {}),
});
const buttons = () => Array.from(document.querySelectorAll('.confirm-window button')) as HTMLButtonElement[];
const btn = (label: string) => buttons().find((b) => b.textContent === label)!;
const flush = () => act(async () => {});
const pressEnter = () =>
  act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });

beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  appState.dialogs.splice(0);
  appState.progressDialog = undefined;
  mockBackend.agentRequestAttention.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root.render(<ConfirmWindow />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  jest.useRealTimers();
  appState.dialogs.splice(0);
  expect(backStackService.size).toBe(0);
});

describe('에이전트 확인 창(실제 앱 실행기)', () => {
  test('창이 뜨고 단추는 「허용」/「거부」(색은 중립 — 위험 표시 없음), Enter로 눌리지 않음, 「허용」 = allow, 깜박임 켜고 끔', async () => {
    let p!: Promise<string>;
    await act(async () => {
      p = requestAgentConfirm(req('머리\n\n· 「A」 씬 네거티브 — 「blurry」 → 「x」'));
    });
    expect(appState.dialogs).toHaveLength(1);
    expect(mockBackend.agentRequestAttention).toHaveBeenCalledWith(true);
    expect(buttons().map((b) => b.textContent)).toEqual(['허용', '거부']);
    expect(btn('허용').getAttribute('data-danger')).toBeNull();
    expect(btn('허용').className).not.toContain('btn-solid-red');
    expect(document.querySelector('.confirm-window')!.textContent).toContain('· 「A」 씬 네거티브 — 「blurry」 → 「x」');
    await pressEnter();
    expect(appState.dialogs).toHaveLength(1);
    await act(async () => btn('허용').click());
    await expect(p).resolves.toBe('allow');
    expect(appState.dialogs).toHaveLength(0);
    expect(mockBackend.agentRequestAttention).toHaveBeenLastCalledWith(false);
  });

  test('「거부」·Esc = deny', async () => {
    let p!: Promise<string>;
    await act(async () => {
      p = requestAgentConfirm(req());
    });
    await act(async () => btn('거부').click());
    await expect(p).resolves.toBe('deny');
    await act(async () => {
      p = requestAgentConfirm(req());
    });
    await act(async () => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    await expect(p).resolves.toBe('deny');
    expect(appState.dialogs).toHaveLength(0);
  });

  test('프롬프트 안의 꺾쇠·따옴표는 글자 그대로(HTML 해석 없음)', async () => {
    let p!: Promise<string>;
    await act(async () => {
      p = requestAgentConfirm(req('· 「A」 — 「<b>"bad"</b> & <img src=x>」'));
    });
    const box = document.querySelector('.confirm-window')!;
    expect(box.querySelector('b')).toBeNull();
    expect(box.querySelector('img')).toBeNull();
    expect(box.textContent).toContain('「<b>"bad"</b> & <img src=x>」');
    await act(async () => btn('거부').click());
    await p;
  });

  test('45초가 지나면 창을 닫고 timeout(그 뒤 늦은 클릭은 없음)', async () => {
    jest.useFakeTimers();
    let p!: Promise<string>;
    await act(async () => {
      p = requestAgentConfirm(req());
    });
    await act(async () => {
      jest.advanceTimersByTime(AGENT_CONFIRM_TIMEOUT_MS - 1);
    });
    expect(appState.dialogs).toHaveLength(1);
    await act(async () => {
      jest.advanceTimersByTime(1);
    });
    await expect(p).resolves.toBe('timeout');
    expect(appState.dialogs).toHaveLength(0);
    expect(document.querySelector('.confirm-window')).toBeNull();
    expect(mockBackend.agentRequestAttention).toHaveBeenLastCalledWith(false);
  });

  test('취소 신호(main의 취소)면 창을 닫고 cancelled / 이미 취소된 요청은 창을 띄우지 않음', async () => {
    const c = new AbortController();
    let p!: Promise<string>;
    await act(async () => {
      p = requestAgentConfirm(req('t', c.signal));
    });
    expect(appState.dialogs).toHaveLength(1);
    await act(async () => c.abort());
    await expect(p).resolves.toBe('cancelled');
    expect(appState.dialogs).toHaveLength(0);
    await expect(requestAgentConfirm(req('t', c.signal))).resolves.toBe('cancelled');
    expect(appState.dialogs).toHaveLength(0);
  });

  test('다른 확인 창·진행 창이 떠 있으면 올리지 않고 busy', async () => {
    let human!: Promise<boolean>;
    await act(async () => {
      human = appState.confirmAsync({ text: '사용자가 보던 창' });
    });
    await expect(requestAgentConfirm(req())).resolves.toBe('busy');
    expect(appState.dialogs).toHaveLength(1);
    expect(appState.dialogs[0].text).toBe('사용자가 보던 창');
    await act(async () => btn('취소').click());
    await expect(human).resolves.toBe(false);
    appState.progressDialog = { text: '진행 중' } as any;
    await expect(requestAgentConfirm(req())).resolves.toBe('busy');
    expect(appState.dialogs).toHaveLength(0);
    expect(mockBackend.agentRequestAttention).not.toHaveBeenCalled();
  });

  test('에이전트 확인이 하나 대기 중이면 새 요청은 바로 busy(줄 세우지 않음)', async () => {
    let first!: Promise<string>;
    await act(async () => {
      first = requestAgentConfirm(req('첫째'));
    });
    await expect(requestAgentConfirm(req('둘째'))).resolves.toBe('busy');
    expect(appState.dialogs).toHaveLength(1);
    await act(async () => btn('거부').click());
    await expect(first).resolves.toBe('deny');
  });

  test('에이전트 창 위에 사람이 다른 창을 열면: 그 창이 맨 위(사람의 클릭·Enter는 그 창으로), 에이전트 창이 시간 초과로 닫혀도 사람의 창은 그대로', async () => {
    jest.useFakeTimers();
    let agent!: Promise<string>;
    await act(async () => {
      agent = requestAgentConfirm(req('에이전트'));
    });
    let human!: Promise<boolean>;
    await act(async () => {
      human = appState.confirmAsync({ text: '사용자가 연 창' });
    });
    expect(document.querySelector('.confirm-window')!.textContent).toContain('사용자가 연 창');
    await act(async () => {
      jest.advanceTimersByTime(AGENT_CONFIRM_TIMEOUT_MS);
    });
    await expect(agent).resolves.toBe('timeout');
    expect(appState.dialogs.map((d) => d.text)).toEqual(['사용자가 연 창']);
    expect(document.querySelector('.confirm-window')!.textContent).toContain('사용자가 연 창');
    await pressEnter();
    await expect(human).resolves.toBe(true);
    expect(appState.dialogs).toHaveLength(0);
  });

  test('사람이 위의 창을 먼저 닫으면 에이전트 창이 다시 보이고, 그때도 Enter로는 허용되지 않는다', async () => {
    let agent!: Promise<string>;
    await act(async () => {
      agent = requestAgentConfirm(req('에이전트'));
    });
    let human!: Promise<boolean>;
    await act(async () => {
      human = appState.confirmAsync({ text: '사용자가 연 창' });
    });
    await pressEnter();
    await expect(human).resolves.toBe(true);
    expect(document.querySelector('.confirm-window')!.textContent).toContain('에이전트');
    await pressEnter();
    expect(appState.dialogs).toHaveLength(1);
    await act(async () => btn('허용').click());
    await expect(agent).resolves.toBe('allow');
  });
});

describe('확인 실행기(주입) · confirmAsync 닫기 신호', () => {
  test('깜박임이 던지거나 거부돼도 확인은 그대로', async () => {
    const run = createAgentConfirmRunner({
      dialogCount: () => appState.dialogs.length,
      progressOpen: () => false,
      confirm: (o) => appState.confirmAsync(o),
      attention: () => {
        throw new Error('x');
      },
    });
    let p!: Promise<string>;
    await act(async () => {
      p = run(req());
    });
    await act(async () => btn('허용').click());
    await expect(p).resolves.toBe('allow');
  });

  test('closeSignal 없이 부르면 쌓이는 창에 그 키가 없다(기존 창 모양 불변), 있으면 abort로 그 창만 빠진다', async () => {
    let a!: Promise<boolean>;
    await act(async () => {
      a = appState.confirmAsync({ text: 'A', confirmText: '삭제', danger: true });
    });
    expect(Object.keys(appState.dialogs[0]).sort()).toEqual(['callback', 'confirmText', 'danger', 'onCancel', 'text', 'type']);
    const c = new AbortController();
    let b!: Promise<boolean>;
    await act(async () => {
      b = appState.confirmAsync({ text: 'B', closeSignal: c.signal });
    });
    expect('closeSignal' in appState.dialogs[1]).toBe(false);
    await act(async () => c.abort());
    await expect(b).resolves.toBe(false);
    expect(appState.dialogs.map((d) => d.text)).toEqual(['A']);
    await act(async () => btn('삭제').click());
    await expect(a).resolves.toBe(true);
    // 이미 답이 난 뒤의 abort 는 아무 일도 하지 않는다
    const late = new AbortController();
    let d!: Promise<boolean>;
    await act(async () => {
      d = appState.confirmAsync({ text: 'D', closeSignal: late.signal });
    });
    await act(async () => btn('확인').click());
    await expect(d).resolves.toBe(true);
    let e!: Promise<boolean>;
    await act(async () => {
      e = appState.confirmAsync({ text: 'E' });
    });
    await act(async () => late.abort());
    expect(appState.dialogs.map((x) => x.text)).toEqual(['E']);
    await act(async () => btn('취소').click());
    await expect(e).resolves.toBe(false);
    await flush();
  });
});
