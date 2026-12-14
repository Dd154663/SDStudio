// AI 에이전트 — scene_write(생성 씬 여러 개의 내용 통째로 쓰기)를 실제 객체(Session·Scene)·실제 되돌리기 서비스(UndoService)·
// 실제 실행기 배선(agentWriteRuntime)으로 확인한다. 무거운 index.ts 는 mock(agentComboEdit.test.ts 와 같은 방식).
//   · 입력 거부(모양·모르는 칸·inpaint·겹친 이름·상한), 읽기 전용 칸은 무시
//   · 읽은 그대로 돌려주면 바뀐 것 없음, 여러 씬 = 되돌리기 1항목·되돌리기 한 번에 처음과 같음
//   · 개정 번호 하나라도 다르면 전부 거부, 계획 모드는 아무것도 바꾸지 않음, 캐릭터 방식 대입은 useSceneCharacterPrompts 함께
//   · 작성 방식 검사는 바뀐 글만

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

import { spy } from 'mobx';
import { InpaintScene, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { resetEditingScenesForTest } from '../sceneEditingRegistry';
import { getSceneCharacterPromptMode } from '../sceneCharacterPrompts';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import {
  SCENE_WRITE_DESCRIPTION,
  SCENE_WRITE_DEF,
  SCENE_WRITE_EMPTY_SLOTS_REASON,
  SCENE_WRITE_INPAINT_REASON,
  SCENE_WRITE_NOT_COMBO_REASON,
  SCENE_WRITE_PIECES_MAX,
  SCENE_WRITE_SCENE_IN_VARIANT_REASON,
  SCENE_WRITE_SEED_IN_VARIANT_REASON,
} from '../agent/agentSceneWrite';
import { ALL_OR_NOTHING_HEAD, REVISION_CHANGED, STYLE_REFUSED_HEAD } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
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
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };

// 실제 편집의 결과는 모델에게 전/후 글 없이 가고, 원래 결과는 화면 전용 상세(detail)에 있다 — 내용 검사는 상세로
const data = (r: any) => (typeof r.detail === 'string' ? JSON.parse(r.detail) : r.structuredContent) as any;
const text = (r: any) => r.content?.[0]?.text as string;

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

const piece = (prompt: string, id: string, extra: Record<string, unknown> = {}) =>
  PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id, ...extra } as any);

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-scene-write';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  s.presets = new Map<string, any[]>([['SDImageGen', [preset]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const a = new Scene();
  a.name = 'A';
  a.resolution = 'portrait';
  a.slots = [[piece('smile', 'a1', { characterPrompts: ['waving'], name: '표정' }), piece('cry', 'a2')], [piece('outdoors', 'a3')]];
  a.sceneUC = 'blurry';
  a.sceneSeed = 42;
  a.imageMap = ['1.png'];
  a.mains = ['1.png'];
  a.meta.set('seedGroup', 'g1');
  a.sceneCharacterPrompts = [{ id: 'c1', prompt: 'girl', uc: 'bad hands', position: { x: 0.2, y: 0.3 }, fromPreset: 'p1', order: 1 }];
  const b = new Scene();
  b.name = 'B';
  b.slots = [[piece('standing', 'b1')]];
  const e = new Scene();
  e.name = 'E';
  e.slots = [];
  s.addScene(a);
  s.addScene(b);
  s.addScene(e);
  const v = InpaintScene.fromJSON({
    type: 'inpaint',
    name: 'V',
    workflowType: 'SDI2I',
    resolution: 'portrait',
    slots: [],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDI2I').toJSON(), prompt: 'standing', image: 'v.png' },
  } as any)!;
  s.inpaints = new Map([['V', v]]);
  appStateMock.curSession = s;
  return { s, a, b, e };
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(deps: AgentReadDeps, args: unknown, opts: { mode?: AgentPermissionMode; promptStyle?: PromptStyleMode } = {}) {
  return callEndpointAction(
    AGENT_ACTIONS,
    'scene_write',
    args,
    { platform: 'desktop', deps, write: okWrite, ...(opts.promptStyle ? { promptStyle: opts.promptStyle } : {}) },
    opts.mode ?? 'edit-auto',
    KINDS,
  );
}

async function readItems(deps: AgentReadDeps, names: string[]): Promise<any[]> {
  return data(await runAgentTool('scene_read', { type: 'scene', names }, deps)).items;
}
const revOf = async (deps: AgentReadDeps, name: string) => (await readItems(deps, [name]))[0].revision as string;
const prompts = (sc: Scene) => sc.slots.map((c) => c.map((p) => p.prompt));

