// AI 에이전트 덩어리 1 파트 1-3 — scene_delete(씬 휴지통으로)·씬 휴지통 읽기(scene_list 의 trash: true — 옛 trash_list)·trash_restore(되살리기).
// 실제 Session·Scene·UndoService·실행기 배선·deleteUndo 기록기, 씬 구조 서비스(휴지통 이동·복원)만 메모리 가짜.
//   · 성공: 에이전트 출처로 기록기를 부름, 지운 씬 전부 = 되돌리기 1항목(되돌리면 모두 돌아옴), 대상별 결과·휴지통 이름·기록 번호·새 목록 번호
//   · 준비 단계의 거부(예약·없는 씬·두 번·편집 창·목록 번호) — 서비스 호출 0 / 일부 실패(앞의 것은 휴지통에 그대로, 뒤는 건너뜀)
//   · 계획 모드 미리보기는 아무것도 바꾸지 않음 / MCP 의 편집 자동은 거부 / 취소 신호
//   · 휴지통 목록 쪽 나누기·최근 것 먼저 / trash_restore 같은 이름 충돌·휴지통에 없음·번호 다름·되살린 뒤 번호·되돌리기

const mockQueue: Record<string, number> = {};
const mockBin = new Map<string, { name: string; type: 'scene' | 'inpaint'; deletedAt: number; originalName?: string; byAgent?: true }>();
let mockBinFails = false;
jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
  },
  gameService: { getOutputs: (_s: any, sc: any) => sc.imageMap ?? [] },
  taskQueueService: {
    statsTasksFromScene: jest.fn((_s: any, sc: any) => ({ done: 0, total: mockQueue[`${sc.type}/${sc.name}`] ?? 0 })),
  },
  trashService: {
    getDeletedScenes: jest.fn(() => {
      if (mockBinFails) throw new Error('TrashService not loaded');
      return Array.from(mockBin.values());
    }),
  },
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, pushMessage: jest.fn() } }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { PromptPiece, Scene, Session } from '../types';
import type { GenericScene } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDImageGenDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import type { SceneStructureOps } from '../sceneStructureUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { CONFIRM_CANCELLED, CONFIRM_UNAVAILABLE } from '../agent/agentConfirm';
import { editingSceneReason } from '../agent/agentGate';
import { agentModeDenyReason } from '../agent/agentPermission';
import type { AgentConnectionKind, AgentPermissionMode } from '../agent/agentPermission';
import {
  SCENE_BIN_PREPARE_HEAD,
  SCENE_BIN_RESTORE_HINT,
  SCENE_BIN_RETENTION_NOTE,
  SCENE_BIN_SKIPPED_REASON,
  SCENE_BIN_TWICE_REASON,
  sceneBinQueueReason,
} from '../agent/agentSceneDelete';
import {
  BRING_BACK_CHANGED_REASON,
  BRING_BACK_GONE_REASON,
  BRING_BACK_PREPARE_HEAD,
  bringBackTakenReason,
} from '../agent/agentSceneTrash';
import { REVISION_LIST_CHANGED } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentActivityRecord } from '../agentActivity';

const index = jest.requireMock('..');
const appStateMock = jest.requireMock('../AppService').appState;

const svc = new WorkFlowService();
svc.addWorkFlow(WFF.General, SDImageGenDef);
index.workFlowService = svc;
index.promptService = new PromptService();

