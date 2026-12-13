// AI 에이전트 묶음 3 — project_open(이 창의 프로젝트 바꾸기).
//   · 앱 쪽(models/agentProjectOpenApp.ts): 서비스 모킹으로 호출 순서(잠금 조회 → 잠금 → get → 대입 → 이미지 새로 읽기)·거부마다 화면 불변·
//     선점 잠금 해제(사람이 그 사이 직접 열었으면 두기)·이미 열림·기다리는 사이의 변화(확인 창·다른 프로젝트·취소)·동시 두 번·큐는 통과·
//     사이클 거부·부르지 않는 것(evict·재스캔·소유 창 포커스)·이미지 새로 읽기 실패는 성공, 실제 배선(agentRuntimeDeps)
//   · 정의(순수 agent/agentProjectOpen.ts): 입력 검증·deps 없음·계획 모드에서도 관문 통과·annotations·거부 문구

const mockLog: string[] = [];
const mockState: any = {};

const mockSession: any = {
  list: jest.fn(() => mockState.names),
  get: jest.fn(async (name: string) => {
    mockLog.push(`get:${name}`);
    return mockState.onGet ? mockState.onGet(name) : { name };
  }),
  // 부르면 안 되는 것
  evict: jest.fn(),
  update: jest.fn(async () => {}),
  refreshList: jest.fn(),
  getList: jest.fn(async () => []),
  isMirror: jest.fn(() => false),
  entries: new Map(),
};
const mockBackend: any = {
  lookupTag: async () => undefined,
  getConfig: async () => ({}),
  searchTags: async () => [],
  queryProjectLock: jest.fn(async (name: string) => {
    mockLog.push(`query:${name}`);
    return mockState.lock ?? { locked: false, mine: false };
  }),
  acquireProjectLock: jest.fn(async (name: string) => {
    mockLog.push(`acquire:${name}`);
    if (mockState.acquireThrows) throw new Error('ipc');
    return mockState.acquire ?? true;
  }),
  releaseProjectLock: jest.fn(async (name: string) => {
    mockLog.push(`release:${name}`);
  }),
  focusProjectLockOwner: jest.fn(async () => true),
};
const mockImages: any = {
  refreshBatch: jest.fn(async (s: any) => {
    mockLog.push(`refresh:${s.name}`);
    if (mockState.refreshThrows) throw new Error('read fail');
  }),
};
const mockCycling: any = {
  get state() {
    return mockState.cycling ?? 'idle';
  },
};
const mockTemplates: any = {
  isSceneTemplate: jest.fn((n: string) => (mockState.sceneTemplates ?? []).includes(n)),
  isHiddenProject: jest.fn((n: string) => (mockState.hidden ?? []).includes(n)),
};
const mockQueue: any = {
  isRunning: jest.fn(() => true),
  isEmpty: jest.fn(() => false),
};

jest.mock('..', () => ({
  isMobile: false,
  get backend() {
    return mockBackend;
  },
  gameService: { getOutputs: () => [] },
  get taskQueueService() {
    return mockQueue;
  },
  trashService: { getDeletedScenes: () => [] },
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  get sessionService() {
    return mockSession;
  },
  get imageService() {
    return mockImages;
  },
  get cyclingSessionService() {
    return mockCycling;
  },
  get templateService() {
    return mockTemplates;
  },
  projectTemplateService: { get: () => undefined },
}));
jest.mock('../AppService', () => ({
  appState: {
    curSession: undefined,
    dialogs: [],
    progressDialog: undefined,
    exportProgress: undefined,
    pushMessage: jest.fn(),
  },
}));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));
let mockOwner: { kind: string } = { kind: 'none' };
const mockFlush = jest.fn();
jest.mock('../sceneFieldUndo', () => ({
  ...jest.requireActual('../sceneFieldUndo'),
  openSceneFieldEditOwner: () => mockOwner,
  flushSceneFieldEdit: () => mockFlush(),
}));

