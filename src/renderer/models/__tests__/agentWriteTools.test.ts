// AI 에이전트 A2 파트 4 — 쓰기 도구 셋(scene_prompt_edit·preset_edit·prompt_insert)을 실제 객체(Session·Scene·InpaintScene·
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
import { handleAgentToolCall, startAgentBridge, stopAgentBridgeForTest } from '../agent/agentBridge';
import {
  WRITE_REASON_BUSY,
  WRITE_REASON_LOCK,
  WRITE_REASON_LOCK_PENDING,
  WRITE_REASON_MIRROR,
  editingSceneReason,
} from '../agent/agentGate';
import {
  buildAgentConfirmText,
  describeTextChange,
  CONFIRM_CANCELLED,
  CONFIRM_DENIED,
  CONFIRM_UNAVAILABLE,
  confirmTimeoutText,
} from '../agent/agentConfirm';
import type { AgentConfirmAnswer, AgentConfirmRequest } from '../agent/agentActions';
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
  REVISION_UNREAD,
  STYLE_REFUSED_HEAD,
} from '../agent/agentWriteShared';
import { resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
import {
  AGENT_ACTIVITY_MAX,
  AGENT_ACTIVITY_TARGETS_MAX,
  AGENT_ACTIVITY_TEXT,
  AgentActivityLog,
  createAgentActivityNotifier,
} from '../agentActivity';
import type { AgentActivityRecord } from '../agentActivity';
import type { ToastAction } from '../toastKind';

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
  return data(await runAgentTool('scene_read', { type, names: [name] }, deps)).items[0].revision;
}

