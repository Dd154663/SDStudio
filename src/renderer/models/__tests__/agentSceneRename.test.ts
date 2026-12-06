// AI 에이전트 A4 파트 3 — scene_rename(씬 이름 바꾸기 — executeAsyncWrite 의 첫 도구). 실제 Session·Scene·UndoService·실행기 배선.
// 이름 변경 서비스는 주입(가짜)으로 대부분을 보고, 마지막 묶음은 실제 SessionService.renameScene·renameInpaintScene 을 index 의
// 서비스(다른 창 잠금·withLock·폴더 이동·예약 통계 이관)만 가짜로 두고 돌린다(sessionGuard.test.ts 와 같은 모킹).
//   · 준비 단계의 모든 거부(사유를 모두, 서비스 호출 0) · 통과 뒤 차례 처리 · 중간 실패 뒤 건너뜀과 대상별 결과
//   · 확인과 호출 시작 사이에 틈이 없음 · 둘째 대상 직전의 같은 이름 재확인 · 씬 합치기는 어떤 길로도 일어나지 않음
//   · 하나만 바뀌면 되돌리기 단추가 그 항목, 둘 이상이면 단추 없음 · 이름 변경마다 되돌리기 1항목

const mockQueue: Record<string, number> = {};
jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
  },
  gameService: { getOutputs: () => [] },
  imageService: {
    onRenameScene: jest.fn(async () => {}),
    renameInpaintSceneFiles: jest.fn(async () => {}),
  },
  taskQueueService: {
    onRenameScene: jest.fn(),
    statsTasksFromScene: jest.fn((_s: any, sc: any) => ({ done: 0, total: mockQueue[`${sc.type}/${sc.name}`] ?? 0 })),
  },
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  zipService: {},
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
    guardCrossWindowLock: jest.fn(async () => true),
    withLock: jest.fn(async (_names: string[], fn: () => Promise<unknown>) => fn()),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, pushMessage: jest.fn() } }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { InpaintScene, PromptPiece, Scene, Session } from '../types';
import type { GenericScene } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDInpaintDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit, touchSceneFieldEdit } from '../sceneFieldUndo';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import type { SceneStructureOps } from '../sceneStructureUndo';
import { renameInpaintScene, renameScene } from '../SessionService';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText, CONFIRM_TEXT } from '../agent/agentConfirm';
import { editingSceneReason } from '../agent/agentGate';
import {
  RENAME_BLOCKED_REASON,
  RENAME_CASE_ONLY_REASON,
  RENAME_PREPARE_HEAD,
  RENAME_QUEUE_UNKNOWN_REASON,
  RENAME_SAME_NAME_REASON,
  RENAME_SKIPPED_REASON,
  RENAME_TWICE_REASON,
  renameFolderClashReason,
  renameInCallClashReason,
  renameQueueReason,
  renameTakenReason,
  renameVariantFolderReason,
  SCENE_RENAME_DESCRIPTION,
} from '../agent/agentSceneRename';
import {
  humanTypingSceneReason,
  REVISION_CHANGED,
  REVISION_LIST_CHANGED,
  WRITE_EACH_TARGET_NOTE,
} from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';

const index = jest.requireMock('..');
const appStateMock = jest.requireMock('../AppService').appState;

const svc = new WorkFlowService();
svc.addWorkFlow(WFF.General, SDImageGenDef);
svc.addWorkFlow(WFF.I2I, SDInpaintDef);
svc.addWorkFlow(WFF.I2I, SDI2IDef);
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

