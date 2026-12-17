// AI 에이전트 A4 파트 3 — scene_manage(씬 목록 구성 편집)를 실제 객체(Session·Scene·InpaintScene)·실제 되돌리기 서비스(UndoService)·
// 실제 실행기 배선(agentWriteRuntime)으로 확인한다. 휴지통 이동·복원(씬 구조 서비스)만 가짜(메모리) — 실제 TrashService 를 거치는
// 되돌림은 undoSceneStructure.test.ts 가 지킨다. 무거운 index.ts 는 mock(agentComboEdit.test.ts 와 같은 방식).
//   · 연산 각각(add·duplicate·move·sort_by_name)·순서의 뜻·한 호출 = 되돌리기 1항목·되돌리기 한 번에 처음과 같음(새 씬은 휴지통행)
//   · 전부 아니면 전무·목록 번호 대조·이름 규칙·같은 이름(대소문자만 다른 이름 포함) 거부·계획 모드 불변·범위 밖 불변
//   · 화면이 부르는 함수 경로와 같은 결과

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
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
import { v4 as uuidv4 } from 'uuid';
import { genericSceneFromJSON, InpaintScene, PromptPiece, Scene, Session } from '../types';
import type { GenericScene } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit, touchSceneFieldEdit } from '../sceneFieldUndo';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import { recordSceneOrder } from '../sceneOrderUndo';
import { recordScenesCreated } from '../sceneStructureUndo';
import type { SceneStructureOps } from '../sceneStructureUndo';
import { nameSortMoves, newGenerationSceneJSON, newGenerationSceneJSONWithColumns, newSceneResolutionFields } from '../sceneArrange';
import { suggestFolderCopyName } from '../copyName';
import { createSceneSeedGroup, readSceneSeedGroup, setSceneSeedGroupSeed } from '../sceneSeedGroups';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { createRevisionOf } from '../agent/agentRevision';
import {
  ADD_COLUMN_PIECES_MAX,
  ADD_COLUMNS_MAX,
  ADD_INPAINT_REASON,
  ADD_PIECES_PER_CALL_MAX,
} from '../agent/agentSceneArrange';
import {
  ALL_OR_NOTHING_HEAD,
  CREATE_REVISION_NOT_ADD_ONLY,
  REVISION_LIST_CHANGED,
  REVISION_OTHER_PROJECT,
  STYLE_REFUSED_HEAD,
} from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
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

/** 메모리 휴지통(씬 구조 서비스의 가짜) — 휴지통행 = Map 에서 빼고 보관, 복원 = 다시 넣음 */
function fakeStructure() {
  const trash = new Map<string, GenericScene>();
  const ops: SceneStructureOps = {
    moveSceneToTrash: jest.fn(async (s: Session, sc: GenericScene) => {
      s.removeScene(sc.type, sc.name);
      trash.set(sc.name, sc);
      return sc.name;
    }),
    restoreScene: jest.fn(async (s: Session, slot: string) => {
      const sc = trash.get(slot)!;
      trash.delete(slot);
      s.addScene(sc);
      return sc;
    }),
    renameScene: jest.fn(async () => {}),
    renameInpaintScene: jest.fn(async () => true),
    getSceneBookmark: () => undefined,
    setSceneBookmark: jest.fn(async () => {}),
  };
  return { ops, trash };
}

const piece = (prompt: string, id: string) => PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id } as any);

function genScene(name: string, prompt: string): Scene {
  const sc = new Scene();
  sc.name = name;
  sc.resolution = 'landscape';
  sc.slots = [[piece(prompt, `${name}-1`)]];
  sc.sceneUC = `${name} uc`;
  sc.sceneSeed = 7;
  sc.imageMap = [`${name}.png`];
  sc.mains = [`${name}.png`];
  return sc;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-arrange';
  s.newSceneResolution = { resolution: 'custom', width: 640, height: 960 };
  for (const [n, p] of [
    ['C', 'night'],
    ['A', 'smile'],
    ['b', 'cry'],
  ]) {
    s.addScene(genScene(n, p));
  }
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
  const w = InpaintScene.fromJSON({ ...(v.toJSON() as any), name: 'W' } as any)!;
  s.inpaints = new Map([
    ['V', v],
    ['W', w],
  ]);
  appStateMock.curSession = s;
  return s;
}