async function presetRev(deps: AgentReadDeps, args: Record<string, unknown> = {}): Promise<string> {
  return data(await runAgentTool('preset_read', args, deps)).revision;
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

describe('scene_prompt_edit — 되돌리기 1항목', () => {
  test('여러 씬·여러 칸 = 1항목(「에이전트: …」), 되돌리기 한 번으로 전부 원래대로, 새 번호 = 읽기 도구의 번호', async () => {
    const { service } = harness();
    const { s, a, b } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'scene', 'A');
    const rb = await revOf(deps, 'scene', 'B');
    const r = await call(deps, 'scene_prompt_edit', {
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
    const r = await call(deps, 'scene_prompt_edit', {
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
    const r = await call(deps, 'scene_prompt_edit', {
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

describe('scene_prompt_edit — 전부 아니면 전무·개정 번호', () => {
  test('항목 하나가 틀리면(없는 씬·범위 밖·빈 조합) 값도 기록도 그대로, 문제를 모두 답한다', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'scene', 'A');
    const r = await call(deps, 'scene_prompt_edit', {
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
    const r1 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
    expect(r1.isError).toBe(true);
    expect(data(r1).problems[0].reason).toBe(REVISION_CHANGED);
    expect(a.sceneUC).toBe('사람이 고침');
    const fresh = await revOf(deps, 'scene', 'A');
    s.id = 'other-project';
    const r2 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: fresh, target: 'scene_negative', text: 'x' }] });
    expect(data(r2).problems[0].reason).toBe(REVISION_OTHER_PROJECT);
    expect(a.sceneUC).toBe('사람이 고침');
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('입력 검증: 같은 씬 다른 revision·같은 자리 두 번·대상에 맞지 않는 칸은 입력 오류', async () => {
    const { service } = harness();
    makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    const two = await call(deps, 'scene_prompt_edit', {
      edits: [
        { name: 'A', revision: ra, target: 'scene_negative', text: 'x' },
        { name: 'A', revision: 'r1.a.b', target: 'scene_character_negative', text: 'y' },
      ],
    });
    expect(text(two)).toContain('같은 revision');
    const dup = await call(deps, 'scene_prompt_edit', {
      edits: [
        { name: 'A', revision: ra, target: 'scene_negative', text: 'x' },
        { name: 'A', revision: ra, target: 'scene_negative', text: 'y' },
      ],
    });
    expect(text(dup)).toContain('같은 자리');
    const extra = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x', column: 0 }] });
    expect(text(extra)).toContain('column 를 쓰지 않습니다');
    const many = await call(deps, 'scene_prompt_edit', {
      edits: Array.from({ length: 51 }, (_, i) => ({ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: i, text: 'x' })),
    });
    expect(text(many)).toContain('50개까지');
  });
});

describe('scene_prompt_edit — 변형 씬', () => {
  test('조합 변형(미러) 첫 조각 = preset.prompt 와 함께, 생성 씬과 섞어도 1항목', async () => {
    const { service } = harness();
    const { s, a, mirror } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, 'scene_prompt_edit', {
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
    const ok = await call(deps, 'scene_prompt_edit', {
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
    const bad = await call(deps, 'scene_prompt_edit', {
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
  test('scene_prompt_edit·preset_edit·prompt_insert 가 전/후를 답하고 값·되돌리기 기록은 그대로(MobX spy 변경 0)', async () => {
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
      r1 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'grin' }] }, { mode: 'plan' });
      r2 = await call(deps, 'preset_edit', { revision: rp, edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] }, { mode: 'plan' });
      r3 = await call(deps, 'prompt_insert', { scenes: [{ name: 'A', revision: ra }], text: 'night' }, { mode: 'plan' });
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
    expect(text(await call(deps, 'scene_prompt_edit', args, { write: { ...okWrite, readOnlyMirror: true } }))).toBe(WRITE_REASON_MIRROR);
    expect(text(await call(deps, 'scene_prompt_edit', args, { write: { ...okWrite, lockMine: false } }))).toBe(WRITE_REASON_LOCK);
    expect(text(await call(deps, 'scene_prompt_edit', args, { write: { ...okWrite, resourceBusy: true } }))).toBe(WRITE_REASON_BUSY);
    expect(
      text(await call(deps, 'scene_prompt_edit', args, { write: { ...okWrite, editingScenes: [{ type: 'scene', name: 'A' }] } })),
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
    expect(text(await call(deps, 'scene_prompt_edit', args))).toBe(humanTypingSceneReason('A'));
    expect(text(await call(deps, 'scene_prompt_edit', args))).toContain('입력 칸 밖을 한 번 누른 뒤');
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
    flushSceneFieldEdit();
    touchSceneFieldEdit(s, b, ['sceneUC'], '사람 입력', { service, watch: () => () => {} });
    const other = await call(deps, 'scene_prompt_edit', {
      edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'x' }],
    });
    expect(other.isError).toBeFalsy();
    expect(a.sceneUC).toBe('x');
    a.sceneUC = 'blurry';
    flushSceneFieldEdit();
    index.sessionService.isMirror.mockReturnValueOnce(true);
    expect(text(await call(deps, 'scene_prompt_edit', args))).toBe(WRITE_REASON_MIRROR);
    index.sessionService.entries = new Map([['프로젝트', { state: 'busy' }]]);
    expect(text(await call(deps, 'scene_prompt_edit', args))).toBe(WRITE_REASON_BUSY);
    expect(a.sceneUC).toBe('blurry');
  });

  test('접속점 목록 = 읽기 다섯 → 쓰기 도구(A3 파트 3 — 2026-12-04 통폐합 1군 뒤 순번), 쓰기 표시는 읽기 전용 아님', () => {
    const tools = listAgentTools().tools;
    expect(tools.map((t) => t.name)).toEqual([
      'project_overview',
      'scene_read',
      'tag_search',
      'preset_read',
      'piece_list',
      'scene_prompt_edit',
      'preset_edit',
      'prompt_insert',
      'scene_slots_edit',
      'scene_manage',
      'scene_rename',
      'preset_manage',
      'piece_edit',
      // A4 파트 6 — 읽기 도구지만 맨 뒤
      'prompt_search',
      // A4 파트 7 — 모두 바꾸기(쓰기)도 맨 뒤
      'prompt_replace',
      'delete',
      'trash_restore',
      // 묶음 3 — 작업 공간 읽기(맨 뒤)
      'project_list',
      // 묶음 3 — 이 창의 프로젝트 바꾸기(맨 뒤)
      'project_open',
      'project_create',
      // 묶음 3 — 프로젝트 폴더 정리(맨 뒤)
      'project_manage',
      // 묶음 3 파트 3-6 — 긴 작업 상태·중단(맨 뒤)
      'job_status',
      'job_cancel',
      // 묶음 3 파트 3-7 — 여러 개 만들기(맨 뒤)
      'project_batch_create',
      // 생성 씬 내용 통째로 쓰기(맨 뒤)
      'scene_write',
      'character_preset_write',
      // 이미지 붙이기(맨 뒤)
      'image_attach',
      // 묶음 4 — 생성 예약 넣기·빼기(맨 뒤)
      'queue_edit',
      // 시작 도구 묶음 — 생성 시작·멈춤(맨 뒤)
      'queue_run',
      // 묶음 5 파트 1 — 생성 이미지 보기(읽기지만 맨 뒤)
      'image_view',
      // 묶음 5 파트 2 — 이미지 즐겨찾기·북마크(맨 뒤)
      'image_mark',
      // 생성 이미지로 새것 만들기(맨 뒤)
      'image_derive',
      // 변형 씬 이미지·마스크(image_attach 에서 분리, 맨 뒤)
      'inpaint_image',
    ]);
    for (const t of tools.slice(5, 13)) expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(tools[13].name).toBe('prompt_search');
    expect(tools[13].annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tools[14].name).toBe('prompt_replace');
    expect(tools[14].annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });

  test('도구 정의: 평평한 스키마·targetScenes·접속점에 열면 edit 표시', () => {
    for (const name of ['scene_prompt_edit', 'preset_edit', 'prompt_insert']) {
      const def = AGENT_ACTIONS.find(name)!;
      const schemaText = JSON.stringify(def.inputSchema);
      expect(schemaText).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
      expect(def.description).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
      // 항목 안에 또 객체를 넣지 않는다 — 예외: preset_edit 의 characters(묶음 6)는 scene_write 의 캐릭터 항목과 같은 모양이라 position{x,y}(수 둘)만
      const props = (def.inputSchema as any).properties;
      const items = Object.keys(props).filter((k) => props[k].type === 'array');
      for (const key of items) {
        for (const [pk, prop] of Object.entries(props[key].items.properties) as [string, any][]) {
          if (name === 'preset_edit' && key === 'characters' && pk === 'position') {
            expect(Object.values(prop.properties).map((p: any) => p.type)).toEqual(['number', 'number']);
            continue;
          }
          expect(['string', 'integer', 'boolean']).toContain(prop.type);
        }
      }
    }
    const sceneEdit = AGENT_ACTIONS.find('scene_prompt_edit')!;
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
    const batch = AGENT_ACTIONS.find('prompt_insert')!;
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

  test('plan → 미리보기(값·기록 그대로, 「쓸」 요약), edit-auto → 실제로 고침(되돌리기 1항목), confirm(실행기 없음) → 실행 안 함(값 그대로)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    // 확인 실행기를 뺀 deps — 확인 없이 실행되는 길이 없는지
    const deps: AgentReadDeps = { ...depsWith(service), confirm: undefined };
    const rev = await revOf(deps, 'scene', 'A');

    const plan = await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), { permissionMode: 'plan', promptStyle: 'guided' });
    expect(plan.isError).toBeFalsy();
    expect(data(plan)).toMatchObject({ preview: true, changes: [{ before: 'blurry', after: 'x', changed: true }] });
    expect(data(plan).styleCheck.summary).not.toContain('썼습니다');
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);

    const confirm = await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), { permissionMode: 'confirm', promptStyle: 'guided' });
    expect(confirm).toEqual({ content: [{ type: 'text', text: CONFIRM_UNAVAILABLE }], isError: true });
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);

    const done = await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), { permissionMode: 'edit-auto', promptStyle: 'guided' });
    expect(done.isError).toBeFalsy();
    expect(data(done).preview).toBeUndefined();
    expect(a.sceneUC).toBe('x');
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 씬 프롬프트 편집: A']);
    // 결과의 새 revision 으로 다시 읽은 값과 같다 / 같은 입력을 다시 부르면 개정 번호 불일치로 거부(더 바뀌지 않음)
    expect(data(done).scenes[0].revision).toBe(await revOf(deps, 'scene', 'A'));
    const again = await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), { permissionMode: 'edit-auto', promptStyle: 'guided' });
    expect(again.isError).toBe(true);
    expect(data(again).problems[0].reason).toBe(REVISION_CHANGED);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('context 없음·이상한 값·아직 닫힌 auto → 처음 값(편집 자동·태그 가이드)', async () => {
    for (const context of [undefined, null, 'plan', ['plan'], { permissionMode: 'auto' }, { permissionMode: 'PLAN', promptStyle: 9 }]) {
      const { service } = harness();
      const { s, a } = makeSession();
      const deps = depsWith(service);
      const r = await viaBridge(deps, 'scene_prompt_edit', negEdit(await revOf(deps, 'scene', 'A')), context);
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
    const strict = await viaBridge(deps, 'scene_prompt_edit', args(await revOf(deps, 'scene', 'A')), {
      permissionMode: 'edit-auto',
      promptStyle: 'strict',
    });
    expect(strict.isError).toBe(true);
    expect(text(strict).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(a.slots[0][0].prompt).toBe('smile');
    expect(service.entries(s).past).toHaveLength(0);
    const natural = await viaBridge(deps, 'scene_prompt_edit', args(await revOf(deps, 'scene', 'A')), {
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
    await viaBridge(deps, 'scene_read', {});
    await viaBridge(deps, 'scene_read', { names: ['A'] });
    expect(readiness).not.toHaveBeenCalled();
    await viaBridge(deps, 'scene_prompt_edit', negEdit(await revOf(deps, 'scene', 'A')), { permissionMode: 'plan', promptStyle: 'guided' });
    expect(readiness).toHaveBeenCalledTimes(1);
  });

  test('readiness 가 미러·잠금 없음(남의 것 / 아직 잡지 않음)·편집 창 씬이면 거부(값·기록 그대로)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const rev = await revOf(deps, 'scene', 'A');
    const ctx = { permissionMode: 'edit-auto', promptStyle: 'guided' };
    index.sessionService.isMirror.mockReturnValueOnce(true);
    expect(text(await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), ctx))).toBe(WRITE_REASON_MIRROR);
    index.backend.queryProjectLock.mockResolvedValueOnce({ locked: true, mine: false });
    expect(text(await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), ctx))).toBe(WRITE_REASON_LOCK);
    index.backend.queryProjectLock.mockResolvedValueOnce({ locked: false, mine: false });
    expect(text(await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), ctx))).toBe(WRITE_REASON_LOCK_PENDING);
    const off = registerEditingScene(a);
    try {
      expect(text(await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), ctx))).toBe(editingSceneReason('A'));
      // 계획 모드여도 쓰기 불가 판정이 먼저(미리보기도 하지 않음)
      expect(text(await viaBridge(deps, 'scene_prompt_edit', negEdit(rev), { ...ctx, permissionMode: 'plan' }))).toBe(editingSceneReason('A'));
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
      'scene_prompt_edit',
      { edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'smile, made up tag' }] },
      { promptStyle: 'strict' },
    );
    expect(strict.isError).toBe(true);
    expect(text(strict).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(data(strict).styleCheck.unknown).toEqual([{ field: 'A:조각(0,0)', text: 'made up tag' }]);
    expect(a.slots[0][0].prompt).toBe('smile');
    expect(service.entries(s).past).toHaveLength(0);
    const guided = await call(deps, 'scene_prompt_edit', {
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
    const guided = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'B', revision: rb, target: 'piece_prompt', column: 0, row: 0, text: '긴 머리' }] });
    expect(guided.isError).toBeFalsy();
    expect(data(guided).styleCheck.aliases).toEqual([{ field: 'B:조각(0,0)', text: '긴 머리', canonical: 'long hair' }]);
    expect(data(guided).styleCheck.summary).toContain('긴 머리 → long hair');
    // ③ — 새로 생긴 구획만 본다(B 에 이미 쓴 「긴 머리」는 면제되므로 다른 칸에 쓴다)
    const ra = await revOf(deps, 'scene', 'A');
    const strict = await call(
      deps,
      'scene_prompt_edit',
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
      'scene_prompt_edit',
      { edits: [{ name: 'B', revision: await revOf(deps, 'scene', 'B'), target: 'piece_prompt', column: 0, row: 0, text: 'a girl walking in the rain' }] },
      { promptStyle: 'natural' },
    );
    expect(data(r).styleCheck).toMatchObject({ mode: 'natural', ok: true, checked: 0, unknown: [] });
  });
});

