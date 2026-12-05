// AI 에이전트 빈 곳 메우기 1차 — preset_detail 의 기본 캐릭터 order(화면 순서)·preset_edit 의 character_order(기본 캐릭터 순서 바꾸기)를
// 실제 객체(Session·워크플로 프리셋)·실제 되돌리기 서비스·실제 실행기 배선(agentWriteRuntime)으로 확인한다(agentWriteTools.test.ts 와 같은 방식).
//   · 읽기의 order 가 화면 순서(getOrderedBaseCharacterPrompts — 그림체 → 공용, order 우선)와 같음
//   · 순서 바꾸기 = 화면의 reorderBaseCharacterPrompts 와 같은 값(항목마다 {...item, order} 새 객체), 한 호출 = 1항목, 되돌리기
//   · 글 칸 편집과 함께 1항목 / 같은 순서 = 바뀐 것 없음 / 순열 아님·목록 없음 거부 / 계획 모드 불변 / 옛 모양(edits 만) 그대로

const mockDict: Record<string, any> = {};
jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async (w: string) => mockDict[w],
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
  },
  gameService: { getOutputs: () => [] },
  imageService: {},
  taskQueueService: {},
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { getOrderedBaseCharacterPrompts, reorderBaseCharacterPrompts } from '../sceneCharacterPrompts';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { NEED_EDITS_OR_ORDER } from '../agent/agentPresetEdit';
import { ALL_OR_NOTHING_HEAD } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';

const index = jest.requireMock('..');
const appStateMock = jest.requireMock('../AppService').appState;

const svc = new WorkFlowService();
svc.addWorkFlow(WFF.General, SDImageGenEasyDef);
svc.addWorkFlow(WFF.General, SDImageGenDef);
svc.addWorkFlow(WFF.I2I, SDInpaintDef);
svc.addWorkFlow(WFF.I2I, SDI2IDef);
svc.addWorkFlow(WFF.I2I, SDMirrorDef);
index.workFlowService = svc;
index.promptService = new PromptService();

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

function makeService() {
  return new UndoService({ curSession: () => appStateMock.curSession, isMirror: () => false, toast: jest.fn(), now: () => 1000, confirm: async () => true });
}

const ch = (id: string, prompt: string, order?: number) => ({
  id,
  prompt,
  uc: '',
  position: { x: 0.5, y: 0.5 },
  enabled: true,
  ...(order !== undefined ? { order } : {}),
});