beforeEach(() => {
  for (const k of Object.keys(mockDict)) delete mockDict[k];
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('scene_write — 입력 검증', () => {
  test('모양이 틀린 입력·모르는 칸·inpaint·겹친 이름·상한은 거부하고 아무것도 바꾸지 않는다', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'A');
    const big = Array.from({ length: 50 }, () => ({ prompt: 'x' }));
    const cases: [unknown, RegExp | string][] = [
      [{ scenes: [] }, /1개 이상/],
      [{ scenes: [{ name: 'A' }] }, /revision가 필요합니다/],
      [{ scenes: [{ name: 'A', revision: ra, sceneSeed2: 1 }] }, /알 수 없는 칸 「sceneSeed2」 — 받는 칸: name, revision, slots/],
      [{ scenes: [{ name: 'A', revision: ra, type: 'inpaint' }] }, SCENE_WRITE_INPAINT_REASON],
      [{ scenes: [{ name: 'A', revision: ra }, { name: 'A', revision: ra }] }, /scenes\[0\]와 같은 씬/],
      [{ scenes: [{ name: 'A', revision: ra, slots: [['smile']] }] }, /slots\[0\]\[0\]는 객체여야/],
      [{ scenes: [{ name: 'A', revision: ra, slots: [[{ text: 'x' }]] }] }, /알 수 없는 칸 「text」/],
      [{ scenes: [{ name: 'A', revision: ra, slots: [[{ prompt: 'a' }], []] }] }, /slots\[1\]는 조각이 하나 이상/],
      [{ scenes: [{ name: 'A', revision: ra, slots: Array.from({ length: 21 }, () => [{ prompt: 'a' }]) }] }, /열 20개까지/],
      [{ scenes: [{ name: 'A', revision: ra, slots: [Array.from({ length: 51 }, () => ({ prompt: 'a' }))] }] }, /조각 50개까지/],
      [{ scenes: [{ name: 'A', revision: ra, sceneCharacterPrompts: [{ prompt: 'a', position: { x: 2, y: 0 } }] }] }, /0~1 사이/],
      [{ scenes: [{ name: 'A', revision: ra, sceneCharacterPrompts: Array.from({ length: 21 }, () => ({})) }] }, /항목 20개까지/],
      [{ scenes: [{ name: 'A', revision: ra, sceneCharacterPromptMode: 'both' }] }, /base·mix·scene 중 하나/],
      [
        { scenes: Array.from({ length: 3 }, (_, i) => ({ name: `S${i}`, revision: 'r', slots: Array.from({ length: 14 }, () => big) })) },
        new RegExp(`조각은 모두 ${SCENE_WRITE_PIECES_MAX}개까지`),
      ],
    ];
    for (const [args, pattern] of cases) {
      const r = await call(deps, args);
      expect(r.isError).toBe(true);
      if (typeof pattern === 'string') expect(text(r)).toContain(pattern);
      else expect(text(r)).toMatch(pattern);
    }
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('읽기 전용 칸(project·type scene·counts·meta·combination·missingPieces·useSceneCharacterPrompts)과 캐릭터의 fromPreset·order는 와도 무시(같은 sceneSeed는 바뀐 것 없음)', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, {
      scenes: [
        {
          name: 'A',
          revision: await revOf(deps, 'A'),
          project: '다른 이름',
          type: 'scene',
          counts: { images: 99 },
          meta: { seedGroup: 'zz' },
          combination: { total: 1 },
          missingPieces: [],
          useSceneCharacterPrompts: true,
          sceneSeed: 42,
          sceneUC: 'lowres',
          sceneCharacterPrompts: [{ id: 'c1', prompt: 'girl', uc: 'bad hands', position: { x: 0.2, y: 0.3 }, fromPreset: 'zz', order: 9 }],
        },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(a.sceneUC).toBe('lowres');
    expect([a.resolution, a.sceneSeed, a.meta.get('seedGroup'), !!a.useSceneCharacterPrompts]).toEqual(['portrait', 42, 'g1', false]);
    expect(a.sceneCharacterPrompts[0]).toMatchObject({ fromPreset: 'p1', order: 1 });
    expect(data(r).scenes).toEqual([
      { type: 'scene', name: 'A', revision: await revOf(deps, 'A'), changed: ['sceneUC'], columns: 2, pieces: 3 },
    ]);
    expect(service.entries(s).past).toHaveLength(1);
  });
});

describe('scene_write — 쓰기·되돌리기', () => {
  test('scene_read로 읽은 그대로 돌려주면 바뀐 것 없음(기록 없음) — 빈 조합 씬·null 캐릭터 방식 포함', async () => {
    const { s } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = JSON.stringify(s.toJSON());
    const items = await readItems(deps, ['A', 'B', 'E']);
    expect(items[0].sceneCharacterPromptMode).toBeNull();
    const r = await call(deps, { scenes: items });
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ changedCount: 0, unchangedCount: 3, undo: { label: null } });
    expect(data(r).scenes.map((x: any) => x.changed)).toEqual([[], [], []]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(recs).toHaveLength(0);
  });

  test('여러 씬을 한 번에 — 되돌리기 1항목, 되돌리기 한 번에 처음과 같다, 다시 실행으로 돌아온다', async () => {
    const { s, a, b } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = JSON.stringify(s.toJSON());
    const [ia, ib] = await readItems(deps, ['A', 'B']);
    const keepA1 = a.slots[0][0];
    const r = await call(deps, {
      scenes: [
        {
          ...ia,
          // a1 은 id 로 다시 쓰기(같은 객체), a2 는 뺌(사라짐), 새 조각 하나
          slots: [[{ ...ia.slots[0][0], prompt: 'smile, open mouth' }, { prompt: 'new piece' }], ia.slots[1]],
          sceneCharacterUC: 'ugly',
          sceneCharacterPrompts: [...ia.sceneCharacterPrompts, { prompt: 'boy' }],
        },
        { name: 'B', revision: ib.revision, sceneUC: 'lowres', sceneCharacterPromptMode: 'mix' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(prompts(a)).toEqual([['smile, open mouth', 'new piece'], ['outdoors']]);
    expect(a.slots[0][0]).toBe(keepA1);
    expect(a.slots[0][0]).toMatchObject({ name: '표정', characterPrompts: ['waving'] });
    expect(a.slots[0][1]).toBeInstanceOf(PromptPiece);
    expect(a.slots[0][1].id).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.sceneCharacterUC).toBe('ugly');
    expect(a.sceneCharacterPrompts).toHaveLength(2);
    expect(a.sceneCharacterPrompts[0]).toMatchObject({ id: 'c1', fromPreset: 'p1', order: 1 });
    expect(a.sceneCharacterPrompts[1]).toMatchObject({ prompt: 'boy', uc: '', enabled: true, position: { x: 0.5, y: 0.5 } });
    expect(b.sceneUC).toBe('lowres');
    expect(getSceneCharacterPromptMode(b)).toBe('mix');
    const label = UNDO_TEXT.agentSceneWrite(['A', 'B']);
    expect(label).toBe('에이전트: 씬 내용 쓰기 2개 씬');
    expect(UNDO_TEXT.agentSceneWrite(['A'])).toBe('에이전트: 씬 내용 쓰기: A');
    expect(service.entries(s).past.map((x) => x.label)).toEqual([label]);
    expect(data(r)).toMatchObject({ changedCount: 2, unchangedCount: 0, undo: { label } });
    expect(data(r).scenes[0]).toMatchObject({ name: 'A', changed: ['slots', 'sceneCharacterUC', 'sceneCharacterPrompts'], columns: 2, pieces: 3 });
    expect(data(r).scenes[1].changed).toEqual(['sceneUC', 'sceneCharacterPromptMode']);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'scene_write', label, changedCount: 2, targets: ['A', 'B'] });
    const after = JSON.stringify(s.toJSON());
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    await service.redo(s);
    expect(JSON.stringify(s.toJSON())).toBe(after);
  });

  test('개정 번호가 하나라도 다르면 전부 거부(바뀐 것 없음), 없는 씬·변형 씬 이름도 함께 보고', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'A');
    const rb = await revOf(deps, 'B');
    a.sceneUC = '사용자가 고침';
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, {
      scenes: [
        { name: 'B', revision: rb, sceneUC: 'x' },
        { name: 'A', revision: ra, sceneUC: 'y' },
        { name: 'V', revision: rb, sceneUC: 'z' },
        { name: 'Z', revision: rb, sceneUC: 'z' },
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r).startsWith(ALL_OR_NOTHING_HEAD)).toBe(true);
    const problems = data(r).problems;
    expect(problems.map((p: any) => p.item)).toEqual(['scenes[1] 「A」', 'scenes[2] 「V」', 'scenes[3] 「Z」']);
    expect(problems[0].reason).toBe(REVISION_CHANGED);
    expect(problems[1].reason).toContain(SCENE_WRITE_INPAINT_REASON);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('빈 조합으로 쓰기는 지금도 빈 조합인 씬만(바뀐 것 없음), 아니면 거부', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const ok = await call(deps, { scenes: [{ name: 'E', revision: await revOf(deps, 'E'), slots: [[]] }] });
    expect(ok.isError).toBeFalsy();
    expect(data(ok).changedCount).toBe(0);
    const bad = await call(deps, { scenes: [{ name: 'B', revision: await revOf(deps, 'B'), slots: [] }] });
    expect(bad.isError).toBe(true);
    expect(data(bad).problems[0].reason).toBe(SCENE_WRITE_EMPTY_SLOTS_REASON);
  });

  test('캐릭터 방식: 대입하면 useSceneCharacterPrompts도 함께(scene → true), 지금 유효한 방식과 같으면 바뀐 것 없음, null = 그대로', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    // 방식 미지정·useSceneCharacterPrompts false → 유효 방식 base
    const same = await call(deps, { scenes: [{ name: 'A', revision: await revOf(deps, 'A'), sceneCharacterPromptMode: 'base' }] });
    expect(data(same).changedCount).toBe(0);
    expect(a.sceneCharacterPromptMode).toBeUndefined();
    const keep = await call(deps, { scenes: [{ name: 'A', revision: await revOf(deps, 'A'), sceneCharacterPromptMode: null }] });
    expect(data(keep).changedCount).toBe(0);
    const r = await call(deps, { scenes: [{ name: 'A', revision: await revOf(deps, 'A'), sceneCharacterPromptMode: 'scene' }] });
    expect(r.isError).toBeFalsy();
    expect([a.sceneCharacterPromptMode, a.useSceneCharacterPrompts]).toEqual(['scene', true]);
    await call(deps, { scenes: [{ name: 'A', revision: await revOf(deps, 'A'), sceneCharacterPromptMode: 'mix' }] });
    expect([a.sceneCharacterPromptMode, a.useSceneCharacterPrompts]).toEqual(['mix', false]);
    expect(service.entries(s).past).toHaveLength(2);
    await service.undo(s);
    expect([a.sceneCharacterPromptMode, a.useSceneCharacterPrompts]).toEqual(['scene', true]);
    await service.undo(s);
    expect(a.sceneCharacterPromptMode).toBeUndefined();
    expect(!!a.useSceneCharacterPrompts).toBe(false);
  });

  test('다시 쓰는 조각의 enabled 원시값 보존 — 뜻이 같으면 undefined 그대로', async () => {
    const { a } = makeSession();
    a.slots[1][0].enabled = undefined as any;
    const deps = depsWith(makeService());
    const [ia] = await readItems(deps, ['A']);
    const r = await call(deps, { scenes: [{ name: 'A', revision: ia.revision, slots: [ia.slots[0], [{ ...ia.slots[1][0], prompt: 'indoors' }]] }] });
    expect(r.isError).toBeFalsy();
    expect(a.slots[1][0].prompt).toBe('indoors');
    expect(a.slots[1][0].enabled).toBeUndefined();
  });
});

describe('scene_write — 계획 모드·작성 방식 검사·정의', () => {
  test('계획 모드: 바뀔 칸과 크기만 답하고 값·기록은 그대로(MobX 변경 0)', async () => {
    const { s } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'A');
    const changes: string[] = [];
    const dispose = spy((ev: any) => {
      if (['update', 'add', 'delete', 'splice'].includes(ev.type)) changes.push(`${ev.type}:${ev.name}`);
    });
    let r: any;
    try {
      r = await call(deps, { scenes: [{ name: 'A', revision: ra, slots: [[{ prompt: 'one' }]], sceneUC: 'u' }] }, { mode: 'plan' });
    } finally {
      dispose();
    }
    expect(r.isError).toBeFalsy();
    expect(changes).toEqual([]);
    expect(data(r)).toMatchObject({ preview: true, changedCount: 1, unchangedCount: 0 });
    expect(data(r).scenes).toEqual([{ type: 'scene', name: 'A', revision: ra, changed: ['slots', 'sceneUC'], columns: 1, pieces: 1 }]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(recs).toHaveLength(0);
  });

  test('작성 방식 검사는 바뀐 글만 — 자리만 옮긴 조각·그대로 둔 칸은 검사하지 않고, 엄격에서 모르는 태그면 전부 거부', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    mockDict['smile'] = { word: 'smile', category: 0, redirect: 'null' };
    mockDict['night'] = { word: 'night', category: 0, redirect: 'null' };
    const [ia] = await readItems(deps, ['A']);
    // 옛 글(cry·outdoors 등 사전에 없는 글)은 자리만 옮기면 검사 대상이 아니다
    const moved = [[ia.slots[1][0], ia.slots[0][1]], [ia.slots[0][0], { prompt: 'night' }]];
    const good = await call(deps, { scenes: [{ name: 'A', revision: ia.revision, slots: moved }] }, { promptStyle: 'strict' });
    expect(good.isError).toBeFalsy();
    expect(data(good).styleCheck.checked).toBe(1);
    expect(prompts(a)).toEqual([['outdoors', 'cry'], ['smile', 'night']]);
    const before = JSON.stringify(s.toJSON());
    const r2 = await revOf(deps, 'A');
    const bad = await call(
      deps,
      { scenes: [{ name: 'A', revision: r2, sceneUC: 'made up tag', slots: [[{ prompt: 'outdoors' }]] }] },
      { promptStyle: 'strict' },
    );
    expect(bad.isError).toBe(true);
    expect(text(bad).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(data(bad).styleCheck.unknown).toEqual([{ field: 'A:씬 네거티브', text: 'made up tag' }]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('도구 정의: 이름·제목·종류·되돌리기, 설명 600자 이하, 항목에는 additionalProperties 없음', () => {
    expect(SCENE_WRITE_DEF).toMatchObject({ name: 'scene_write', title: '씬 내용 통째로 쓰기', kind: 'edit', humanConfirm: false, recovery: 'undo' });
    expect(SCENE_WRITE_DESCRIPTION.length).toBeLessThanOrEqual(600);
    const schema = SCENE_WRITE_DEF.inputSchema as any;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.scenes.items.additionalProperties).toBeUndefined();
    expect(schema.properties.scenes.items.required).toEqual(['name', 'revision']);
  });
});

// ── 빈 곳 메우기 1차 — 변형 씬(최상위 type 'inpaint') ──

describe('scene_write — 변형 씬(type: inpaint)', () => {
  function variant(name: string, workflowType: string, extra: Record<string, unknown>, preset: Record<string, unknown>) {
    return InpaintScene.fromJSON({
      type: 'inpaint',
      name,
      workflowType,
      resolution: 'portrait',
      slots: [],
      meta: {},
      imageMap: [],
      mains: [],
      ...extra,
      preset: { ...svc.buildPreset(workflowType).toJSON(), image: `${name}.png`, ...preset },
    } as any)!;
  }
  function makeVariants() {
    const base = makeSession();
    // 조합(미러) — 첫 조각과 preset.prompt 이중 보관(같은 글)
    const m = variant('M', 'SDMirror', { slots: [[{ prompt: 'mid', characterPrompts: [], enabled: true, id: 'm1' }], [{ prompt: 'x', characterPrompts: [], enabled: true, id: 'm2' }]] }, { prompt: 'mid', strength: 0.5 });
    // 조합 I2I 빈 조합 — 첫 조각 = preset.prompt
    const k = variant('K', 'SDI2I', { comboMode: 'shared' }, { prompt: 'base', strength: 0.4, noise: 0.1 });
    base.s.inpaints = new Map([
      ['V', base.s.inpaints.get('V')!],
      ['M', m],
      ['K', k],
    ]);
    return { ...base, m, k, v: base.s.inpaints.get('V') as InpaintScene };
  }
  async function vrevOf(deps: AgentReadDeps, name: string) {
    return data(await runAgentTool('scene_read', { type: 'inpaint', names: [name] }, deps)).items[0];
  }

  test('읽은 그대로 돌려주면 바뀐 것 없음(읽기 전용 칸·preset의 다른 칸은 무시, 조합 씬의 preset.prompt는 무시)', async () => {
    const { s } = makeVariants();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const items = await Promise.all(['V', 'M', 'K'].map((n) => vrevOf(deps, n)));
    const r = await call(deps, { type: 'inpaint', scenes: items });
    expect(r.isError).toBeFalsy();
    expect(data(r).changedCount).toBe(0);
    expect(data(r).unchangedCount).toBe(3);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('비조합 I2I: preset.prompt·uc·characterPrompts·strength·noise(0.01 반올림) — 1항목, 되돌리기 한 번에 처음과 같음', async () => {
    const { s, v } = makeVariants();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = JSON.stringify(s.toJSON());
    const it = await vrevOf(deps, 'V');
    const r = await call(deps, {
      type: 'inpaint',
      scenes: [
        {
          ...it,
          preset: {
            ...it.preset,
            prompt: 'sitting',
            uc: 'lowres',
            characterPrompts: [{ prompt: 'girl', uc: 'bad', position: { x: 0.1, y: 0.9 } }],
            strength: 0.333,
            noise: 0.2,
          },
        },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).type).toBe('inpaint');
    expect(data(r).scenes[0].changed).toEqual(['preset.prompt', 'preset.uc', 'preset.characterPrompts', 'preset.strength', 'preset.noise']);
    expect(v.preset.prompt).toBe('sitting');
    expect(v.preset.uc).toBe('lowres');
    expect(v.preset.strength).toBe(0.33);
    expect(v.preset.noise).toBe(0.2);
    expect(v.preset.characterPrompts).toHaveLength(1);
    expect(v.preset.characterPrompts[0]).toMatchObject({ prompt: 'girl', uc: 'bad', position: { x: 0.1, y: 0.9 }, enabled: true });
    expect(v.preset.image).toBe('v.png');
    const label = UNDO_TEXT.agentSceneWrite(['V']);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(recs[0].targets).toEqual(['V']);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('조합 씬: slots를 쓰면 첫 조각과 같던 preset.prompt도 함께(scene_prompt_edit와 같은 규칙), 빈 조합은 언제나 함께', async () => {
    const { s, m, k } = makeVariants();
    const service = makeService();
    const deps = depsWith(service);
    const im = await vrevOf(deps, 'M');
    const ik = await vrevOf(deps, 'K');
    const r = await call(deps, {
      type: 'inpaint',
      scenes: [
        { ...im, slots: [[{ id: 'm1', prompt: 'MID2' }], [{ id: 'm2', prompt: 'x' }, { prompt: 'y' }]] },
        { ...ik, slots: [[{ prompt: 'base2' }, { prompt: 'alt' }]] },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).scenes.map((x: any) => x.changed)).toEqual([
      ['slots', 'preset.prompt'],
      ['slots', 'preset.prompt'],
    ]);
    expect(m.slots[0][0].prompt).toBe('MID2');
    expect(m.slots[0][0].id).toBe('m1');
    expect(m.slots[1].map((p) => p.prompt)).toEqual(['x', 'y']);
    expect(m.preset.prompt).toBe('MID2');
    expect(k.slots[0].map((p) => p.prompt)).toEqual(['base2', 'alt']);
    expect(k.preset.prompt).toBe('base2');
    expect(service.entries(s).past).toHaveLength(1);
    // 첫 조각과 preset.prompt 가 다르면 preset.prompt 는 그대로
    m.preset.prompt = '따로';
    const im2 = await vrevOf(deps, 'M');
    const r2 = await call(deps, { type: 'inpaint', scenes: [{ ...im2, slots: [[{ id: 'm1', prompt: 'MID3' }], im2.slots[1]] }] });
    expect(data(r2).scenes[0].changed).toEqual(['slots']);
    expect(m.preset.prompt).toBe('따로');
  });

  test('거부: 비조합 씬의 slots 변경·조합 씬을 빈 조합으로·생성 전용 칸·item type scene·preset의 모르는 칸·범위 밖 강도·없는 씬', async () => {
    const { s } = makeVariants();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const iv = await vrevOf(deps, 'V');
    const im = await vrevOf(deps, 'M');
    let r = await call(deps, { type: 'inpaint', scenes: [{ name: 'V', revision: iv.revision, slots: [[{ prompt: 'a' }]] }] });
    expect(data(r).problems[0].reason).toBe(SCENE_WRITE_NOT_COMBO_REASON);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'M', revision: im.revision, slots: [] }] });
    expect(data(r).problems[0].reason).toBe(SCENE_WRITE_EMPTY_SLOTS_REASON);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'V', revision: iv.revision, sceneUC: 'x' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/preset/);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'V', revision: iv.revision, type: 'scene' }] });
    expect(text(r)).toContain(SCENE_WRITE_SCENE_IN_VARIANT_REASON);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'V', revision: iv.revision, preset: { promt: 'x' } }] });
    expect(data(r).problems[0].reason).toMatch(/알 수 없는 칸 「promt」 — 받는 칸: .*prompt/);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'V', revision: iv.revision, preset: { strength: 2 } }] });
    expect(data(r).problems[0].reason).toMatch(/0~1/);
    // 미러에는 노이즈 칸이 없다 — 읽기 모양에도 없으면 거부
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'M', revision: im.revision, preset: { noise: 0.2 } }] });
    expect(data(r).problems[0].reason).toMatch(/알 수 없는 칸 「noise」/);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'A', revision: iv.revision, preset: {} }] });
    expect(data(r).problems[0].reason).toContain(SCENE_WRITE_SCENE_IN_VARIANT_REASON);
    // 생성 씬 호출에 변형 씬 항목
    r = await call(deps, { scenes: [{ name: 'V', revision: iv.revision, type: 'inpaint' }] });
    expect(text(r)).toContain(SCENE_WRITE_INPAINT_REASON);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('계획 모드는 바꾸지 않음, 작성 방식 검사는 바뀐 글만(「씬:칸」 이름)', async () => {
    const { s } = makeVariants();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const iv = await vrevOf(deps, 'V');
    const r = await call(deps, { type: 'inpaint', scenes: [{ name: 'V', revision: iv.revision, preset: { uc: 'lowres', prompt: 'standing' } }] }, { mode: 'plan' });
    expect(data(r).preview).toBe(true);
    expect(data(r).scenes[0].changed).toEqual(['preset.uc']);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(SCENE_WRITE_DEF.targetScenes!({ type: 'inpaint', scenes: [], variants: [{ at: 0, name: 'V', revision: 'r' }] }, { platform: 'desktop', deps })).toEqual([
      { type: 'inpaint', name: 'V' },
    ]);
    expect(SCENE_WRITE_DESCRIPTION.length).toBeLessThanOrEqual(600);
  });
});