describe('preset_edit', () => {
  test('그림체·공용·추가 프롬프트·캐릭터 칸 = 1항목, 되돌리기 한 번으로 전부, 새 번호 = preset_read 의 번호', async () => {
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
    expect(past.map((e) => e.label)).toEqual(['에이전트: 사전 세팅 편집: 기본']);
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

describe('prompt_insert', () => {
  test('여러 씬(생성 + 단일 변형) = 1항목(「에이전트: 일괄 삽입 …」), 되돌리기 한 번으로 전부', async () => {
    const { service } = harness();
    const { s, a, b, single } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, 'prompt_insert', {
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
    const r = await call(deps, 'prompt_insert', { scenes: [{ name: 'E', revision: re }], text: 'sky', slot: 'new-column' });
    expect(r.isError).toBeFalsy();
    expect(empty.slots.map((col) => col.map((p) => p.prompt))).toEqual([[], ['sky']]);
    const out = await call(deps, 'prompt_insert', {
      scenes: [{ name: 'B', revision: await revOf(deps, 'scene', 'B') }],
      text: 'x',
      slot: 'column',
      column: 3,
    });
    expect(out.isError).toBe(true);
    expect(text(out)).toContain('넣을 곳이 하나도 없어');
    const missing = await call(deps, 'prompt_insert', { scenes: [{ name: '없음', revision: re }], text: 'x' });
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
      const r1 = await call(deps, 'scene_prompt_edit', {
        edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'v' }],
      });
      expect(data(r1).savedNow).toBeUndefined();
      expect(index.sessionService.flushAllNow).not.toHaveBeenCalled();
      hidden.mockReturnValue(true);
      const r2 = await call(deps, 'scene_prompt_edit', {
        edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'h' }],
      });
      expect(data(r2).savedNow).toBe(true);
      expect(index.sessionService.flushAllNow).toHaveBeenCalledTimes(1);
      // 바뀐 것이 없으면 저장도 없음
      await call(deps, 'scene_prompt_edit', {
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
    const viaGate = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] }, {
      write: { ...okWrite, editingScenes },
    });
    expect(text(viaGate)).toBe(editingSceneReason('A'));
    const viaSync = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
    expect(text(viaSync)).toBe(editingSceneReason('A'));
    const batch = await call(deps, 'prompt_insert', { scenes: [{ name: 'B', revision: rb }, { name: 'A', revision: ra }], text: 'night' });
    expect(text(batch)).toBe(editingSceneReason('A'));
    unchanged(s, service, before);
    const okB = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'B', revision: rb, target: 'piece_prompt', column: 0, row: 0, text: 'sitting' }] });
    expect(okB.isError).toBeFalsy();
    expect(b.slots[0][0].prompt).toBe('sitting');
    const okP = await call(deps, 'preset_edit', { revision: await presetRev(deps), edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] });
    expect(okP.isError).toBeFalsy();
    off();
    const after = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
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
    const r = await call(deps, 'scene_prompt_edit', {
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
    const r = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'piece_prompt', column: 0, row: 0, text: 'grin' }] });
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
    const onA = await call(deps, 'prompt_insert', { scenes: [{ name: 'A', revision: ra }], text: 'night' });
    expect(text(onA)).toBe(humanTypingSceneReason('A'));
    expect(a.slots[0][0].prompt).toBe('smile');
    const onB = await call(deps, 'prompt_insert', { scenes: [{ name: 'B', revision: await revOf(deps, 'scene', 'B') }], text: 'night' });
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
    const onM = await call(deps, 'scene_prompt_edit', {
      edits: [{ type: 'inpaint', name: 'M', revision: rm, target: 'preset_field', field: 'uc', text: 'x' }],
    });
    expect(text(onM)).toBe(humanTypingSceneReason('M'));
    flushSceneFieldEdit();
    // 변형 씬 편집 창의 사전 세팅 칸(PreSetEditor 의 setField 'edit') — 주인은 그 변형 씬
    setWorkflowField(s, { preset: single.preset }, 'preset', 'uc', 'lowres, x', { label: '사람 입력', mode: 'edit', service, ...noWatch });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'scene', type: 'inpaint', name: 'I' });
    const ri = await revOf(deps, 'inpaint', 'I');
    const onI = await call(deps, 'scene_prompt_edit', {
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
    const sc = await call(deps, 'scene_prompt_edit', {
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
    expect(text(await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] }))).toBe(HUMAN_TYPING);
    expect(text(await call(deps, 'prompt_insert', { scenes: [{ name: 'B', revision: rb }], text: 'x' }))).toBe(HUMAN_TYPING);
    const rp = await presetRev(deps);
    expect(text(await call(deps, 'preset_edit', { revision: rp, edits: [{ source: 'preset', field: 'uc', text: 'x' }] }))).toBe(HUMAN_TYPING);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    flushSceneFieldEdit();
    touchUndoEdit(s, 'piece|key', '조각 입력', adapter, { service, ...noWatch, owner: { kind: 'piece' } });
    expect(openSceneFieldEditOwner()).toEqual({ kind: 'piece' });
    const ok = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] });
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