/** 그림체 캐릭터 p1·p2, 공용 캐릭터 s1 — orders 를 주면 그 화면 순서 */
function makeSession(orders?: { p1: number; p2: number; s1: number }) {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-char-order';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = '1girl';
  preset.characterPrompts = [ch('p1', 'girl a', orders?.p1), ch('p2', 'girl b', orders?.p2)];
  const shared = svc.buildShared('SDImageGen');
  shared.characterPrompts = [ch('s1', 'boy', orders?.s1)];
  const easy = svc.buildPreset('SDImageGenEasy');
  easy.name = '이지';
  s.presets = new Map<string, any[]>([
    ['SDImageGen', [preset]],
    ['SDImageGenEasy', [easy]],
  ]);
  s.presetShareds = new Map<string, any>([
    ['SDImageGen', shared],
    ['SDImageGenEasy', svc.buildShared('SDImageGenEasy')],
  ]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  appStateMock.curSession = s;
  return { s, preset, shared };
}

function depsWith(service: UndoService): AgentReadDeps {
  return { ...agentRuntimeDeps(), writer: agentWriteOps({ service }) };
}

function call(deps: AgentReadDeps, args: unknown, opts: { mode?: AgentPermissionMode } = {}) {
  return callEndpointAction(AGENT_ACTIONS, 'preset_edit', args, { platform: 'desktop', deps, write: okWrite }, opts.mode ?? 'edit-auto', KINDS);
}

async function detail(deps: AgentReadDeps, args: Record<string, unknown> = {}) {
  return data(await runAgentTool('preset_detail', args, deps));
}

/** 읽기의 characters 를 order 순으로 [source, index, prompt] */
async function screenOrder(deps: AgentReadDeps): Promise<[string, number, string][]> {
  const d = await detail(deps);
  const rows: [number, string, number, string][] = d.prompts
    .filter((p: any) => p.field === 'characterPrompts')
    .flatMap((p: any) => p.characters.map((c: any) => [c.order, p.source, c.index, c.prompt]));
  return rows.sort((a, b) => a[0] - b[0]).map(([, src, i, prompt]) => [src, i, prompt]);
}

const plain = (x: unknown) => JSON.parse(JSON.stringify(x));

beforeEach(() => {
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
});

describe('preset_detail — 기본 캐릭터 order', () => {
  test('order 가 없는 옛 프로젝트 = 그림체 → 공용 순서, order 가 있으면 그 순서(화면의 getOrderedBaseCharacterPrompts 와 같음)', async () => {
    const deps = depsWith(makeService());
    const { preset, shared } = makeSession();
    expect(await screenOrder(deps)).toEqual([
      ['preset', 0, 'girl a'],
      ['preset', 1, 'girl b'],
      ['shared', 0, 'boy'],
    ]);
    expect((await screenOrder(deps)).map((x) => x[2])).toEqual(getOrderedBaseCharacterPrompts(preset, shared).map((c) => c.prompt));
    const two = makeSession({ p1: 2, p2: 0, s1: 1 });
    expect((await screenOrder(deps)).map((x) => x[2])).toEqual(['girl b', 'boy', 'girl a']);
    expect((await screenOrder(deps)).map((x) => x[2])).toEqual(getOrderedBaseCharacterPrompts(two.preset, two.shared).map((c) => c.prompt));
  });
});

describe('preset_edit — character_order', () => {
  test('입력: edits 와 character_order 중 하나는 필요, source 는 preset·shared, index 는 정수', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const rev = (await detail(deps)).revision;
    const none = await call(deps, { revision: rev });
    expect(none.isError).toBe(true);
    expect(text(none)).toContain(NEED_EDITS_OR_ORDER);
    const badSrc = await call(deps, { revision: rev, character_order: [{ source: 'session', index: 0 }] });
    expect(text(badSrc)).toContain("character_order[0]: source 는 'preset' 또는 'shared'");
    const badIdx = await call(deps, { revision: rev, character_order: [{ source: 'preset' }] });
    expect(badIdx.isError).toBe(true);
    expect(text(badIdx)).toContain('character_order[0]');
  });

  test('바꾸기: 화면의 reorderBaseCharacterPrompts 와 같은 값, 한 호출 = 1항목, 되돌리기 한 번에 처음과 같음, 읽기의 order 도 새 순서', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset, shared } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const oldP1 = preset.characterPrompts[0];
    const r = await call(deps, {
      revision: (await detail(deps)).revision,
      character_order: [
        { source: 'shared', index: 0 },
        { source: 'preset', index: 0 },
        { source: 'preset', index: 1 },
      ],
    });
    expect(r.isError).toBeFalsy();
    // 화면 경로: 공용 boy(자리 2)를 맨 앞으로
    const ref = makeSession();
    expect(reorderBaseCharacterPrompts(ref.preset, ref.shared, 2, 0)).toBe(true);
    expect(plain(preset.characterPrompts)).toEqual(plain(ref.preset.characterPrompts));
    expect(plain(shared.characterPrompts)).toEqual(plain(ref.shared.characterPrompts));
    appStateMock.curSession = s;
    // 새 객체(제자리 고침 아님)
    expect(preset.characterPrompts[0]).not.toBe(oldP1);
    expect(preset.characterPrompts.map((c: any) => c.order)).toEqual([1, 2]);
    expect(shared.characterPrompts[0].order).toBe(0);
    expect((await screenOrder(deps)).map((x) => x[2])).toEqual(['boy', 'girl a', 'girl b']);
    const d = data(r);
    expect(d.changedCount).toBe(1);
    expect(d.characterOrder).toMatchObject({ changed: true, after: [{ source: 'shared', index: 0 }, { source: 'preset', index: 0 }, { source: 'preset', index: 1 }] });
    expect(d.preset.revision).toBe((await detail(deps)).revision);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    await service.redo(s);
    expect((await screenOrder(deps)).map((x) => x[2])).toEqual(['boy', 'girl a', 'girl b']);
  });

  test('글 칸 편집과 함께 = 1항목(편집 뒤 순서), 같은 순서 = 바뀐 것 없음(기록 없음)', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset } = makeSession();
    const r = await call(deps, {
      revision: (await detail(deps)).revision,
      edits: [{ source: 'preset', field: 'characterPrompts', index: 1, text: 'girl b2' }],
      character_order: [
        { source: 'preset', index: 1 },
        { source: 'preset', index: 0 },
        { source: 'shared', index: 0 },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(preset.characterPrompts[1]).toMatchObject({ prompt: 'girl b2', order: 0 });
    expect((await screenOrder(deps)).map((x) => x[2])).toEqual(['girl b2', 'girl a', 'boy']);
    expect(data(r).changedCount).toBe(2);
    expect(service.entries(s).past).toHaveLength(1);
    const same = await call(deps, {
      revision: (await detail(deps)).revision,
      character_order: [
        { source: 'preset', index: 1 },
        { source: 'preset', index: 0 },
        { source: 'shared', index: 0 },
      ],
    });
    expect(same.isError).toBeFalsy();
    expect(data(same).changedCount).toBe(0);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('거부: 빠진·없는·두 번 넣은 자리, 캐릭터가 없는 사전 세팅 — 아무것도 바꾸지 않음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, {
      revision: (await detail(deps)).revision,
      character_order: [
        { source: 'preset', index: 0 },
        { source: 'preset', index: 0 },
        { source: 'shared', index: 3 },
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(ALL_OR_NOTHING_HEAD);
    expect(text(r)).toContain('기본 캐릭터 전부를 {source, index} 로 한 번씩');
    expect(text(r)).toContain('두 번 넣은 것: 「preset:0」');
    expect(text(r)).toContain('없는 것: 「shared:3」');
    expect(text(r)).toContain('빠진 것: 「preset:1」, 「shared:0」');
    const easyRev = (await detail(deps, { workflow: 'SDImageGenEasy' })).revision;
    const easy = await call(deps, { workflow: 'SDImageGenEasy', revision: easyRev, character_order: [{ source: 'preset', index: 0 }] });
    expect(easy.isError).toBe(true);
    // 캐릭터가 하나도 없는 목록이면 그 자리는 「없는 것」
    expect(text(easy)).toContain('없는 것: 「preset:0」');
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('계획 모드는 불변·바뀔 순서만, 확인 창 글, 옛 모양(edits 만)은 그대로, 설명', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const order = [
      { source: 'preset', index: 1 },
      { source: 'shared', index: 0 },
      { source: 'preset', index: 0 },
    ];
    const plan = await call(deps, { revision: (await detail(deps)).revision, character_order: order }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    expect(data(plan).characterOrder).toMatchObject({ changed: true, after: order });
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const t = buildAgentConfirmText({ tool: 'preset_edit', summary: '사전 세팅 프롬프트 편집', preview: data(plan), seconds: 45 });
    expect(t).toContain('· 기본 캐릭터 순서 바꾸기');
    const old = await call(deps, { revision: (await detail(deps)).revision, edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] });
    expect(old.isError).toBeFalsy();
    expect(preset.frontPrompt).toBe('2girls');
    expect(data(old)).not.toHaveProperty('characterOrder');
    expect(AGENT_ACTIONS.find('preset_edit')!.description).toContain('character_order = 기본 캐릭터 전부를 새 화면 순서로(읽기의 order).');
    const prop = (AGENT_ACTIONS.find('preset_edit')!.inputSchema as any).properties.character_order;
    expect(prop.type).toBe('array');
    expect(prop.description.length).toBeLessThanOrEqual(100);
  });
});