/** SessionService.renameScene 계약의 가짜(다른 창 잠금이면 조용히 반환, 순서 보존 — undoSceneStructure.test.ts 와 같음) */
function fakeStructure(over: Partial<SceneStructureOps> = {}) {
  const log: string[] = [];
  const rebuild = (map: Map<string, GenericScene>, from: string, to: string) => {
    const next = new Map();
    for (const [k, v] of map) next.set(k === from ? to : k, v);
    return next;
  };
  const ops: SceneStructureOps = {
    moveSceneToTrash: jest.fn(async () => undefined),
    restoreScene: jest.fn(async () => undefined),
    renameScene: jest.fn(async (s: Session, from: string, to: string) => {
      log.push(`renameScene:${from}->${to}`);
      await Promise.resolve();
      const sc = s.scenes.get(from)!;
      sc.name = to;
      s.scenes = rebuild(s.scenes as any, from, to) as any;
    }),
    renameInpaintScene: jest.fn(async (s: Session, from: string, to: string) => {
      log.push(`renameInpaintScene:${from}->${to}`);
      await Promise.resolve();
      if (s.inpaints.has(to)) throw new Error(`같은 이름의 변형 씬 "${to}"이(가) 이미 있습니다.`);
      const sc = s.inpaints.get(from)!;
      sc.name = to;
      s.inpaints = rebuild(s.inpaints as any, from, to) as any;
      return true;
    }),
    getSceneBookmark: () => undefined,
    setSceneBookmark: jest.fn(async () => {}),
    ...over,
  };
  return { ops, log };
}

function genScene(name: string): Scene {
  const sc = new Scene();
  sc.name = name;
  sc.resolution = 'portrait';
  sc.slots = [[PromptPiece.fromJSON({ prompt: `${name} prompt`, characterPrompts: [], enabled: true, id: `${name}-1` })]];
  sc.imageMap = [`${name}.png`];
  return sc;
}