// ── A3 파트 4: 고친 뒤 기록·알림·되돌리기 단추 ──

const tick = () => new Promise((r) => setTimeout(r, 0));

function recordingDeps(service: UndoService, sink: AgentActivityRecord[] | ((r: AgentActivityRecord) => void)) {
  const activity = typeof sink === 'function' ? sink : (r: AgentActivityRecord) => sink.push(r);
  return { ...agentRuntimeDeps(), writer: agentWriteOps({ service, activity }) } as AgentReadDeps;
}

function withoutSession(r: AgentActivityRecord) {
  const { session: _s, ...rest } = r;
  return rest;
}

describe('A3 파트 4 — 「에이전트가 한 일」 기록', () => {
  test('적용된 scene_prompt_edit = 한 건(이름표·바뀐 수·대상·그 호출의 되돌리기 항목 id), 글 전/후는 없음', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const recs: AgentActivityRecord[] = [];
    const deps = recordingDeps(service, recs);
    const r = await call(deps, 'scene_prompt_edit', {
      edits: [
        { name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'agent-new-negative' },
        { name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'piece_prompt', column: 0, row: 0, text: 'agent-new-piece' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(a.sceneUC).toBe('agent-new-negative');
    expect(recs).toHaveLength(1);
    const past = service.entries(s).past;
    expect(withoutSession(recs[0])).toEqual({
      project: '프로젝트',
      tool: 'scene_prompt_edit',
      label: '에이전트: 씬 프롬프트 편집: A',
      changedCount: 2,
      targets: ['A'],
      undoEntryId: past[past.length - 1].id,
    });
    expect(recs[0].session).toBe(s);
    const json = JSON.stringify(withoutSession(recs[0]));
    expect(json).not.toContain('agent-new');
    expect(json).not.toContain('blurry');
    expect(json).not.toContain('smile');
  });

  test('계획 모드 미리보기·거부(개정 번호·확인 모드·작성 방식)·바뀐 것 없음은 기록하지 않는다', async () => {
    const { service } = harness();
    const { a } = makeSession();
    const recs: AgentActivityRecord[] = [];
    const deps = recordingDeps(service, recs);
    const ra = await revOf(deps, 'scene', 'A');
    const plan = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    // call() 은 ctx.confirm 을 싣지 않는다 — 확인 실행기 없음 = 실행 안 함(확인 창 거부는 아래 「확인 모드」 묶음)
    const ask = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'x' }] }, { mode: 'confirm' });
    expect(ask.isError).toBe(true);
    expect(text(ask)).toBe(CONFIRM_UNAVAILABLE);
    const stale = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: 'r1.x.y', target: 'scene_negative', text: 'x' }] });
    expect(stale.isError).toBe(true);
    const strict = await call(
      deps,
      'scene_prompt_edit',
      { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'zzunknowntag' }] },
      { promptStyle: 'strict' },
    );
    expect(strict.isError).toBe(true);
    const same = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: ra, target: 'scene_negative', text: 'blurry' }] });
    expect(same.isError).toBeFalsy();
    expect(data(same).changedCount).toBe(0);
    expect(a.sceneUC).toBe('blurry');
    expect(recs).toEqual([]);
  });

  test('preset_edit·prompt_insert 도 한 건씩(도구 이름·이름표·바뀐 수·대상)', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const recs: AgentActivityRecord[] = [];
    const deps = recordingDeps(service, recs);
    const p = await call(deps, 'preset_edit', {
      revision: await presetRev(deps),
      edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }],
    });
    expect(p.isError).toBeFalsy();
    const b = await call(deps, 'prompt_insert', {
      scenes: [
        { name: 'A', revision: await revOf(deps, 'scene', 'A') },
        { name: 'B', revision: await revOf(deps, 'scene', 'B') },
      ],
      text: 'night',
    });
    expect(b.isError).toBeFalsy();
    const past = service.entries(s).past;
    expect(recs.map(withoutSession)).toEqual([
      {
        project: '프로젝트',
        tool: 'preset_edit',
        label: '에이전트: 사전 세팅 편집: 기본',
        changedCount: 1,
        targets: ['기본'],
        undoEntryId: past[0].id,
      },
      {
        project: '프로젝트',
        tool: 'prompt_insert',
        label: '에이전트: 일괄 삽입 2개 씬',
        changedCount: 4,
        targets: ['A', 'B'],
        undoEntryId: past[1].id,
      },
    ]);
  });

  test('기록·알림이 던져도 도구 결과는 정상(이미 고친 것은 그대로)', async () => {
    const { service } = harness();
    const { a } = makeSession();
    const deps = recordingDeps(service, () => {
      throw new Error('boom');
    });
    const r = await call(deps, 'scene_prompt_edit', {
      edits: [{ name: 'A', revision: await revOf(deps, 'scene', 'A'), target: 'scene_negative', text: 'agent' }],
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).ok).toBe(true);
    expect(a.sceneUC).toBe('agent');
  });

  test('기록 목록: 최근 것부터 최대 30건, 대상 이름은 짧게, 글 전/후 칸 없음', () => {
    let t = 0;
    const log = new AgentActivityLog(AGENT_ACTIVITY_MAX, () => ++t);
    for (let i = 0; i < 35; i++) {
      log.add({ project: 'P', tool: 'scene_prompt_edit', label: `에이전트: ${i}`, changedCount: 1, targets: ['x'.repeat(60), 'b', 'c', 'd', 'e', 'f', 'g'] });
    }
    expect(log.items).toHaveLength(30);
    expect(log.items[0].label).toBe('에이전트: 34');
    expect(log.items[29].label).toBe('에이전트: 5');
    expect(log.items[0].targets).toHaveLength(AGENT_ACTIVITY_TARGETS_MAX);
    expect(log.items[0].targets[0].length).toBeLessThanOrEqual(40);
    expect(Object.keys(log.items[0]).sort()).toEqual(['at', 'changedCount', 'id', 'label', 'project', 'targets', 'tool']);
  });

  test('작업 공간 범위의 기록(묶음 3 파트 3-2 — 세션 없음): 실행기는 넘겨받은 것만 그대로(프로젝트 스택 항목을 섞지 않음), 던져도 삼킴', () => {
    const { service } = harness();
    const ws: unknown[] = [];
    const project: unknown[] = [];
    const ops = agentWriteOps({ service, activity: (r) => project.push(r), workspaceActivity: (r) => ws.push(r) });
    ops.recordWorkspaceApplied({ tool: 'scene_manage', label: '에이전트: 만들기', project: 'P', undoEntryId: 3 });
    ops.recordWorkspaceApplied({ tool: 'scene_manage', label: '에이전트: 만들기 2' });
    expect(ws).toEqual([
      { tool: 'scene_manage', label: '에이전트: 만들기', project: 'P', undoEntryId: 3 },
      { tool: 'scene_manage', label: '에이전트: 만들기 2' },
    ]);
    expect(project).toEqual([]);
    const throwing = agentWriteOps({
      service,
      workspaceActivity: () => {
        throw new Error('x');
      },
    });
    expect(() => throwing.recordWorkspaceApplied({ tool: 'scene_manage', label: 'y' })).not.toThrow();
  });
});