const KINDS: ActionKind[] = ['read', 'edit', 'delete'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

let clock = 1_000_000;

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

/** 메모리 휴지통(씬 구조 서비스의 가짜) — 휴지통행 = Map 에서 빼고 보관(슬롯 이름이 겹치면 「 (2)」), 복원 = 같은 이름 씬이 있으면 던짐 */
function fakeStructure(over: Partial<SceneStructureOps> = {}) {
  const held = new Map<string, GenericScene>();
  const ops: SceneStructureOps = {
    moveSceneToTrash: jest.fn(async (s: Session, sc: GenericScene, origin?: any) => {
      await Promise.resolve();
      let slot = sc.name;
      for (let n = 2; mockBin.has(slot); n++) slot = `${sc.name} (${n})`;
      s.removeScene(sc.type, sc.name);
      held.set(slot, sc);
      clock += 1000;
      mockBin.set(slot, {
        name: slot,
        type: sc.type,
        deletedAt: clock,
        ...(slot !== sc.name ? { originalName: sc.name } : {}),
        ...(origin?.by === 'agent' ? { byAgent: true as const } : {}),
      });
      return slot;
    }),
    restoreScene: jest.fn(async (s: Session, slot: string) => {
      await Promise.resolve();
      const sc = held.get(slot);
      const entry = mockBin.get(slot);
      if (!sc || !entry) throw new Error('씬을 휴지통에서 찾을 수 없습니다');
      if (s.hasScene(entry.type, slot)) throw new Error('같은 이름의 씬이 이미 존재합니다');
      held.delete(slot);
      mockBin.delete(slot);
      sc.name = slot;
      s.addScene(sc);
      return sc;
    }),
    renameScene: jest.fn(async () => {}),
    renameInpaintScene: jest.fn(async () => true),
    getSceneBookmark: () => undefined,
    setSceneBookmark: jest.fn(async () => {}),
    ...over,
  };
  return { ops, held };
}

function genScene(name: string, images: number): Scene {
  const sc = new Scene();
  sc.name = name;
  sc.resolution = 'portrait';
  sc.slots = [[PromptPiece.fromJSON({ prompt: `${name} prompt`, characterPrompts: [], enabled: true, id: `${name}-1` })]];
  sc.imageMap = Array.from({ length: images }, (_, i) => `${name}${i}.png`);
  return sc;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-bin';
  s.addScene(genScene('A', 2));
  s.addScene(genScene('B', 0));
  s.addScene(genScene('C', 5));
  s.addScene(genScene('D', 1));
  appStateMock.curSession = s;
  return s;
}

function depsWith(service: UndoService, structureOps: SceneStructureOps, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, structureOps, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(
  deps: AgentReadDeps,
  tool: string,
  args: unknown,
  mode: AgentPermissionMode = 'auto',
  extra: { connection?: AgentConnectionKind; signal?: AbortSignal } = { connection: 'mcp' },
) {
  return callEndpointAction(AGENT_ACTIONS, tool, args, { platform: 'desktop', deps, write: okWrite, ...extra }, mode, KINDS);
}

async function listRev(deps: AgentReadDeps) {
  return data(await runAgentTool('scene_list', { limit: 100 }, deps)).listRevision as string;
}

const names = (s: Session) => s.getScenes('scene').map((x) => x.name);

beforeEach(() => {
  for (const k of Object.keys(mockQueue)) delete mockQueue[k];
  mockBin.clear();
  mockBinFails = false;
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('scene_delete — 휴지통으로·되돌리기 한 번·기록', () => {
  test('여럿: 에이전트 출처로 기록기를 부름, 대상별 결과(휴지통 이름·번호)·새 목록 번호, 되돌리기 1항목, 되돌리면 모두 제자리', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, ops, recs);
    const list = await listRev(deps);
    const r = await call(deps, 'scene_delete', { list_revision: list, names: ['A', 'C'] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['B', 'D']);
    expect(ops.moveSceneToTrash).toHaveBeenCalledTimes(2);
    for (const c of (ops.moveSceneToTrash as jest.Mock).mock.calls) expect(c[2]).toEqual({ by: 'agent', tool: 'scene_delete' });
    const d = data(r);
    const trashList = data(await runAgentTool('scene_list', { trash: true }, deps));
    const revOf = (n: string) => trashList.items.find((x: any) => x.name === n).revision;
    expect(d.results).toEqual([
      { name: 'A', status: 'trashed', trash: { name: 'A', revision: revOf('A') } },
      { name: 'C', status: 'trashed', trash: { name: 'C', revision: revOf('C') } },
    ]);
    expect(d.trashedCount).toBe(2);
    expect(d.restore).toBe(SCENE_BIN_RESTORE_HINT);
    expect(d.retention).toBe(SCENE_BIN_RETENTION_NOTE);
    expect(SCENE_BIN_RETENTION_NOTE).toContain('30일');
    expect(d.listRevision).toBe(await listRev(deps));
    expect(d.listRevision).not.toBe(list);
    const label = UNDO_TEXT.agentSceneBinned(['A', 'C']);
    expect(label).toBe('에이전트: 씬 2개 삭제');
    const past = service.entries(s).past;
    expect(past.map((e) => e.label)).toEqual([label]);
    expect(d.undo.label).toBe(label);
    expect({ ...recs[0], session: undefined }).toEqual({
      session: undefined,
      project: '프로젝트',
      tool: 'scene_delete',
      label,
      changedCount: 2,
      targets: ['A', 'C'],
      undoEntryId: past[0].id,
    });
    await service.undo(s);
    expect(names(s)).toEqual(['A', 'B', 'C', 'D']);
    expect(mockBin.size).toBe(0);
  });

  test('하나: 이름표 「에이전트: 씬 삭제: A」', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    const r = await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['A'] });
    expect(r.isError).toBeFalsy();
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 씬 삭제: A']);
  });

  test('준비 단계의 거부 — 예약 남음·없는 씬·두 번(사유를 모두, 서비스 호출 0)', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    mockQueue['scene/C'] = 4;
    const r = await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['A', 'Z', 'A', 'C'] });
    expect(r.isError).toBe(true);
    expect(text(r).startsWith(SCENE_BIN_PREPARE_HEAD)).toBe(true);
    expect(data(r).problems).toEqual([
      { item: 'names[1] 「Z」', reason: expect.stringContaining('씬 목록에 없습니다') },
      { item: 'names[2] 「A」', reason: SCENE_BIN_TWICE_REASON },
      { item: 'names[3] 「C」', reason: sceneBinQueueReason(4) },
    ]);
    expect(ops.moveSceneToTrash).not.toHaveBeenCalled();
    expect(names(s)).toEqual(['A', 'B', 'C', 'D']);
  });

  test('편집 창에 열린 씬은 거부(서비스 호출 0), 목록 번호가 바뀌면 거부', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const list = await listRev(deps);
    registerEditingScene(s.scenes.get('B')!);
    const r = await call(deps, 'scene_delete', { list_revision: list, names: ['A', 'B'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(editingSceneReason('B'));
    expect(ops.moveSceneToTrash).not.toHaveBeenCalled();
    resetEditingScenesForTest();
    s.addScene(genScene('E', 0));
    const stale = await call(deps, 'scene_delete', { list_revision: list, names: ['A'] });
    expect(stale.isError).toBe(true);
    expect(data(stale).problems[0].reason).toBe(REVISION_LIST_CHANGED);
    expect(ops.moveSceneToTrash).not.toHaveBeenCalled();
  });

  test('일부 실패: 앞의 것은 휴지통에 그대로(되돌리기 1항목에 그것만), 실패 사유, 뒤는 건너뜀', async () => {
    const s = makeSession();
    const service = makeService();
    const base = fakeStructure();
    const ops: SceneStructureOps = {
      ...base.ops,
      moveSceneToTrash: jest.fn(async (ss: Session, sc: GenericScene, origin?: any) => {
        if (sc.name === 'B') throw new Error('이미지 폴더를 옮기지 못했습니다');
        return base.ops.moveSceneToTrash(ss, sc, origin);
      }),
    };
    const deps = depsWith(service, ops);
    const r = await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['A', 'B', 'C'] });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['B', 'C', 'D']);
    expect(data(r).results).toEqual([
      { name: 'A', status: 'trashed', trash: { name: 'A', revision: expect.any(String) } },
      { name: 'B', status: 'failed', reason: '이미지 폴더를 옮기지 못했습니다' },
      { name: 'C', status: 'skipped', reason: SCENE_BIN_SKIPPED_REASON },
    ]);
    expect(text(r)).toContain('3개 중 1개를 휴지통으로 보냈고 1개는 실패했습니다');
    expect(text(r)).toContain('그대로 휴지통에 있습니다');
    expect(service.entries(s).past.map((e) => e.label)).toEqual(['에이전트: 씬 삭제: A']);
    // 하나도 못 지웠으면 오류 결과
    const none = await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['B'] });
    expect(none.isError).toBe(true);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('계획 모드 = 미리보기(휴지통으로 갈 씬·이미지 수·거부될 씬), 아무것도 바꾸지 않음', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const deps = depsWith(service, ops);
    mockQueue['scene/D'] = 1;
    const r = await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['A', 'C', 'D'] }, 'plan');
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.preview).toBe(true);
    expect(d.toTrash).toEqual([
      { name: 'A', images: 2 },
      { name: 'C', images: 5 },
    ]);
    expect(d.refused).toEqual([{ name: 'D', reason: sceneBinQueueReason(1) }]);
    expect(ops.moveSceneToTrash).not.toHaveBeenCalled();
    expect(names(s)).toEqual(['A', 'B', 'C', 'D']);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('MCP 연결의 편집 자동은 거부(「자동」으로 바꾸면 된다), 연결 종류 없이 확인 실행기가 없으면 실행하지 않음, 취소된 호출은 시작하지 않음', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const args = { list_revision: await listRev(deps), names: ['A'] };
    const mcp = await call(deps, 'scene_delete', args, 'edit-auto');
    expect(mcp).toEqual({ content: [{ type: 'text', text: agentModeDenyReason('edit-auto', 'delete', 'mcp') }], isError: true });
    expect(text(mcp)).toContain('「자동」(으)로 바꾸면 됩니다');
    const inApp = await call(deps, 'scene_delete', args, 'edit-auto', {});
    expect(text(inApp)).toBe(CONFIRM_UNAVAILABLE);
    const aborted = new AbortController();
    aborted.abort();
    const cancelled = await call(deps, 'scene_delete', args, 'auto', { connection: 'mcp', signal: aborted.signal });
    expect(text(cancelled)).toBe(CONFIRM_CANCELLED);
    expect(ops.moveSceneToTrash).not.toHaveBeenCalled();
    expect(names(s)).toEqual(['A', 'B', 'C', 'D']);
  });

  test('둘째 대상 직전 재확인 — 첫 씬을 옮기는 동안 걸린 예약은 그 씬을 지우지 않는다', async () => {
    const s = makeSession();
    const service = makeService();
    const base = fakeStructure();
    const ops: SceneStructureOps = {
      ...base.ops,
      moveSceneToTrash: jest.fn(async (ss: Session, sc: GenericScene, origin?: any) => {
        mockQueue['scene/C'] = 2; // 사람이 그사이 C 에 예약을 걸었다
        return base.ops.moveSceneToTrash(ss, sc, origin);
      }),
    };
    const deps = depsWith(service, ops);
    const r = await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['A', 'C'] });
    expect(data(r).results[1]).toEqual({ name: 'C', status: 'failed', reason: sceneBinQueueReason(2) });
    expect(names(s)).toEqual(['B', 'C', 'D']);
  });
});

