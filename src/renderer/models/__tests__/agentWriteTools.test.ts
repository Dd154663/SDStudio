// AI 에이전트 A2 파트 4 — 쓰기 도구 셋(scene_edit·preset_edit·batch_insert)을 실제 객체(Session·Scene·InpaintScene·
// PromptPiece·워크플로 프리셋)·실제 되돌리기 서비스(UndoService)·실제 묶음 편집 함수(agentWriteRuntime 의 배선 그대로)로 확인한다.
//   · 한 호출 = 되돌리기 1항목(이름표 「에이전트: …」), 되돌리기 한 번으로 전부 원래대로, 사람의 직전 편집과 합쳐지지 않음
//   · 전부 아니면 전무 / 개정 번호 대조 / 계획 모드 미리보기(MobX spy 변경 0) / 관문 / 작성 방식 / 범위 고정
//   · 쓰기 가능 판정 재료 모으기 / 창이 숨겨져 있을 때의 즉시 저장
// 무거운 index.ts 는 mock 으로 우회하고 쓰는 서비스만 실제 것을 넣는다(agentPromptTools.test.ts 와 같은 방식).

const mockDict: Record<string, any> = {};
let mockSearchRows: any[] = [];
jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async (w: string) => mockDict[w],
    getConfig: async () => ({}),
    searchTags: async () => mockSearchRows,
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

import { spy } from 'mobx';
import { InpaintScene, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService } from '../undoService';
import {
  flushSceneFieldEdit,
  openSceneFieldEditOwner,
  setSceneField,
  touchSceneFieldEdit,
  touchUndoEdit,
} from '../sceneFieldUndo';
import { setExtraPromptRecorded, setWorkflowField } from '../presetUndo';
import { touchVariantEdit } from '../variantSceneUndo';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, listAgentTools, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { handleAgentToolCall } from '../agent/agentBridge';
import {
  WRITE_REASON_BUSY,
  WRITE_REASON_LOCK,
  WRITE_REASON_LOCK_PENDING,
  WRITE_REASON_MIRROR,
  editingSceneReason,
} from '../agent/agentGate';
import { NOT_YET_CONFIRMABLE } from '../agent/agentEndpoint';
import type { AgentWriteReadiness, ActionKind } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { PromptStyleMode } from '../agent/promptStyleCheck';
import {
  EMPTY_COMBO_REASON,
  NOT_COMBO_VARIANT_REASON,
  COMBO_MIDDLE_REASON,
} from '../agent/agentSceneEdit';
import {
  ALL_OR_NOTHING_HEAD,
  HUMAN_TYPING,
  HUMAN_TYPING_PRESET,
  humanConflictReason,
  humanTypingSceneReason,
  koreanAwareLookup,
  REVISION_CHANGED,
  REVISION_OTHER_PROJECT,
  STYLE_REFUSED_HEAD,
} from '../agent/agentWriteShared';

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
const okWrite: AgentWriteReadiness = {
  projectOpen: true,
  readOnlyMirror: false,
  lockMine: true,
  resourceBusy: false,
  editingScenes: [],
};

const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

function harness() {
  const clock = { t: 1000 };
  const service = new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => clock.t,
    confirm: async () => true,
  });
  return { service, clock };
}

const piece = (prompt: string, id: string, extra: Record<string, unknown> = {}) =>
  PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id, ...extra } as any);

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-write';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = '1girl';
  preset.backPrompt = 'best quality';
  preset.uc = 'lowres';
  preset.steps = 23;
  preset.characterPrompts = [{ id: 'c1', prompt: 'girl, red hair', uc: 'bad hands', position: { x: 0.5, y: 0.5 }, enabled: true }];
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
  s.extraPrompt = 'night';
  const a = new Scene();
  a.name = 'A';
  a.resolution = 'portrait';
  a.slots = [[piece('smile', 'a1', { characterPrompts: ['waving'] }), piece('cry', 'a2')], [piece('outdoors', 'a3')]];
  a.sceneUC = 'blurry';
  a.sceneCharacterPrompts = [{ id: 'sc1', prompt: 'boy', uc: 'extra arms', position: { x: 0.3, y: 0.5 }, enabled: true }] as any;
  a.sceneSeed = 42;
  a.imageMap = ['1.png'];
  a.mains = ['1.png'];
  a.meta.set('seedGroup', 'g1');
  const b = new Scene();
  b.name = 'B';
  b.resolution = 'landscape';
  b.slots = [[piece('standing', 'b1')]];
  const empty = new Scene();
  empty.name = 'E';
  empty.slots = [[]];
  s.addScene(a);
  s.addScene(b);
  s.addScene(empty);
  const mirror = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'M',
    workflowType: 'SDMirror',
    resolution: 'portrait',
    slots: [[{ prompt: 'mid', characterPrompts: [], id: 'm1', enabled: true }]],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDMirror').toJSON(), prompt: 'mid', uc: 'bad', image: 'x.png' },
  } as any)!;
  const single = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'I',
    workflowType: 'SDI2I',
    resolution: 'portrait',
    slots: [],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDI2I').toJSON(), prompt: 'standing', uc: 'lowres', image: 'y.png' },
  } as any)!;
  s.inpaints = new Map([
    ['M', mirror],
    ['I', single],
  ]);
  appStateMock.curSession = s;
  return { s, a, b, empty, mirror, single, preset, shared };
}

function depsWith(service: UndoService): AgentReadDeps {
  return { ...agentRuntimeDeps(), writer: agentWriteOps({ service }) };
}

function call(
  deps: AgentReadDeps,
  name: string,
  args: unknown,
  opts: { mode?: AgentPermissionMode; write?: AgentWriteReadiness | null; promptStyle?: PromptStyleMode } = {},
) {
  return callEndpointAction(
    AGENT_ACTIONS,
    name,
    args,
    {
      platform: 'desktop',
      deps,
      write: opts.write === null ? undefined : opts.write ?? okWrite,
      ...(opts.promptStyle ? { promptStyle: opts.promptStyle } : {}),
    },
    opts.mode ?? 'edit-auto',
    KINDS,
  );
}

async function revOf(deps: AgentReadDeps, type: 'scene' | 'inpaint', name: string): Promise<string> {
  return data(await runAgentTool('scene_detail', { type, name }, deps)).revision;
}

async function presetRev(deps: AgentReadDeps, args: Record<string, unknown> = {}): Promise<string> {
  return data(await runAgentTool('preset_detail', args, deps)).revision;
}