function depsWith(service: UndoService, structureOps: SceneStructureOps, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, structureOps, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(deps: AgentReadDeps, args: unknown, opts: { mode?: AgentPermissionMode } = {}) {
  return callEndpointAction(AGENT_ACTIONS, 'scene_manage', args, { platform: 'desktop', deps, write: okWrite }, opts.mode ?? 'edit-auto', KINDS);
}

async function listRev(deps: AgentReadDeps, type: 'scene' | 'inpaint' = 'scene'): Promise<string> {
  return data(await runAgentTool('scene_read', { type, limit: 100 }, deps)).listRevision;
}

const names = (s: Session, type: 'scene' | 'inpaint' = 'scene') => s.getScenes(type).map((x) => x.name);
const sceneJson = (sc: GenericScene) => JSON.stringify(sc.toJSON());

beforeEach(() => {
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('scene_manage — 연산 각각', () => {
  test('add: 화면 「씬 추가」와 같은 처음 값(새 씬 기본 해상도·빈 조각 하나·켬)으로 맨 끝에', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: '  새 씬 ' }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['C', 'A', 'b', '새 씬']);
    const added = s.scenes.get('새 씬')!;
    expect(added).toBeInstanceOf(Scene);
    expect(added.resolution).toBe('custom');
    expect([added.resolutionWidth, added.resolutionHeight]).toEqual([640, 960]);
    expect(added.slots).toHaveLength(1);
    expect(added.slots[0][0]).toBeInstanceOf(PromptPiece);
    expect(added.slots[0][0].toJSON()).toEqual({ prompt: '', characterPrompts: [], enabled: true, id: added.slots[0][0].id });
    expect(added.slots[0][0].id).toMatch(/^[0-9a-f-]{36}$/);
    expect([added.imageMap, added.mains]).toEqual([[], []]);
    const d = data(r);
    expect(d.created).toEqual([{ name: '새 씬', revision: data(await runAgentTool('scene_read', { names: ['새 씬'] }, deps)).items[0].revision }]);
    expect(d.listRevision).toBe(await listRev(deps));
  });

  test('duplicate: 화면 「복제」와 같은 이름 규칙(「X 복사본」→「(2)」)·맨 끝·내용 그대로(toJSON 재역직렬화), new_name도 받음, 변형 씬도', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const before = sceneJson(s.scenes.get('A')!);
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'duplicate', name: 'A' }, { op: 'duplicate', name: 'A' }, { op: 'duplicate', name: 'b', new_name: 'B2' }],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['C', 'A', 'b', 'A 복사본', 'A 복사본 (2)', 'B2']);
    const copy = s.scenes.get('A 복사본')!;
    expect(copy).not.toBe(s.scenes.get('A'));
    expect(JSON.parse(sceneJson(copy))).toEqual({ ...JSON.parse(before), name: 'A 복사본' });
    expect(sceneJson(s.scenes.get('A')!)).toBe(before);
    const rv = await call(deps, { type: 'inpaint', list_revision: await listRev(deps, 'inpaint'), ops: [{ op: 'duplicate', name: 'V' }] });
    expect(rv.isError).toBeFalsy();
    expect(names(s, 'inpaint')).toEqual(['V', 'W', 'V 복사본']);
    expect((s.inpaints.get('V 복사본') as InpaintScene).preset.prompt).toBe('standing');
  });

  test('move(before·first·last)·sort_by_name(화면과 같은 비교 — localeCompare)', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    let r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'move', name: 'b', before: 'C' }] });
    expect(names(s)).toEqual(['b', 'C', 'A']);
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'move', name: 'b', to: 'last' }, { op: 'move', name: 'A', to: 'first' }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['A', 'C', 'b']);
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'sort_by_name' }] });
    expect(names(s)).toEqual(['A', 'b', 'C'].sort((x, y) => x.localeCompare(y)));
    expect(data(r).ops[0]).toMatchObject({ op: 'sort_by_name', changed: true });
  });

  test('순서의 뜻: 뒤 연산은 앞 연산이 끝난 뒤의 목록(앞에서 추가한 씬을 옮기고 복제)', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [
        { op: 'add', name: 'N' },
        { op: 'move', name: 'N', to: 'first' },
        { op: 'duplicate', name: 'N' },
        { op: 'move', name: 'N 복사본', before: 'A' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['N', 'C', 'N 복사본', 'A', 'b']);
    expect(data(r).created.map((c: any) => c.name)).toEqual(['N', 'N 복사본']);
  });
});