describe('씬 휴지통 목록(scene_list 의 trash: true — 옛 trash_list)', () => {
  test('최근 것 먼저·쪽 나누기·종류 거르기·에이전트 표시·원래 이름, 읽지 못하면 오류', async () => {
    makeSession();
    const deps = depsWith(makeService(), fakeStructure().ops);
    mockBin.set('old', { name: 'old', type: 'scene', deletedAt: 1000 });
    mockBin.set('V', { name: 'V', type: 'inpaint', deletedAt: 3000, byAgent: true });
    mockBin.set('A (2)', { name: 'A (2)', type: 'scene', deletedAt: 2000, originalName: 'A' });
    const first = data(await runAgentTool('scene_list', { trash: true, limit: 2 }, deps));
    expect(first.total).toBe(3);
    expect(first.items.map((x: any) => x.name)).toEqual(['V', 'A (2)']);
    expect(first.items[0]).toMatchObject({ type: 'inpaint', byAgent: true, originalName: 'V', trashedAt: new Date(3000).toISOString() });
    expect(first.items[1]).toMatchObject({ originalName: 'A', byAgent: false });
    expect(first.nextOffset).toBe(2);
    const second = data(await runAgentTool('scene_list', { trash: true, limit: 2, offset: 2 }, deps));
    expect(second.items.map((x: any) => x.name)).toEqual(['old']);
    expect(second.nextOffset).toBeNull();
    expect(second.listRevision).toBe(first.listRevision);
    const scenesOnly = data(await runAgentTool('scene_list', { trash: true, type: 'scene' }, deps));
    expect(scenesOnly.items.map((x: any) => x.name)).toEqual(['A (2)', 'old']);
    mockBinFails = true;
    const failed = await runAgentTool('scene_list', { trash: true }, deps);
    expect(failed.isError).toBe(true);
    expect(text(failed)).toContain('씬 휴지통을 읽지 못해');
  });
});

