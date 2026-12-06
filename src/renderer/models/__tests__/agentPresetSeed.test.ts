// AI 에이전트 — preset_edit 의 seed(그 작업 종류 공용 설정의 시드 — 화면 사전 세팅 편집기 「시드」 줄과 같은 칸, 2026-12-06)를
// 실제 객체(Session·워크플로 프리셋)·실제 되돌리기 서비스·실제 실행기 배선(agentWriteRuntime)으로 확인한다(agentPresetCharacterOrder.test.ts 와 같은 방식).
//   · 정하기·비우기(null → undefined, 화면 NullIntInput 과 같음)·생략·같은 값(바뀐 것 없음), edits 와 함께 1항목, 되돌리기
//   · 화면과 같은 검사(1~MAX_NAI_SEED 정수 — 0 이하는 받지 않음), 그림체 카드 화면 작업 종류·시드 칸 없는 종류 거부
//   · preset_detail 의 values.shared.seed 로 보이고 개정 번호의 재료, 계획 모드 불변, 확인 창 글, 옛 모양 그대로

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
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { NEED_EDITS_OR_ORDER, NO_SEED_FIELD, SEED_FROZEN_KIND } from '../agent/agentPresetEdit';
import { hasSeedField } from '../agent/agentPromptTools';
import { ALL_OR_NOTHING_HEAD, REVISION_CHANGED } from '../agent/agentWriteShared';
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

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-preset-seed';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  const shared = svc.buildShared('SDImageGen');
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

beforeEach(() => {
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
});