import { appState } from '../AppService';
import {
  agentProjectOpenedMessage,
  focusInAgentChat,
  openProjectForAgent,
  projectOpenBlocker,
  resetAgentProjectOpenForTest,
} from '../agentProjectOpenApp';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { listAgentTools, runAgentTool } from '../agent/agentReadTools';
import type { AgentProjectOpenOutcome, AgentReadDeps } from '../agent/agentReadTools';
import {
  PROJECT_OPEN_DEF,
  PROJECT_OPEN_NOTE,
  PROJECT_OPEN_SCREEN_UNCHANGED,
  PROJECT_OPEN_UNAVAILABLE,
  projectOpenRefusalText,
} from '../agent/agentProjectOpen';
import { createActionRegistry, validateActionDef } from '../agent/agentActions';
import { callEndpointAction } from '../agent/agentEndpoint';
import { judge } from '../agent/agentGate';

const RECENT_KEY = 'sdstudio-recent-projects';
const app = appState as any;
const START = { name: 'A' };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  for (const k of Object.keys(mockState)) delete mockState[k];
  Object.assign(mockState, { names: ['A', 'B', 'tpl', 'quick'], sceneTemplates: ['tpl'] });
  mockLog.length = 0;
  jest.clearAllMocks();
  mockOwner = { kind: 'none' };
  app.curSession = START;
  app.dialogs = [];
  app.progressDialog = undefined;
  app.exportProgress = undefined;
  localStorage.removeItem(RECENT_KEY);
  resetEditingScenesForTest();
  resetAgentProjectOpenForTest();
  document.body.innerHTML = '';
});

const recent = () => JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
const refusal = (o: AgentProjectOpenOutcome) => (o.ok ? 'ok' : o.refusal);