describe('scene_manage — add의 처음 내용(columns, 묶음 3 파트 3-9)', () => {
  test('순수 계산: 씬의 나머지 값은 「씬 추가」와 같고 slots만 열마다 조각 글로(켬·캐릭터 덧붙임 없음·조각마다 새 id)', () => {
    const res = newSceneResolutionFields({ resolution: 'custom', width: 640, height: 960 });
    let n = 0;
    const json = newGenerationSceneJSONWithColumns('새 씬', res, [['a'], ['b', '']], () => `id-${n++}`);
    const { slots, ...rest } = json;
    const { slots: _plain, ...plainRest } = newGenerationSceneJSON('새 씬', res, 'x');
    expect(rest).toEqual(plainRest);
    expect(slots).toEqual([
      [{ id: 'id-0', prompt: 'a', characterPrompts: [], enabled: true }],
      [
        { id: 'id-1', prompt: 'b', characterPrompts: [], enabled: true },
        { id: 'id-2', prompt: '', characterPrompts: [], enabled: true },
      ],
    ]);
  });

  test('columns를 주면 그 열·조각으로 시작한다(해상도 등은 빈 씬 추가와 같음), 한 호출에 빈 씬과 섞어도 된다', async () => {
    const s = makeSession();
    const deps = depsWith(makeService(), fakeStructure().ops);
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [
        { op: 'add', name: '조합 씬', columns: [['1girl, standing'], ['smile', 'angry', '']] },
        { op: 'add', name: '빈 씬' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['C', 'A', 'b', '조합 씬', '빈 씬']);
    const added = s.scenes.get('조합 씬')!;
    expect(added).toBeInstanceOf(Scene);
    expect(added.resolution).toBe('custom');
    expect([added.resolutionWidth, added.resolutionHeight]).toEqual([640, 960]);
    expect(added.slots.map((col) => col.map((p) => p.prompt))).toEqual([['1girl, standing'], ['smile', 'angry', '']]);
    const pieces = added.slots.flat();
    for (const p of pieces) {
      expect(p).toBeInstanceOf(PromptPiece);
      expect(p.toJSON()).toEqual({ prompt: p.prompt, characterPrompts: [], enabled: true, id: p.id });
      expect(p.id).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(new Set(pieces.map((p) => p.id)).size).toBe(4);
    expect([added.imageMap, added.mains]).toEqual([[], []]);
    // 빈 씬은 종전 그대로(빈 조각 하나)
    expect(s.scenes.get('빈 씬')!.slots.map((col) => col.map((p) => p.prompt))).toEqual([['']]);
    const d = data(r);
    // 결과의 revision 으로 다시 읽지 않고 이어 고칠 수 있다
    const detail = data(await runAgentTool('scene_read', { names: ['조합 씬'] }, deps)).items[0];
    expect(d.created[0]).toEqual({ name: '조합 씬', revision: detail.revision });
    // 글이 있는 조각 셋이 작성 방식 검사를 받았다 — checked 는 태그 수(1girl·standing·smile·angry), 빈 글 조각은 대상이 아님
    expect(d.styleCheck.checked).toBe(4);
  });

  test('되돌리기 한 번에 씬과 처음 내용이 함께 사라지고(휴지통행), 다시 실행하면 내용째 돌아온다 — 1항목', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops, trash } = fakeStructure();
    const deps = depsWith(service, ops);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'N', columns: [['a', 'b'], ['c']] }] });
    expect(r.isError).toBeFalsy();
    expect(service.entries(s).past).toHaveLength(1);
    const made = sceneJson(s.scenes.get('N')!);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(Array.from(trash.keys())).toEqual(['N']);
    expect(sceneJson(trash.get('N')!)).toBe(made);
    await service.redo(s);
    expect(sceneJson(s.scenes.get('N')!)).toBe(made);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('글이 없는 처음 내용(빈 글 조각만)은 작성 방식 검사 보고를 싣지 않는다, columns 없는 호출의 결과 모양은 종전 그대로', async () => {
    makeSession();
    const deps = depsWith(makeService(), fakeStructure().ops);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'N', columns: [[''], ['', '']] }] });
    expect(r.isError).toBeFalsy();
    expect('styleCheck' in data(r)).toBe(false);
    const plain = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'M' }] });
    expect('styleCheck' in data(plain)).toBe(false);
  });

  test('엄격한 작성 방식이면 사전에 없는 태그가 든 처음 내용은 거부(아무것도 만들지 않음), 계획 모드는 미리보기만', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const before = JSON.stringify(s.toJSON());
    const args = { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'N', columns: [['made up tag']] }] };
    const strict = await callEndpointAction(
      AGENT_ACTIONS,
      'scene_manage',
      args,
      { platform: 'desktop', deps, write: okWrite, promptStyle: 'strict' },
      'edit-auto',
      KINDS,
    );
    expect(strict.isError).toBe(true);
    expect(text(strict).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);

    const plan = await call(deps, args, { mode: 'plan' });
    expect(plan.isError).toBeFalsy();
    const d = data(plan);
    expect(d.preview).toBe(true);
    expect(d.created).toEqual(['N']);
    expect(d.styleCheck.checked).toBe(1);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('거부: 모양이 틀림·빈 열·글자 아님·상한·다른 연산에 columns·변형 씬 — 모두 아무것도 바꾸지 않는다', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const before = JSON.stringify(s.toJSON());
    const rev = await listRev(deps);
    const refused = async (ops: unknown[], type?: 'inpaint') => {
      const r = await call(deps, { ...(type ? { type } : {}), list_revision: type ? await listRev(deps, type) : rev, ops });
      expect(r.isError).toBe(true);
      expect(JSON.stringify(s.toJSON())).toBe(before);
    };
    await refused([{ op: 'add', name: 'N', columns: [] }]);
    await refused([{ op: 'add', name: 'N', columns: 'a, b' }]);
    await refused([{ op: 'add', name: 'N', columns: [['a'], []] }]);
    await refused([{ op: 'add', name: 'N', columns: ['a', 'b'] }]);
    await refused([{ op: 'add', name: 'N', columns: [['a', 1]] }]);
    await refused([{ op: 'add', name: 'N', columns: [['x'.repeat(8001)]] }]);
    await refused([{ op: 'add', name: 'N', columns: Array.from({ length: ADD_COLUMNS_MAX + 1 }, () => ['a']) }]);
    await refused([{ op: 'add', name: 'N', columns: [Array.from({ length: ADD_COLUMN_PIECES_MAX + 1 }, () => 'a')] }]);
    const full = () => [Array.from({ length: ADD_COLUMN_PIECES_MAX }, () => '')];
    const adds = Math.floor(ADD_PIECES_PER_CALL_MAX / ADD_COLUMN_PIECES_MAX) + 1;
    await refused(Array.from({ length: adds }, (_, i) => ({ op: 'add', name: `N${i}`, columns: full() })));
    await refused([{ op: 'duplicate', name: 'A', columns: [['a']] }]);
    await refused([{ op: 'add', name: 'N', columns: [['a']] }], 'inpaint');
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('scene_manage — 되돌리기·전부 아니면 전무·목록 번호', () => {
  test('한 호출 = 1항목, 되돌리기 한 번에 처음과 같다(새 씬은 휴지통행), 다시 실행으로 돌아온다', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops, trash } = fakeStructure();
    const deps = depsWith(service, ops);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [
        { op: 'add', name: 'N' },
        { op: 'duplicate', name: 'A' },
        { op: 'move', name: 'N', to: 'first' },
        { op: 'sort_by_name' },
      ],
    });
    expect(r.isError).toBeFalsy();
    const after = names(s);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    // 추가·복제한 씬의 되돌림 = 휴지통행(Map 에서 직접 빼지 않음 — 기존 recordScenesCreated 의 기록)
    expect((ops.moveSceneToTrash as jest.Mock).mock.calls.map((c) => c[1].name).sort()).toEqual(['A 복사본', 'N']);
    expect(Array.from(trash.keys()).sort()).toEqual(['A 복사본', 'N']);
    await service.redo(s);
    expect(names(s)).toEqual(after);
  });

  test('중간 연산이 틀리면 값·기록 그대로(없는 씬·같은 이름·대소문자만 다름·이름 규칙·변형 씬 추가·자기 앞)', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    const before = JSON.stringify(s.toJSON());
    const rev = await listRev(deps);
    const cases: unknown[][] = [
      [{ op: 'add', name: 'X' }, { op: 'move', name: 'Z', to: 'first' }],
      [{ op: 'add', name: 'X' }, { op: 'add', name: 'X' }],
      [{ op: 'add', name: 'a' }],
      [{ op: 'add', name: 'c.' }],
      [{ op: 'add', name: 'a:b' }],
      [{ op: 'add', name: '.trash' }],
      [{ op: 'add', name: 'CON' }],
      [{ op: 'duplicate', name: 'A', new_name: 'C' }],
      [{ op: 'move', name: 'A', before: 'A' }],
    ];
    for (const o of cases) {
      const r = await call(deps, { list_revision: rev, ops: o });
      expect(r.isError).toBe(true);
      expect(text(r).startsWith(ALL_OR_NOTHING_HEAD)).toBe(true);
    }
    const rv = await call(deps, { type: 'inpaint', list_revision: await listRev(deps, 'inpaint'), ops: [{ op: 'add', name: 'Q' }] });
    expect(data(rv).problems[0].reason).toBe(ADD_INPAINT_REASON);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('자동 복제 이름이 대소문자만 다른 씬과 겹치면 거부', async () => {
    const s = makeSession();
    s.addScene(genScene('a 복사본', 'x'));
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'duplicate', name: 'A' }] });
    expect(r.isError).toBe(true);
  });

  test('목록 번호: 읽은 뒤 사람이 씬을 더하거나 순서를 바꾸면 거부, 다른 프로젝트·모양 다름', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const rev = await listRev(deps);
    // 변형 씬 목록 번호는 생성 씬 목록에 쓸 수 없다(재료에 종류가 들어감)
    expect(data(await call(deps, { list_revision: await listRev(deps, 'inpaint'), ops: [{ op: 'sort_by_name' }] })).problems[0].reason).toBe(
      REVISION_LIST_CHANGED,
    );
    s.moveScene(s.scenes.get('b')!, 0);
    const r = await call(deps, { list_revision: rev, ops: [{ op: 'add', name: 'X' }] });
    expect(data(r).problems[0].reason).toBe(REVISION_LIST_CHANGED);
    expect(s.scenes.has('X')).toBe(false);
    const other = rev.replace(/^r1\.[0-9a-z]+\./, 'r1.zzz.');
    expect(data(await call(deps, { list_revision: other, ops: [{ op: 'sort_by_name' }] })).problems[0].reason).toBe(REVISION_OTHER_PROJECT);
    expect((await call(deps, { list_revision: rev, ops: [{ op: 'move', name: 'A' }] })).isError).toBe(true);
    expect((await call(deps, { list_revision: rev, ops: [{ op: 'add' }] })).isError).toBe(true);
    expect((await call(deps, { list_revision: rev, ops: [{ op: 'sort_by_name', name: 'A' }] })).isError).toBe(true);
  });

  test('범위 밖은 그대로: 다른 종류의 목록·기존 씬의 내용(이미지 필드·시드·해상도 포함)', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const inpaintsBefore = s.getScenes('inpaint').map(sceneJson);
    const scenesBefore = Object.fromEntries(s.getScenes('scene').map((x) => [x.name, sceneJson(x)]));
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'add', name: 'N' }, { op: 'duplicate', name: 'C' }, { op: 'sort_by_name' }, { op: 'move', name: 'C', to: 'last' }],
    });
    expect(r.isError).toBeFalsy();
    expect(s.getScenes('inpaint').map(sceneJson)).toEqual(inpaintsBefore);
    for (const [n, j] of Object.entries(scenesBefore)) expect({ n, j: sceneJson(s.scenes.get(n)!) }).toEqual({ n, j });
  });
});

