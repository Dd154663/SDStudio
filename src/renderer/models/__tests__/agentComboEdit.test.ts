// AI 에이전트 A4 파트 2 — scene_slots_edit(조합 구조 편집)를 실제 객체(Session·Scene·InpaintScene·PromptPiece)·실제 되돌리기
// 서비스(UndoService)·실제 실행기 배선(agentWriteRuntime)으로 확인한다. 무거운 index.ts 는 mock(agentWriteTools.test.ts 와 같은 방식).
//   · 연산 각각·순서의 뜻·한 호출 = 되돌리기 1항목·전부 아니면 전무·개정 번호·빈 조합의 첫 조각·첫 조각 삭제 거부·열 사라짐
//   · 계획 모드(MobX spy 변경 0)·편집 창/입력 중 거부·작성 방식(엄격)·변형 씬·slots 말고는 안 바뀜
//   · 화면이 부르는 함수(comboSlotOps)와 도구의 결과가 같다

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

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { spy } from 'mobx';
import { v4 as uuidv4 } from 'uuid';
import { InpaintScene, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { editSceneFields, flushSceneFieldEdit, touchSceneFieldEdit } from '../sceneFieldUndo';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import {
  addPieceCharacterSlot,
  addSlotColumn,
  addSlotPiece,
  duplicateSlotPiece,
  moveSlotPiece,
  normalizeSlotPieceName,
  removePieceCharacterSlot,
  removeSlotPiece,
} from '../comboSlotOps';
import type { SlotPieceInit } from '../comboSlotOps';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { editingSceneReason } from '../agent/agentGate';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { COMBO_EDIT_DESCRIPTION, NOT_COMBO_VARIANT_COMBO_REASON } from '../agent/agentComboEdit';
import { EMPTY_COMBO_REASON } from '../agent/agentSceneEdit';
import {
  ALL_OR_NOTHING_HEAD,
  humanTypingSceneReason,
  REVISION_CHANGED,
  STYLE_REFUSED_HEAD,
} from '../agent/agentWriteShared';
import type { ActionKind, AgentConfirmRequest, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { PromptStyleMode } from '../agent/promptStyleCheck';
import type { AgentActivityRecord } from '../agentActivity';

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
  const service = new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
  return { service };
}

const piece = (prompt: string, id: string, extra: Record<string, unknown> = {}) =>
  PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id, ...extra } as any);

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-combo';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  s.presets = new Map<string, any[]>([['SDImageGen', [preset]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const a = new Scene();
  a.name = 'A';
  a.resolution = 'portrait';
  a.slots = [
    [piece('smile', 'a1', { characterPrompts: ['waving'], name: '표정' }), piece('cry', 'a2')],
    [piece('outdoors', 'a3')],
  ];
  a.sceneUC = 'blurry';
  a.sceneSeed = 42;
  a.imageMap = ['1.png'];
  a.mains = ['1.png'];
  a.meta.set('seedGroup', 'g1');
  const b = new Scene();
  b.name = 'B';
  b.slots = [[piece('standing', 'b1')]];
  const empty = new Scene();
  empty.name = 'E';
  empty.slots = [];
  const emptyCol = new Scene();
  emptyCol.name = 'E2';
  emptyCol.slots = [[]];
  s.addScene(a);
  s.addScene(b);
  s.addScene(empty);
  s.addScene(emptyCol);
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
  const comboEmpty = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'C',
    workflowType: 'SDI2I',
    comboMode: 'snapshot',
    resolution: 'portrait',
    slots: [],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDI2I').toJSON(), prompt: 'from preset', uc: 'lowres', image: 'z.png' },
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
    ['C', comboEmpty],
    ['I', single],
  ]);
  appStateMock.curSession = s;
  return { s, a, b, empty, emptyCol, mirror, comboEmpty, single };
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(
  deps: AgentReadDeps,
  args: unknown,
  opts: { mode?: AgentPermissionMode; promptStyle?: PromptStyleMode; name?: string } = {},
) {
  return callEndpointAction(
    AGENT_ACTIONS,
    opts.name ?? 'scene_slots_edit',
    args,
    { platform: 'desktop', deps, write: okWrite, ...(opts.promptStyle ? { promptStyle: opts.promptStyle } : {}) },
    opts.mode ?? 'edit-auto',
    KINDS,
  );
}