describe('앱 쪽 전환(models/agentProjectOpenApp.ts)', () => {
  test('순서 = 잠금 조회 → 잠금 → get → 대입 → 이미지 새로 읽기, 최근 목록·알림, 결과', async () => {
    app.pushMessage.mockImplementation(() => mockLog.push('toast'));
    const r = await openProjectForAgent('B');
    expect(r).toEqual({ ok: true, opened: 'B', previous: 'A', alreadyOpen: false, sceneTemplate: false });
    expect(mockLog).toEqual(['query:B', 'acquire:B', 'get:B', 'toast', 'refresh:B']);
    expect(app.curSession).toEqual({ name: 'B' });
    expect(recent()).toEqual(['B']);
    expect(app.pushMessage).toHaveBeenCalledWith(agentProjectOpenedMessage('B'));
    expect(agentProjectOpenedMessage('B')).toBe('에이전트가 프로젝트 「B」을 열었습니다');
    // 이전 프로젝트의 잠금은 이 파일이 풀지 않는다(bootstrap reaction 의 몫)
    expect(mockBackend.releaseProjectLock).not.toHaveBeenCalled();
  });

  test('씬 템플릿(숨김 포함)은 연다, 열린 프로젝트가 없어도 연다 — 숨김 이름은 최근 목록에 넣지 않는다', async () => {
    app.curSession = undefined;
    mockState.hidden = ['tpl'];
    expect(await openProjectForAgent('tpl')).toMatchObject({ ok: true, opened: 'tpl', previous: null, sceneTemplate: true });
    expect(app.curSession).toEqual({ name: 'tpl' });
    expect(recent()).toEqual([]);
    expect(await openProjectForAgent('B')).toMatchObject({ ok: true, opened: 'B', previous: 'tpl' });
    expect(recent()).toEqual(['B']);
  });

  test('숨김인데 씬 템플릿이 아닌 내부 프로젝트(퀵 생성 전용)는 거부 — 잠금·불러오기 없이 화면 그대로', async () => {
    mockState.hidden = ['quick'];
    expect(await openProjectForAgent('quick')).toEqual({ ok: false, refusal: 'internal' });
    expect(mockLog).toEqual([]);
    expect(app.curSession).toBe(START);
    // 숨김이 아니면(지정이 풀린 보통 프로젝트) 연다
    mockState.hidden = [];
    expect(await openProjectForAgent('quick')).toMatchObject({ ok: true, opened: 'quick' });
  });

  test('대상이나 이 창의 프로젝트가 바쁘면(이름 변경·이동·삭제·불러오기 중) 거부, 기다리는 사이 바빠져도 대입 직전 거부 + 잠금 해제', async () => {
    mockSession.entries.set('B', { state: 'busy' });
    expect(await openProjectForAgent('B')).toEqual({ ok: false, refusal: 'busy' });
    expect(mockLog).toEqual([]);
    mockSession.entries.set('B', { state: 'ready' });
    mockSession.entries.set('A', { state: 'busy' });
    expect(await openProjectForAgent('B')).toEqual({ ok: false, refusal: 'busy' });
    mockSession.entries.clear();
    mockState.onGet = (name: string) => {
      mockSession.entries.set('B', { state: 'busy' });
      return { name };
    };
    expect(await openProjectForAgent('B')).toEqual({ ok: false, refusal: 'busy' });
    expect(mockLog).toEqual(['query:B', 'acquire:B', 'get:B', 'release:B']);
    expect(app.curSession).toBe(START);
    mockSession.entries.clear();
  });

  test('이미 이 창의 프로젝트 = 아무 호출 없이 성공(잠금·대입·알림·최근 목록 없음)', async () => {
    const r = await openProjectForAgent('A');
    expect(r).toEqual({ ok: true, opened: 'A', previous: 'A', alreadyOpen: true, sceneTemplate: false });
    expect(mockLog).toEqual([]);
    expect(app.pushMessage).not.toHaveBeenCalled();
    expect(recent()).toEqual([]);
    expect(app.curSession).toBe(START);
  });

  test('목록에 없는 이름은 거부(재스캔하지 않음)', async () => {
    const r = await openProjectForAgent('없음');
    expect(refusal(r)).toBe('not-found');
    expect(mockLog).toEqual([]);
    expect(mockSession.update).not.toHaveBeenCalled();
    expect(mockSession.getList).not.toHaveBeenCalled();
    expect(app.curSession).toBe(START);
  });

  test.each([
    ['확인 창', () => (app.dialogs = [{ type: 'confirm' }]), 'dialog'],
    ['진행 창', () => (app.progressDialog = { text: 'x', done: 0, total: 1 }), 'progress'],
    ['내보내기 진행(끝나지 않음)', () => (app.exportProgress = { text: 'x', done: 0, total: 2 }), 'progress'],
    ['씬 편집 창', () => registerEditingScene({ type: 'scene', name: 's' }), 'scene-editor'],
    ['인페인트 편집 창', () => registerEditingScene({ type: 'inpaint', name: 'i' }), 'scene-editor'],
    [
      '「크게 편집」 창',
      () => {
        const d = document.createElement('div');
        d.className = 'prompt-full';
        document.body.appendChild(d);
      },
      'large-editor',
    ],
    [
      '글 입력 칸 초점',
      () => {
        const t = document.createElement('textarea');
        document.body.appendChild(t);
        t.focus();
      },
      'typing',
    ],
    ['열린 입력 세션', () => (mockOwner = { kind: 'workflow' }), 'typing'],
    ['사이클 실행 중', () => (mockState.cycling = 'running'), 'cycling'],
    ['사이클 일시정지', () => (mockState.cycling = 'paused'), 'cycling'],
  ])('사용자가 일하는 중이면 거부하고 화면 그대로: %s', async (_n, setUp, expected) => {
    setUp();
    expect(projectOpenBlocker()).toBe(expected);
    const r = await openProjectForAgent('B');
    expect(refusal(r)).toBe(expected);
    expect(mockLog).toEqual([]);
    expect(app.curSession).toBe(START);
    expect(app.pushMessage).not.toHaveBeenCalled();
  });

  test('끝난 내보내기 표시·큐 실행 중은 통과(큐는 「일하는 중」이 아님)', async () => {
    app.exportProgress = { text: 'x', done: 1, total: 1, completed: true };
    expect(projectOpenBlocker()).toBeNull();
    const r = await openProjectForAgent('B');
    expect(r.ok).toBe(true);
    expect(mockQueue.isRunning).not.toHaveBeenCalled();
  });

  test('다른 창에 열려 있으면 거부(잠금 선점 없음)·소유 창 포커스 없음', async () => {
    mockState.lock = { locked: true, mine: false };
    const r = await openProjectForAgent('B');
    expect(refusal(r)).toBe('other-window');
    expect(mockLog).toEqual(['query:B']);
    expect(mockBackend.focusProjectLockOwner).not.toHaveBeenCalled();
    expect(app.curSession).toBe(START);
  });

  test('잠금 선점 실패(다른 창이 막 잡음)·선점이 던짐 — 화면 그대로, 던진 경우만 해제 시도', async () => {
    mockState.acquire = false;
    expect(refusal(await openProjectForAgent('B'))).toBe('other-window');
    expect(mockLog).toEqual(['query:B', 'acquire:B']);
    mockLog.length = 0;
    mockState.acquire = undefined;
    mockState.acquireThrows = true;
    const r = await openProjectForAgent('B');
    expect(r).toEqual({ ok: false, refusal: 'lock-failed', detail: 'ipc' });
    expect(mockLog).toEqual(['query:B', 'acquire:B', 'release:B']);
    expect(app.curSession).toBe(START);
  });

  test('잠금 조회가 던지면 선점으로 가린다', async () => {
    mockBackend.queryProjectLock.mockRejectedValueOnce(new Error('ipc'));
    expect((await openProjectForAgent('B')).ok).toBe(true);
  });

  test('get이 없는 값·던짐 = 거부 + 선점한 잠금 해제', async () => {
    mockState.onGet = () => undefined;
    expect(refusal(await openProjectForAgent('B'))).toBe('load-failed');
    expect(mockLog).toEqual(['query:B', 'acquire:B', 'get:B', 'release:B']);
    mockLog.length = 0;
    mockState.onGet = () => {
      throw new Error('broken');
    };
    expect(await openProjectForAgent('B')).toEqual({ ok: false, refusal: 'load-failed', detail: 'broken' });
    expect(mockLog).toEqual(['query:B', 'acquire:B', 'get:B', 'release:B']);
    expect(app.curSession).toBe(START);
    expect(app.pushMessage).not.toHaveBeenCalled();
  });

  test('기다리는 사이 확인 창이 뜨면 대입 직전에 거부 + 잠금 해제', async () => {
    mockState.onGet = (name: string) => {
      app.dialogs = [{ type: 'confirm' }];
      return { name };
    };
    const r = await openProjectForAgent('B');
    expect(refusal(r)).toBe('dialog');
    expect(mockLog).toEqual(['query:B', 'acquire:B', 'get:B', 'release:B']);
    expect(app.curSession).toBe(START);
    expect(recent()).toEqual([]);
  });

  test('기다리는 사이 사람이 다른 프로젝트로 바꾸면 포기 + 해제, 사람이 바로 그 프로젝트를 열었으면 잠금을 두고 포기', async () => {
    const other = { name: 'C' };
    mockState.onGet = (name: string) => {
      app.curSession = other;
      return { name };
    };
    expect(refusal(await openProjectForAgent('B'))).toBe('switched');
    expect(mockLog).toContain('release:B');
    expect(app.curSession).toBe(other);
    mockLog.length = 0;
    app.curSession = START;
    const humanB = { name: 'B' };
    mockState.onGet = (name: string) => {
      app.curSession = humanB;
      return { name };
    };
    expect(refusal(await openProjectForAgent('B'))).toBe('switched');
    expect(mockLog).not.toContain('release:B');
    expect(app.curSession).toBe(humanB);
    expect(app.pushMessage).not.toHaveBeenCalled();
  });

  test('취소 신호 — 시작 전이면 아무것도 안 함, 기다리는 사이면 대입하지 않고 해제', async () => {
    const c1 = new AbortController();
    c1.abort();
    expect(refusal(await openProjectForAgent('B', c1.signal))).toBe('cancelled');
    expect(mockLog).toEqual([]);
    const c2 = new AbortController();
    mockState.onGet = (name: string) => {
      c2.abort();
      return { name };
    };
    expect(refusal(await openProjectForAgent('B', c2.signal))).toBe('cancelled');
    expect(mockLog).toEqual(['query:B', 'acquire:B', 'get:B', 'release:B']);
    expect(app.curSession).toBe(START);
  });

  test('동시에 두 번 — 두 번째는 거부, 첫 번째가 끝나면 다시 받는다', async () => {
    const gate = deferred<any>();
    mockState.onGet = () => gate.promise;
    const first = openProjectForAgent('B');
    await Promise.resolve();
    expect(await openProjectForAgent('tpl')).toEqual({ ok: false, refusal: 'in-progress' });
    gate.resolve({ name: 'B' });
    expect((await first).ok).toBe(true);
    mockState.onGet = undefined;
    expect((await openProjectForAgent('tpl')).ok).toBe(true);
  });

  test('evict·재스캔·소유 창 포커스를 부르지 않는다', async () => {
    await openProjectForAgent('B');
    mockState.lock = { locked: true, mine: false };
    await openProjectForAgent('tpl');
    expect(mockSession.evict).not.toHaveBeenCalled();
    expect(mockSession.update).not.toHaveBeenCalled();
    expect(mockSession.refreshList).not.toHaveBeenCalled();
    expect(mockSession.getList).not.toHaveBeenCalled();
    expect(mockBackend.focusProjectLockOwner).not.toHaveBeenCalled();
  });

  test('이미지 새로 읽기가 던져도 전환은 성공(사유를 결과에)', async () => {
    mockState.refreshThrows = true;
    const r = await openProjectForAgent('B');
    expect(r).toEqual({ ok: true, opened: 'B', previous: 'A', alreadyOpen: false, sceneTemplate: false, refreshError: 'read fail' });
    expect(app.curSession).toEqual({ name: 'B' });
  });

  test('실제 배선(agentRuntimeDeps) — openProject에 이 함수, 도구까지 이어진다', async () => {
    const deps = agentRuntimeDeps();
    expect(deps.openProject).toBe(openProjectForAgent);
    const r = await runAgentTool('project_open' as any, { name: 'B' }, deps);
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toMatchObject({ opened: 'B', previous: 'A', alreadyOpen: false, sceneTemplate: false });
    expect(app.curSession).toEqual({ name: 'B' });
  });
});