describe('scene_manage — 계획 모드·충돌·기록', () => {
  test('계획 모드: 바뀔 연산과 새 이름만, 값·기록 그대로(MobX spy 변경 0)', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    const rev = await listRev(deps);
    const before = JSON.stringify(s.toJSON());
    const changes: string[] = [];
    const dispose = spy((ev: any) => {
      if (['update', 'add', 'delete', 'splice'].includes(ev.type)) changes.push(`${ev.type}:${ev.name}`);
    });
    let r: any;
    try {
      r = await call(deps, { list_revision: rev, ops: [{ op: 'add', name: 'N' }, { op: 'duplicate', name: 'A' }, { op: 'sort_by_name' }] }, { mode: 'plan' });
    } finally {
      dispose();
    }
    expect(changes).toEqual([]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const d = data(r);
    expect(d.preview).toBe(true);
    expect(d.created).toEqual(['N', 'A 복사본']);
    expect(d.listRevision).toBe(rev);
    expect(d.ops[0]).toMatchObject({ op: 'add', name: 'N', changed: true });
  });

  test('편집 창에 열린 씬이 있어도 순서·복제는 된다(대상 씬 없음 — 원본은 읽기만), 다른 씬 칸에서 입력 중이어도 된다', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    const off = registerEditingScene(s.scenes.get('A')!);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'duplicate', name: 'A' }, { op: 'move', name: 'A', to: 'last' }] });
    off();
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['C', 'b', 'A 복사본', 'A']);
    // 다른 씬 칸에서 입력 중이면(주인을 가릴 수 있음) 통과
    touchSceneFieldEdit(s, s.scenes.get('b')!, ['slots'], '사람 입력', { service, watch: () => () => {} });
    const r2 = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'sort_by_name' }] });
    expect(r2.isError).toBeFalsy();
  });

  test('고친 뒤 기록 한 건(도구·바뀐 수·새 씬 이름·되돌리기 항목), 바뀐 것이 없으면 기록·항목 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, ops, recs);
    const none = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'move', name: 'C', to: 'first' }] });
    expect(none.isError).toBeFalsy();
    expect(data(none).changedCount).toBe(0);
    expect(recs).toHaveLength(0);
    expect(service.entries(s).past).toHaveLength(0);
    await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'add', name: 'N' }, { op: 'move', name: 'N', to: 'first' }] });
    const past = service.entries(s).past;
    expect(recs[0]).toMatchObject({
      project: '프로젝트',
      tool: 'scene_manage',
      changedCount: 2,
      targets: ['N'],
      undoEntryId: past[past.length - 1].id,
    });
  });
});