describe('A3 파트 4 — 고친 직후 알림과 되돌리기 단추(실제 UndoService·실제 세션)', () => {
  function setup() {
    const { service, clock } = harness();
    const made = makeSession();
    const notes: { text: string; action?: ToastAction }[] = [];
    const state = { attended: true, attend: undefined as undefined | (() => void) };
    const notifier = createAgentActivityNotifier({
      attended: () => state.attended,
      onAttend: (l) => {
        state.attend = l;
        return () => {
          state.attend = undefined;
        };
      },
      notify: (text, action) => {
        notes.push(action ? { text, action } : { text });
      },
      curSession: () => appStateMock.curSession,
      service,
      flushEdit: () => {
        flushSceneFieldEdit();
      },
      undo: (x) => service.undo(x as Session),
    });
    const deps = recordingDeps(service, (r) => notifier.report(r));
    const edit = async (value: string, name = 'A') =>
      call(deps, 'scene_prompt_edit', { edits: [{ name, revision: await revOf(deps, 'scene', name), target: 'scene_negative', text: value }] });
    return { service, clock, ...made, notes, state, notifier, deps, edit };
  }

  test('창을 보고 있으면 바로 한 건 알림 + 단추, 누르면 보통 되돌리기 한 번으로 원래대로', async () => {
    const { s, a, notes, edit, service } = setup();
    await edit('agent');
    expect(notes).toHaveLength(1);
    expect(notes[0].text).toBe(AGENT_ACTIVITY_TEXT.single('씬 프롬프트 편집: A'));
    expect(notes[0].text).toBe('에이전트가 고쳤습니다 — 씬 프롬프트 편집: A');
    expect(notes[0].action!.label).toBe('되돌리기');
    notes[0].action!.run();
    await tick();
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
    expect(service.entries(s).future).toHaveLength(1);
    // 이미 되돌린 뒤 다시 누르면 실행하지 않고 안내
    notes[0].action!.run();
    await tick();
    expect(notes[notes.length - 1].text).toBe(AGENT_ACTIVITY_TEXT.alreadyUndone);
    expect(service.entries(s).future).toHaveLength(1);
  });

  test('창에 초점이 없으면 미뤘다가 초점을 받을 때 — 한 건이면 단추, 여러 건이면 합쳐 한 번(단추 없음)', async () => {
    const { notes, state, notifier, edit } = setup();
    state.attended = false;
    await edit('one');
    expect(notes).toHaveLength(0);
    expect(notifier.pendingCount()).toBe(1);
    // 초점 이벤트가 와도 아직 안 보고 있으면 그대로
    state.attend!();
    expect(notes).toHaveLength(0);
    state.attended = true;
    state.attend!();
    expect(notes).toHaveLength(1);
    expect(notes[0].action).toBeDefined();
    expect(state.attend).toBeUndefined();

    state.attended = false;
    await edit('two');
    await edit('three', 'B');
    await edit('four');
    expect(notes).toHaveLength(1);
    expect(notifier.pendingCount()).toBe(3);
    state.attended = true;
    state.attend!();
    expect(notes).toHaveLength(2);
    expect(notes[1].text).toBe(AGENT_ACTIVITY_TEXT.many(3));
    expect(notes[1].text).toContain('에이전트가 3건 고쳤습니다');
    expect(notes[1].action).toBeUndefined();
    expect(notifier.pendingCount()).toBe(0);
  });

  test('그 뒤에 사람의 편집이 있으면(닫힌 것·열린 편집 세션 모두) 실행하지 않고 안내', async () => {
    const { s, a, b, notes, edit, service, clock } = setup();
    await edit('agent');
    clock.t += 5000;
    setSceneField(s, b, 'sceneUC', 'human', '씬 전용 네거티브 편집: B', { service });
    notes[0].action!.run();
    await tick();
    expect(notes[1].text).toBe(AGENT_ACTIVITY_TEXT.notTop);
    expect(a.sceneUC).toBe('agent');
    expect(b.sceneUC).toBe('human');

    // 열린 편집 세션(입력 중) — 판정 전에 확정되어 맨 위가 사람의 것이 된다
    await service.undo(s); // 사람 편집 되돌림 → 맨 위가 다시 에이전트 항목
    await edit('agent2');
    touchSceneFieldEdit(s, b, ['sceneUC'], '사람 입력', { service, watch: () => () => {} });
    b.sceneUC = 'typing';
    const last = notes[notes.length - 1];
    last.action!.run();
    await tick();
    expect(notes[notes.length - 1].text).toBe(AGENT_ACTIVITY_TEXT.notTop);
    expect(a.sceneUC).toBe('agent2');
    expect(b.sceneUC).toBe('typing');
  });

  test('같은 이름표가 연달아 있어도 항목 id 로 정확히 판정', async () => {
    const { s, a, notes, edit, service } = setup();
    await edit('first');
    await edit('second');
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 씬 프롬프트 편집: A', '에이전트: 씬 프롬프트 편집: A']);
    notes[0].action!.run();
    await tick();
    expect(notes[2].text).toBe(AGENT_ACTIVITY_TEXT.notTop);
    expect(a.sceneUC).toBe('second');
    notes[1].action!.run();
    await tick();
    expect(a.sceneUC).toBe('first');
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('다른 프로젝트로 바뀐 뒤에는 실행하지 않고 안내', async () => {
    const { s, a, notes, edit, service } = setup();
    await edit('agent');
    const other = new Session();
    other.name = '다른';
    appStateMock.curSession = other;
    notes[0].action!.run();
    await tick();
    expect(notes[1].text).toBe(AGENT_ACTIVITY_TEXT.otherProject);
    expect(a.sceneUC).toBe('agent');
    expect(service.entries(s).past).toHaveLength(1);
    appStateMock.curSession = s;
  });
});

describe('확인 모드(ask) — 실제 쓰기 도구로(A3 파트 5)', () => {
  /** 확인 모드로 부른다 — ctx.confirm = 넣은 실행기, signal(선택). 다리가 하는 것과 같은 모양의 ctx. */
  function ask(deps: AgentReadDeps, name: string, args: unknown, confirm: (r: AgentConfirmRequest) => Promise<AgentConfirmAnswer>, signal?: AbortSignal) {
    return callEndpointAction(
      AGENT_ACTIONS,
      name,
      args,
      { platform: 'desktop', deps, write: okWrite, promptStyle: 'guided', confirm, ...(signal ? { signal } : {}) },
      'confirm',
      KINDS,
    );
  }
  const negEdit = (revision: string, t = 'x') => ({ edits: [{ name: 'A', revision, target: 'scene_negative', text: t }] });

  test('허용 → 실제로 고침(되돌리기 1항목·기록 1건), 확인 창 글 = 바뀔 내용(전 → 후)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const recs: AgentActivityRecord[] = [];
    const deps = recordingDeps(service, recs);
    const requests: AgentConfirmRequest[] = [];
    const r = await ask(deps, 'scene_prompt_edit', negEdit(await revOf(deps, 'scene', 'A')), async (req) => {
      requests.push(req);
      // 묻는 동안에는 아직 고치지 않았다
      expect(a.sceneUC).toBe('blurry');
      return 'allow';
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).preview).toBeUndefined();
    expect(a.sceneUC).toBe('x');
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 씬 프롬프트 편집: A']);
    expect(recs).toHaveLength(1);
    expect(requests).toHaveLength(1);
    expect(requests[0].tool).toBe('scene_prompt_edit');
    expect(requests[0].text).toBe(
      [
        '연결된 도구(에이전트)가 다음을 하려고 합니다.',
        '씬 1개의 프롬프트 1곳 편집',
        '· 「A」 씬 네거티브 — 「blurry」 → 「x」',
        '허용하면 바로 고치고, 되돌리기 한 번으로 돌아갑니다. 45초 안에 답하지 않으면 거부됩니다.',
      ].join('\n\n'),
    );
  });

  test('미리보기가 거부(개정 번호 불일치)면 묻지 않는다 — 값·기록 그대로', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const confirm = jest.fn(async () => 'allow' as const);
    const r = await ask(deps, 'scene_prompt_edit', negEdit('r1.x.y'), confirm);
    expect(r.isError).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
  });

  test.each([
    ['deny', CONFIRM_DENIED],
    ['timeout', confirmTimeoutText()],
    ['cancelled', CONFIRM_CANCELLED],
  ] as const)('답 %s → 값·되돌리기 기록·「한 일」 기록 불변', async (answer, message) => {
    const { service } = harness();
    const { s, a } = makeSession();
    const recs: AgentActivityRecord[] = [];
    const deps = recordingDeps(service, recs);
    const before = JSON.stringify(s.toJSON());
    const r = await ask(deps, 'scene_prompt_edit', negEdit(await revOf(deps, 'scene', 'A')), async () => answer);
    expect(r).toEqual({ content: [{ type: 'text', text: message }], isError: true });
    expect(a.sceneUC).toBe('blurry');
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(recs).toEqual([]);
  });

  test('경합: 「허용」 뒤 run 의 작성 방식 검사(await) 도중 main 의 취소가 오면 동기 구간에서 멈춘다(고치지 않음)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const recs: AgentActivityRecord[] = [];
    const base = recordingDeps(service, recs);
    const cancel = new AbortController();
    let armed = false;
    let abortedDuringRun = false;
    const deps: AgentReadDeps = {
      ...base,
      lookupTag: async (w: string) => {
        if (armed && !cancel.signal.aborted) {
          cancel.abort();
          abortedDuringRun = true;
        }
        return mockDict[w];
      },
    };
    const r = await ask(
      deps,
      'scene_prompt_edit',
      negEdit(await revOf(deps, 'scene', 'A'), 'smile'),
      async () => {
        armed = true;
        return 'allow';
      },
      cancel.signal,
    );
    expect(abortedDuringRun).toBe(true);
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(CONFIRM_CANCELLED);
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
    expect(recs).toEqual([]);
  });

  test('편집 자동에서도 취소된 호출은 고치지 않는다(시작 전 / 동기 구간)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const rev = await revOf(deps, 'scene', 'A');
    const gone = new AbortController();
    gone.abort();
    const call0 = (d: AgentReadDeps, signal: AbortSignal) =>
      callEndpointAction(AGENT_ACTIONS, 'scene_prompt_edit', negEdit(rev, 'smile'), { platform: 'desktop', deps: d, write: okWrite, promptStyle: 'guided', signal }, 'edit-auto', KINDS);
    expect(text(await call0(deps, gone.signal))).toBe(CONFIRM_CANCELLED);
    const mid = new AbortController();
    const r = await call0({ ...deps, lookupTag: async (w: string) => (mid.abort(), mockDict[w]) }, mid.signal);
    expect(text(r)).toBe(CONFIRM_CANCELLED);
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('preset_edit·prompt_insert 도 묻고, 허용이면 고친다(글에 바뀔 내용)', async () => {
    const { service } = harness();
    const { s, preset, a, b } = makeSession();
    const deps = depsWith(service);
    const texts: string[] = [];
    const allow = async (req: AgentConfirmRequest) => {
      texts.push(req.text);
      return 'allow' as const;
    };
    const p = await ask(deps, 'preset_edit', { revision: await presetRev(deps), edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] }, allow);
    expect(p.isError).toBeFalsy();
    expect(preset.frontPrompt).toBe('2girls');
    expect(texts[0]).toContain('사전 세팅 프롬프트 1칸 편집');
    expect(texts[0]).toMatch(/· 사전 세팅 .+ — 「1girl」 → 「2girls」/);
    const bi = await ask(
      deps,
      'prompt_insert',
      { scenes: [{ name: 'A', revision: await revOf(deps, 'scene', 'A') }, { name: 'B', revision: await revOf(deps, 'scene', 'B') }], text: 'night' },
      allow,
    );
    expect(bi.isError).toBeFalsy();
    expect(texts[1]).toContain('씬 2개에 「night」 일괄 삽입');
    expect(texts[1]).toContain('· 넣을 말: 「night」\n· 자리: 모든 조각의 뒤에\n· 대상 씬: 2개');
    expect(b.slots[0][0].prompt).toContain('night');
    expect(a.slots[0][0].prompt).toContain('night');
    expect(service.entries(s).past).toHaveLength(2);
  });
});