/** 해상도·시드·이미지 필드·meta 등 프롬프트가 아닌 칸 */
function nonPromptFields(sc: any) {
  const j = sc.toJSON();
  return {
    resolution: j.resolution,
    resolutionWidth: j.resolutionWidth,
    resolutionHeight: j.resolutionHeight,
    sceneSeed: j.sceneSeed,
    imageMap: j.imageMap,
    mains: j.mains,
    meta: j.meta,
    name: j.name,
    ids: (j.slots ?? []).map((col: any[]) => col.map((p) => p.id)),
  };
}

beforeEach(() => {
  for (const k of Object.keys(mockDict)) delete mockDict[k];
  mockSearchRows = [];
  index.sessionService.isMirror.mockClear();
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
  index.backend.queryProjectLock.mockClear();
});

afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('scene_edit — 되돌리기 1항목', () => {
  test('여러 씬·여러 칸 = 1항목(「에이전트: …」), 되돌리기 한 번으로 전부 원래대로, 새 번호 = 읽기 도구의 번호', async () => {
    const { service } = harness();
    const { s, a, b } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'scene', 'A');
    const rb = await revOf(deps, 'scene', 'B');
    const r = await call(deps, 'scene_edit', {
      edits: [
        { name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 1, text: 'laughing' },
        { name: 'A', revision: ra, target: 'piece_enabled', column: 1, row: 0, enabled: false },
        { name: 'A', revision: ra, target: 'piece_character', column: 0, row: 0, index: 2, text: 'jumping' },
        { name: 'A', revision: ra, target: 'scene_negative', text: 'blurry, jpeg artifacts' },
        { name: 'A', revision: ra, target: 'character_negative', index: 0, text: 'extra legs' },
        { name: 'A', revision: ra, target: 'scene_character_negative', text: 'bad anatomy' },
        { name: 'B', revision: rb, target: 'piece_prompt', column: 0, row: 0, text: 'sitting' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(a.slots[0][1].prompt).toBe('laughing');
    expect(a.slots[1][0].enabled).toBe(false);
    expect(a.slots[0][0].characterPrompts).toEqual(['waving', '', 'jumping']);
    expect(a.sceneUC).toBe('blurry, jpeg artifacts');
    expect(a.sceneCharacterPrompts[0].uc).toBe('extra legs');
    expect(a.sceneCharacterPrompts[0].prompt).toBe('boy');
    expect(a.sceneCharacterUC).toBe('bad anatomy');
    expect(b.slots[0][0].prompt).toBe('sitting');
    const past = service.entries(s).past;
    expect(past).toHaveLength(1);
    expect(past[0].label).toBe('에이전트: 씬 프롬프트 편집 2개 씬');
    const d = data(r);
    expect(d.undo.label).toBe('에이전트: 씬 프롬프트 편집 2개 씬');
    expect(d.changedCount).toBe(7);
    expect(d.scenes).toEqual([
      { type: 'scene', name: 'A', revision: await revOf(deps, 'scene', 'A') },
      { type: 'scene', name: 'B', revision: await revOf(deps, 'scene', 'B') },
    ]);
    expect(d.scenes[0].revision).not.toBe(ra);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('사람의 직전 편집(1초 병합 set)과 합쳐지지 않는다 — 에이전트 1항목만 되돌아간다', async () => {
    const { service, clock } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    setSceneField(s, a, 'sceneUC', 'human', '씬 전용 네거티브 편집: A', { service });
    clock.t += 100;
    const r = await call(deps, 'scene_edit', {
      edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'agent' }],
    });
    expect(r.isError).toBeFalsy();
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['씬 전용 네거티브 편집: A', '에이전트: 씬 프롬프트 편집: A']);
    await service.undo(s);
    expect(a.sceneUC).toBe('human');
  });

  test('범위 고정: 프롬프트 글자 말고 해상도·시드·이미지 필드·meta·조각 id 는 그대로', async () => {
    const { service } = harness();
    const { a, mirror } = makeSession();
    const deps = depsWith(service);
    const before = nonPromptFields(a);
    const mBefore = { ...nonPromptFields(mirror), image: mirror.preset.image, steps: mirror.preset.steps };
    const r = await call(deps, 'scene_edit', {
      edits: [
        { name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'piece_prompt', column: 0, row: 0, text: 'grin' },
        { name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'character_prompt', index: 0, text: 'man' },
        { type: 'inpaint', name: 'M', revision: await revOf(deps, 'inpaint', 'M'), target: 'preset_field', field: 'uc', text: 'worst' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(nonPromptFields(a)).toEqual(before);
    expect({ ...nonPromptFields(mirror), image: mirror.preset.image, steps: mirror.preset.steps }).toEqual(mBefore);
  });
});

describe('scene_edit — 전부 아니면 전무·개정 번호', () => {
  test('항목 하나가 틀리면(없는 씬·범위 밖·빈 조합) 값도 기록도 그대로, 문제를 모두 답한다', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'scene', 'A');
    const r = await call(deps, 'scene_edit', {
      edits: [
        { name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'ok' },
        { name: 'A', revision: ra, target: 'piece_prompt', column: 5, row: 0, text: 'x' },
        { name: 'A', revision: ra, target: 'character_prompt', index: 3, text: 'x' },
        { name: 'E', revision: await revOf(deps, 'scene', 'E'), target: 'piece_prompt', column: 0, row: 0, text: 'x' },
        { name: '없는씬', revision: ra, target: 'scene_negative', text: 'x' },
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r).startsWith(ALL_OR_NOTHING_HEAD)).toBe(true);
    const problems = data(r).problems.map((p: any) => p.item);
    expect(problems).toEqual(
      expect.arrayContaining(['「없는씬」(생성 씬)', 'edits[1] 「A」 piece_prompt', 'edits[2] 「A」 character_prompt', 'edits[3] 「E」 piece_prompt']),
    );
    expect(data(r).problems.find((p: any) => p.item.startsWith('edits[3]')).reason).toBe(EMPTY_COMBO_REASON);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('읽은 뒤 사람이 고치면 거부, 다른 프로젝트면 거부', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    a.sceneUC = '사람이 고침';
    const r1 = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
    expect(r1.isError).toBe(true);
    expect(data(r1).problems[0].reason).toBe(REVISION_CHANGED);
    expect(a.sceneUC).toBe('사람이 고침');
    const fresh = await revOf(deps, 'scene', 'A');
    s.id = 'other-project';
    const r2 = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: fresh, target: 'scene_negative', text: 'x' }] });
    expect(data(r2).problems[0].reason).toBe(REVISION_OTHER_PROJECT);
    expect(a.sceneUC).toBe('사람이 고침');
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('입력 검증: 같은 씬 다른 revision·같은 자리 두 번·대상에 맞지 않는 칸은 입력 오류', async () => {
    const { service } = harness();
    makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    const two = await call(deps, 'scene_edit', {
      edits: [
        { name: 'A', revision: ra, target: 'scene_negative', text: 'x' },
        { name: 'A', revision: 'r1.a.b', target: 'scene_character_negative', text: 'y' },
      ],
    });
    expect(text(two)).toContain('같은 revision');
    const dup = await call(deps, 'scene_edit', {
      edits: [
        { name: 'A', revision: ra, target: 'scene_negative', text: 'x' },
        { name: 'A', revision: ra, target: 'scene_negative', text: 'y' },
      ],
    });
    expect(text(dup)).toContain('같은 자리');
    const extra = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x', column: 0 }] });
    expect(text(extra)).toContain('column 를 쓰지 않습니다');
    const many = await call(deps, 'scene_edit', {
      edits: Array.from({ length: 51 }, (_, i) => ({ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: i, text: 'x' })),
    });
    expect(text(many)).toContain('50개까지');
  });
});

describe('scene_edit — 변형 씬', () => {
  test('조합 변형(미러) 첫 조각 = preset.prompt 와 함께, 생성 씬과 섞어도 1항목', async () => {
    const { service } = harness();
    const { s, a, mirror } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, 'scene_edit', {
      edits: [
        { type: 'inpaint', name: 'M', revision: await revOf(deps, 'inpaint', 'M'), target: 'piece_prompt', column: 0, row: 0, text: 'new mid' },
        { name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'z' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(mirror.slots[0][0].prompt).toBe('new mid');
    expect(mirror.preset.prompt).toBe('new mid');
    expect(a.sceneUC).toBe('z');
    const past = service.entries(s).past;
    expect(past).toHaveLength(1);
    expect(past[0].label).toBe('에이전트: 씬 프롬프트 편집 2개 씬');
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('단일 변형(I2I)은 preset_field 로, 조각 대상·조합 변형의 preset.prompt 직접 편집·씬 네거티브는 거부', async () => {
    const { service } = harness();
    const { s, single } = makeSession();
    const deps = depsWith(service);
    const ri = await revOf(deps, 'inpaint', 'I');
    const ok = await call(deps, 'scene_edit', {
      edits: [
        { type: 'inpaint', name: 'I', revision: ri, target: 'preset_field', field: 'prompt', text: 'kneeling' },
        { type: 'inpaint', name: 'I', revision: ri, target: 'preset_field', field: 'uc', text: 'bad' },
      ],
    });
    expect(ok.isError).toBeFalsy();
    expect(single.preset.prompt).toBe('kneeling');
    expect(single.preset.uc).toBe('bad');
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 씬 프롬프트 편집: I']);
    const ri2 = await revOf(deps, 'inpaint', 'I');
    const rm = await revOf(deps, 'inpaint', 'M');
    const bad = await call(deps, 'scene_edit', {
      edits: [
        { type: 'inpaint', name: 'I', revision: ri2, target: 'piece_prompt', column: 0, row: 0, text: 'x' },
        { type: 'inpaint', name: 'I', revision: ri2, target: 'preset_field', field: 'steps', text: '1' },
        { type: 'inpaint', name: 'M', revision: rm, target: 'preset_field', field: 'prompt', text: 'x' },
        { type: 'inpaint', name: 'M', revision: rm, target: 'scene_negative', text: 'x' },
      ],
    });
    const reasons = data(bad).problems.map((p: any) => p.reason);
    expect(reasons[0]).toBe(NOT_COMBO_VARIANT_REASON);
    expect(reasons[1]).toContain('프롬프트 칸이 아닙니다');
    expect(reasons[2]).toBe(COMBO_MIDDLE_REASON);
    expect(reasons[3]).toContain('변형 씬에는 이 칸이 없습니다');
    expect(single.preset.prompt).toBe('kneeling');
    expect(service.entries(s).past).toHaveLength(1);
  });
});

describe('계획 모드 미리보기', () => {
  test('scene_edit·preset_edit·batch_insert 가 전/후를 답하고 값·되돌리기 기록은 그대로(MobX spy 변경 0)', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    const rp = await presetRev(deps);
    const before = JSON.stringify(s.toJSON());
    const changes: string[] = [];
    const dispose = spy((ev: any) => {
      if (['update', 'add', 'delete', 'splice'].includes(ev.type)) changes.push(`${ev.type}:${ev.name}`);
    });
    let r1: any;
    let r2: any;
    let r3: any;
    try {
      r1 = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'grin' }] }, { mode: 'plan' });
      r2 = await call(deps, 'preset_edit', { revision: rp, edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] }, { mode: 'plan' });
      r3 = await call(deps, 'batch_insert', { scenes: [{ name: 'A', revision: ra }], text: 'night' }, { mode: 'plan' });
    } finally {
      dispose();
    }
    expect(changes).toEqual([]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(data(r1).preview).toBe(true);
    expect(data(r1).changes[0]).toMatchObject({ before: 'smile', after: 'grin', changed: true });
    expect(data(r2).changes[0]).toMatchObject({ before: '1girl', after: '2girls' });
    expect(data(r3).counts).toEqual({ slots: 3, newColumns: 0, singlePrompt: 0 });
    expect(data(r3).summary).toContain('적용 예정');
  });
});

describe('관문·접속점', () => {
  test('미러·잠금 없음·busy·편집 중인 씬이면 실행 안 됨', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const args = { edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'x' }] };
    expect(text(await call(deps, 'scene_edit', args, { write: { ...okWrite, readOnlyMirror: true } }))).toBe(WRITE_REASON_MIRROR);
    expect(text(await call(deps, 'scene_edit', args, { write: { ...okWrite, lockMine: false } }))).toBe(WRITE_REASON_LOCK);
    expect(text(await call(deps, 'scene_edit', args, { write: { ...okWrite, resourceBusy: true } }))).toBe(WRITE_REASON_BUSY);
    expect(
      text(await call(deps, 'scene_edit', args, { write: { ...okWrite, editingScenes: [{ type: 'scene', name: 'A' }] } })),
    ).toBe(editingSceneReason('A'));
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('대입 직전 동기 재확인: 사람이 그 씬에서 입력 중(열린 편집 세션)·미러·busy 면 거부, 다른 씬에서 입력 중이면 통과', async () => {
    const { service } = harness();
    const { s, a, b } = makeSession();
    const deps = depsWith(service);
    const args = { edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'x' }] };
    touchSceneFieldEdit(s, a, ['sceneUC'], '사람 입력', { service, watch: () => () => {} });
    expect(text(await call(deps, 'scene_edit', args))).toBe(humanTypingSceneReason('A'));
    expect(text(await call(deps, 'scene_edit', args))).toContain('입력 칸 밖을 한 번 누른 뒤');
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
    flushSceneFieldEdit();
    touchSceneFieldEdit(s, b, ['sceneUC'], '사람 입력', { service, watch: () => () => {} });
    const other = await call(deps, 'scene_edit', {
      edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'x' }],
    });
    expect(other.isError).toBeFalsy();
    expect(a.sceneUC).toBe('x');
    a.sceneUC = 'blurry';
    flushSceneFieldEdit();
    index.sessionService.isMirror.mockReturnValueOnce(true);
    expect(text(await call(deps, 'scene_edit', args))).toBe(WRITE_REASON_MIRROR);
    index.sessionService.entries = new Map([['프로젝트', { state: 'busy' }]]);
    expect(text(await call(deps, 'scene_edit', args))).toBe(WRITE_REASON_BUSY);
    expect(a.sceneUC).toBe('blurry');
  });

  test('접속점 목록 = 읽기 일곱 → 쓰기 셋(A3 파트 3), 쓰기 표시는 읽기 전용 아님', () => {
    const tools = listAgentTools().tools;
    expect(tools.map((t) => t.name)).toEqual([
      'project_overview',
      'scene_list',
      'scene_detail',
      'tag_search',
      'preset_detail',
      'piece_list',
      'prompt_preview',
      'scene_edit',
      'preset_edit',
      'batch_insert',
    ]);
    for (const t of tools.slice(7)) expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  test('도구 정의: 평평한 스키마·targetScenes·접속점에 열면 edit 표시', () => {
    for (const name of ['scene_edit', 'preset_edit', 'batch_insert']) {
      const def = AGENT_ACTIONS.find(name)!;
      const schemaText = JSON.stringify(def.inputSchema);
      expect(schemaText).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
      expect(def.description).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
      // 항목 안에 또 객체를 넣지 않는다
      const items = Object.values((def.inputSchema as any).properties).filter((p: any) => p.type === 'array');
      for (const arr of items as any[]) {
        for (const prop of Object.values(arr.items.properties) as any[]) expect(['string', 'integer', 'boolean']).toContain(prop.type);
      }
    }
    const sceneEdit = AGENT_ACTIONS.find('scene_edit')!;
    expect(
      sceneEdit.targetScenes!(
        sceneEdit.parse({
          edits: [
            { name: 'A', revision: 'r1.a.b', target: 'scene_negative', text: '' },
            { name: 'A', revision: 'r1.a.b', target: 'scene_character_negative', text: '' },
            { type: 'inpaint', name: 'M', revision: 'r1.a.c', target: 'preset_field', field: 'uc', text: '' },
          ],
        }),
        {} as any,
      ),
    ).toEqual([
      { type: 'scene', name: 'A' },
      { type: 'inpaint', name: 'M' },
    ]);
    const batch = AGENT_ACTIONS.find('batch_insert')!;
    expect(batch.targetScenes!(batch.parse({ scenes: [{ name: 'B', revision: 'r1.a.b' }], text: 'x' }), {} as any)).toEqual([
      { type: 'scene', name: 'B' },
    ]);
  });
});

describe('다리 — 요청의 context(권한 모드·작성 방식, A3 파트 3)', () => {
  /** 다리로 부른다 — 쓰기 판정 재료는 실제 실행기의 readiness(잠금 조회는 mock: 이 창의 것). */
  async function viaBridge(deps: AgentReadDeps, name: string, args: unknown, context?: unknown) {
    const res = await handleAgentToolCall(
      { id: 'b', method: 'tools/call', params: { name, arguments: args }, ...(context !== undefined ? { context: context as any } : {}) },
      deps,
    );
    expect(res.ok).toBe(true);
    return (res as any).result;
  }
  const negEdit = (revision: string) => ({ edits: [{ name: 'A', revision, target: 'scene_negative', text: 'x' }] });

  test('plan → 미리보기(값·기록 그대로, 「쓸」 요약), edit-auto → 실제로 고침(되돌리기 1항목), confirm → 새 오류 문구(값 그대로)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const rev = await revOf(deps, 'scene', 'A');

    const plan = await viaBridge(deps, 'scene_edit', negEdit(rev), { permissionMode: 'plan', promptStyle: 'guided' });
    expect(plan.isError).toBeFalsy();
    expect(data(plan)).toMatchObject({ preview: true, changes: [{ before: 'blurry', after: 'x', changed: true }] });
    expect(data(plan).styleCheck.summary).not.toContain('썼습니다');
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);

    const confirm = await viaBridge(deps, 'scene_edit', negEdit(rev), { permissionMode: 'confirm', promptStyle: 'guided' });
    expect(confirm).toEqual({ content: [{ type: 'text', text: NOT_YET_CONFIRMABLE }], isError: true });
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);

    const done = await viaBridge(deps, 'scene_edit', negEdit(rev), { permissionMode: 'edit-auto', promptStyle: 'guided' });
    expect(done.isError).toBeFalsy();
    expect(data(done).preview).toBeUndefined();
    expect(a.sceneUC).toBe('x');
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 씬 프롬프트 편집: A']);
    // 결과의 새 revision 으로 다시 읽은 값과 같다 / 같은 입력을 다시 부르면 개정 번호 불일치로 거부(더 바뀌지 않음)
    expect(data(done).scenes[0].revision).toBe(await revOf(deps, 'scene', 'A'));
    const again = await viaBridge(deps, 'scene_edit', negEdit(rev), { permissionMode: 'edit-auto', promptStyle: 'guided' });
    expect(again.isError).toBe(true);
    expect(data(again).problems[0].reason).toBe(REVISION_CHANGED);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('context 없음·이상한 값·아직 닫힌 auto → 처음 값(편집 자동·태그 가이드)', async () => {
    for (const context of [undefined, null, 'plan', ['plan'], { permissionMode: 'auto' }, { permissionMode: 'PLAN', promptStyle: 9 }]) {
      const { service } = harness();
      const { s, a } = makeSession();
      const deps = depsWith(service);
      const r = await viaBridge(deps, 'scene_edit', negEdit(await revOf(deps, 'scene', 'A')), context);
      expect({ context, isError: !!r.isError, preview: data(r).preview }).toEqual({ context, isError: false, preview: undefined });
      expect(data(r).styleCheck.mode).toBe('guided');
      expect(a.sceneUC).toBe('x');
      expect(service.entries(s).past).toHaveLength(1);
    }
  });

  test('작성 방식이 문맥에 들어간다: strict 에서 모르는 태그는 거부, natural 이면 대조 없이 고침', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    mockDict['smile'] = { word: 'smile', category: 0, redirect: 'null' };
    const args = (rev: string) => ({
      edits: [{ name: 'A', revision: rev, target: 'piece_prompt', column: 0, row: 0, text: 'smile, made up tag' }],
    });
    const strict = await viaBridge(deps, 'scene_edit', args(await revOf(deps, 'scene', 'A')), {
      permissionMode: 'edit-auto',
      promptStyle: 'strict',
    });
    expect(strict.isError).toBe(true);
    expect(text(strict).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(a.slots[0][0].prompt).toBe('smile');
    expect(service.entries(s).past).toHaveLength(0);
    const natural = await viaBridge(deps, 'scene_edit', args(await revOf(deps, 'scene', 'A')), {
      permissionMode: 'edit-auto',
      promptStyle: 'natural',
    });
    expect(natural.isError).toBeFalsy();
    expect(data(natural).styleCheck).toMatchObject({ mode: 'natural', checked: 0 });
    expect(a.slots[0][0].prompt).toBe('smile, made up tag');
  });

  test('쓰기 종류일 때만 readiness 를 모은다(읽기 호출은 모으지 않음)', async () => {
    const { service } = harness();
    makeSession();
    const deps = depsWith(service);
    const readiness = jest.spyOn(deps.writer!, 'readiness');
    await viaBridge(deps, 'scene_list', {});
    await viaBridge(deps, 'scene_detail', { name: 'A' });
    expect(readiness).not.toHaveBeenCalled();
    await viaBridge(deps, 'scene_edit', negEdit(await revOf(deps, 'scene', 'A')), { permissionMode: 'plan', promptStyle: 'guided' });
    expect(readiness).toHaveBeenCalledTimes(1);
  });

  test('readiness 가 미러·잠금 없음(남의 것 / 아직 잡지 않음)·편집 창 씬이면 거부(값·기록 그대로)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const rev = await revOf(deps, 'scene', 'A');
    const ctx = { permissionMode: 'edit-auto', promptStyle: 'guided' };
    index.sessionService.isMirror.mockReturnValueOnce(true);
    expect(text(await viaBridge(deps, 'scene_edit', negEdit(rev), ctx))).toBe(WRITE_REASON_MIRROR);
    index.backend.queryProjectLock.mockResolvedValueOnce({ locked: true, mine: false });
    expect(text(await viaBridge(deps, 'scene_edit', negEdit(rev), ctx))).toBe(WRITE_REASON_LOCK);
    index.backend.queryProjectLock.mockResolvedValueOnce({ locked: false, mine: false });
    expect(text(await viaBridge(deps, 'scene_edit', negEdit(rev), ctx))).toBe(WRITE_REASON_LOCK_PENDING);
    const off = registerEditingScene(a);
    try {
      expect(text(await viaBridge(deps, 'scene_edit', negEdit(rev), ctx))).toBe(editingSceneReason('A'));
      // 계획 모드여도 쓰기 불가 판정이 먼저(미리보기도 하지 않음)
      expect(text(await viaBridge(deps, 'scene_edit', negEdit(rev), { ...ctx, permissionMode: 'plan' }))).toBe(editingSceneReason('A'));
    } finally {
      off();
    }
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('관문 문구: 편집 창이 열려 있음(편집 중이 아니라) — 창을 닫은 뒤 다시', () => {
    expect(editingSceneReason('A')).toContain('편집 창이 열려 있어');
    expect(editingSceneReason('A')).toContain('닫');
    expect(editingSceneReason('A')).not.toContain('편집을 마친');
  });
});

describe('작성 방식 검사', () => {
  test('②태그 가이드 = 알림과 함께 통과, ③엄격 = 모르는 태그로 거부(값·기록 그대로)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    mockDict['smile'] = { word: 'smile', category: 0, redirect: 'null' };
    const ra = await revOf(deps, 'scene', 'A');
    const strict = await call(
      deps,
      'scene_edit',
      { edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'smile, made up tag' }] },
      { promptStyle: 'strict' },
    );
    expect(strict.isError).toBe(true);
    expect(text(strict).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(data(strict).styleCheck.unknown).toEqual([{ field: 'A:조각(0,0)', text: 'made up tag' }]);
    expect(a.slots[0][0].prompt).toBe('smile');
    expect(service.entries(s).past).toHaveLength(0);
    const guided = await call(deps, 'scene_edit', {
      edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'smile, made up tag, (tag:1.2)' }],
    });
    expect(guided.isError).toBeFalsy();
    const sc = data(guided).styleCheck;
    expect(sc.mode).toBe('guided');
    expect(sc.unknown.map((u: any) => u.text)).toEqual(['made up tag', '(tag:1.2)']);
    expect(sc.syntaxNotes[0]).toMatchObject({ kind: 'sd-weight' });
    expect(sc.summary).toContain('사전에 없는 태그');
    expect(a.slots[0][0].prompt).toBe('smile, made up tag, (tag:1.2)');
  });

  test('한글 끝 이름 제안: 사전 경로의 마지막 마디가 같은 행 → 대표 태그(②알림, ③거부 + 제안)', async () => {
    mockSearchRows = [
      { word: '머리/길이/아주 긴 머리', category: 0, freq: 10, redirect: 'very long hair' },
      { word: '머리/길이/긴 머리', category: 0, freq: 100, redirect: 'long hair' },
      { word: '다른/긴 머리', category: 0, freq: 5, redirect: 'long_hair_other' },
    ];
    const lookup = koreanAwareLookup({ lookupTag: async () => undefined, searchTags: async () => mockSearchRows });
    expect(await lookup('긴 머리')).toEqual({ word: '머리/길이/긴 머리', category: 0, redirect: 'long hair' });
    expect(await lookup('long hair')).toBeUndefined();
    const { service } = harness();
    const { s, b } = makeSession();
    const deps = depsWith(service);
    const rb = await revOf(deps, 'scene', 'B');
    const guided = await call(deps, 'scene_edit', { edits: [{ name: 'B', revision: rb, target: 'piece_prompt', column: 0, row: 0, text: '긴 머리' }] });
    expect(guided.isError).toBeFalsy();
    expect(data(guided).styleCheck.aliases).toEqual([{ field: 'B:조각(0,0)', text: '긴 머리', canonical: 'long hair' }]);
    expect(data(guided).styleCheck.summary).toContain('긴 머리 → long hair');
    // ③ — 새로 생긴 구획만 본다(B 에 이미 쓴 「긴 머리」는 면제되므로 다른 칸에 쓴다)
    const ra = await revOf(deps, 'scene', 'A');
    const strict = await call(
      deps,
      'scene_edit',
      { edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 1, row: 0, text: '긴 머리, 짧은 머리' }] },
      { promptStyle: 'strict' },
    );
    expect(strict.isError).toBe(true);
    expect(data(strict).styleCheck.aliases[0].canonical).toBe('long hair');
    expect(data(strict).styleCheck.unknown.map((u: any) => u.text)).toEqual(['짧은 머리']);
    expect(b.slots[0][0].prompt).toBe('긴 머리');
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('①자연어 = 대조 없음', async () => {
    const { service } = harness();
    makeSession();
    const deps = depsWith(service);
    const r = await call(
      deps,
      'scene_edit',
      { edits: [{ name: 'B', revision: await revOf(deps, 'scene', 'B'), target: 'piece_prompt', column: 0, row: 0, text: 'a girl walking in the rain' }] },
      { promptStyle: 'natural' },
    );
    expect(data(r).styleCheck).toMatchObject({ mode: 'natural', ok: true, checked: 0, unknown: [] });
  });
});