describe('preset_edit — seed(공용 설정의 시드)', () => {
  test('정하기·같은 값·비우기(null → undefined)·이미 빈 것 비우기 — preset_detail 에 보이고, 되돌리기 한 번에 처음과 같음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, shared } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const d0 = await detail(deps);
    // 처음 값 = null(정의의 처음 값) — 읽기에 그대로 보인다
    expect(d0.values.shared.seed).toBeNull();
    let r = await call(deps, { revision: d0.revision, seed: 4294967295 });
    expect(r.isError).toBeFalsy();
    expect(shared.seed).toBe(4294967295);
    expect(data(r).seed).toEqual({ before: null, after: 4294967295, changed: true });
    expect(data(r).changedCount).toBe(1);
    expect(data(r).undo.label).toContain('공용 설정');
    const d1 = await detail(deps);
    expect(d1.values.shared.seed).toBe(4294967295);
    expect(d1.revision).not.toBe(d0.revision);
    expect(data(r).preset.revision).toBe(d1.revision);
    expect(service.entries(s).past).toHaveLength(1);
    // 같은 값 = 바뀐 것 없음(기록 없음)
    r = await call(deps, { revision: d1.revision, seed: 4294967295 });
    expect(data(r).changedCount).toBe(0);
    expect(data(r).unchangedCount).toBe(1);
    expect(service.entries(s).past).toHaveLength(1);
    // 비우기 — 화면과 같이 undefined
    r = await call(deps, { revision: d1.revision, seed: null });
    expect(data(r).seed).toEqual({ before: 4294967295, after: null, changed: true });
    expect(shared.seed).toBeUndefined();
    expect((await detail(deps)).values.shared).not.toHaveProperty('seed');
    r = await call(deps, { revision: (await detail(deps)).revision, seed: null });
    expect(data(r).changedCount).toBe(0);
    expect(service.entries(s).past).toHaveLength(2);
    await service.undo(s);
    expect(shared.seed).toBe(4294967295);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('edits 와 함께 = 1항목, 생략 = 그대로, 옛 개정 번호로 두 번째 호출은 거부(시드는 개정 번호의 재료)', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, preset, shared } = makeSession();
    shared.seed = 77;
    const rev = (await detail(deps)).revision;
    const r = await call(deps, { revision: rev, seed: 5, edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] });
    expect(r.isError).toBeFalsy();
    expect([preset.frontPrompt, shared.seed]).toEqual(['2girls', 5]);
    expect(data(r).changedCount).toBe(2);
    expect(service.entries(s).past).toHaveLength(1);
    const keep = await call(deps, { revision: (await detail(deps)).revision, edits: [{ source: 'preset', field: 'frontPrompt', text: '3girls' }] });
    expect(keep.isError).toBeFalsy();
    expect(shared.seed).toBe(5);
    expect(data(keep)).not.toHaveProperty('seed');
    const stale = await call(deps, { revision: rev, seed: 5 });
    expect(stale.isError).toBe(true);
    expect(text(stale)).toContain(REVISION_CHANGED);
    await service.undo(s);
    await service.undo(s);
    expect(shared.seed).toBe(77);
  });

  test('검사: 화면 NullIntInput 과 같이 0 이하는 거부, 위는 MAX_NAI_SEED 까지, 정수 아님 거부 — 사유에 범위와 「비우려면 null」', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const rev = (await detail(deps)).revision;
    for (const bad of [0, -1, 4294967296, 1.5, '3', false]) {
      const r = await call(deps, { revision: rev, seed: bad });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain('seed 는 1~4294967295 사이의 정수여야 합니다(비우려면 null).');
    }
    const none = await call(deps, { revision: rev });
    expect(text(none)).toContain(NEED_EDITS_OR_ORDER);
    expect(NEED_EDITS_OR_ORDER).toContain('seed');
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('그림체 카드 화면 작업 종류는 사유로 거부(다른 칸 편집은 그대로 됨), 시드 칸이 없는 종류도 사유로 거부 — 아무것도 바꾸지 않음', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const easyRev = (await detail(deps, { workflow: 'SDImageGenEasy' })).revision;
    const easy = await call(deps, { workflow: 'SDImageGenEasy', revision: easyRev, seed: 5, edits: [{ source: 'preset', field: 'frontPrompt', text: 'x' }] });
    expect(easy.isError).toBe(true);
    expect(text(easy)).toContain(ALL_OR_NOTHING_HEAD);
    expect(text(easy)).toContain(SEED_FROZEN_KIND(SDImageGenEasyDef.title));
    expect(JSON.stringify(s.toJSON())).toBe(before);
    // 시드 칸이 없는 종류(정의에서 seed 를 뺀 보기)
    const noSeed: AgentReadDeps = {
      ...deps,
      workflowDef: (t: string) => {
        const d = deps.workflowDef(t);
        return d ? { ...d, sharedVars: d.sharedVars.filter((v) => v.name !== 'seed') } : d;
      },
    };
    const rev = (await detail(noSeed)).revision;
    const r = await call(noSeed, { revision: rev, seed: 5 });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(NO_SEED_FIELD(SDImageGenDef.title));
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    // 그 작업 종류의 지금 다루는 방식(글 칸 편집)은 그대로
    const easyEdit = await call(deps, { workflow: 'SDImageGenEasy', revision: easyRev, edits: [{ source: 'preset', field: 'frontPrompt', text: 'x' }] });
    expect(easyEdit.isError).toBeFalsy();
    expect(data(easyEdit).changedCount).toBe(1);
  });

  test('계획 모드는 불변·바뀔 시드만, 확인 창 글, 시드 칸 판정(화면 시드 줄과 같음), 설명', async () => {
    const service = makeService();
    const deps = depsWith(service);
    const { s, shared } = makeSession();
    const before = JSON.stringify(s.toJSON());
    const plan = await call(deps, { revision: (await detail(deps)).revision, seed: 12 }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    expect(data(plan).seed).toEqual({ before: null, after: 12, changed: true });
    expect(shared.seed).toBeNull();
    expect(JSON.stringify(s.toJSON())).toBe(before);
    const t = buildAgentConfirmText({ tool: 'preset_edit', summary: '사전 세팅 프롬프트 편집', preview: data(plan), seconds: 45 });
    expect(t).toContain('· 공용 설정 시드 — 12');
    // 화면에 시드 줄이 있는 곳: 생성(공용)·변형 셋(사전 세팅)
    expect(hasSeedField(deps.workflowDef('SDImageGen')!, 'shared')).toBe(true);
    expect(hasSeedField(deps.workflowDef('SDImageGen')!, 'preset')).toBe(false);
    for (const wf of ['SDI2I', 'SDInpaint', 'SDMirror']) expect(hasSeedField(deps.workflowDef(wf)!, 'preset')).toBe(true);
    expect(AGENT_ACTIONS.find('preset_edit')!.description).toContain('seed: 공용 시드(null=비움).');
    expect((AGENT_ACTIONS.find('preset_edit')!.inputSchema as any).properties.seed).toEqual({ type: ['integer', 'null'] });
  });
});
