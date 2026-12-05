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
  SCENE_WRITE_PIECES_MAX,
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

const data = (r: any) => r.structuredContent as any;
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
  return data(await runAgentTool('scene_list', { type: 'scene', names }, deps)).items;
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
      [{ scenes: [{ name: 'A' }] }, /revision 가 필요합니다/],
      [{ scenes: [{ name: 'A', revision: ra, sceneSeed2: 1 }] }, /알 수 없는 칸 「sceneSeed2」 — 받는 칸: name, revision, slots/],
      [{ scenes: [{ name: 'A', revision: ra, type: 'inpaint' }] }, SCENE_WRITE_INPAINT_REASON],
      [{ scenes: [{ name: 'A', revision: ra }, { name: 'A', revision: ra }] }, /scenes\[0\] 와 같은 씬/],
      [{ scenes: [{ name: 'A', revision: ra, slots: [['smile']] }] }, /slots\[0\]\[0\] 는 객체여야/],
      [{ scenes: [{ name: 'A', revision: ra, slots: [[{ text: 'x' }]] }] }, /알 수 없는 칸 「text」/],
      [{ scenes: [{ name: 'A', revision: ra, slots: [[{ prompt: 'a' }], []] }] }, /slots\[1\] 는 조각이 하나 이상/],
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

  test('읽기 전용 칸(project·type scene·resolution·counts·meta·combination·missingPieces·useSceneCharacterPrompts·sceneSeed)과 캐릭터의 fromPreset·order 는 와도 무시', async () => {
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
          resolution: 'landscape',
          counts: { images: 99 },
          meta: { seedGroup: 'zz' },
          combination: { total: 1 },
          missingPieces: [],
          useSceneCharacterPrompts: true,
          sceneSeed: 1,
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
  test('scene_list 로 읽은 그대로 돌려주면 바뀐 것 없음(기록 없음) — 빈 조합 씬·null 캐릭터 방식 포함', async () => {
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
    a.sceneUC = '사람이 고침';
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

  test('캐릭터 방식: 대입하면 useSceneCharacterPrompts 도 함께(scene → true), 지금 유효한 방식과 같으면 바뀐 것 없음, null = 그대로', async () => {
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
    expect(AGENT_ACTIONS.defs.map((d) => d.name).slice(-3)).toEqual(['scene_write', 'character_preset_write', 'image_attach']);
  });
});