describe('확인 창 글 — 바뀐 부분이 보이게(describeTextChange, 2026-11-30 실기 지적)', () => {
  const base = '<에셋봇 프롬프트조각.eyes>, looking at viewer, arms at sides';
  test('긴 글 끝에 태그를 더하거나 빼면 그 태그가 보인다(앞머리만 잘라 전·후가 같아 보이지 않게)', () => {
    expect(describeTextChange(base + ',', base + ', smile')).toBe('더함 「smile」');
    expect(describeTextChange(base + ', smile', base)).toBe('뺌 「smile」');
    expect(describeTextChange(base + ', smile', base + ', parted lips, blush')).toBe('뺌 「smile」 / 더함 「parted lips」, 「blush」');
  });
  test('태그 하나를 다른 하나로 바꾸면 「전」 → 「후」, 여러 개는 넷까지 보이고 나머지는 개수', () => {
    expect(describeTextChange('1girl, smile', '1girl, frown')).toBe('「smile」 → 「frown」');
    expect(describeTextChange('a', 'a, b, c, d, e, f, g')).toBe('더함 「b」, 「c」, 「d」, 「e」 외 2개');
  });
  test('같은 태그가 여러 번이면 개수 차이만큼, 순서·쉼표·줄바꿈만 다르면 그렇게 적는다', () => {
    expect(describeTextChange('a, b, a', 'a, b')).toBe('뺌 「a」');
    expect(describeTextChange('a, b', 'b, a')).toBe('순서·쉼표·띄어쓰기만 바뀜');
    expect(describeTextChange('a, b', 'a,\nb')).toBe('줄바꿈·띄어쓰기만 바뀜');
    expect(describeTextChange('a,  b', 'a, b')).toBe('줄바꿈·띄어쓰기만 바뀜');
  });
  test('문장형 긴 글 안의 작은 고침은 바뀐 곳과 앞뒤 문맥을 보여 준다', () => {
    const before = 'A girl is standing in a quiet street at night while looking at the viewer';
    const after = 'A girl is standing in a quiet street at dawn while looking at the viewer';
    expect(describeTextChange(before, after)).toBe('「…street at night while loo…」 → 「…street at dawn while loo…」');
  });
  test('빈 칸에서·빈 칸으로', () => {
    expect(describeTextChange('', 'smile')).toBe('(빈 칸) → 「smile」');
    expect(describeTextChange('bad hands', '  ')).toBe('「bad hands」 → (빈 칸)');
  });
  test('확인 창 전체 글에 반영된다', () => {
    const t = buildAgentConfirmText({
      tool: 'scene_prompt_edit',
      summary: '씬 1개의 프롬프트 1곳 편집',
      preview: { changes: [{ name: 'standing', target: 'piece_prompt', column: 0, row: 0, before: base + ', smile', after: base }] },
    });
    expect(t).toContain('· 「standing」 1번째 열 1번째 조각 — 뺌 「smile」');
  });
});