function inpaint(name: string): InpaintScene {
  return InpaintScene.fromJSON({
    type: 'inpaint',
    name,
    workflowType: 'SDI2I',
    resolution: 'portrait',
    slots: [],
    meta: {},
    imageMap: [],
    mains: [],
    preset: { ...svc.buildPreset('SDI2I').toJSON(), prompt: 'standing', image: 'v.png' },
  } as any)!;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-rename';
  for (const n of ['A', 'B', 'C', 'D']) s.addScene(genScene(n));
  s.inpaints = new Map([
    ['V', inpaint('V')],
    ['W', inpaint('W')],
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

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto', write: AgentWriteReadiness = okWrite) {
  return callEndpointAction(AGENT_ACTIONS, 'scene_rename', args, { platform: 'desktop', deps, write }, mode, KINDS);
}

async function read(deps: AgentReadDeps, type: 'scene' | 'inpaint' = 'scene') {
  const d = data(await runAgentTool('scene_list', { type, limit: 100 }, deps));
  const rev: Record<string, string> = {};
  for (const it of d.items) rev[it.name] = it.revision;
  return { list: d.listRevision as string, rev };
}

const names = (s: Session, type: 'scene' | 'inpaint' = 'scene') => s.getScenes(type).map((x) => x.name);

beforeEach(() => {
  for (const k of Object.keys(mockQueue)) delete mockQueue[k];
  index.sessionService.entries = new Map();
  index.sessionService.guardCrossWindowLock.mockClear();
  index.imageService.onRenameScene.mockClear();
  index.imageService.renameInpaintSceneFiles.mockClear();
  index.taskQueueService.onRenameScene.mockClear();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('scene_rename — 바꾸기·되돌리기·기록', () => {
  test('하나: 이름(자리 그대로)·되돌리기 1항목(「에이전트: 씬 이름 변경: …」)·새 revision·새 listRevision·알림 단추가 그 항목', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, ops, recs);
    const { list, rev } = await read(deps);
    const a = s.scenes.get('A')!;
    const contentBefore = JSON.stringify({ ...(a.toJSON() as any), name: undefined });
    const r = await call(deps, { list_revision: list, items: [{ name: 'A', new_name: '첫 씬  ', revision: rev.A }] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['첫 씬', 'B', 'C', 'D']);
    expect(s.scenes.get('첫 씬')).toBe(a);
    expect(JSON.stringify({ ...(a.toJSON() as any), name: undefined })).toBe(contentBefore);
    const d = data(r);
    expect(d.results).toEqual([
      { name: 'A', new_name: '첫 씬', status: 'renamed', revision: data(await runAgentTool('scene_list', { names: ['첫 씬'] }, deps)).items[0].revision },
    ]);
    expect(d.listRevision).toBe((await read(deps)).list);
    expect(d.listRevision).not.toBe(list);
    const label = UNDO_TEXT.agentSceneRename('A', '첫 씬');
    expect(label).toBe('에이전트: 씬 이름 변경: A → 첫 씬');
    const past = service.entries(s).past;
    expect(past.map((e) => e.label)).toEqual([label]);
    expect(d.undo.labels).toEqual([label]);
    expect({ ...recs[0], session: undefined }).toEqual({
      session: undefined,
      project: '프로젝트',
      tool: 'scene_rename',
      label,
      changedCount: 1,
      targets: ['첫 씬'],
      undoEntryId: past[0].id,
    });
    await service.undo(s);
    expect(names(s)).toEqual(['A', 'B', 'C', 'D']);
    expect(ops.renameScene).toHaveBeenLastCalledWith(s, '첫 씬', 'A');
  });

  test('둘 이상: 이름 변경마다 1항목, 고친 뒤 알림은 단추 없음(undoEntryId 없음), 이름표 「… 2개」, 변형 씬도', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, ops, recs);
    const { list, rev } = await read(deps);
    const r = await call(deps, {
      list_revision: list,
      items: [
        { name: 'A', new_name: 'A2', revision: rev.A },
        { name: 'C', new_name: 'C2', revision: rev.C },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['A2', 'B', 'C2', 'D']);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.agentSceneRename('A', 'A2'), UNDO_TEXT.agentSceneRename('C', 'C2')]);
    expect(recs).toHaveLength(1);
    expect(recs[0].label).toBe('에이전트: 씬 이름 변경 2개');
    expect(recs[0].undoEntryId).toBeUndefined();
    const v = await read(deps, 'inpaint');
    const rv = await call(deps, { type: 'inpaint', list_revision: v.list, items: [{ name: 'V', new_name: 'V2', revision: v.rev.V }] });
    expect(rv.isError).toBeFalsy();
    expect(names(s, 'inpaint')).toEqual(['V2', 'W']);
    expect(ops.renameInpaintScene).toHaveBeenCalledWith(s, 'V', 'V2');
  });
});

describe('scene_rename — 준비 단계의 거부(아무것도 시작하지 않고 사유를 모두)', () => {
  test('같은 이름(합치기)·대소문자만 다름(남·자기 자신)·호출 안 충돌·맞바꾸기·예약·지금 이름·이름 규칙·revision·목록 번호·없는 씬·두 번', async () => {
    const s = makeSession();
    s.addScene(genScene('e'));
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    const { list, rev } = await read(deps);
    mockQueue['scene/D'] = 3;
    const r = await call(deps, {
      list_revision: list,
      items: [
        { name: 'A', new_name: 'B', revision: rev.A }, // 0 같은 이름 = 합치기
        { name: 'B', new_name: 'E', revision: rev.B }, // 1 「e」와 대소문자만 다름
        { name: 'C', new_name: 'c', revision: rev.C }, // 2 자기 자신의 대소문자만
        { name: 'D', new_name: 'D2', revision: rev.D }, // 3 예약 3장
        { name: 'e', new_name: 'e', revision: rev.e }, // 4 지금 이름과 같음
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r).startsWith(RENAME_PREPARE_HEAD)).toBe(true);
    expect(data(r).problems).toEqual([
      { item: 'items[0] 「A」', reason: renameTakenReason('scene', 'B') },
      { item: 'items[1] 「B」', reason: renameFolderClashReason('E', 'e') },
      { item: 'items[2] 「C」', reason: RENAME_CASE_ONLY_REASON },
      { item: 'items[3] 「D」', reason: renameQueueReason(3) },
      { item: 'items[4] 「e」', reason: RENAME_SAME_NAME_REASON },
    ]);
    const r2 = await call(deps, {
      list_revision: list,
      items: [
        { name: 'A', new_name: 'X', revision: rev.A },
        { name: 'B', new_name: 'x', revision: rev.B }, // 호출 안 충돌(폴더 이름)
        { name: 'C', new_name: 'a:b', revision: rev.C }, // 이름 규칙
        { name: 'A', new_name: 'Y', revision: rev.A }, // 같은 씬 두 번
        { name: 'Z', new_name: 'Q', revision: rev.A }, // 없는 씬
      ],
    });
    expect(data(r2).problems).toEqual([
      { item: 'items[1] 「B」', reason: renameInCallClashReason('x', 0) },
      { item: 'items[2] 「C」', reason: expect.stringContaining('쓸 수 없는 글자') },
      { item: 'items[3] 「A」', reason: RENAME_TWICE_REASON },
      { item: 'items[4] 「Z」', reason: expect.stringContaining('없습니다') },
    ]);
    // 맞바꾸기 — 둘 다 「이미 있음」
    const swap = await call(deps, {
      list_revision: list,
      items: [
        { name: 'A', new_name: 'B', revision: rev.A },
        { name: 'B', new_name: 'A', revision: rev.B },
      ],
    });
    expect(data(swap).problems.map((p: any) => p.reason)).toEqual([renameTakenReason('scene', 'B'), renameTakenReason('scene', 'A')]);
    // revision·목록 번호
    s.scenes.get('A')!.sceneUC = '사람이 고침';
    s.addScene(genScene('F'));
    const r3 = await call(deps, { list_revision: list, items: [{ name: 'A', new_name: 'A2', revision: rev.A }] });
    expect(data(r3).problems).toEqual([
      { item: '생성 씬 목록', reason: REVISION_LIST_CHANGED },
      { item: 'items[0] 「A」', reason: REVISION_CHANGED },
    ]);
    expect(ops.renameScene).not.toHaveBeenCalled();
    expect(service.entries(s).past).toHaveLength(0);
    expect(names(s)).toEqual(['A', 'B', 'C', 'D', 'e', 'F']);
  });

  test('변형 씬: 화면과 같은 검사 함수(checkInpaintSceneRename) — 같은 이름·점 시작·지금 이름', async () => {
    makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const { list, rev } = await read(deps, 'inpaint');
    const r = await call(deps, {
      type: 'inpaint',
      list_revision: list,
      items: [
        { name: 'V', new_name: 'W', revision: rev.V },
        { name: 'W', new_name: '.x', revision: rev.W },
      ],
    });
    expect(data(r).problems).toEqual([
      { item: 'items[0] 「V」', reason: renameTakenReason('inpaint', 'W') },
      { item: 'items[1] 「W」', reason: '씬 이름에 / \\ 를 쓰거나 점(.)으로 시작할 수 없습니다.' },
    ]);
    expect(ops.renameInpaintScene).not.toHaveBeenCalled();
  });

  test('생성 씬: 같은 옛 이름의 변형 씬이 있으면(그 이미지 폴더가 딸려 감)·새 이름과 같은 변형 씬이 있으면(폴더가 부딪힘) 거부, 변형 씬 이름 변경은 해당 없음', async () => {
    const s = makeSession();
    // 생성 씬 A 와 이름이 같은 변형 씬 A(대소문자만 달라도 같은 폴더), 생성 씬 B 가 가려는 이름의 변형 씬 W
    s.inpaints.set('a', inpaint('a'));
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const { list, rev } = await read(deps);
    const r = await call(deps, {
      list_revision: list,
      items: [
        { name: 'A', new_name: 'A2', revision: rev.A },
        { name: 'B', new_name: 'W', revision: rev.B },
      ],
    });
    expect(data(r).problems).toEqual([
      { item: 'items[0] 「A」', reason: renameVariantFolderReason('a', 'old') },
      { item: 'items[1] 「B」', reason: renameVariantFolderReason('W', 'new') },
    ]);
    expect(ops.renameScene).not.toHaveBeenCalled();

    // 변형 씬 쪽은 inpaints 폴더만 옮기므로 같은 이름의 생성 씬이 있어도 된다
    const inp = await read(deps, 'inpaint');
    const ok = await call(deps, { type: 'inpaint', list_revision: inp.list, items: [{ name: 'V', new_name: 'C', revision: inp.rev.V }] });
    expect(data(ok).renamedCount).toBe(1);
  });

  test('예약 조회가 없으면 실행하지 않는다', async () => {
    makeSession();
    const { ops } = fakeStructure();
    const deps = { ...depsWith(makeService(), ops), sceneQueueRemain: undefined };
    const { list, rev } = await read(deps);
    const r = await call(deps, { list_revision: list, items: [{ name: 'A', new_name: 'A2', revision: rev.A }] });
    expect(data(r).problems[0].reason).toBe(RENAME_QUEUE_UNKNOWN_REASON);
    expect(ops.renameScene).not.toHaveBeenCalled();
  });

  test('편집 창에 열린 씬·그 씬에서 입력 중이면 거부(서비스 호출 0)', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    const { list, rev } = await read(deps);
    const args = { list_revision: list, items: [{ name: 'B', new_name: 'B2', revision: rev.B }] };
    const off = registerEditingScene(s.scenes.get('B')!);
    expect(text(await call(deps, args))).toBe(editingSceneReason('B'));
    // 관문의 readiness 가 낡았어도(편집 창 없음으로 옴) 시작 직전 확인이 거부
    expect(text(await call(deps, args, 'edit-auto', { ...okWrite, editingScenes: [] }))).toBe(editingSceneReason('B'));
    off();
    touchSceneFieldEdit(s, s.scenes.get('B')!, ['slots'], '사람 입력', { service, watch: () => () => {} });
    expect(text(await call(deps, args))).toBe(humanTypingSceneReason('B'));
    expect(ops.renameScene).not.toHaveBeenCalled();
  });

  test('계획 모드: 서비스를 부르지 않고 바꿀 목록만', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    const { list, rev } = await read(deps);
    const r = await call(deps, { list_revision: list, items: [{ name: 'A', new_name: 'A2', revision: rev.A }] }, 'plan');
    expect(data(r)).toMatchObject({ preview: true, items: [{ name: 'A', new_name: 'A2' }], listRevision: list });
    expect(ops.renameScene).not.toHaveBeenCalled();
    expect(names(s)).toEqual(['A', 'B', 'C', 'D']);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('scene_rename — 차례 처리·대상별 결과', () => {
  test('중간 실패: 앞은 바뀐 채, 실패 사유, 뒤는 건너뜀(시작 안 함), 바뀐 하나는 단추 있는 알림', async () => {
    const s = makeSession();
    const service = makeService();
    let n = 0;
    const { ops } = fakeStructure({
      renameScene: jest.fn(async (ss: Session, from: string, to: string) => {
        n += 1;
        if (n === 2) throw new Error('폴더를 옮기지 못했습니다');
        const sc = ss.scenes.get(from)!;
        sc.name = to;
        const next = new Map();
        for (const [k, v] of ss.scenes) next.set(k === from ? to : k, v);
        ss.scenes = next as any;
      }),
    });
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, ops, recs);
    const { list, rev } = await read(deps);
    const r = await call(deps, {
      list_revision: list,
      items: [
        { name: 'A', new_name: 'A2', revision: rev.A },
        { name: 'B', new_name: 'B2', revision: rev.B },
        { name: 'C', new_name: 'C2', revision: rev.C },
      ],
    });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.ok).toBe(false);
    expect(d.renamedCount).toBe(1);
    expect(d.results.map((x: any) => [x.name, x.status, x.reason])).toEqual([
      ['A', 'renamed', undefined],
      ['B', 'failed', '폴더를 옮기지 못했습니다'],
      ['C', 'skipped', RENAME_SKIPPED_REASON],
    ]);
    expect(d.note).toBe(WRITE_EACH_TARGET_NOTE);
    expect(text(r)).toContain('3개 중 1개를 바꿨고 1개는 실패했습니다');
    expect(names(s)).toEqual(['A2', 'B', 'C', 'D']);
    expect((ops.renameScene as jest.Mock).mock.calls.map((c) => c[1])).toEqual(['A', 'B']);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.agentSceneRename('A', 'A2')]);
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
  });

  test('다른 창 잠금으로 조용히 돌아오면 실패(기록 없음), 전부 실패면 isError', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure({ renameScene: jest.fn(async () => {}) });
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, ops, recs);
    const { list, rev } = await read(deps);
    const r = await call(deps, { list_revision: list, items: [{ name: 'A', new_name: 'A2', revision: rev.A }] });
    expect(r.isError).toBe(true);
    expect(data(r).results[0]).toMatchObject({ status: 'failed', reason: RENAME_BLOCKED_REASON });
    expect(service.entries(s).past).toHaveLength(0);
    expect(recs).toHaveLength(0);
  });

  test('둘째 대상 직전에 같은 이름을 다시 확인 — 첫 이름 변경을 기다리는 사이 사람이 그 이름의 씬을 만들면 둘째는 시작하지 않는다(합치기 없음)', async () => {
    const s = makeSession();
    const service = makeService();
    const human = genScene('B2');
    const { ops } = fakeStructure({
      renameScene: jest.fn(async (ss: Session, from: string, to: string) => {
        await Promise.resolve();
        if (from === 'A') ss.addScene(human); // 기다리는 사이 사람이 「B2」 를 만듦
        const sc = ss.scenes.get(from)!;
        sc.name = to;
        const next = new Map();
        for (const [k, v] of ss.scenes) next.set(k === from ? to : k, v);
        ss.scenes = next as any;
      }),
    });
    const deps = depsWith(service, ops);
    const { list, rev } = await read(deps);
    const r = await call(deps, {
      list_revision: list,
      items: [
        { name: 'A', new_name: 'A2', revision: rev.A },
        { name: 'B', new_name: 'B2', revision: rev.B },
        { name: 'C', new_name: 'C2', revision: rev.C },
      ],
    });
    const d = data(r);
    expect(d.results.map((x: any) => [x.name, x.status, x.reason])).toEqual([
      ['A', 'renamed', undefined],
      ['B', 'failed', renameTakenReason('scene', 'B2')],
      ['C', 'skipped', RENAME_SKIPPED_REASON],
    ]);
    expect((ops.renameScene as jest.Mock).mock.calls.map((c) => c[1])).toEqual(['A']);
    // 씬 수 그대로(합쳐지거나 덮이지 않음) — 사람이 만든 B2 와 원래 B 가 모두 있다
    expect(names(s)).toEqual(['A2', 'B', 'C', 'D', 'B2']);
    expect(s.scenes.get('B2')).toBe(human);
  });

  test('확인과 서비스 호출 시작 사이에 틈이 없다(마이크로태스크가 끼지 않음)', async () => {
    makeSession();
    const service = makeService();
    const log: string[] = [];
    const { ops } = fakeStructure({
      renameScene: jest.fn(async (ss: Session, from: string, to: string) => {
        log.push('service');
        await Promise.resolve();
        const sc = ss.scenes.get(from)!;
        sc.name = to;
        const next = new Map();
        for (const [k, v] of ss.scenes) next.set(k === from ? to : k, v);
        ss.scenes = next as any;
      }),
    });
    const deps = depsWith(service, ops);
    const writer = deps.writer!;
    const owner = writer.humanEditOwner.bind(writer);
    writer.humanEditOwner = () => {
      log.push('check');
      queueMicrotask(() => log.push('tick'));
      return owner();
    };
    const { list, rev } = await read(deps);
    const r = await call(deps, { list_revision: list, items: [{ name: 'A', new_name: 'A2', revision: rev.A }] });
    expect(r.isError).toBeFalsy();
    expect(log.indexOf('check')).toBeGreaterThanOrEqual(0);
    expect(log.indexOf('service')).toBeLessThan(log.indexOf('tick'));
  });
});