// ── 시드 두 곳(2026-12-06) — 생성 씬 sceneSeed·변형 씬 preset.seed ──

describe('scene_write — 씬 전용 시드 sceneSeed', () => {
  test('정하기·비우기(null)·생략(그대로)·같은 값(바뀐 것 없음) — 화면과 같은 저장 모양(비움 = 키 생략), 한 호출 = 1항목', async () => {
    const { s, a, b } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    // 정하기(여러 씬 + 다른 칸과 함께 = 1항목)
    let r = await call(deps, {
      scenes: [
        { name: 'A', revision: await revOf(deps, 'A'), sceneSeed: 0, sceneUC: 'lowres' },
        { name: 'B', revision: await revOf(deps, 'B'), sceneSeed: 4294967295 },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).scenes.map((x: any) => x.changed)).toEqual([['sceneUC', 'sceneSeed'], ['sceneSeed']]);
    expect([a.sceneSeed, b.sceneSeed]).toEqual([0, 4294967295]);
    expect(service.entries(s).past).toHaveLength(1);
    // 읽기에 보이고, 개정 번호가 바뀌었다
    const items = await readItems(deps, ['A', 'B']);
    expect(items.map((x) => x.sceneSeed)).toEqual([0, 4294967295]);
    // 같은 값 = 바뀐 것 없음(기록 없음), 생략 = 그대로
    r = await call(deps, { scenes: [{ name: 'A', revision: items[0].revision, sceneSeed: 0 }, { name: 'B', revision: items[1].revision, sceneUC: '' }] });
    expect(data(r).changedCount).toBe(0);
    expect(b.sceneSeed).toBe(4294967295);
    expect(service.entries(s).past).toHaveLength(1);
    // 비우기 — 화면 setSceneField(…, undefined)와 같이 키 생략
    r = await call(deps, { scenes: [{ name: 'B', revision: await revOf(deps, 'B'), sceneSeed: null }] });
    expect(data(r).scenes[0].changed).toEqual(['sceneSeed']);
    expect(b.sceneSeed).toBeUndefined();
    expect('sceneSeed' in b.toJSON()).toBe(false);
    expect((await readItems(deps, ['B']))[0]).not.toHaveProperty('sceneSeed');
    // 이미 빈 씬을 비우기 = 바뀐 것 없음
    r = await call(deps, { scenes: [{ name: 'B', revision: await revOf(deps, 'B'), sceneSeed: null }] });
    expect(data(r).changedCount).toBe(0);
    expect(service.entries(s).past).toHaveLength(2);
    await service.undo(s);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('같은 값을 옛 개정 번호로 두 번 = 두 번째는 거부(시드는 개정 번호의 재료)', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const ra = await revOf(deps, 'A');
    expect((await call(deps, { scenes: [{ name: 'A', revision: ra, sceneSeed: 7 }] })).isError).toBeFalsy();
    const again = await call(deps, { scenes: [{ name: 'A', revision: ra, sceneSeed: 8 }] });
    expect(again.isError).toBe(true);
    expect(data(again).problems[0].reason).toBe(REVISION_CHANGED);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('범위 밖·정수 아님 거부(받는 범위와 비우려면 null), 미리보기는 바꾸지 않음, 읽은 모양 그대로 = 바뀐 것 없음', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const ra = await revOf(deps, 'A');
    for (const bad of [-1, 4294967296, 1.5, '12', true]) {
      const r = await call(deps, { scenes: [{ name: 'A', revision: ra, sceneSeed: bad }] });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain('scenes[0]: sceneSeed는 0~4294967295 사이의 정수여야 합니다(비우려면 null).');
    }
    const plan = await call(deps, { scenes: [{ name: 'A', revision: ra, sceneSeed: 5 }] }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    expect(data(plan).scenes[0].changed).toEqual(['sceneSeed']);
    expect(a.sceneSeed).toBe(42);
    const items = await readItems(deps, ['A', 'B', 'E']);
    expect(items[0].sceneSeed).toBe(42);
    const same = await call(deps, { scenes: items });
    expect(data(same).changedCount).toBe(0);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('scene_write — 변형 씬 preset.seed', () => {
  function makeVariant(workflowType = 'SDI2I', preset: Record<string, unknown> = {}) {
    const base = makeSession();
    const w = InpaintScene.fromJSON({
      type: 'inpaint',
      name: 'W',
      workflowType,
      resolution: 'portrait',
      slots: [],
      meta: {},
      imageMap: [],
      mains: [],
      preset: { ...svc.buildPreset(workflowType).toJSON(), prompt: 'p', image: 'w.png', ...preset },
    } as any)!;
    base.s.inpaints = new Map([['W', w]]);
    return { ...base, w };
  }
  const vread = async (deps: AgentReadDeps) => data(await runAgentTool('scene_read', { type: 'inpaint', names: ['W'] }, deps)).items[0];

  test('정하기·비우기(null → undefined, 화면과 같음)·같은 값·생략, 다른 칸과 함께 1항목, 되돌리기 한 번에 처음과 같음', async () => {
    const { s, w } = makeVariant();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    // 새 사전 세팅의 시드는 null(정의의 처음 값) — 읽기에 그대로 나오고, 돌려주면 바뀐 것 없음
    const it = await vread(deps);
    expect(it.preset.seed).toBeNull();
    let r = await call(deps, { type: 'inpaint', scenes: [it] });
    expect(data(r).changedCount).toBe(0);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it.revision, preset: { seed: 123, uc: 'bad' } }] });
    expect(r.isError).toBeFalsy();
    expect(data(r).scenes[0].changed).toEqual(['preset.uc', 'preset.seed']);
    expect(w.preset.seed).toBe(123);
    expect(service.entries(s).past).toHaveLength(1);
    const it2 = await vread(deps);
    expect(it2.preset.seed).toBe(123);
    expect(it2.revision).not.toBe(it.revision);
    // 같은 값·생략 = 바뀐 것 없음
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it2.revision, preset: { seed: 123 } }] });
    expect(data(r).changedCount).toBe(0);
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it2.revision, preset: { uc: 'bad' } }] });
    expect(data(r).changedCount).toBe(0);
    // 비우기
    r = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it2.revision, preset: { seed: null } }] });
    expect(data(r).scenes[0].changed).toEqual(['preset.seed']);
    expect(w.preset.seed).toBeUndefined();
    expect(service.entries(s).past).toHaveLength(2);
    // 미리보기는 바꾸지 않음
    const it3 = await vread(deps);
    const plan = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it3.revision, preset: { seed: 9 } }] }, { mode: 'plan' });
    expect(data(plan).scenes[0].changed).toEqual(['preset.seed']);
    expect(w.preset.seed).toBeUndefined();
    await service.undo(s);
    expect(w.preset.seed).toBe(123);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('인페인트·미러에도 시드 칸이 있다(화면 「시드」 줄), 범위 밖·0·정수 아님 거부, 변형 씬 항목의 sceneSeed는 preset.seed를 가리킴', async () => {
    for (const wf of ['SDInpaint', 'SDMirror']) {
      const { w } = makeVariant(wf);
      const deps = depsWith(makeService());
      const it = await vread(deps);
      const r = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it.revision, preset: { seed: 5 } }] });
      expect(r.isError).toBeFalsy();
      expect(w.preset.seed).toBe(5);
    }
    const { s } = makeVariant();
    const service = makeService();
    const deps = depsWith(service);
    const before = JSON.stringify(s.toJSON());
    const it = await vread(deps);
    for (const bad of [0, -3, 4294967296, 2.5, '7']) {
      const r = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it.revision, preset: { seed: bad } }] });
      expect(r.isError).toBe(true);
      expect(data(r).problems[0].reason).toBe('scenes[0].preset: seed는 1~4294967295 사이의 정수여야 합니다(비우려면 null).');
    }
    const r = await call(deps, { type: 'inpaint', scenes: [{ name: 'W', revision: it.revision, sceneSeed: 5 }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(`scenes[0]: ${SCENE_WRITE_SEED_IN_VARIANT_REASON}`);
    expect(SCENE_WRITE_SEED_IN_VARIANT_REASON).toContain('preset.seed');
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('시드 칸이 없는 작업 종류: 읽기 모양에 있으면 무시, 없으면 거부(preset의 다른 칸과 같은 규칙)', async () => {
    const { s, w } = makeVariant();
    const service = makeService();
    const deps = depsWith(service);
    const it = await vread(deps);
    // 실행기에 시드 칸이 없는 작업 종류로 보이게(정의에서 seed 를 뺀 보기)
    const noSeed: AgentReadDeps = {
      ...deps,
      workflowDef: (t: string) => {
        const d = deps.workflowDef(t);
        return d ? { ...d, presetVars: d.presetVars.filter((v) => v.name !== 'seed') } : d;
      },
    };
    let r = await call(noSeed, { type: 'inpaint', scenes: [{ name: 'W', revision: it.revision, preset: { seed: 5 } }] });
    // 읽기 모양에 seed 가 있으니 무시
    expect(r.isError).toBeFalsy();
    expect(data(r).changedCount).toBe(0);
    expect(w.preset.seed).toBeNull();
    // 정의에 시드가 없는 종류의 읽기 모양에는 seed 가 없다 — toJSON 에서 빼 둔 보기로
    const orig = w.preset.toJSON.bind(w.preset);
    Object.defineProperty(w.preset, 'toJSON', {
      configurable: true,
      value: () => {
        const { seed: _drop, ...rest } = orig();
        return rest;
      },
    });
    const it2 = await vread(deps);
    expect(it2.preset).not.toHaveProperty('seed');
    r = await call(noSeed, { type: 'inpaint', scenes: [{ name: 'W', revision: it2.revision, preset: { seed: 5 } }] });
    expect(r.isError).toBe(true);
    expect(data(r).problems[0].reason).toMatch(/알 수 없는 칸 「seed」/);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('읽은 모양 그대로 쓰기·편집 결과 줄이기(2026-12-14 토큰 줄이기)', () => {
  test('가벼워진 상세(켜진 조각에는 enabled 없음)를 고쳐 그대로 넣어도 꺼진 조각은 꺼진 채 남고, 칸을 골라 읽은 번호도 쓰기에 통한다', async () => {
    const { a } = makeSession();
    a.slots[0][1].enabled = false;
    const deps = depsWith(makeService());
    const item = (await runAgentTool('scene_read', { names: ['A'] }, deps)).structuredContent!.items as any[];
    expect(item[0].slots[0][0]).not.toHaveProperty('enabled');
    item[0].slots[1][0].prompt = 'indoors';
    const r = await call(deps, { scenes: [item[0]] });
    expect(r.isError).toBeFalsy();
    expect(a.slots[0].map((p) => p.enabled)).toEqual([true, false]);
    expect(a.slots[1][0].prompt).toBe('indoors');
    expect([a.sceneUC, a.sceneSeed]).toEqual(['blurry', 42]);
    // 칸을 골라 읽어도 번호는 씬 전체 기준 — 네거티브만 읽고 네거티브만 쓴다
    const picked = ((await runAgentTool('scene_read', { names: ['A'], include: ['negative'] }, deps)).structuredContent!.items as any[])[0];
    expect(picked).not.toHaveProperty('slots');
    const full = ((await runAgentTool('scene_read', { names: ['A'] }, deps)).structuredContent!.items as any[])[0];
    expect(picked.revision).toBe(full.revision);
    expect((await call(deps, { scenes: [{ ...picked, sceneUC: 'lowres' }] })).isError).toBeFalsy();
    expect(a.sceneUC).toBe('lowres');
    expect(a.slots[1][0].prompt).toBe('indoors');
  });

  test('편집 결과: 모델에게 가는 글에는 전/후 글을 되풀이하지 않고 새 번호는 준다(화면 상세에는 남는다), 이어서 last_read로 쓴다', async () => {
    const { a } = makeSession();
    const deps = depsWith(makeService());
    const item = ((await runAgentTool('scene_read', { names: ['A'] }, deps)).structuredContent!.items as any[])[0];
    // 전/후 글을 싣던 도구(scene_prompt_edit)로 본다 — 전 글 'blurry'
    const r = await callEndpointAction(
      AGENT_ACTIONS,
      'scene_prompt_edit',
      { edits: [{ name: 'A', revision: item.revision, target: 'scene_negative', text: 'lowres' }] },
      { platform: 'desktop', deps, write: okWrite },
      'edit-auto',
      KINDS,
    );
    expect(r.isError).toBeFalsy();
    expect(a.sceneUC).toBe('lowres');
    expect(text(r)).not.toContain('blurry');
    expect((r as any).detail).toContain('blurry');
    expect(JSON.stringify(r.structuredContent)).toMatch(/"revision":"r1\./);
    // 결과에 실린 새 번호가 기억돼 다시 읽지 않고 이어서 쓴다
    expect((await call(deps, { scenes: [{ name: 'A', revision: 'last_read', sceneUC: 'next' }] })).isError).toBeFalsy();
    expect(a.sceneUC).toBe('next');
  });
});