describe('trash_restore', () => {
  test('scene_delete 결과의 번호로 바로 되살림 — 휴지통 안 이름·맨 끝·새 번호, 되돌리기 1항목(화면과 같은 이름표)', async () => {
    const s = makeSession();
    const service = makeService();
    const { ops } = fakeStructure();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, ops, recs);
    const del = data(await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['A'] }));
    const r = await call(deps, 'trash_restore', { items: [del.results[0].trash] }, 'edit-auto');
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['B', 'C', 'D', 'A']);
    const row = data(r).results[0];
    expect(row).toMatchObject({ name: 'A', status: 'restored', restoredAs: 'A', place: { at: 'end', index: 3, count: 4 } });
    expect(row.revision).toBe(data(await runAgentTool('scene_list', { names: ['A'] }, deps)).items[0].revision);
    expect(data(r).listRevisions).toEqual({ scene: await listRev(deps) });
    const past = service.entries(s).past;
    expect(past.map((e) => e.label)).toEqual(['에이전트: 씬 삭제: A', UNDO_TEXT.sceneTrashRestore('A')]);
    expect(recs[1]).toMatchObject({ tool: 'trash_restore', label: '에이전트: 휴지통에서 씬 되살리기: A', undoEntryId: past[1].id });
    await service.undo(s);
    expect(names(s)).toEqual(['B', 'C', 'D']);
  });

  test('거부 — 같은 이름 씬이 있음·휴지통에 없음·번호 다름(같은 이름을 다시 지움)·두 번(서비스 호출 0)', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const del = data(await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['A', 'B'] }));
    const [a, b] = del.results.map((x: any) => x.trash);
    s.addScene(genScene('A', 0)); // 사람이 같은 이름 씬을 새로 만듦
    const r = await call(deps, 'trash_restore', { items: [a, { name: 'none', revision: a.revision }, b, b] }, 'auto');
    expect(r.isError).toBe(true);
    expect(text(r).startsWith(BRING_BACK_PREPARE_HEAD)).toBe(true);
    expect(data(r).problems).toEqual([
      { item: 'items[0] 「A」', reason: bringBackTakenReason('scene', 'A') },
      { item: 'items[1] 「none」', reason: BRING_BACK_GONE_REASON },
      { item: 'items[3] 「B」', reason: expect.stringContaining('두 번') },
    ]);
    // B 를 되살린 뒤 같은 이름의 다른 씬 B 를 다시 지우면 옛 번호로는 되살리지 않는다
    expect((await call(deps, 'trash_restore', { items: [b] }, 'auto')).isError).toBeFalsy();
    await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['B'] });
    const stale = await call(deps, 'trash_restore', { items: [b] }, 'auto');
    expect(data(stale).problems).toEqual([{ item: 'items[0] 「B」', reason: BRING_BACK_CHANGED_REASON }]);
    expect(ops.restoreScene).toHaveBeenCalledTimes(1);
  });

  test('계획 모드 = 미리보기만(되살리지 않음)', async () => {
    const s = makeSession();
    const { ops } = fakeStructure();
    const deps = depsWith(makeService(), ops);
    const del = data(await call(deps, 'scene_delete', { list_revision: await listRev(deps), names: ['C'] }));
    const r = await call(deps, 'trash_restore', { items: [del.results[0].trash] }, 'plan');
    expect(data(r)).toMatchObject({ preview: true, toRestore: [{ name: 'C', type: 'scene', originalName: 'C' }] });
    expect(ops.restoreScene).not.toHaveBeenCalled();
    expect(names(s)).toEqual(['A', 'B', 'D']);
  });
});