describe('scene_rename — 실제 SessionService.renameScene·renameInpaintScene(서비스 관문은 index 의 가짜)', () => {
  const realOps = (): SceneStructureOps => ({
    moveSceneToTrash: jest.fn(async () => undefined),
    restoreScene: jest.fn(async () => undefined),
    renameScene: (s, from, to) => renameScene(s, from, to),
    renameInpaintScene: (s, from, to) => renameInpaintScene(s, from, to),
    getSceneBookmark: () => undefined,
    setSceneBookmark: jest.fn(async () => {}),
  });

  test('생성 씬: 다른 창 잠금 확인 → 폴더 이동(onRenameScene) → 자리 그대로 이름 → 예약 통계 이관, 되돌리기도 같은 서비스', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, realOps());
    const { list, rev } = await read(deps);
    const r = await call(deps, { list_revision: list, items: [{ name: 'B', new_name: 'B 새 이름', revision: rev.B }] });
    expect(r.isError).toBeFalsy();
    expect(index.sessionService.guardCrossWindowLock).toHaveBeenCalledWith('프로젝트', '씬 이름변경');
    expect(index.imageService.onRenameScene).toHaveBeenCalledWith(s, 'B', 'B 새 이름');
    expect(index.taskQueueService.onRenameScene).toHaveBeenCalledWith('프로젝트', 'scene', 'B', 'B 새 이름');
    expect(names(s)).toEqual(['A', 'B 새 이름', 'C', 'D']);
    await service.undo(s);
    expect(names(s)).toEqual(['A', 'B', 'C', 'D']);
    expect(index.imageService.onRenameScene).toHaveBeenLastCalledWith(s, 'B 새 이름', 'B');
  });

  test('변형 씬: renameInpaintSceneFiles 로 옮기고 이름 변경, 다른 창 잠금이면 실패(이름 그대로)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service, realOps());
    let { list, rev } = await read(deps, 'inpaint');
    const r = await call(deps, { type: 'inpaint', list_revision: list, items: [{ name: 'W', new_name: 'W2', revision: rev.W }] });
    expect(r.isError).toBeFalsy();
    expect(index.imageService.renameInpaintSceneFiles).toHaveBeenCalledWith(s, 'W', 'W2');
    expect(names(s, 'inpaint')).toEqual(['V', 'W2']);
    ({ list, rev } = await read(deps, 'inpaint'));
    index.sessionService.guardCrossWindowLock.mockResolvedValueOnce(false);
    const blocked = await call(deps, { type: 'inpaint', list_revision: list, items: [{ name: 'V', new_name: 'V2', revision: rev.V }] });
    expect(data(blocked).results[0]).toMatchObject({ status: 'failed', reason: RENAME_BLOCKED_REASON });
    expect(names(s, 'inpaint')).toEqual(['V', 'W2']);
    expect(service.entries(s).past).toHaveLength(1);
  });
});