describe('화면과 같은 규칙 — 화면이 부르는 함수 경로와 도구 경로의 결과', () => {
  test('씬 추가·복제·맨 앞·이름순을 화면 경로(같은 함수·같은 기록)와 scene_manage로 하면 목록·내용이 같다', async () => {
    const service = makeService();
    const { ops } = fakeStructure();
    // 화면 경로: 같은 시작 상태의 다른 세션
    const ui = makeSession();
    const res = newSceneResolutionFields(ui.newSceneResolution);
    const added = Scene.fromJSON(newGenerationSceneJSON('N', res, uuidv4()));
    ui.addScene(added);
    recordScenesCreated(ui, [added], UNDO_TEXT.sceneAdd(['N']), { service, ops });
    const dup = genericSceneFromJSON(ui.scenes.get('A')!.toJSON())!;
    dup.name = suggestFolderCopyName(dup.name, (n) => ui.hasScene('scene', n));
    ui.addScene(dup);
    recordScenesCreated(ui, [dup], UNDO_TEXT.sceneDuplicate(dup.name), { service, ops });
    recordSceneOrder(ui, 'scene', UNDO_TEXT.sceneMoveFront, () => ui.moveScene(ui.scenes.get('b')!, 0), service);
    const all = ui.getScenes('scene');
    recordSceneOrder(ui, 'scene', UNDO_TEXT.sceneSortByName, () => {
      for (const m of nameSortMoves(all, all)) ui.moveScene(m.scene, m.index);
    }, service);

    // 도구 경로
    const s = makeSession();
    const deps = depsWith(service, ops);
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'add', name: 'N' }, { op: 'duplicate', name: 'A' }, { op: 'move', name: 'b', to: 'first' }, { op: 'sort_by_name' }],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(names(ui));
    const shape = (sc: GenericScene) => {
      const j: any = sc.toJSON();
      return { ...j, slots: j.slots.map((c: any[]) => c.map((p) => ({ ...p, id: undefined }))) };
    };
    expect(s.getScenes('scene').map(shape)).toEqual(ui.getScenes('scene').map(shape));
  });
});

describe('도구 정의', () => {
  test('설명: 금지 낱말 없음', () => {
    const def = AGENT_ACTIONS.find('scene_manage')!;
    expect(def.kind).toBe('edit');
    expect(def.recovery).toBe('undo');
    expect(JSON.stringify(def.inputSchema) + def.description).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    const items = (def.inputSchema as any).properties.ops.items.properties;
    // 연산의 칸은 글자·정수·참거짓뿐 — add 의 처음 내용(columns: 열마다 조각 글 목록, 묶음 3 파트 3-9)과 order 의 names(이름 목록)만 배열
    for (const [key, prop] of Object.entries(items) as [string, any][]) {
      if (key !== 'columns' && key !== 'names' && key !== 'scene') expect(['string', 'integer', 'boolean']).toContain(prop.type);
    }
    expect(def.targetScenes!(def.parse({ list_revision: 'r1.a.b', ops: [{ op: 'move', name: 'A', to: 'first' }] }), {} as any)).toEqual([]);
  });
});
describe('scene_manage — order(그 종류 씬 이름 전부를 새 순서로)', () => {
  test('이름 전부를 새 순서로 → 그대로 그 순서, 1항목, 되돌리기 한 번에 처음 순서', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'order', names: ['b', 'C', 'A'] }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['b', 'C', 'A']);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    await service.redo(s);
    expect(names(s)).toEqual(['b', 'C', 'A']);
  });

  test('지금 순서와 같으면 바뀐 것 없음(기록 없음)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'order', names: ['C', 'A', 'b'] }] });
    expect(r.isError).toBeFalsy();
    expect(data(r).ops[0].changed).toBe(false);
    expect(names(s)).toEqual(['C', 'A', 'b']);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('빠진 이름·없는 이름·두 번 넣은 이름은 호출 전부 거부', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const before = JSON.stringify(s.toJSON());
    const rev = await listRev(deps);
    const cases: string[][] = [
      ['C', 'A'],
      ['C', 'A', 'b', 'Z'],
      ['C', 'A', 'b', 'A'],
    ];
    for (const order of cases) {
      const r = await call(deps, { list_revision: rev, ops: [{ op: 'add', name: 'X' }, { op: 'order', names: [...order, 'X'] }] });
      expect(r.isError).toBe(true);
      expect(JSON.stringify(s.toJSON())).toBe(before);
    }
    // 셋이 한꺼번에
    const many = Array.from({ length: 12 }, (_, i) => `없음${i}`);
    const r = await call(deps, { list_revision: rev, ops: [{ op: 'order', names: ['A', 'A', ...many] }] });
    expect(r.isError).toBe(true);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('같은 호출에서 앞서 더한 씬까지 넣어야 한다 — 더한 뒤 순서 바꾸기 = 1항목, 되돌리기 한 번에 처음과 같음', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops, trash } = fakeStructure();
    const deps = depsWith(service, ops);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [{ op: 'add', name: 'N' }, { op: 'order', names: ['N', 'A', 'b', 'C'] }],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['N', 'A', 'b', 'C']);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(Array.from(trash.keys())).toEqual(['N']);
  });

  test('변형 씬 목록도 같은 규칙(변형 씬 이름 전부)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const r = await call(deps, { type: 'inpaint', list_revision: await listRev(deps, 'inpaint'), ops: [{ op: 'order', names: ['W', 'V'] }] });
    expect(r.isError).toBeFalsy();
    expect(names(s, 'inpaint')).toEqual(['W', 'V']);
    expect(names(s)).toEqual(['C', 'A', 'b']);
    expect(service.entries(s).past).toHaveLength(1);
    // 생성 씬 이름은 변형 씬 목록에 없는 이름
    const bad = await call(deps, { type: 'inpaint', list_revision: await listRev(deps, 'inpaint'), ops: [{ op: 'order', names: ['W', 'V', 'A'] }] });
    expect(bad.isError).toBe(true);
  });

  test('입력 검증: 빈 배열·2000개 초과·이름 길이', async () => {
    makeSession();
    const deps = depsWith(makeService(), fakeStructure().ops);
    const rev = await listRev(deps);
    for (const nm of [[], Array.from({ length: 2001 }, (_, i) => `n${i}`), ['x'.repeat(1000)]]) {
      const r = await call(deps, { list_revision: rev, ops: [{ op: 'order', names: nm }] });
      expect(r.isError).toBe(true);
    }
  });
});