describe('확인 창 글 만들기(buildAgentConfirmText — 순수)', () => {
  const foot = '허용하면 바로 고치고, 되돌리기 한 번으로 돌아갑니다. 45초 안에 답하지 않으면 거부됩니다.';
  test('scene_prompt_edit: 5줄까지, 나머지는 「외 N건」, 긴 글은 말줄임, 꺾쇠·따옴표는 글자 그대로', () => {
    const changes = Array.from({ length: 7 }, (_, i) => ({
      type: i === 6 ? 'inpaint' : 'scene',
      name: `S${i}`,
      target: 'piece_prompt',
      column: 0,
      row: i,
      changed: true,
      before: 'old',
      after: 'new',
    }));
    changes[0] = { ...changes[0], before: 'a'.repeat(40), after: '<b>"bad" & \'x\'</b>\n둘째 줄' } as any;
    changes[1] = { ...changes[1], target: 'piece_enabled', before: true, after: false } as any;
    const t = buildAgentConfirmText({ tool: 'scene_prompt_edit', summary: '씬 7개의 프롬프트 7곳 편집', preview: { changes } });
    expect(t).toBe(
      [
        '연결된 도구(에이전트)가 다음을 하려고 합니다.',
        '씬 7개의 프롬프트 7곳 편집',
        [
          `· 「S0」 1번째 열 1번째 조각 — 「${'a'.repeat(27)}…」 → 「<b>"bad" & 'x'</b> 둘째 줄」`,
          '· 「S1」 1번째 열 2번째 조각 켬끔 — 켬 → 끔',
          '· 「S2」 1번째 열 3번째 조각 — 「old」 → 「new」',
          '· 「S3」 1번째 열 4번째 조각 — 「old」 → 「new」',
          '· 「S4」 1번째 열 5번째 조각 — 「old」 → 「new」',
          '· 외 2건',
        ].join('\n'),
        foot,
      ].join('\n\n'),
    );
  });

  test('scene_prompt_edit: 바뀌지 않는 항목은 줄에서 빼고, 전부 같으면 「바뀌는 칸이 없습니다」 / 빈 글은 (빈 칸)', () => {
    const t = buildAgentConfirmText({
      tool: 'scene_prompt_edit',
      summary: 's',
      preview: {
        changes: [
          { type: 'scene', name: 'A', target: 'scene_negative', changed: false, before: 'x', after: 'x' },
          { type: 'inpaint', name: 'M', target: 'preset_field', field: 'uc', changed: true, before: 'bad', after: '' },
          { type: 'scene', name: 'A', target: 'character_prompt', index: 0, changed: true, before: 'boy', after: 'man' },
        ],
      },
    });
    expect(t).toContain('· 「M」(변형) 사전 세팅 uc — 「bad」 → (빈 칸)\n· 「A」 캐릭터 1 프롬프트 — 「boy」 → 「man」');
    expect(t).not.toContain('씬 네거티브');
    expect(
      buildAgentConfirmText({ tool: 'scene_prompt_edit', summary: 's', preview: { changes: [{ name: 'A', target: 'scene_negative', changed: false }] } }),
    ).toContain('바뀌는 칸이 없습니다(새 값이 지금 값과 같음).');
  });

  test('preset_edit: 출처·칸 이름·캐릭터 번호', () => {
    const t = buildAgentConfirmText({
      tool: 'preset_edit',
      summary: '사전 세팅 프롬프트 3칸 편집',
      preview: {
        changes: [
          { source: 'preset', field: 'frontPrompt', label: '앞 프롬프트', changed: true, before: '1girl', after: '2girls' },
          { source: 'preset', field: 'characterPrompts', label: '캐릭터 프롬프트', index: 0, part: 'uc', changed: true, before: 'bad hands', after: '' },
          { source: 'session', field: 'extraPrompt', label: '추가 프롬프트', changed: true, before: 'night', after: 'day' },
        ],
      },
    });
    expect(t).toBe(
      [
        '연결된 도구(에이전트)가 다음을 하려고 합니다.',
        '사전 세팅 프롬프트 3칸 편집',
        '· 사전 세팅 앞 프롬프트 — 「1girl」 → 「2girls」\n· 사전 세팅 캐릭터 프롬프트 1번 네거티브 — 「bad hands」 → (빈 칸)\n· 추가 프롬프트 — 「night」 → 「day」',
        foot,
      ].join('\n\n'),
    );
  });

  test('prompt_insert: 넣을 말·자리·대상 씬 수(+미리보기 요약)', () => {
    const t = buildAgentConfirmText({
      tool: 'prompt_insert',
      summary: '씬 3개에 「night」 일괄 삽입',
      preview: { insert: { text: 'night', position: 'prepend', slot: 'column', column: 1 }, scenes: [{}, {}, {}], summary: '3개 슬롯에 적용 예정' },
    });
    expect(t).toBe(
      [
        '연결된 도구(에이전트)가 다음을 하려고 합니다.',
        '씬 3개에 「night」 일괄 삽입',
        '· 넣을 말: 「night」\n· 자리: 2번째 열 조각의 앞에\n· 대상 씬: 3개\n· 3개 슬롯에 적용 예정',
        foot,
      ].join('\n\n'),
    );
    expect(
      buildAgentConfirmText({ tool: 'prompt_insert', summary: 's', preview: { insert: { text: 'x', position: 'append', slot: 'new-column' }, scenes: [{}] } }),
    ).toContain('· 자리: 새 열(뒤에 추가)');
  });
});