describe('확인 창 글·도구 정의', () => {
  test('「「a」 → 「b」로 이름 변경」, 5줄 상한, 둘 이상이면 하나씩 처리·되돌리기 안내', () => {
    const items = ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => ({ name: n, new_name: `${n}2` }));
    const t = buildAgentConfirmText({ tool: 'scene_rename', summary: '생성 씬 6개 이름 변경', preview: { items }, seconds: 45 });
    expect(t).toBe(
      [
        '연결된 도구(에이전트)가 다음을 하려고 합니다.',
        '생성 씬 6개 이름 변경',
        [
          '· 「a」 → 「a2」로 이름 변경',
          '· 「b」 → 「b2」로 이름 변경',
          '· 「c」 → 「c2」로 이름 변경',
          '· 「d」 → 「d2」로 이름 변경',
          '· 「e」 → 「e2」로 이름 변경',
          '· 외 1건',
          CONFIRM_TEXT.renameEach,
        ].join('\n'),
        '허용하면 바로 고치고, 되돌리기 한 번으로 돌아갑니다. 45초 안에 답하지 않으면 거부됩니다.',
      ].join('\n\n'),
    );
    const one = buildAgentConfirmText({ tool: 'scene_rename', summary: 's', preview: { items: [items[0]] }, seconds: 45 });
    expect(one).toContain('· 「a」 → 「a2」로 이름 변경');
    expect(one).not.toContain(CONFIRM_TEXT.renameEach);
  });

  test('설명: 읽기 → listRevision·revision, 폴더 이동, 하나씩 차례로, 대상별 결과·되돌리기는 서버 안내문', () => {
    const def = AGENT_ACTIONS.find('scene_rename')!;
    expect(def.kind).toBe('edit');
    expect(def.recovery).toBe('undo');
    expect(def.description).toBe(SCENE_RENAME_DESCRIPTION);
    expect(def.description).toMatch(/먼저 scene_list 로 .*읽어 listRevision 과 씬별 revision/);
    expect(def.description).toContain('이미지 폴더도 새 이름으로 옮겨집니다');
    expect(def.description).toContain('하나씩 차례로');
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    expect(AGENT_SERVER_INSTRUCTIONS).toMatch(/Item-by-item tools \(scene_rename[^)]*\) are not all or nothing/);
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('scene_rename and restoring scenes: one undo per item');
    expect(JSON.stringify(def.inputSchema) + def.description).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    expect(
      def.targetScenes!(def.parse({ type: 'inpaint', list_revision: 'r1.a.b', items: [{ name: 'V', new_name: 'X', revision: 'r1.a.c' }] }), {} as any),
    ).toEqual([{ type: 'inpaint', name: 'V' }]);
  });
});