// ── 정의(순수) ──

function depsWith(openProject?: AgentReadDeps['openProject']): AgentReadDeps {
  return { getSession: () => undefined, ...(openProject ? { openProject } : {}) } as unknown as AgentReadDeps;
}

describe('project_open — 정의와 관문', () => {
  test('read·workspace·확인 없음·none-needed·readOnlyHint만 끔 — 등록 검사 통과, 모든 권한 모드에서 관문 허용(쓰기 재료 없이)', () => {
    expect({
      kind: PROJECT_OPEN_DEF.kind,
      scope: PROJECT_OPEN_DEF.scope,
      humanConfirm: PROJECT_OPEN_DEF.humanConfirm,
      recovery: PROJECT_OPEN_DEF.recovery,
      annotations: PROJECT_OPEN_DEF.annotations,
    }).toEqual({ kind: 'read', scope: 'workspace', humanConfirm: false, recovery: 'none-needed', annotations: { readOnlyHint: false } });
    expect(() => validateActionDef(PROJECT_OPEN_DEF as any)).not.toThrow();
    const input = PROJECT_OPEN_DEF.parse({ name: 'B' });
    for (const mode of ['plan', 'edit-auto', 'auto'] as const) {
      expect(judge(PROJECT_OPEN_DEF as any, input, { platform: 'desktop', deps: {} }, mode)).toEqual({ verdict: 'allow' });
    }
  });

  test('접속점 목록에 있음, annotations = read의 값에 readOnlyHint false', () => {
    const tools = listAgentTools().tools;
    const t = tools.find((x) => x.name === 'project_open')!;
    expect(t.annotations).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: '프로젝트 열기' });
    expect(JSON.stringify(t.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
  });

  test('계획 모드에서도 실행된다(미리보기가 아님)', async () => {
    const open = jest.fn(async (name: string) => ({ ok: true as const, opened: name, previous: 'A', alreadyOpen: false }));
    const reg = createActionRegistry([PROJECT_OPEN_DEF as any]);
    const r = await callEndpointAction(reg, 'project_open', { name: 'B' }, { platform: 'desktop', deps: depsWith(open) }, 'plan');
    expect(r.isError).toBeFalsy();
    expect(open).toHaveBeenCalledWith('B', undefined);
  });

  test('입력 검증 — 이름 없음·빈 이름·형식·너무 긺·모르는 칸', async () => {
    const open = jest.fn();
    for (const args of [{}, { name: '' }, { name: 3 }, { name: 'x'.repeat(301) }, { name: 'B', folder: '' }]) {
      const r = await runAgentTool('project_open' as any, args, depsWith(open));
      expect({ args, isError: r.isError }).toEqual({ args, isError: true });
    }
    expect(open).not.toHaveBeenCalled();
  });

  test('deps 없음 = 실행하지 않음(화면 그대로)', async () => {
    const r = await runAgentTool('project_open' as any, { name: 'B' }, depsWith());
    expect(r).toEqual({ content: [{ type: 'text', text: PROJECT_OPEN_UNAVAILABLE }], isError: true });
    expect(PROJECT_OPEN_UNAVAILABLE).toContain(PROJECT_OPEN_SCREEN_UNCHANGED);
  });

  test('성공 결과 — opened·previous·alreadyOpen·sceneTemplate·note(이전 revision·되돌리기·project_overview), 이미지 읽기 실패는 note에', async () => {
    const r = await runAgentTool(
      'project_open' as any,
      { name: 'B' },
      depsWith(async () => ({ ok: true, opened: 'B', previous: 'A', alreadyOpen: false, sceneTemplate: true, refreshError: 'x' })),
    );
    const d = r.structuredContent as any;
    expect(Object.keys(d)).toEqual(['opened', 'previous', 'alreadyOpen', 'sceneTemplate', 'note']);
    expect(d).toMatchObject({ opened: 'B', previous: 'A', alreadyOpen: false, sceneTemplate: true });
    expect(d.note).toContain(PROJECT_OPEN_NOTE);
    for (const phrase of ['다른 도구들은 모두 이 프로젝트', 'revision', '되돌리기는 그 프로젝트를 다시 연 뒤에만', 'project_overview', '이미지 목록을 새로 읽지 못했습니다(x)']) {
      expect(d.note).toContain(phrase);
    }
    const already = await runAgentTool(
      'project_open' as any,
      { name: 'A' },
      depsWith(async () => ({ ok: true, opened: 'A', previous: 'A', alreadyOpen: true })),
    );
    expect((already.structuredContent as any).alreadyOpen).toBe(true);
    expect('sceneTemplate' in (already.structuredContent as any)).toBe(false);
  });

  test('거부 문구는 사유마다 다르고 모두 「화면은 그대로」, 실행기가 던져도 거부로', async () => {
    const reasons = [
      'in-progress',
      'not-found',
      'dialog',
      'progress',
      'scene-editor',
      'large-editor',
      'typing',
      'cycling',
      'other-window',
      'lock-failed',
      'load-failed',
      'switched',
      'cancelled',
    ] as const;
    const texts = new Set<string>();
    for (const refusal of reasons) {
      const r = await runAgentTool('project_open' as any, { name: 'B' }, depsWith(async () => ({ ok: false, refusal })));
      expect(r.isError).toBe(true);
      const text = r.content[0].text!;
      expect(text).toBe(projectOpenRefusalText(refusal, 'B'));
      expect(text).toContain(PROJECT_OPEN_SCREEN_UNCHANGED);
      texts.add(text);
    }
    expect(texts.size).toBe(reasons.length);
    expect(projectOpenRefusalText('dialog', 'B')).toContain('SDStudio에 확인 창');
    expect(projectOpenRefusalText('typing', 'B')).toContain('글 입력 칸에 커서가 있습니다 — 사용자가 입력을 마치고 다른 곳을 눌러야 합니다');
    expect(projectOpenRefusalText('not-found', 'B')).toContain('project_list로 다시 읽');
    const thrown = await runAgentTool(
      'project_open' as any,
      { name: 'B' },
      depsWith(async () => {
        throw new Error('boom');
      }),
    );
    expect(thrown.isError).toBe(true);
    expect(thrown.content[0].text).toContain('boom');
    expect(thrown.content[0].text).toContain(PROJECT_OPEN_SCREEN_UNCHANGED);
  });
});