describe('다리 — main 의 취소 채널(A3 파트 5)', () => {
  afterEach(() => stopAgentBridgeForTest());

  test('확인 대기 중 취소가 오면 확인 실행기의 signal 이 abort 되고 「취소」로 답한다(값 그대로), 답한 뒤의 늦은 취소는 무해', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    let onCall: any;
    let onCancel: any;
    const sent: any[] = [];
    const backend = {
      agentStatus: async () => ({ available: true, enabled: true, state: 'on' as const }),
      agentBridgeReady: async () => {},
      onAgentToolCall: (cb: any) => ((onCall = cb), () => {}),
      onAgentToolCancel: (cb: any) => ((onCancel = cb), () => {}),
      agentSendToolResult: async (r: any) => {
        sent.push(r);
      },
    };
    let seen: AbortSignal | undefined;
    const confirm = (req: AgentConfirmRequest) =>
      new Promise<AgentConfirmAnswer>((resolve) => {
        seen = req.signal;
        req.signal?.addEventListener('abort', () => resolve('cancelled'));
      });
    const deps: AgentReadDeps = { ...depsWith(service), confirm };
    expect(await startAgentBridge({ backend, isMobile: false, getDeps: () => deps })).toBe(true);
    const rev = await revOf(deps, 'scene', 'A');
    onCall({
      id: 'c1',
      method: 'tools/call',
      params: { name: 'scene_prompt_edit', arguments: { edits: [{ name: 'A', revision: rev, target: 'scene_negative', text: 'x' }] } },
      context: { permissionMode: 'confirm', promptStyle: 'guided' },
    });
    for (let i = 0; i < 100 && !seen; i++) await new Promise((r) => setTimeout(r, 5));
    expect(seen).toBeDefined();
    expect(seen!.aborted).toBe(false);
    onCancel({ id: 'other' }); // 다른 호출의 취소는 상관없다
    expect(seen!.aborted).toBe(false);
    onCancel({ id: 'c1' });
    expect(seen!.aborted).toBe(true);
    for (let i = 0; i < 100 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect(sent).toEqual([{ id: 'c1', ok: true, result: { content: [{ type: 'text', text: CONFIRM_CANCELLED }], isError: true } }]);
    expect(a.sceneUC).toBe('blurry');
    expect(service.entries(s).past).toHaveLength(0);
    // 답을 보낸 뒤의 늦은 취소·이상한 모양은 아무 일도 하지 않는다
    expect(() => onCancel({ id: 'c1' })).not.toThrow();
    expect(() => onCancel(null)).not.toThrow();
  });
});

describe('개정 번호의 대체 값 "last_read"(2026-12-08)', () => {
  beforeEach(() => resetIssuedRevisionsForTest());

  test('scene_prompt_edit — 읽지 않았으면 거절, 읽은 뒤면 통과, 쓰기 결과의 새 번호로 이어서 통과, 사람이 고치면 거절', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const r0 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: 'last_read', target: 'scene_negative', text: 'x' }] });
    expect(r0.isError).toBe(true);
    expect(data(r0).problems[0].reason).toBe(REVISION_UNREAD);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    await revOf(deps, 'scene', 'A');
    const r1 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: 'last_read', target: 'scene_negative', text: 'x' }] });
    expect(r1.isError).toBeFalsy();
    expect(a.sceneUC).toBe('x');
    // 다시 읽지 않아도 쓰기 결과가 준 새 번호가 기억돼 있다
    const r2 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: 'last_read', target: 'scene_negative', text: 'y' }] });
    expect(r2.isError).toBeFalsy();
    expect(a.sceneUC).toBe('y');
    // 사람이 고치면 지금 번호를 내준 적이 없다
    a.sceneUC = '사람이 고침';
    const r3 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: 'last_read', target: 'scene_negative', text: 'z' }] });
    expect(data(r3).problems[0].reason).toBe(REVISION_UNREAD);
    expect(a.sceneUC).toBe('사람이 고침');
    // 긴 번호는 종전과 같다
    const fresh = await revOf(deps, 'scene', 'A');
    const r4 = await call(deps, 'scene_prompt_edit', { edits: [{ name: 'A', revision: fresh, target: 'scene_negative', text: 'w' }] });
    expect(r4.isError).toBeFalsy();
    expect(a.sceneUC).toBe('w');
  });

  test('preset_edit — preset_read 을 읽은 뒤 "last_read" 로 통과, 읽기 전엔 거절', async () => {
    const { service } = harness();
    const { preset } = makeSession();
    const deps = depsWith(service);
    const args = { revision: 'last_read', edits: [{ source: 'preset', field: 'frontPrompt', text: '2girls' }] };
    const r0 = await call(deps, 'preset_edit', args);
    expect(r0.isError).toBe(true);
    expect(preset.frontPrompt).toBe('1girl');
    await presetRev(deps);
    const r1 = await call(deps, 'preset_edit', args);
    expect(r1.isError).toBeFalsy();
    expect(preset.frontPrompt).toBe('2girls');
  });
});