async function revOf(deps: AgentReadDeps, type: 'scene' | 'inpaint', name: string): Promise<string> {
  return data(await runAgentTool('scene_read', { type, names: [name] }, deps)).items[0].revision;
}

const prompts = (sc: { slots: PromptPiece[][] }) => sc.slots.map((c) => c.map((p) => p.prompt));
/** id 를 뺀 조합(화면 경로와 도구 경로 비교용) */
const shape = (sc: { slots: PromptPiece[][] }) =>
  sc.slots.map((c) => c.map((p) => ({ ...p.toJSON(), id: undefined })));

/** slots 말고 다른 칸 */
function otherFields(sc: any) {
  const j = sc.toJSON();
  const { slots: _slots, ...rest } = j;
  return JSON.stringify(rest);
}

beforeEach(() => {
  for (const k of Object.keys(mockDict)) delete mockDict[k];
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
});

afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('scene_slots_edit — 연산 각각', () => {
  test('열 추가·조각 추가(text)·복제·이름·캐릭터 칸 추가/삭제', async () => {
    const { service } = harness();
    const { a } = makeSession();
    const deps = depsWith(service);
    const r = await call(deps, {
      name: 'A',
      revision: await revOf(deps, 'scene', 'A'),
      ops: [
        { op: 'add_column', text: 'night' },
        { op: 'add_piece', column: 1, text: 'indoors' },
        { op: 'duplicate_piece', column: 0, row: 0 },
        { op: 'rename_piece', column: 0, row: 2, piece_name: '  웃음 ' },
        { op: 'add_character_slot', column: 0, row: 0 },
        { op: 'remove_character_slot', column: 0, row: 0, index: 0 },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(prompts(a)).toEqual([['smile', 'smile', 'cry'], ['outdoors', 'indoors'], ['night']]);
    expect(a.slots[0][1].name).toBe('표정 복사본');
    expect(a.slots[0][2].name).toBe('웃음');
    expect(a.slots[0][0].characterPrompts).toEqual(['']);
    expect(a.slots[0][1].characterPrompts).toEqual(['waving']);
    expect(a.slots[2][0].enabled).toBe(true);
    // 새 조각은 PromptPiece(화면과 같은 클래스)·새 id
    expect(a.slots[2][0]).toBeInstanceOf(PromptPiece);
    expect(a.slots[2][0].id).toMatch(/^[0-9a-f-]{36}$/);
    const d = data(r);
    expect(d.changedCount).toBe(6);
    expect(d.combination).toEqual({
      columns: [
        { index: 0, pieces: 3, enabled: 3 },
        { index: 1, pieces: 2, enabled: 2 },
        { index: 2, pieces: 1, enabled: 1 },
      ],
      total: 6,
    });
  });

  test('이동(다른 열로 — 비게 된 열은 사라짐)·삭제(마지막 조각이면 열도 사라짐)', async () => {
    const { service } = harness();
    const { a, b } = makeSession();
    const deps = depsWith(service);
    const r = await call(deps, {
      name: 'A',
      revision: await revOf(deps, 'scene', 'A'),
      ops: [{ op: 'move_piece', column: 1, row: 0, to_column: 0, to_row: 1 }],
    });
    expect(r.isError).toBeFalsy();
    expect(prompts(a)).toEqual([['smile', 'outdoors', 'cry']]);
    const r2 = await call(deps, {
      name: 'B',
      revision: await revOf(deps, 'scene', 'B'),
      ops: [{ op: 'add_column', text: 'x' }, { op: 'remove_piece', column: 1, row: 0 }],
    });
    expect(r2.isError).toBeFalsy();
    // 열 추가 → 그 열의 하나뿐인 조각 삭제 → 열이 사라져 처음과 같은 조합(바뀐 것 없음 — 되돌리기 기록 없음)
    expect(prompts(b)).toEqual([['standing']]);
    expect(data(r2).undo.label).toBeNull();
  });

  test('연산 순서의 뜻: 뒤 연산의 자리는 앞 연산이 끝난 뒤의 조합', async () => {
    const { service } = harness();
    const { a } = makeSession();
    const deps = depsWith(service);
    const r = await call(deps, {
      name: 'A',
      revision: await revOf(deps, 'scene', 'A'),
      ops: [
        { op: 'remove_piece', column: 0, row: 1 }, // cry 삭제
        { op: 'remove_piece', column: 1, row: 0 }, // outdoors 삭제 → 열 1 사라짐
        { op: 'add_piece', column: 0, text: 'grin' }, // smile 뒤
        { op: 'move_piece', column: 0, row: 1, to_column: 0, to_row: 0 }, // grin 을 앞으로
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(prompts(a)).toEqual([['grin', 'smile']]);
  });
});

describe('scene_slots_edit — 되돌리기·전부 아니면 전무·개정 번호', () => {
  test('한 호출 = 되돌리기 1항목(「에이전트: 조합 편집: A」), 한 번에 toJSON 이 처음과 같다, 새 번호 = 읽기 도구의 번호', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'scene', 'A');
    const r = await call(deps, {
      name: 'A',
      revision: ra,
      ops: [
        { op: 'add_column', text: 'night' },
        { op: 'remove_piece', column: 0, row: 1 },
        { op: 'move_piece', column: 1, row: 0, to_column: 0, to_row: 0 },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(UNDO_TEXT.agentComboEdit('A')).toBe('에이전트: 조합 편집: A');
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 조합 편집: A']);
    expect(data(r).undo.label).toBe('에이전트: 조합 편집: A');
    expect(data(r).scene).toEqual({ type: 'scene', name: 'A', revision: await revOf(deps, 'scene', 'A') });
    expect(data(r).scene.revision).not.toBe(ra);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('중간 연산이 틀리면 값·기록 그대로, 몇 번째 연산이 왜 안 되는지 답한다', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'scene', 'A');
    const cases: [unknown[], string, RegExp][] = [
      [[{ op: 'add_column' }, { op: 'remove_piece', column: 0, row: 0 }, { op: 'add_column' }], 'ops[1](2번째 연산) remove_piece', /첫 조각/],
      [[{ op: 'remove_piece', column: 1, row: 0 }, { op: 'add_piece', column: 1 }], 'ops[1](2번째 연산) add_piece', /열 1 이 없습니다\(그 연산 직전 조합 열 1개/],
      [[{ op: 'duplicate_piece', column: 0, row: 5 }], 'ops[0](1번째 연산) duplicate_piece', /행 5 가 없습니다/],
      [[{ op: 'move_piece', column: 0, row: 0, to_column: 1, to_row: 1 }], 'ops[0](1번째 연산) move_piece', /열 1 에 행 1 가 없습니다/],
      [[{ op: 'move_piece', column: 0, row: 1, to_column: 0, to_row: 1 }], 'ops[0](1번째 연산) move_piece', /같습니다/],
      [[{ op: 'remove_character_slot', column: 0, row: 0, index: 3 }], 'ops[0](1번째 연산) remove_character_slot', /캐릭터 칸 3 가 없습니다/],
    ];
    for (const [ops, item, reason] of cases) {
      const r = await call(deps, { name: 'A', revision: ra, ops });
      expect(r.isError).toBe(true);
      expect(text(r).startsWith(ALL_OR_NOTHING_HEAD)).toBe(true);
      expect(data(r).problems[0].item).toBe(item);
      expect(data(r).problems[0].reason).toMatch(reason);
    }
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('읽은 뒤 사람이 고치면 거부, 입력 검증(모르는 op·필요 칸 없음·쓰지 않는 칸)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    a.slots[0][0].prompt = '사람이 고침';
    const r = await call(deps, { name: 'A', revision: ra, ops: [{ op: 'add_column' }] });
    expect(data(r).problems[0].reason).toBe(REVISION_CHANGED);
    expect(a.slots).toHaveLength(2);
    expect(text(await call(deps, { name: 'A', revision: ra, ops: [{ op: 'explode' }] }))).toContain('op 는');
    expect(text(await call(deps, { name: 'A', revision: ra, ops: [{ op: 'add_piece' }] }))).toContain('column 가 필요합니다');
    expect(text(await call(deps, { name: 'A', revision: ra, ops: [{ op: 'add_column', column: 0 }] }))).toContain('column 를 쓰지 않습니다');
    expect(text(await call(deps, { name: 'A', revision: ra, ops: [{ op: 'remove_piece', column: 0, row: 1, text: 'x' }] }))).toContain(
      'text 를 쓰지 않습니다',
    );
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('slots 말고 다른 칸(해상도·시드·이미지 필드·meta·씬 이름·씬 네거티브)·다른 씬은 바뀌지 않는다', async () => {
    const { service } = harness();
    const { a, b, mirror } = makeSession();
    const deps = depsWith(service);
    const aOther = otherFields(a);
    const bAll = JSON.stringify(b.toJSON());
    const mOther = otherFields(mirror);
    const r1 = await call(deps, {
      name: 'A',
      revision: await revOf(deps, 'scene', 'A'),
      ops: [{ op: 'add_column', text: 'x' }, { op: 'remove_piece', column: 0, row: 1 }, { op: 'add_character_slot', column: 0, row: 0 }],
    });
    const r2 = await call(deps, {
      type: 'inpaint',
      name: 'M',
      revision: await revOf(deps, 'inpaint', 'M'),
      ops: [{ op: 'add_piece', column: 0, text: 'y' }, { op: 'move_piece', column: 0, row: 1, to_column: 0, to_row: 0 }],
    });
    expect(r1.isError).toBeFalsy();
    expect(r2.isError).toBeFalsy();
    expect(otherFields(a)).toBe(aOther);
    expect(JSON.stringify(b.toJSON())).toBe(bAll);
    // 변형 씬: 화면의 조합 에디터와 같이 slots 만 — 사전 세팅(preset.prompt 포함)은 그대로
    expect(otherFields(mirror)).toBe(mOther);
    expect(mirror.preset.prompt).toBe('mid');
    expect(prompts(mirror)).toEqual([['y', 'mid']]);
  });
});

describe('scene_slots_edit — 빈 조합·첫 조각', () => {
  test('생성 씬 [] · [[]] → 편집 창과 같은 빈 첫 조각을 먼저 만든다(첫 조각 만들기만 / 그 뒤 연산)', async () => {
    const { service } = harness();
    const { s, empty, emptyCol } = makeSession();
    const deps = depsWith(service);
    const re = await revOf(deps, 'scene', 'E');
    const re2 = await revOf(deps, 'scene', 'E2');
    const r1 = await call(deps, { name: 'E', revision: re, ops: [{ op: 'create_first_piece' }] });
    expect(r1.isError).toBeFalsy();
    expect(data(r1).firstPieceCreated).toBe(true);
    expect(empty.slots.map((c) => c.map((p) => p.toJSON()))).toEqual([[{ prompt: '', characterPrompts: [], id: empty.slots[0][0].id, enabled: undefined }]]);
    // 편집 창이 만든 것과 같은 모양이라 번호는 그대로
    expect(data(r1).scene.revision).toBe(re);
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 조합 편집: E']);
    const r2 = await call(deps, { name: 'E2', revision: re2, ops: [{ op: 'add_column', text: 'smile' }] });
    expect(r2.isError).toBeFalsy();
    expect(prompts(emptyCol)).toEqual([[''], ['smile']]);
    await service.undo(s);
    expect(emptyCol.slots.map((c) => c.length)).toEqual([0]);
    // 조각이 생긴 뒤에는 scene_prompt_edit 로 첫 조각의 글을 고친다(빈 조합 거부 문구가 scene_slots_edit 를 가리킴)
    expect(EMPTY_COMBO_REASON).toContain("scene_slots_edit 의 op 'create_first_piece'");
    const r3 = await call(
      deps,
      { edits: [{ name: 'E', revision: await revOf(deps, 'scene', 'E'), target: 'piece_prompt', column: 0, row: 0, text: 'grin' }] },
      { name: 'scene_prompt_edit' },
    );
    expect(r3.isError).toBeFalsy();
    expect(prompts(empty)).toEqual([['grin']]);
  });

  test('조각이 있으면 첫 조각 만들기는 아무것도 하지 않는다(기록 없음)', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(a.toJSON());
    const r = await call(deps, { name: 'A', revision: await revOf(deps, 'scene', 'A'), ops: [{ op: 'create_first_piece' }] });
    expect(r.isError).toBeFalsy();
    expect(data(r).changedCount).toBe(0);
    expect(JSON.stringify(a.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('조합 변형 [] → 조합 에디터 탭과 같은 첫 조각(사전 세팅 prompt·켬), 사전 세팅은 그대로', async () => {
    const { service } = harness();
    const { s, comboEmpty } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const rc = await revOf(deps, 'inpaint', 'C');
    const r = await call(deps, { type: 'inpaint', name: 'C', revision: rc, ops: [{ op: 'add_piece', column: 0, text: 'sitting' }] });
    expect(r.isError).toBeFalsy();
    expect(comboEmpty.slots.map((c) => c.map((p) => [p.prompt, p.enabled]))).toEqual([
      [
        ['from preset', true],
        ['sitting', true],
      ],
    ]);
    expect(comboEmpty.preset.prompt).toBe('from preset');
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('조합을 쓰지 않는 변형 씬은 거부', async () => {
    const { service } = harness();
    const { s, single } = makeSession();
    const deps = depsWith(service);
    const r = await call(deps, { type: 'inpaint', name: 'I', revision: await revOf(deps, 'inpaint', 'I'), ops: [{ op: 'add_column' }] });
    expect(r.isError).toBe(true);
    expect(data(r).problems[0].reason).toBe(NOT_COMBO_VARIANT_COMBO_REASON);
    expect(single.slots).toEqual([]);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('scene_slots_edit — 계획 모드·충돌·작성 방식', () => {
  test('계획 모드: 바뀔 연산과 조합 요약만, 값·기록 그대로(MobX spy 변경 0)', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'scene', 'A');
    const before = JSON.stringify(s.toJSON());
    const changes: string[] = [];
    const dispose = spy((ev: any) => {
      if (['update', 'add', 'delete', 'splice'].includes(ev.type)) changes.push(`${ev.type}:${ev.name}`);
    });
    let r: any;
    try {
      r = await call(
        deps,
        { name: 'A', revision: ra, ops: [{ op: 'add_column', text: 'night' }, { op: 'remove_piece', column: 0, row: 1 }] },
        { mode: 'plan' },
      );
    } finally {
      dispose();
    }
    expect(changes).toEqual([]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const d = data(r);
    expect(d.preview).toBe(true);
    expect(d.ops).toEqual([
      { at: 0, op: 'add_column', column: 2, text: 'night', changed: true },
      { at: 1, op: 'remove_piece', column: 0, row: 1, piece: 'cry', changed: true },
    ]);
    expect(d.combination.total).toBe(1);
    expect(d.scene.revision).toBe(ra);
  });

  test('편집 창에 열린 씬·그 씬에서 입력 중이면 거부(값·기록 그대로), 다른 씬 입력 중이면 통과', async () => {
    const { service } = harness();
    const { s, a, b } = makeSession();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const args = async () => ({ name: 'A', revision: await revOf(deps, 'scene', 'A'), ops: [{ op: 'add_column' }] });
    const off = registerEditingScene(a);
    expect(text(await call(deps, await args()))).toBe(editingSceneReason('A'));
    off();
    touchSceneFieldEdit(s, a, ['slots'], '사람 입력', { service, watch: () => () => {} });
    expect(text(await call(deps, await args()))).toBe(humanTypingSceneReason('A'));
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    flushSceneFieldEdit();
    touchSceneFieldEdit(s, b, ['slots'], '사람 입력', { service, watch: () => () => {} });
    const ok = await call(deps, await args());
    expect(ok.isError).toBeFalsy();
    expect(a.slots).toHaveLength(3);
  });

  test('작성 방식: 새 조각의 글만 검사 — 엄격에서 모르는 태그면 거부, 아는 태그면 통과', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    mockDict['smile'] = { word: 'smile', category: 0, redirect: 'null' };
    const ra = await revOf(deps, 'scene', 'A');
    const bad = await call(deps, { name: 'A', revision: ra, ops: [{ op: 'add_piece', column: 1, text: 'smile, made up tag' }] }, { promptStyle: 'strict' });
    expect(bad.isError).toBe(true);
    expect(text(bad).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(data(bad).styleCheck.unknown).toEqual([{ field: 'A:새 조각(ops[0])', text: 'made up tag' }]);
    expect(a.slots[1]).toHaveLength(1);
    expect(service.entries(s).past).toHaveLength(0);
    // 구조만 바꾸는 연산(기존 조각의 글 'cry' 등)은 검사하지 않는다
    const good = await call(
      deps,
      { name: 'A', revision: ra, ops: [{ op: 'add_piece', column: 1, text: 'smile' }, { op: 'duplicate_piece', column: 0, row: 1 }] },
      { promptStyle: 'strict' },
    );
    expect(good.isError).toBeFalsy();
    expect(data(good).styleCheck.checked).toBe(1);
  });

  test('고친 뒤 기록 한 건(도구 이름·이름표·바뀐 수·대상), 미리보기는 기록하지 않음', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const ra = await revOf(deps, 'scene', 'A');
    await call(deps, { name: 'A', revision: ra, ops: [{ op: 'add_column' }] }, { mode: 'plan' });
    expect(recs).toHaveLength(0);
    await call(deps, { name: 'A', revision: ra, ops: [{ op: 'add_column' }, { op: 'add_piece', column: 0 }] });
    expect(recs).toHaveLength(1);
    const past = service.entries(s).past;
    expect({ ...recs[0], session: undefined }).toEqual({
      session: undefined,
      project: '프로젝트',
      tool: 'scene_slots_edit',
      label: '에이전트: 조합 편집: A',
      changedCount: 2,
      targets: ['A'],
      undoEntryId: past[past.length - 1].id,
    });
  });
});

describe('화면과 같은 규칙 — 화면이 부르는 함수 경로와 도구 경로의 결과', () => {
  /** SceneEditor 가 하는 대로: editSlots(= editSceneFields(['slots'])) 안에서 comboSlotOps 함수를 부른다 */
  const makeSlotPiece = (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() });

  test('같은 일을 화면 경로(되돌리기 1항목씩)와 scene_slots_edit(1항목)로 하면 slots 가 같다', async () => {
    const { service } = harness();
    const { s } = makeSession();
    const deps = depsWith(service);
    // 화면 경로의 대상: A 의 사본 씬(같은 내용)
    const ui = Scene.fromJSON({ ...(s.scenes.get('A')!.toJSON() as any), name: 'A-ui' } as any) as Scene;
    s.addScene(ui);
    const edit = (label: string, f: () => void) => editSceneFields(s, ui, ['slots'], label, f, { service });
    edit(UNDO_TEXT.comboAddColumn('A-ui'), () => addSlotColumn(ui.slots, makeSlotPiece));
    edit(UNDO_TEXT.comboAddRow('A-ui'), () => addSlotPiece(ui.slots[1], makeSlotPiece));
    edit(UNDO_TEXT.comboDuplicatePiece('A-ui'), () => duplicateSlotPiece(ui.slots, { column: 0, row: 0 }, makeSlotPiece));
    edit(UNDO_TEXT.comboMovePiece('A-ui'), () => moveSlotPiece(ui.slots, { column: 1, row: 0 }, { column: 0, row: 2 }));
    edit(UNDO_TEXT.comboRemovePiece('A-ui'), () => removeSlotPiece(ui.slots, { column: 0, row: 3 }));
    edit(UNDO_TEXT.comboRenamePiece('A-ui'), () => {
      ui.slots[0][1].name = normalizeSlotPieceName(' 새 이름 ');
    });
    edit(UNDO_TEXT.comboPieceCharacter('A-ui'), () => addPieceCharacterSlot(ui.slots[0][0]));
    edit(UNDO_TEXT.comboPieceCharacter('A-ui'), () => removePieceCharacterSlot(ui.slots[0][0], 0));

    const a = s.scenes.get('A')!;
    const r = await call(deps, {
      name: 'A',
      revision: await revOf(deps, 'scene', 'A'),
      ops: [
        { op: 'add_column' },
        { op: 'add_piece', column: 1 },
        { op: 'duplicate_piece', column: 0, row: 0 },
        { op: 'move_piece', column: 1, row: 0, to_column: 0, to_row: 2 },
        { op: 'remove_piece', column: 0, row: 3 },
        { op: 'rename_piece', column: 0, row: 1, piece_name: ' 새 이름 ' },
        { op: 'add_character_slot', column: 0, row: 0 },
        { op: 'remove_character_slot', column: 0, row: 0, index: 0 },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(shape(a)).toEqual(shape(ui));
    expect(service.entries(s).past.filter((e) => e.label === '에이전트: 조합 편집: A')).toHaveLength(1);
  });
});

describe('확인 창 글·도구 정의', () => {
  test('연산을 사람이 읽는 줄로(5줄까지, 나머지는 「외 N건」), 바뀌지 않는 연산은 뺀다', () => {
    const t = buildAgentConfirmText({
      tool: 'scene_slots_edit',
      summary: '「A」 씬의 조합 구조 편집 7개 연산',
      preview: {
        firstPieceCreated: false,
        ops: [
          { at: 0, op: 'add_piece', column: 1, row: 1, text: 'smile', changed: true },
          { at: 1, op: 'remove_piece', column: 0, row: 2, piece: 'cry, tears', changed: true },
          { at: 2, op: 'create_first_piece', changed: false },
          { at: 3, op: 'move_piece', column: 0, row: 1, to_column: 1, to_row: 0, piece: 'grin', changed: true },
          { at: 4, op: 'rename_piece', column: 0, row: 0, piece_name: '웃음', name_before: '표정', changed: true },
          { at: 5, op: 'add_column', column: 2, text: '', changed: true },
          { at: 6, op: 'remove_character_slot', column: 0, row: 0, index: 0, piece: 'smile', character: 'waving', changed: true },
        ],
      },
      seconds: 45,
    });
    expect(t).toBe(
      [
        '연결된 도구(에이전트)가 다음을 하려고 합니다.',
        '「A」 씬의 조합 구조 편집 7개 연산',
        [
          '· 2번째 열에 조각 추가 「smile」',
          '· 1번째 열 3번째 조각 삭제(「cry, tears」)',
          '· 1번째 열 2번째 조각(「grin」)을 2번째 열 1번째 자리로 이동',
          '· 1번째 열 1번째 조각 이름 「표정」 → 「웃음」',
          '· 새 열(3번째)에 조각 추가 (빈 조각)',
          '· 외 1건',
        ].join('\n'),
        '허용하면 바로 고치고, 되돌리기 한 번으로 돌아갑니다. 45초 안에 답하지 않으면 거부됩니다.',
      ].join('\n\n'),
    );
    const first = buildAgentConfirmText({ tool: 'scene_slots_edit', summary: 's', preview: { firstPieceCreated: true, ops: [] }, seconds: 45 });
    expect(first).toContain('· 빈 조합에 첫 조각 만들기');
  });

  test('확인 모드: 미리보기로 글을 만들어 묻고, 허용하면 고친다', async () => {
    const { service } = harness();
    const { s, a } = makeSession();
    const deps = depsWith(service);
    const requests: AgentConfirmRequest[] = [];
    const r = await callEndpointAction(
      AGENT_ACTIONS,
      'scene_slots_edit',
      { name: 'A', revision: await revOf(deps, 'scene', 'A'), ops: [{ op: 'remove_piece', column: 0, row: 1 }] },
      {
        platform: 'desktop',
        deps,
        write: okWrite,
        confirm: async (req) => {
          requests.push(req);
          expect(a.slots[0]).toHaveLength(2);
          return 'allow';
        },
      },
      'confirm',
      KINDS,
    );
    expect(r.isError).toBeFalsy();
    expect(requests[0].text).toContain('· 1번째 열 2번째 조각 삭제(「cry」)');
    expect(prompts(a)).toEqual([['smile'], ['outdoors']]);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('설명: 읽기 → revision, 순서 규칙, scene_prompt_edit 안내, 공통 규칙은 서버 안내문, 스키마 금지 낱말 없음', () => {
    const def = AGENT_ACTIONS.find('scene_slots_edit')!;
    expect(def.kind).toBe('edit');
    expect(def.description).toBe(COMBO_EDIT_DESCRIPTION);
    // 2026-12-05 설명 다시 보기 — 개정 번호의 출처, 연산마다 쓰는 칸, 열이 사라지는 조건(앞 연산 뒤 기준은 서버 안내문의 공통 규칙)
    expect(def.description).toContain('revision = scene_read 의 names');
    expect(def.description).toContain('add_piece(column, text?)');
    expect(def.description).toContain('열의 마지막 조각을 지우면 열도 사라집니다');
    expect(def.description).toContain('글·켬끔은 scene_prompt_edit');
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('all or nothing');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('reverted with one undo in SDStudio');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('preview: true means nothing was changed - tell the user so');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain("Ops run in order, each seeing the earlier ops' results");
    expect(JSON.stringify(def.inputSchema) + def.description).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    const items = (def.inputSchema as any).properties.ops.items.properties;
    for (const prop of Object.values(items) as any[]) expect(['string', 'integer', 'boolean']).toContain(prop.type);
    expect(def.targetScenes!(def.parse({ type: 'inpaint', name: 'M', revision: 'r1.a.b', ops: [{ op: 'add_column' }] }), {} as any)).toEqual([
      { type: 'inpaint', name: 'M' },
    ]);
  });
});