describe('입력 중 판정의 예외(2026-12-13)', () => {
  const focusIn = (attr: string | null) => {
    const wrap = document.createElement('div');
    if (attr) wrap.setAttribute(attr, '');
    const t = document.createElement('textarea');
    wrap.appendChild(t);
    document.body.appendChild(wrap);
    t.focus();
  };

  test.each([['대화형 탭', 'data-agent-chat-tab'], ['위젯', 'data-agent-chat-window']])(
    '에이전트 대화 화면 안의 글 칸에 커서가 남아 있어도 입력 중이 아니다: %s',
    async (_n, attr) => {
      focusIn(attr);
      expect(focusInAgentChat()).toBe(true);
      expect(projectOpenBlocker()).toBeNull();
      const r = await openProjectForAgent('B');
      expect(r.ok).toBe(true);
    },
  );

  test('대화 화면 밖의 글 칸은 종전대로 입력 중이고, 대화 화면 안이어도 프롬프트 칸의 편집 세션이 열려 있으면 입력 중이다', () => {
    focusIn(null);
    expect(focusInAgentChat()).toBe(false);
    expect(projectOpenBlocker()).toBe('typing');
    document.body.innerHTML = '';
    focusIn('data-agent-chat-tab');
    mockOwner = { kind: 'scene' };
    expect(projectOpenBlocker()).toBe('typing');
  });

  test('ignoreTyping(「권한 무시」)은 입력 중 둘만 넘어가고, 넘어갈 때 열린 편집 세션을 확정한다', async () => {
    focusIn(null);
    mockOwner = { kind: 'workflow' };
    expect(projectOpenBlocker()).toBe('typing');
    expect(projectOpenBlocker({ ignoreTyping: true })).toBeNull();
    mockFlush.mockClear();
    const r = await openProjectForAgent('B', undefined, { ignoreTyping: true });
    expect(r.ok).toBe(true);
    expect(mockFlush).toHaveBeenCalledTimes(1);
    expect(app.curSession).not.toBe(START);
  });

  test.each([
    ['확인 창', () => (app.dialogs = [{ type: 'confirm' }]), 'dialog'],
    ['진행 창', () => (app.progressDialog = { text: 'x', done: 0, total: 1 }), 'progress'],
    ['씬 편집 창', () => registerEditingScene({ type: 'scene', name: 's' }), 'scene-editor'],
    [
      '「크게 편집」 창',
      () => {
        const d = document.createElement('div');
        d.className = 'prompt-full';
        document.body.appendChild(d);
      },
      'large-editor',
    ],
    ['사이클 실행 중', () => (mockState.cycling = 'running'), 'cycling'],
  ])('ignoreTyping 이어도 계속 막는다: %s', async (_n, setUp, expected) => {
    setUp();
    expect(projectOpenBlocker({ ignoreTyping: true })).toBe(expected);
    mockFlush.mockClear();
    const r = await openProjectForAgent('B', undefined, { ignoreTyping: true });
    expect(refusal(r)).toBe(expected);
    expect(mockFlush).not.toHaveBeenCalled();
    expect(app.curSession).toBe(START);
  });
});