// ── 빈 곳 메우기 1차 — 시드 그룹(seed_group·seed_ungroup)·씬 북마크(bookmark) ──

const groupOf = (s: Session, name: string, type: 'scene' | 'inpaint' = 'scene') =>
  readSceneSeedGroup(s.getScene(type, name) as any)?.id;

describe('scene_manage — seed_group·seed_ungroup', () => {
  test('새 그룹(2개 이상) → 같은 그룹 id, 결과 seedGroups, 1항목, 되돌리기 한 번에 처음과 같음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'seed_group', names: ['A', 'b'] }] });
    expect(r.isError).toBeFalsy();
    expect(groupOf(s, 'A')).toBeDefined();
    expect(groupOf(s, 'A')).toBe(groupOf(s, 'b'));
    expect(groupOf(s, 'C')).toBeUndefined();
    expect(data(r).seedGroups).toEqual([{ label: 'A', names: ['A', 'b'], hasSeed: false }]);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    await service.redo(s);
    expect(groupOf(s, 'A')).toBe(groupOf(s, 'b'));
  });

  test('name을 주면 그 씬의 그룹에 넣음(그룹 시드가 있으면 따라감), seed_ungroup은 그룹에 있던 씬만 바뀜', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    createSceneSeedGroup(s, [s.scenes.get('A')!, s.scenes.get('b')!] as any);
    setSceneSeedGroupSeed(s, groupOf(s, 'A')!, 1234);
    let r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'seed_group', name: 'A', names: ['C', 'b'] }] });
    expect(r.isError).toBeFalsy();
    expect(groupOf(s, 'C')).toBe(groupOf(s, 'A'));
    expect(readSceneSeedGroup(s.scenes.get('C') as any)?.seed).toBe(1234);
    // b 는 이미 그 그룹 — 바뀐 씬에서 빠짐
    expect(data(r).ops[0].names).toEqual(['C']);
    expect(data(r).seedGroups).toEqual([{ label: 'A', names: ['C', 'A', 'b'], hasSeed: true, seed: 1234 }]);
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'seed_ungroup', names: ['C', 'A'] }] });
    expect(r.isError).toBeFalsy();
    expect([groupOf(s, 'C'), groupOf(s, 'A')]).toEqual([undefined, undefined]);
    expect(groupOf(s, 'b')).toBeDefined();
    expect(service.entries(s).past).toHaveLength(2);
    // 이미 그룹에 없는 씬만 → 바뀐 것 없음(기록 없음)
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'seed_ungroup', names: ['C'] }] });
    expect(data(r).ops[0].changed).toBe(false);
    expect(service.entries(s).past).toHaveLength(2);
  });

  test('다른 연산과 섞어도 1항목 — 복제한 씬은 원본 그룹을 따라가고, 추가한 씬을 새 그룹으로 묶을 수 있음. 되돌리기 한 번에 처음과 같음', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops, trash } = fakeStructure();
    const deps = depsWith(service, ops);
    createSceneSeedGroup(s, [s.scenes.get('A')!, s.scenes.get('b')!] as any);
    const before = JSON.stringify(s.toJSON());
    const r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [
        { op: 'duplicate', name: 'A', new_name: 'A2' },
        { op: 'add', name: 'N' },
        { op: 'seed_group', names: ['N', 'C'] },
        { op: 'seed_ungroup', names: ['b'] },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(groupOf(s, 'A2')).toBe(groupOf(s, 'A'));
    expect(groupOf(s, 'N')).toBe(groupOf(s, 'C'));
    expect(groupOf(s, 'b')).toBeUndefined();
    expect(data(r).seedGroups).toEqual([
      { label: 'A', names: ['A', 'A2'], hasSeed: false },
      { label: 'B', names: ['C', 'N'], hasSeed: false },
    ]);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(Array.from(trash.keys()).sort()).toEqual(['A2', 'N']);
  });

  test('거부: 새 그룹 1개·그룹에 없는 name·없는 씬·겹친 이름(입력)·읽기 없음 — 아무것도 바꾸지 않음, 미리보기는 불변', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const before = JSON.stringify(s.toJSON());
    const rev = await listRev(deps);
    let r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_group', names: ['A'] }] });
    expect(r.isError).toBe(true);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_group', name: 'C', names: ['A'] }] });
    expect(r.isError).toBe(true);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'add', name: 'N' }, { op: 'seed_group', names: ['A', 'Z'] }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/Z/);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_ungroup', names: ['A', 'A'] }] });
    expect(r.isError).toBe(true);
    const noRead = { ...deps, sceneSeedGroups: undefined };
    r = await call(noRead, { list_revision: rev, ops: [{ op: 'seed_group', names: ['A', 'b'] }] });
    expect(r.isError).toBe(true);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_group', names: ['A', 'b'] }] }, { mode: 'plan' });
    expect(data(r).preview).toBe(true);
    expect(data(r).seedGroups).toEqual([{ label: null, names: ['A', 'b'], hasSeed: false }]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('변형 씬 목록도(탭별 그룹)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const r = await call(deps, { type: 'inpaint', list_revision: await listRev(deps, 'inpaint'), ops: [{ op: 'seed_group', names: ['V', 'W'] }] });
    expect(r.isError).toBeFalsy();
    expect(groupOf(s, 'V', 'inpaint')).toBe(groupOf(s, 'W', 'inpaint'));
    // 요약에 이름표
    const items = data(await runAgentTool('scene_read', { type: 'inpaint' }, deps)).items;
    expect(items.map((i: any) => i.seedGroup)).toEqual(['A', 'A']);
  });
});