describe('preset_edit', () => {
  test('그림체·공용·추가 프롬프트·캐릭터 칸 = 1항목, 되돌리기 한 번으로 전부, 새 번호 = preset_detail 의 번호', async () => {
    const { service } = harness();
    const { s, preset } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const rp = await presetRev(deps);
    const r = await call(deps, 'preset_edit', {
      revision: rp,
      edits: [
        { source: 'preset', field: 'frontPrompt', text: '2girls' },
        { source: 'preset', field: 'uc', text: 'lowres, worst quality' },
        { source: 'preset', field: 'characterPrompts', index: 0, part: 'uc', text: 'bad fingers' },
        { source: 'session', field: 'extraPrompt', text: 'rain' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(preset.frontPrompt).toBe('2girls');
    expect(preset.uc).toBe('lowres, worst quality');
    expect(preset.characterPrompts[0]).toMatchObject({ prompt: 'girl, red hair', uc: 'bad fingers' });
    expect(preset.steps).toBe(23);
    expect(s.extraPrompt).toBe('rain');
    const past = service.entries(s).past;
    expect(past.map((e) => e.label)).toEqual(['에이전트: 사전 세팅 프롬프트 편집: 기본']);
    expect(data(r).preset.revision).toBe(await presetRev(deps));
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('거부: 프롬프트가 아닌 칸(steps)·변형 작업 종류·개정 번호 불일치·사전 세팅에서 입력 중', async () => {
    const { service } = harness();
    const { s, preset } = makeSession();
    const deps = depsWith(service);
    const rp = await presetRev(deps);
    const notPrompt = await call(deps, 'preset_edit', { revision: rp, edits: [{ source: 'preset', field: 'steps', text: '10' }] });
    expect(data(notPrompt).problems[0].reason).toContain('고칠 수 있는 프롬프트 칸이 아닙니다');
    const variant = await call(deps, 'preset_edit', { workflow: 'SDI2I', revision: rp, edits: [{ source: 'preset', field: 'prompt', text: 'x' }] });
    expect(text(variant)).toContain('변형 작업 종류');
    preset.backPrompt = '사람이 고침';
    const stale = await call(deps, 'preset_edit', { revision: rp, edits: [{ source: 'preset', field: 'frontPrompt', text: 'x' }] });
    expect(data(stale).problems[0].reason).toBe(REVISION_CHANGED);
    // 사전 세팅 입력 칸에서 입력 중(편집 세션 — 추가 프롬프트) → preset_edit 거부
    setExtraPromptRecorded(s, 'night, rain', { service, watch: () => () => {} });
    const typing = await call(deps, 'preset_edit', { revision: await presetRev(deps), edits: [{ source: 'preset', field: 'frontPrompt', text: 'x' }] });
    expect(text(typing)).toBe(HUMAN_TYPING_PRESET);
    expect(text(typing)).toContain('입력 칸 밖을 한 번 누른 뒤');
    expect(preset.frontPrompt).toBe('1girl');
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('batch_insert', () => {
  test('여러 씬(생성 + 단일 변형) = 1항목(「에이전트: 일괄 삽입 …」), 되돌리기 한 번으로 전부', async () => {
    const { service } = harness();
    const { s, a, b, single } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, 'batch_insert', {
      scenes: [
        { name: 'A', revision: await revOf(deps, 'scene', 'A') },
        { name: 'B', revision: await revOf(deps, 'scene', 'B') },
        { type: 'inpaint', name: 'I', revision: await revOf(deps, 'inpaint', 'I') },
      ],
      text: 'night',
      position: 'prepend',
    });
    expect(r.isError).toBeFalsy();
    expect(a.slots[0][0].prompt).toBe('night, smile');
    expect(a.slots[1][0].prompt).toBe('night, outdoors');
    expect(b.slots[0][0].prompt).toBe('night, standing');
    expect(single.preset.prompt).toBe('night, standing');
    expect(data(r).counts).toEqual({ slots: 4, newColumns: 0, singlePrompt: 1 });
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 일괄 삽입 3개 씬']);
    expect(data(r).scenes[0].revision).toBe(await revOf(deps, 'scene', 'A'));
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('새 열(빈 조합 씬에도 조각을 만드는 길), 범위 밖 열·없는 씬은 거부', async () => {
    const { service } = harness();
    const { s, empty } = makeSession();
    const deps = depsWith(service);
    const re = await revOf(deps, 'scene', 'E');
    const r = await call(deps, 'batch_insert', { scenes: [{ name: 'E', revision: re }], text: 'sky', slot: 'new-column' });
    expect(r.isError).toBeFalsy();
    expect(empty.slots.map((col) => col.map((p) => p.prompt))).toEqual([[], ['sky']]);
    const out = await call(deps, 'batch_insert', {
      scenes: [{ name: 'B', revision: await revOf(deps, 'scene', 'B') }],
      text: 'x',
      slot: 'column',
      column: 3,
    });
    expect(out.isError).toBe(true);
    expect(text(out)).toContain('넣을 곳이 하나도 없어');
    const missing = await call(deps, 'batch_insert', { scenes: [{ name: '없음', revision: re }], text: 'x' });
    expect(text(missing).startsWith(ALL_OR_NOTHING_HEAD)).toBe(true);
    expect(service.entries(s).past).toHaveLength(1);
  });
});

describe('쓰기 가능 판정 재료·창이 숨겨져 있을 때', () => {
  test('readiness: 열린 프로젝트·미러·잠금 mine·busy, 편집 중인 씬 = 등록소(편집 창에 열린 씬)', async () => {
    const { a, mirror } = makeSession();
    const ops = agentWriteOps();
    expect(await ops.readiness()).toEqual({
      projectOpen: true,
      readOnlyMirror: false,
      lockMine: true,
      lockFree: false,
      resourceBusy: false,
      editingScenes: [],
    });
    const offA = registerEditingScene(a);
    const offM = registerEditingScene(mirror);
    expect((await ops.readiness()).editingScenes).toEqual([
      { type: 'scene', name: 'A' },
      { type: 'inpaint', name: 'M' },
    ]);
    expect(ops.editingScenesNow()).toEqual([
      { type: 'scene', name: 'A' },
      { type: 'inpaint', name: 'M' },
    ]);
    offA();
    offM();
    expect((await ops.readiness()).editingScenes).toEqual([]);
    expect(index.backend.queryProjectLock).toHaveBeenCalledWith('프로젝트');
    index.backend.queryProjectLock.mockResolvedValueOnce({ locked: true, mine: false });
    index.sessionService.isMirror.mockReturnValueOnce(true);
    index.sessionService.entries = new Map([['프로젝트', { state: 'busy' }]]);
    expect(await ops.readiness()).toMatchObject({ readOnlyMirror: true, lockMine: false, lockFree: false, resourceBusy: true });
    // 아무 창도 잠금을 잡지 않음(연 직후) → lockFree true
    index.backend.queryProjectLock.mockResolvedValueOnce({ locked: false, mine: false });
    expect(await ops.readiness()).toMatchObject({ lockMine: false, lockFree: true });
    // 조회 실패 → lockFree 를 채우지 않는다(종전 문구 「다른 창이 쓰고 있음」)
    index.backend.queryProjectLock.mockRejectedValueOnce(new Error('ipc'));
    const failed = await ops.readiness();
    expect(failed.lockMine).toBe(false);
    expect('lockFree' in failed).toBe(false);
    appStateMock.curSession = undefined;
    expect(await ops.readiness()).toMatchObject({ projectOpen: false });
  });

  test('고친 뒤 창이 숨겨져 있으면 창을 숨길 때의 즉시 저장(flushAllNow)을 한 번, 보이면 부르지 않음', async () => {
    const { service } = harness();
    makeSession();
    const deps = depsWith(service);
    const hidden = jest.spyOn(document, 'hidden', 'get');
    try {
      hidden.mockReturnValue(false);
      const r1 = await call(deps, 'scene_edit', {
        edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'v' }],
      });
      expect(data(r1).savedNow).toBeUndefined();
      expect(index.sessionService.flushAllNow).not.toHaveBeenCalled();
      hidden.mockReturnValue(true);
      const r2 = await call(deps, 'scene_edit', {
        edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'h' }],
      });
      expect(data(r2).savedNow).toBe(true);
      expect(index.sessionService.flushAllNow).toHaveBeenCalledTimes(1);
      // 바뀐 것이 없으면 저장도 없음
      await call(deps, 'scene_edit', {
        edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'h' }],
      });
      expect(index.sessionService.flushAllNow).toHaveBeenCalledTimes(1);
    } finally {
      hidden.mockRestore();
    }
  });
});

describe('쓰기 충돌 — 편집 창에 열린 씬·입력 중인 곳(A3 파트 2)', () => {
  const noWatch = { watch: () => () => {} };
  const unchanged = (s: Session, service: UndoService, before: string) => {
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  };

  test('편집 창에 열린 씬이 대상이면 거부(값·되돌리기 기록 그대로), 다른 씬·preset_edit 는 통과', async () => {
    const { service } = harness();
    const { s, a, b } = makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    const rb = await revOf(deps, 'scene', 'B');
    const before = JSON.stringify(s.toJSON());
    const off = registerEditingScene(a);
    // 관문(readiness 와 같은 출처)과 대입 직전 재확인이 같은 문구
    const editingScenes = (await deps.writer!.readiness()).editingScenes;
    const viaGate = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] }, {
      write: { ...okWrite, editingScenes },
    });
    expect(text(viaGate)).toBe(editingSceneReason('A'));
    const viaSync = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
    expect(text(viaSync)).toBe(editingSceneReason('A'));
    const batch = await call(deps, 'batch_insert', { scenes: [{ name: 'B', revision: rb }, { name: 'A', revision: ra }], text: 'night' });
    expect(text(batch)).toBe(editingSceneReason('A'));
    unchanged(s, service, before);
    const okB = await call(deps, 'scene_edit', { edits: [{ name: 'B', revision: rb, target: 'piece_prompt', column: 0, row: 0, text: 'sitting' }] });
    expect(okB.isError).toBeFalsy();
    expect(b.slots[0][0].prompt).toBe('sitting');
    const okP = await call(deps, 'preset_edit', { revision: await presetRev(deps), edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] });
    expect(okP.isError).toBeFalsy();
    off();
    const after = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
    expect(after.isError).toBeFalsy();
    expect(a.sceneUC).toBe('x');
  });

  test('변형 씬 편집 창도 같은 규칙', async () => {
    const { service } = harness();
    const { s, mirror } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    registerEditingScene(mirror);
    const rm = await revOf(deps, 'inpaint', 'M');
    const r = await call(deps, 'scene_edit', {
      edits: [{ type: 'inpaint', name: 'M', revision: rm, target: 'preset_field', field: 'uc', text: 'worst' }],
    });
    expect(text(r)).toBe(editingSceneReason('M'));
    unchanged(s, service, before);
  });

  test('동기 구간 재확인: 작성 방식 검사(비동기) 도중 편집 창이 열리면 거부', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const base = depsWith(service);
    const ra = await revOf(base, 'scene', 'A');
    const before = JSON.stringify(s.toJSON());
    let opened = false;
    const deps: AgentReadDeps = {
      ...base,
      lookupTag: async () => {
        if (!opened) {
          opened = true;
          registerEditingScene(a);
        }
        return undefined;
      },
    };
    const r = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'grin' }] });
    expect(opened).toBe(true);
    expect(text(r)).toBe(editingSceneReason('A'));
    unchanged(s, service, before);
  });

  test('입력 중 좁히기: 씬 A 입력 중 → A 대상만 거부, B·preset_edit 통과', async () => {
    const { service } = harness();
    const { s, a, b } = makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    touchSceneFieldEdit(s, a, ['slots'], '사람 입력', { service, ...noWatch });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'scene', type: 'scene', name: 'A' });
    const onA = await call(deps, 'batch_insert', { scenes: [{ name: 'A', revision: ra }], text: 'night' });
    expect(text(onA)).toBe(humanTypingSceneReason('A'));
    expect(a.slots[0][0].prompt).toBe('smile');
    const onB = await call(deps, 'batch_insert', { scenes: [{ name: 'B', revision: await revOf(deps, 'scene', 'B') }], text: 'night' });
    expect(onB.isError).toBeFalsy();
    expect(b.slots[0][0].prompt).toBe('standing, night');
    touchSceneFieldEdit(s, a, ['slots'], '사람 입력', { service, ...noWatch });
    const p = await call(deps, 'preset_edit', { revision: await presetRev(deps), edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] });
    expect(p.isError).toBeFalsy();
  });

  test('입력 중 좁히기: 변형 씬(씬 칸·변형 씬 사전 세팅 칸) 입력 중 → 그 변형 씬만 거부', async () => {
    const { service } = harness();
    const { s, mirror, single } = makeSession();
    const deps = depsWith(service);
    touchVariantEdit(s, mirror, { scene: ['slots'], preset: ['prompt'] }, '사람 입력', { service, ...noWatch });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'scene', type: 'inpaint', name: 'M' });
    const rm = await revOf(deps, 'inpaint', 'M');
    const onM = await call(deps, 'scene_edit', {
      edits: [{ type: 'inpaint', name: 'M', revision: rm, target: 'preset_field', field: 'uc', text: 'x' }],
    });
    expect(text(onM)).toBe(humanTypingSceneReason('M'));
    flushSceneFieldEdit();
    // 변형 씬 편집 창의 사전 세팅 칸(PreSetEditor 의 setField 'edit') — 주인은 그 변형 씬
    setWorkflowField(s, { preset: single.preset }, 'preset', 'uc', 'lowres, x', { label: '사람 입력', mode: 'edit', service, ...noWatch });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'scene', type: 'inpaint', name: 'I' });
    const ri = await revOf(deps, 'inpaint', 'I');
    const onI = await call(deps, 'scene_edit', {
      edits: [{ type: 'inpaint', name: 'I', revision: ri, target: 'preset_field', field: 'prompt', text: 'x' }],
    });
    expect(text(onI)).toBe(humanTypingSceneReason('I'));
    const p = await call(deps, 'preset_edit', { revision: await presetRev(deps), edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] });
    expect(p.isError).toBeFalsy();
  });

  test('입력 중 좁히기: 사전 세팅 입력 중 → preset_edit 만 거부, 씬 쓰기는 통과', async () => {
    const { service } = harness();
    const { s, preset, a } = makeSession();
    const deps = depsWith(service);
    setWorkflowField(s, { preset }, 'preset', 'frontPrompt', '1girl, solo', { label: '사람 입력', mode: 'edit', service, ...noWatch });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'workflow' });
    const p = await call(deps, 'preset_edit', { revision: await presetRev(deps), edits: [{ source: 'preset', field: 'uc', text: 'x' }] });
    expect(text(p)).toBe(HUMAN_TYPING_PRESET);
    expect(preset.uc).toBe('lowres');
    const sc = await call(deps, 'scene_edit', {
      edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'x' }],
    });
    expect(sc.isError).toBeFalsy();
    expect(a.sceneUC).toBe('x');
  });

  test('입력 중 좁히기: 주인을 가릴 수 없으면 전부 거부, 조각 라이브러리 입력 중이면 통과', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const adapter = () => ({ snapshot: () => 0, restore: () => {} });
    touchUndoEdit(s, 'unknown|key', '주인 없는 세션', adapter, { service, ...noWatch });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'unknown' });
    const ra = await revOf(deps, 'scene', 'A');
    const rb = await revOf(deps, 'scene', 'B');
    expect(text(await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] }))).toBe(HUMAN_TYPING);
    expect(text(await call(deps, 'batch_insert', { scenes: [{ name: 'B', revision: rb }], text: 'x' }))).toBe(HUMAN_TYPING);
    const rp = await presetRev(deps);
    expect(text(await call(deps, 'preset_edit', { revision: rp, edits: [{ source: 'preset', field: 'uc', text: 'x' }] }))).toBe(HUMAN_TYPING);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    flushSceneFieldEdit();
    touchUndoEdit(s, 'piece|key', '조각 입력', adapter, { service, ...noWatch, owner: { kind: 'piece' } });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'piece' });
    const ok = await call(deps, 'scene_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
    expect(ok.isError).toBeFalsy();
  });

  test('입력 중 + 편집 창이 겹치면 문구는 하나(입력 중 안내), 주인 이름은 조회 때의 이름', () => {
    const { service } = harness();
    const { s, a } = makeSession();
    touchSceneFieldEdit(s, a, ['sceneUC'], '사람 입력', { service, ...noWatch });
    const targets = { scenes: [{ type: 'scene' as const, name: 'A' }], workflow: false };
    const owner = openSceneFieldEditOwner();
    expect(humanConflictReason(owner, [{ type: 'scene', name: 'A' }], targets)).toBe(humanTypingSceneReason('A'));
    expect(humanConflictReason({ kind: 'none' }, [{ type: 'scene', name: 'A' }], targets)).toBe(editingSceneReason('A'));
    expect(humanConflictReason({ kind: 'none' }, [{ type: 'inpaint', name: 'A' }], targets)).toBeNull();
    expect(humanConflictReason({ kind: 'workflow' }, [], targets)).toBeNull();
    a.name = 'A2';
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'scene', type: 'scene', name: 'A2' });
  });
});