// ── 실기 빈 곳(2026-12-06) — 그룹 시드 값 seed_set·seed_clear ──

const groupSeedOf = (s: Session, name: string, type: 'scene' | 'inpaint' = 'scene') =>
  readSceneSeedGroup(s.getScene(type, name) as any)?.seed;

describe('scene_manage — seed_set·seed_clear', () => {
  test('seed_set: 그룹의 모든 씬에 같은 시드(화면 그룹 시드 입력과 같은 함수), 1항목, 결과·scene_read에 seed, 되돌리기 한 번에 처음과 같음', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, fakeStructure().ops, recs);
    createSceneSeedGroup(s, [s.scenes.get('A')!, s.scenes.get('b')!] as any);
    const before = JSON.stringify(s.toJSON());
    const listBefore = await listRev(deps);
    const r = await call(deps, { list_revision: listBefore, ops: [{ op: 'seed_set', name: 'A', seed: 4294967295 }] });
    expect(r.isError).toBeFalsy();
    expect([groupSeedOf(s, 'A'), groupSeedOf(s, 'b'), groupSeedOf(s, 'C')]).toEqual([4294967295, 4294967295, undefined]);
    expect(data(r).seedGroups).toEqual([{ label: 'A', names: ['A', 'b'], hasSeed: true, seed: 4294967295 }]);
    // 그룹 시드는 씬 meta — 목록 번호의 재료가 아니다
    expect(data(r).listRevision).toBe(listBefore);
    expect(service.entries(s).past).toHaveLength(1);
    expect(recs).toHaveLength(1);
    const items = data(await runAgentTool('scene_read', { type: 'scene' }, deps)).items;
    expect(items.map((i: any) => [i.name, i.seedGroup, i.groupSeed])).toEqual([
      ['C', undefined, undefined],
      ['A', 'A', 4294967295],
      ['b', 'A', 4294967295],
    ]);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('같은 값이면 바뀐 것 없음(기록 없음), seed_clear는 비움, 비어 있는 그룹 seed_clear는 바뀐 것 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    createSceneSeedGroup(s, [s.scenes.get('A')!, s.scenes.get('b')!] as any);
    setSceneSeedGroupSeed(s, groupOf(s, 'A')!, 42);
    let r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'seed_set', name: 'b', seed: 42 }] });
    expect(data(r).changedCount).toBe(0);
    expect(data(r).undo.label).toBeNull();
    expect(service.entries(s).past).toHaveLength(0);
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'seed_clear', name: 'b' }] });
    expect(r.isError).toBeFalsy();
    expect([groupSeedOf(s, 'A'), groupSeedOf(s, 'b')]).toEqual([undefined, undefined]);
    expect(groupOf(s, 'A')).toBe(groupOf(s, 'b'));
    expect(data(r).seedGroups).toEqual([{ label: 'A', names: ['A', 'b'], hasSeed: false }]);
    expect(service.entries(s).past).toHaveLength(1);
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'seed_clear', name: 'A' }] });
    expect(data(r).ops[0].changed).toBe(false);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('seed_group 뒤 seed_set 한 호출 — 새 그룹에 시드, 1항목, 되돌리기 한 번에 처음과 같음(변형 씬 목록도)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    const before = JSON.stringify(s.toJSON());
    let r = await call(deps, {
      list_revision: await listRev(deps),
      ops: [
        { op: 'seed_group', names: ['A', 'b'] },
        { op: 'seed_set', name: 'A', seed: 123 },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect([groupSeedOf(s, 'A'), groupSeedOf(s, 'b')]).toEqual([123, 123]);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    // 미리보기: 새 그룹(label null)에 seed 가 실린다, 아무것도 바꾸지 않음
    r = await call(
      deps,
      { list_revision: await listRev(deps), ops: [{ op: 'seed_group', names: ['A', 'b'] }, { op: 'seed_set', name: 'b', seed: 5 }] },
      { mode: 'plan' },
    );
    expect(data(r).preview).toBe(true);
    expect(data(r).seedGroups).toEqual([{ label: null, names: ['A', 'b'], hasSeed: true, seed: 5 }]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    // 변형 씬
    r = await call(deps, {
      type: 'inpaint',
      list_revision: await listRev(deps, 'inpaint'),
      ops: [{ op: 'seed_group', names: ['V', 'W'] }, { op: 'seed_set', name: 'W', seed: 9 }],
    });
    expect(r.isError).toBeFalsy();
    expect([groupSeedOf(s, 'V', 'inpaint'), groupSeedOf(s, 'W', 'inpaint')]).toEqual([9, 9]);
  });

  test('거부: 그룹에 없는 씬(먼저 seed_group)·없는 씬·seed 없음·범위 밖·정수 아님·seed_clear에 seed — 아무것도 바꾸지 않음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, fakeStructure().ops);
    createSceneSeedGroup(s, [s.scenes.get('A')!, s.scenes.get('b')!] as any);
    const before = JSON.stringify(s.toJSON());
    const rev = await listRev(deps);
    let r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_set', name: 'C', seed: 1 }] });
    expect(r.isError).toBe(true);
    // 앞 op 가 그룹에서 뺀 뒤의 목록을 본다
    r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_ungroup', names: ['A'] }, { op: 'seed_set', name: 'A', seed: 1 }] });
    expect(data(r).problems[0].item).toMatch(/ops\[1\]/);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_clear', name: 'Z' }] });
    expect(text(r)).toMatch(/Z/);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_set', name: 'A' }] });
    expect(r.isError).toBe(true);
    for (const bad of [-1, 4294967296, 1.5, '7']) {
      r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_set', name: 'A', seed: bad }] });
      expect(r.isError).toBe(true);
    }
    r = await call(deps, { list_revision: rev, ops: [{ op: 'seed_clear', name: 'A', seed: 1 }] });
    expect(r.isError).toBe(true);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'move', name: 'A', to: 'first', seed: 1 }] });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('scene_manage — bookmark', () => {
  function bookmarkStructure() {
    const base = fakeStructure();
    let mark: { name: string; type: 'scene' | 'inpaint' } | undefined;
    const ops: SceneStructureOps = {
      ...base.ops,
      getSceneBookmark: () => mark,
      setSceneBookmark: jest.fn(async (_p: string, v: { name: string; type: 'scene' | 'inpaint' } | undefined) => {
        mark = v;
      }),
    };
    return { ops, now: () => mark };
  }
  function bookmarkDeps(service: UndoService, ops: SceneStructureOps, recs?: AgentActivityRecord[]): AgentReadDeps {
    return {
      ...depsWith(service, ops, recs),
      sceneBookmark: () => ops.getSceneBookmark('프로젝트') as { name: string; type: 'scene' | 'inpaint' } | undefined,
    };
  }

  test('북마크를 그 씬으로 → 결과 sceneBookmark, 1항목, 되돌리기·다시 실행, 같은 값은 바뀐 것 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops, now } = bookmarkStructure();
    const recs: AgentActivityRecord[] = [];
    const deps = bookmarkDeps(service, ops, recs);
    let r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'bookmark', name: 'A' }] });
    expect(r.isError).toBeFalsy();
    expect(now()).toEqual({ name: 'A', type: 'scene' });
    expect(data(r).sceneBookmark).toEqual({ name: 'A', type: 'scene' });
    expect(service.entries(s).past).toHaveLength(1);
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'bookmark', name: 'A' }] });
    expect(data(r).changedCount).toBe(0);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(now()).toBeUndefined();
    await service.redo(s);
    expect(now()).toEqual({ name: 'A', type: 'scene' });
    // 변형 씬으로 옮기고, 생략 = 풂
    r = await call(deps, { type: 'inpaint', list_revision: await listRev(deps, 'inpaint'), ops: [{ op: 'bookmark', name: 'V' }] });
    expect(now()).toEqual({ name: 'V', type: 'inpaint' });
    r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'bookmark' }] });
    expect(r.isError).toBeFalsy();
    expect(now()).toBeUndefined();
  });

  test('거부: 다른 op과 함께(입력)·없는 씬·목록 번호 다름·읽기 없음. 계획 모드는 불변', async () => {
    makeSession();
    const service = makeService();
    const { ops, now } = bookmarkStructure();
    const deps = bookmarkDeps(service, ops);
    const rev = await listRev(deps);
    let r = await call(deps, { list_revision: rev, ops: [{ op: 'bookmark', name: 'A' }, { op: 'sort_by_name' }] });
    expect(r.isError).toBe(true);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'bookmark', name: 'Z' }] });
    expect(data(r).problems[0].reason).toMatch(/Z/);
    r = await call(deps, { list_revision: 'x', ops: [{ op: 'bookmark', name: 'A' }] });
    expect(r.isError).toBe(true);
    r = await call({ ...deps, sceneBookmark: undefined }, { list_revision: rev, ops: [{ op: 'bookmark', name: 'A' }] });
    expect(r.isError).toBe(true);
    r = await call(deps, { list_revision: rev, ops: [{ op: 'bookmark', name: 'A' }] }, { mode: 'plan' });
    expect(data(r).preview).toBe(true);
    expect(data(r).sceneBookmark).toEqual({ name: 'A', type: 'scene' });
    expect(now()).toBeUndefined();
    expect(ops.setSceneBookmark).not.toHaveBeenCalled();
  });

  test('저장 실패 → 실패 답, 기록 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = bookmarkStructure();
    (ops.setSceneBookmark as jest.Mock).mockImplementationOnce(async () => {
      throw new Error('디스크');
    });
    const deps = bookmarkDeps(service, ops);
    const r = await call(deps, { list_revision: await listRev(deps), ops: [{ op: 'bookmark', name: 'A' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/디스크/);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('읽지 않고 새로 만들기(개요의 createRevision — 2026-12-14 토큰 줄이기)', () => {
  test('더하기만 하는 호출은 목록을 읽지 않고 통과하고(네거티브·캐릭터까지 한 번에), 고치는 연산이 섞이거나 다른 프로젝트면 아무것도 바꾸지 않는다', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const mark = createRevisionOf(s);
    const r = await call(deps, {
      list_revision: mark,
      ops: [
        {
          op: 'add',
          name: 'N',
          columns: [['1girl']],
          scene: { sceneUC: 'lowres', sceneCharacterPrompts: [{ prompt: 'girl' }], sceneCharacterPromptMode: 'scene' },
        },
      ],
    });
    expect(r.isError).toBeFalsy();
    const n = s.scenes.get('N') as Scene;
    expect(n.sceneUC).toBe('lowres');
    expect(n.sceneCharacterPrompts.map((c: any) => c.prompt)).toEqual(['girl']);
    expect(n.useSceneCharacterPrompts).toBe(true);
    const before = names(s);
    // 같은 이름은 실행 때 거절
    expect((await call(deps, { list_revision: mark, ops: [{ op: 'add', name: 'N' }] })).isError).toBe(true);
    // 있던 것을 건드리는 연산이 섞이면 거절
    const mixed = await call(deps, { list_revision: mark, ops: [{ op: 'add', name: 'M' }, { op: 'move', name: 'A', to: 'first' }] });
    expect(mixed.isError).toBe(true);
    expect(text(mixed)).toContain(CREATE_REVISION_NOT_ADD_ONLY);
    // 다른 프로젝트에서 받은 표식
    s.id = 'uuid-other-project';
    const other = await call(deps, { list_revision: mark, ops: [{ op: 'add', name: 'M' }] });
    expect(other.isError).toBe(true);
    expect(text(other)).toContain(REVISION_OTHER_PROJECT);
    expect(names(s)).toEqual(before);
  });
});
