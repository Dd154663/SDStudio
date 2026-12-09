// 휴지통이 있는 삭제 1단계 — delete·trash_restore 의 target: 'project' 갈래와 project_list 의 trash: true.
//   · 정의(순수 agent/agentProjectBin.ts·agentSceneDelete.ts·agentSceneTrash.ts·agentProjectList.ts) + 앱 쪽(models/agentProjectTrashApp.ts)을
//     메모리 가짜 저장소(ProjectDeleteUndoOps)·실제 deleteProjectRecorded·restoreProjectRecorded·실제 UndoService 로 잇는다.
//   · 입력 검증(사유 글), 범위가 입력에 따름(관문 — 열린 프로젝트 없이 프로젝트는 통과·씬은 막힘, 편집 자동에서 삭제 거부·복원 실행),
//     준비 단계 거부 사유 하나하나, 미리보기, 적용(되돌리기 1항목·결과 revision 으로 바로 되살리기), 실패 뒤 skipped, 구 배치 두 갈래,
//     휴지통 목록 읽기, 확인 창 글
jest.mock('..', () => ({
  isMobile: false,
  backend: {},
  gameService: { getOutputs: () => [] },
  taskQueueService: { isRunning: () => false, isEmpty: () => true },
  trashService: { getDeletedScenes: () => [] },
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  sessionService: {},
  templateService: {},
  projectTemplateService: {},
}));
jest.mock('../AppService', () => ({
  appState: { curSession: undefined, dialogs: [], pushMessage: jest.fn() },
}));

import { GLOBAL_UNDO_SCOPE, UndoService, UNDO_TEXT } from '../undoService';
import type { ProjectDeleteUndoOps } from '../projectDeleteUndo';
import {
  binProjectsForAgent,
  bringBackProjectsForAgent,
  readProjectBinForAgent,
  resetAgentProjectTrashForTest,
} from '../agentProjectTrashApp';
import type { AgentProjectTrashAppEnv } from '../agentProjectTrashApp';
import {
  PROJECT_BIN_BUSY,
  PROJECT_BIN_INTERNAL,
  PROJECT_BIN_LEGACY_SAME_NAME,
  PROJECT_BIN_LEGACY_UNKNOWN,
  PROJECT_BIN_LOCK_UNKNOWN,
  PROJECT_BIN_NOT_FOUND,
  PROJECT_BIN_OPEN_HERE,
  PROJECT_BIN_OTHER_WINDOW,
  PROJECT_BIN_PREPARE_HEAD,
  PROJECT_BIN_QUEUE_UNKNOWN,
  PROJECT_BIN_REVISION_CHANGED,
  PROJECT_BIN_SKIPPED_REASON,
  PROJECT_BIN_TEMPLATES_UNKNOWN,
  PROJECT_BIN_TWICE_REASON,
  PROJECT_BIN_TYPE_SCENE_ONLY,
  PROJECT_BRING_BACK_CHANGED_REASON,
  PROJECT_BRING_BACK_GONE_REASON,
  PROJECT_BRING_BACK_LAST_READ_AMBIGUOUS,
  PROJECT_BRING_BACK_LEGACY_NEW_NAME,
  PROJECT_BRING_BACK_LEGACY_TAKEN,
  PROJECT_BRING_BACK_MALFORMED,
  PROJECT_BRING_BACK_SAME_FINAL,
  projectBinQueueReason,
  projectBringBackTakenReason,
} from '../agent/agentProjectBin';
import type { AgentProjectBinRequest, AgentProjectBringBackRequest } from '../agent/agentProjectBin';
import { SCENE_DELETE_DEF } from '../agent/agentSceneDelete';
import { BRING_BACK_NEW_NAME_PROJECT_ONLY, TRASH_RESTORE_DEF } from '../agent/agentSceneTrash';
import {
  PROJECT_BIN_RETENTION_DAYS,
  PROJECT_LIST_DEF,
  PROJECT_LIST_TRASH_ONLY_ARGS,
  snapshotListRevision,
} from '../agent/agentProjectList';
import { actionScopeOf, createActionRegistry, validateActionDef } from '../agent/agentActions';
import type { ActionContext, AgentWriteReadiness } from '../agent/agentActions';
import { judge, WRITE_REASON_NO_PROJECT } from '../agent/agentGate';
import { agentModeDenyReason } from '../agent/agentPermission';
import { callEndpointAction } from '../agent/agentEndpoint';
import { binnedProjectRevision } from '../agent/agentRevision';
import { resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
import { REVISION_LIST_UNREAD, REVISION_UNREAD } from '../agent/agentWriteShared';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import type { AgentBinnedProjectView, AgentProjectListSnapshot, AgentReadDeps } from '../agent/agentReadTools';
import type { AgentWorkspaceAppliedActivity, AgentWriteOps } from '../agent/agentWriteShared';
import { PROJECT_RETENTION_DAYS } from '../trash/trashTypes';

// ── 메모리 가짜 저장소(프로젝트 목록·프로젝트 휴지통 — 신 배치는 물리 폴더별, 구 배치는 이름 하나) ──

class FakeStore {
  projects: string[] = [];
  folderOf: Record<string, string | null> = {};
  bin: AgentBinnedProjectView[] = [];
  workspace = true;
  /** 다른 창에 열림(서비스가 조용히 돌아옴 — 잠금 조회와 별개로 흉내) */
  silent = new Set<string>();
  calls: string[] = [];
  clock = 1_000_000;
  seq = 0;
  dirs: Record<string, string> = {};

  dirOf(name: string): string | undefined {
    if (!this.workspace) return undefined;
    if (!this.dirs[name]) this.dirs[name] = `${name}__${++this.seq}`;
    return this.dirs[name];
  }

  ops(): ProjectDeleteUndoOps {
    return {
      listProjects: () => this.projects.slice(),
      listFolders: () => [],
      getFolderOf: (n) => this.folderOf[n] ?? null,
      physicalDirOf: (n) => (this.projects.includes(n) ? this.dirOf(n) : undefined),
      getDeletedProjects: async () => this.bin.map((e) => ({ name: e.name, ...(e.dir ? { dir: e.dir } : {}) })),
      deleteProject: async (name) => {
        this.calls.push(`delete:${name}`);
        await Promise.resolve();
        if (this.silent.has(name)) return { kind: 'still-present', closedCurrent: false };
        const dir = this.dirOf(name);
        this.projects = this.projects.filter((p) => p !== name);
        delete this.dirs[name];
        this.clock += 1000;
        this.bin = this.bin.concat([{ name, deletedAt: this.clock, ...(dir ? { dir } : {}) }]);
        return { kind: 'deleted', closedCurrent: false };
      },
      restoreFromTrash: async (name, opts) => {
        this.calls.push(`restore:${name}:${opts.dir ?? ''}:${opts.newName ?? ''}`);
        await Promise.resolve();
        const entry = this.bin.find((e) => e.name === name && (opts.dir === undefined || e.dir === opts.dir));
        if (!entry) throw new Error('프로젝트를 휴지통에서 찾을 수 없습니다');
        const final = opts.newName ?? name;
        if (this.projects.includes(final)) throw new Error(`같은 이름의 프로젝트 "${final}"이(가) 이미 있습니다.`);
        this.bin = this.bin.filter((e) => e !== entry);
        this.projects = this.projects.concat([final]);
        if (entry.dir) this.dirs[final] = entry.dir;
        return { name: final, ...(entry.dir ? { dir: entry.dir } : {}), sidecarRestored: false, sidecarFailed: [] };
      },
      moveToFolder: async () => {},
      createFolder: async () => {},
      deleteFolder: async () => {},
      folderDeleteTarget: () => null,
      getFolderColor: () => undefined,
      setFolderColor: async () => {},
      getOrderedFolders: () => [],
      setFolderOrder: async () => {},
      getProjectsInFolder: () => [],
      snapshotFolderTemplates: async () => ({ assignments: [], locals: [], applications: [] }),
      restoreFolderTemplates: async () => ({ failed: 0 }),
    } as ProjectDeleteUndoOps;
  }
}

const okWrite: AgentWriteReadiness = { projectOpen: false, readOnlyMirror: false, lockMine: false, resourceBusy: false, editingScenes: [] };
const KINDS = ['read', 'edit', 'delete', 'create'] as const;

interface HarnessOpts {
  workspace?: boolean;
}

function harness(o: HarnessOpts = {}) {
  const service = new UndoService({
    curSession: () => undefined,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
  const store = new FakeStore();
  store.workspace = o.workspace ?? true;
  store.projects = ['A', 'B', 'C', 'Open', 'Quick', 'Tpl', 'Busy', 'Queued'];
  const ops = store.ops();
  const state = {
    hidden: ['Quick', 'Tpl'],
    sceneTemplates: ['Tpl'],
    current: 'Open' as string | null,
    busy: new Set<string>(['Busy']),
    remains: { Queued: 3 } as Record<string, number>,
    queueFails: false,
    templatesUnavailable: false,
    /** 준비 단계의 다른 창 조회(deps.projectOpenElsewhere) */
    elsewhere: new Set<string>(),
    elsewhereThrows: new Set<string>(),
    /** 실행 중 다른 창 잠금(env.lockedElsewhere) */
    lockedAtRun: new Set<string>(),
    /** 구 배치 같은 이름 휴지통 파일(env·실행기 공용) */
    legacyBinned: new Set<string>(),
    legacyThrows: false,
  };
  const env: AgentProjectTrashAppEnv = {
    listProjects: () => store.projects.slice(),
    physicalDirOf: (n) => (store.projects.includes(n) ? store.dirOf(n) : undefined),
    workspace: () => store.workspace,
    lockedElsewhere: async (n) => {
      store.calls.push(`query:${n}`);
      return state.lockedAtRun.has(n);
    },
    legacyBinned: async (n) => {
      store.calls.push(`legacy:${n}`);
      if (state.legacyThrows) throw new Error('scan');
      return state.legacyBinned.has(n);
    },
    readBin: async () => store.bin.map((e) => ({ ...e })),
    undoOps: ops,
  };
  const snap = (): AgentProjectListSnapshot => ({
    listState: 'ready',
    names: store.projects.slice(),
    folderOf: Object.fromEntries(store.projects.map((n) => [n, store.folderOf[n] ?? ''])),
    folders: [],
    favorites: [],
    sceneTemplates: state.sceneTemplates.slice(),
    hidden: state.hidden.slice(),
    templatesUnavailable: state.templatesUnavailable,
    recent: [],
    current: state.current,
  });
  const recorded: AgentWorkspaceAppliedActivity[] = [];
  const binRuns: AgentProjectBinRequest[] = [];
  const bringRuns: AgentProjectBringBackRequest[] = [];
  const writer = {
    resourceBusyNow: () => false,
    isWindowHidden: () => false,
    flushHiddenWindow: async () => {},
    recordApplied: () => {},
    recordWorkspaceApplied: (rec: AgentWorkspaceAppliedActivity) => recorded.push(rec),
    projectBusyByName: (n: string) => state.busy.has(n),
    projectStorageLayout: () => (store.workspace ? 'workspace' : 'legacy'),
    legacyProjectBinned: async (n: string) => {
      if (state.legacyThrows) throw new Error('scan');
      return !store.workspace && state.legacyBinned.has(n);
    },
    projectNameInvalid: (n: string) => (n.includes('/') ? '경로 구분자 포함' : n.startsWith('.') ? '점(.) 시작 이름' : null),
    undoLabels: {
      projectBin: (names: readonly string[], all: boolean) => UNDO_TEXT.agentProjectBinned(names, all),
      projectBringBack: (names: readonly string[]) => UNDO_TEXT.agentProjectBroughtBack(names),
    },
    binProjects: jest.fn((req: AgentProjectBinRequest, signal?: AbortSignal) => {
      binRuns.push(req);
      return binProjectsForAgent(req, signal, { service, env });
    }),
    bringBackProjects: jest.fn((req: AgentProjectBringBackRequest, signal?: AbortSignal) => {
      bringRuns.push(req);
      return bringBackProjectsForAgent(req, signal, { service, env });
    }),
  } as unknown as AgentWriteOps;
  const deps = {
    getSession: () => undefined,
    queue: () => {
      if (state.queueFails) throw new Error('queue');
      return { running: false, done: 0, total: 0, projectRemains: state.remains, runningProject: null };
    },
    projectList: snap,
    projectOpenElsewhere: async (n: string) => {
      if (state.elsewhereThrows.has(n)) throw new Error('lock');
      return state.elsewhere.has(n);
    },
    projectBin: async () => store.bin.map((e) => ({ ...e })),
    writer,
  } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, write: okWrite, connection: 'mcp' };
  const reg = createActionRegistry<AgentReadDeps>([SCENE_DELETE_DEF as any, TRASH_RESTORE_DEF as any, PROJECT_LIST_DEF as any]);
  const call = (tool: string, args: unknown, mode: 'plan' | 'edit-auto' | 'auto' = 'auto') =>
    callEndpointAction(reg, tool, args, ctx, mode, KINDS);
  const rev = () => snapshotListRevision(snap());
  const past = () => service.entries(GLOBAL_UNDO_SCOPE).past;
  return { service, store, state, env, snap, rev, call, recorded, binRuns, bringRuns, writer, past, deps, ctx };
}

const data = (r: any) => {
  if (r.structuredContent) return r.structuredContent;
  const t: string = r.content[0].text;
  const i = t.indexOf('{');
  return JSON.parse(i > 0 ? t.slice(i) : t);
};
const text = (r: any): string => r.content.map((c: any) => c.text).join('\n');

beforeEach(() => resetAgentProjectTrashForTest());

// ── 정의·입력 ──

describe('정의 — 범위가 입력에 따름, 옛 모양 그대로', () => {
  test('등록 검사 통과, scope 함수(씬 project·프로젝트 workspace), 프로젝트 대상의 targetScenes 는 빈 목록', () => {
    expect(() => validateActionDef(SCENE_DELETE_DEF as any)).not.toThrow();
    expect(() => validateActionDef(TRASH_RESTORE_DEF as any)).not.toThrow();
    const sd = SCENE_DELETE_DEF.parse({ target: 'project', list_revision: 'r1.a.b', names: ['A'] });
    const sc = SCENE_DELETE_DEF.parse({ list_revision: 'r1.a.b', names: ['A'] });
    expect(actionScopeOf(SCENE_DELETE_DEF, sd)).toBe('workspace');
    expect(actionScopeOf(SCENE_DELETE_DEF, sc)).toBe('project');
    expect(actionScopeOf(SCENE_DELETE_DEF, SCENE_DELETE_DEF.parse({ target: 'scene', list_revision: 'r1.a.b', names: ['A'] }))).toBe('project');
    expect(SCENE_DELETE_DEF.targetScenes!(sd, {} as any)).toEqual([]);
    expect(SCENE_DELETE_DEF.targetScenes!(sc, {} as any)).toEqual([{ type: 'scene', name: 'A' }]);
    const rp = TRASH_RESTORE_DEF.parse({ target: 'project', items: [{ name: 'A', revision: 'r1.a.b' }] });
    expect(actionScopeOf(TRASH_RESTORE_DEF, rp)).toBe('workspace');
    expect(actionScopeOf(TRASH_RESTORE_DEF, TRASH_RESTORE_DEF.parse({ items: [{ name: 'A', revision: 'r1.a.b' }] }))).toBe('project');
    for (const d of [SCENE_DELETE_DEF, TRASH_RESTORE_DEF, PROJECT_LIST_DEF]) {
      expect(JSON.stringify(d.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    }
    // 2026-12-08 조각 휴지통 — target: piece 는 names 를 빼면 그룹 통째라 names 는 스키마 필수에서 빠지고 갈래마다 parse 가 본다
    // 묶음 5 파트 2 — target: image 는 list_revision 없이(지금 목록 기준) 받아 스키마 필수에서 빠지고, 다른 갈래는 parse 가 종전 글 그대로 요구한다
    expect((SCENE_DELETE_DEF.inputSchema as any).required).toBeUndefined();
    for (const target of [undefined, 'project', 'piece']) {
      expect(() => SCENE_DELETE_DEF.parse({ ...(target ? { target } : {}), names: ['A'], ...(target === 'piece' ? { group: 'g' } : {}) })).toThrow('list_revision');
    }
    expect({ kind: SCENE_DELETE_DEF.kind, hc: SCENE_DELETE_DEF.humanConfirm, rec: SCENE_DELETE_DEF.recovery }).toEqual({ kind: 'delete', hc: true, rec: 'trash' });
    expect({ kind: TRASH_RESTORE_DEF.kind, hc: TRASH_RESTORE_DEF.humanConfirm, rec: TRASH_RESTORE_DEF.recovery }).toEqual({ kind: 'edit', hc: false, rec: 'undo' });
  });

  test('옛 모양의 입력은 한 글자도 다르지 않게 읽힌다(target 칸이 생기지 않음)', () => {
    expect(SCENE_DELETE_DEF.parse({ type: 'inpaint', list_revision: 'r1.a.b', names: ['A'] })).toEqual({ type: 'inpaint', listRevision: 'r1.a.b', names: ['A'] });
    expect(SCENE_DELETE_DEF.parse({ target: 'scene', list_revision: 'r1.a.b', names: ['A'] })).toEqual({ type: 'scene', listRevision: 'r1.a.b', names: ['A'] });
    expect(TRASH_RESTORE_DEF.parse({ items: [{ name: 'A', revision: 'r1.a.b' }] })).toEqual({ items: [{ name: 'A', revision: 'r1.a.b' }] });
  });

  test('입력 검사 — 사유 글', () => {
    expect(() => SCENE_DELETE_DEF.parse({ target: 'folder', list_revision: 'r', names: ['A'] })).toThrow(/target/);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'project', type: 'scene', list_revision: 'r', names: ['A'] })).toThrow(PROJECT_BIN_TYPE_SCENE_ONLY);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'project', names: ['A'] })).toThrow(/list_revision/);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'project', list_revision: 'r', names: [] })).toThrow(/names/);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'project', list_revision: 'r', names: Array.from({ length: 21 }, (_x, i) => `p${i}`) })).toThrow('20');
    expect(() => TRASH_RESTORE_DEF.parse({ items: [{ name: 'A', revision: 'r', newName: 'B' }] })).toThrow(BRING_BACK_NEW_NAME_PROJECT_ONLY);
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'x', items: [{ name: 'A', revision: 'r' }] })).toThrow(/target/);
    expect(TRASH_RESTORE_DEF.parse({ target: 'project', items: [{ name: 'A', revision: 'r', newName: 'B' }] })).toEqual({
      target: 'project',
      items: [{ name: 'A', revision: 'r', newName: 'B' }],
    });
    expect(() => PROJECT_LIST_DEF.parse({ trash: true, folder: '' })).toThrow(PROJECT_LIST_TRASH_ONLY_ARGS);
    expect(() => PROJECT_LIST_DEF.parse({ trash: true, includeSubfolders: true })).toThrow(PROJECT_LIST_TRASH_ONLY_ARGS);
    expect(() => PROJECT_LIST_DEF.parse({ trash: 'yes' })).toThrow(/trash/);
    expect(PROJECT_LIST_DEF.parse({ trash: true, limit: 5 })).toEqual({ folder: undefined, includeSubfolders: false, offset: 0, limit: 5, trash: true });
    expect(PROJECT_LIST_DEF.parse({ trash: false })).not.toHaveProperty('trash');
  });

  test('보존 일수가 휴지통 단일 출처와 같다', () => {
    expect(PROJECT_BIN_RETENTION_DAYS).toBe(PROJECT_RETENTION_DAYS);
  });
});

describe('관문 — 열린 프로젝트 없이, 권한 모드', () => {
  const noProject: AgentWriteReadiness = { projectOpen: false, readOnlyMirror: false, lockMine: false, resourceBusy: false, editingScenes: [] };
  const ctxOf = (h: ReturnType<typeof harness>) => ({ ...h.ctx, write: noProject });

  test('열린 프로젝트가 없어도 프로젝트 대상은 통과, 씬 대상은 막힘', () => {
    const h = harness();
    const project = SCENE_DELETE_DEF.parse({ target: 'project', list_revision: 'r1.a.b', names: ['A'] });
    const scene = SCENE_DELETE_DEF.parse({ list_revision: 'r1.a.b', names: ['A'] });
    expect(judge(SCENE_DELETE_DEF as any, project, ctxOf(h), 'auto')).toEqual({ verdict: 'allow' });
    expect(judge(SCENE_DELETE_DEF as any, scene, ctxOf(h), 'auto')).toEqual({ verdict: 'forbidden', reason: WRITE_REASON_NO_PROJECT });
    const rp = TRASH_RESTORE_DEF.parse({ target: 'project', items: [{ name: 'A', revision: 'r1.a.b' }] });
    const rs = TRASH_RESTORE_DEF.parse({ items: [{ name: 'A', revision: 'r1.a.b' }] });
    expect(judge(TRASH_RESTORE_DEF as any, rp, ctxOf(h), 'auto')).toEqual({ verdict: 'allow' });
    expect(judge(TRASH_RESTORE_DEF as any, rs, ctxOf(h), 'auto')).toEqual({ verdict: 'forbidden', reason: WRITE_REASON_NO_PROJECT });
  });

  test('편집 자동(MCP): 프로젝트 삭제는 거부(실행기 안 부름), 프로젝트 복원은 실행', async () => {
    const h = harness();
    const r = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A'] }, 'edit-auto');
    expect(r.isError).toBe(true);
    expect(text(r)).toBe(agentModeDenyReason('edit-auto', 'delete', 'mcp'));
    expect(h.binRuns).toHaveLength(0);
    expect(h.store.projects).toContain('A');
    // 사람이 지운 것을 되살리기는 편집 자동에서 실행
    await h.store.ops().deleteProject('A');
    const entry = h.store.bin[0];
    const rr = await h.call('trash_restore', { target: 'project', items: [{ name: 'A', revision: binnedProjectRevision(entry) }] }, 'edit-auto');
    expect(rr.isError).toBeFalsy();
    expect(data(rr).restoredCount).toBe(1);
    expect(h.store.projects).toContain('A');
  });
});

// ── 삭제 ──

describe('delete target: project — 준비(전부 검사)', () => {
  test('거부 사유 하나하나 — 하나라도 걸리면 아무것도 지우지 않음(실행기 안 부름)', async () => {
    const h = harness();
    h.store.projects = h.store.projects.concat(['Elsewhere', 'LockUnknown']);
    h.state.elsewhere.add('Elsewhere');
    h.state.elsewhereThrows.add('LockUnknown');
    const r = await h.call('delete', {
      target: 'project',
      list_revision: h.rev(),
      names: ['A', 'A', 'Nope', 'Quick', 'Open', 'Busy', 'Queued', 'Elsewhere', 'LockUnknown'],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(PROJECT_BIN_PREPARE_HEAD);
    expect(t).toContain(`names[1] 「A」: ${PROJECT_BIN_TWICE_REASON}`);
    expect(t).toContain(`names[2] 「Nope」: ${PROJECT_BIN_NOT_FOUND}`);
    expect(t).toContain(`names[3] 「Quick」: ${PROJECT_BIN_INTERNAL}`);
    expect(t).toContain(`names[4] 「Open」: ${PROJECT_BIN_OPEN_HERE}`);
    expect(t).toContain(`names[5] 「Busy」: ${PROJECT_BIN_BUSY}`);
    expect(t).toContain(`names[6] 「Queued」: ${projectBinQueueReason(3)}`);
    expect(t).toContain(`names[7] 「Elsewhere」: ${PROJECT_BIN_OTHER_WINDOW}`);
    expect(t).toContain(`names[8] 「LockUnknown」: ${PROJECT_BIN_LOCK_UNKNOWN}`);
    expect(t).not.toContain('names[0]');
    expect(h.binRuns).toHaveLength(0);
    expect(h.store.calls.filter((c) => c.startsWith('delete:'))).toEqual([]);
  });

  test('숨김 씬 템플릿은 지울 수 있고, 숨김 지정을 못 읽으면 거부, 예약을 못 읽으면 거부', async () => {
    const h = harness();
    h.state.templatesUnavailable = true;
    const r1 = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A'] });
    expect(text(r1)).toContain(PROJECT_BIN_TEMPLATES_UNKNOWN);
    h.state.templatesUnavailable = false;
    h.state.queueFails = true;
    const r2 = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A'] });
    expect(text(r2)).toContain(PROJECT_BIN_QUEUE_UNKNOWN);
    h.state.queueFails = false;
    const r3 = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['Tpl'] });
    expect(r3.isError).toBeFalsy();
    expect(h.store.projects).not.toContain('Tpl');
    expect(h.past()[h.past().length - 1].label).toBe('에이전트: 씬 템플릿 삭제: Tpl');
  });

  test('list_revision 이 다르면 전부 거절(바뀜·모양 다름)', async () => {
    const h = harness();
    const old = h.rev();
    h.store.projects = h.store.projects.concat(['New']);
    const r = await h.call('delete', { target: 'project', list_revision: old, names: ['A'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(PROJECT_BIN_REVISION_CHANGED);
    const r2 = await h.call('delete', { target: 'project', list_revision: 'abc', names: ['A'] });
    expect(r2.isError).toBe(true);
    expect(text(r2)).toMatch(/project_list/);
    expect(h.binRuns).toHaveLength(0);
  });

  test('구 배치: 같은 이름 휴지통 파일이 있으면 거부(삭제 흐름을 부르지 않음), 확인 못 하면 거부, 신 배치는 묻지 않음', async () => {
    const h = harness({ workspace: false });
    h.state.legacyBinned.add('A');
    const r = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A'] });
    expect(text(r)).toContain(`names[0] 「A」: ${PROJECT_BIN_LEGACY_SAME_NAME}`);
    expect(h.store.calls).toEqual([]);
    h.state.legacyThrows = true;
    const r2 = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['B'] });
    expect(text(r2)).toContain(PROJECT_BIN_LEGACY_UNKNOWN);
    expect(h.store.calls).toEqual([]);
    const w = harness();
    w.state.legacyBinned.add('A');
    const r3 = await w.call('delete', { target: 'project', list_revision: w.rev(), names: ['A'] });
    expect(r3.isError).toBeFalsy();
    expect(w.store.calls.some((c) => c.startsWith('legacy:'))).toBe(false);
  });

  test('구 배치: 준비 뒤 실행 중에 같은 이름 휴지통 파일이 생겼으면 그 대상에서 멈춘다(삭제 흐름을 부르지 않음)', async () => {
    const h = harness({ workspace: false });
    const req: AgentProjectBinRequest = { targets: [{ name: 'A', sceneTemplate: false }, { name: 'B', sceneTemplate: false }], label: 'L', recheck: () => null };
    h.state.legacyBinned.add('A');
    const out = await binProjectsForAgent(req, undefined, { service: h.service, env: h.env });
    expect(out.results).toEqual([
      { name: 'A', status: 'failed', reason: PROJECT_BIN_LEGACY_SAME_NAME },
      { name: 'B', status: 'skipped' },
    ]);
    expect(h.store.calls).toEqual(['query:A', 'legacy:A']);
    expect(h.past()).toHaveLength(0);
  });

  test('계획 모드 미리보기 — 지워질 것과 거부 항목을 함께, 아무것도 바꾸지 않음', async () => {
    const h = harness();
    const r = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A', 'Tpl', 'Open'] }, 'plan');
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.preview).toBe(true);
    expect(d.target).toBe('project');
    expect(d.toTrash).toEqual([{ name: 'A' }, { name: 'Tpl', sceneTemplate: true }]);
    expect(d.refused).toEqual([{ name: 'Open', reason: PROJECT_BIN_OPEN_HERE }]);
    expect(h.binRuns).toHaveLength(0);
    expect(h.store.projects).toContain('A');
    expect(h.past()).toHaveLength(0);
  });
});

describe('delete target: project — 실행', () => {
  test('차례로 휴지통으로, 결과의 trash.revision 으로 바로 되살릴 수 있고, 되돌리기 한 번에 전부 돌아옴, 알림의 되돌리기 단추', async () => {
    const h = harness();
    const r = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A', 'B'] });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.ok).toBe(true);
    expect(d.target).toBe('project');
    expect(d.trashedCount).toBe(2);
    expect(d.results.map((x: any) => [x.name, x.status])).toEqual([['A', 'trashed'], ['B', 'trashed']]);
    const entryA = h.store.bin.find((e) => e.name === 'A')!;
    expect(d.results[0].trash).toEqual({ name: 'A', revision: binnedProjectRevision(entryA) });
    expect(JSON.stringify(d)).not.toContain(entryA.dir!); // 물리 폴더는 결과에 내지 않는다
    expect(d.listRevision).toBe(h.rev());
    expect(d.undo.label).toBe('에이전트: 프로젝트 2개 삭제');
    // 잠금 조회가 삭제보다 먼저
    expect(h.store.calls).toEqual(['query:A', 'delete:A', 'query:B', 'delete:B']);
    // 전역 되돌리기 1항목
    expect(h.past()).toHaveLength(1);
    expect(h.past()[0].label).toBe('에이전트: 프로젝트 2개 삭제');
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({ tool: 'delete', label: '에이전트: 프로젝트 2개 삭제', changedCount: 2, targets: ['A', 'B'] });
    expect(h.recorded[0].undoEntryId).toBe(h.past()[0].id);
    // 되돌리기 한 번에 둘 다 돌아온다
    await h.service.undo(undefined);
    expect(h.store.projects).toEqual(expect.arrayContaining(['A', 'B']));
    expect(h.store.bin).toEqual([]);
  });

  test('결과의 revision 을 trash_restore 에 그대로 넣으면 되살아난다', async () => {
    const h = harness();
    const d = data(await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A'] }));
    const rr = await h.call('trash_restore', { target: 'project', items: [{ name: d.results[0].trash.name, revision: d.results[0].trash.revision }] });
    expect(rr.isError).toBeFalsy();
    expect(data(rr).results[0]).toMatchObject({ name: 'A', status: 'restored', restoredAs: 'A' });
  });

  test('실패 뒤는 skipped — 앞의 것은 휴지통에 그대로, 실행 중 다른 창 잠금이면 삭제 흐름을 부르지 않음', async () => {
    const h = harness();
    h.state.lockedAtRun.add('B');
    const r = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A', 'B', 'C'] });
    expect(r.isError).toBeFalsy(); // 하나는 옮겨짐
    const d = data(r);
    expect(d.results.map((x: any) => [x.name, x.status])).toEqual([['A', 'trashed'], ['B', 'failed'], ['C', 'skipped']]);
    expect(d.results[1].reason).toBe(PROJECT_BIN_OTHER_WINDOW);
    expect(d.results[2].reason).toBe(PROJECT_BIN_SKIPPED_REASON);
    expect(text(r)).toMatch(/3개 중 1개/);
    expect(h.store.calls).toEqual(['query:A', 'delete:A', 'query:B']);
    expect(h.store.projects).toEqual(expect.arrayContaining(['B', 'C']));
    expect(h.store.projects).not.toContain('A');
    expect(h.past()).toHaveLength(1);
    expect(h.past()[0].label).toBe('에이전트: 프로젝트 3개 삭제');
  });

  test('서비스가 조용히 돌아오면(목록에 남음) 실패로 보고, 하나도 못 지우면 isError', async () => {
    const h = harness();
    h.store.silent.add('A');
    const r = await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A'] });
    expect(r.isError).toBe(true);
    expect(data(r).results[0].status).toBe('failed');
    expect(h.past()).toHaveLength(0);
    expect(h.recorded).toHaveLength(0);
  });

  test('실행 직전 동기 재확인 — 그사이 이 창에 열렸으면 그 대상에서 멈춘다', async () => {
    const h = harness();
    let first = true;
    const req: AgentProjectBinRequest = {
      targets: [{ name: 'A', sceneTemplate: false }],
      label: 'L',
      recheck: () => {
        if (first) {
          first = false;
          return null;
        }
        return PROJECT_BIN_OPEN_HERE;
      },
    };
    const out = await binProjectsForAgent(req, undefined, { service: h.service, env: h.env });
    expect(out.results).toEqual([{ name: 'A', status: 'failed', reason: PROJECT_BIN_OPEN_HERE }]);
    expect(h.store.calls).toEqual(['query:A']);
  });

  test('동시에 둘은 하지 않는다(in-progress)', async () => {
    const h = harness();
    const req: AgentProjectBinRequest = { targets: [{ name: 'A', sceneTemplate: false }], label: 'L', recheck: () => null };
    const p1 = binProjectsForAgent(req, undefined, { service: h.service, env: h.env });
    const p2 = await binProjectsForAgent(req, undefined, { service: h.service, env: h.env });
    expect(p2).toEqual({ changed: false, results: [], refused: 'in-progress' });
    await p1;
  });
});

// ── 되살리기 ──

describe('trash_restore target: project', () => {
  async function binned(h: ReturnType<typeof harness>, name: string) {
    await h.store.ops().deleteProject(name);
    const e = h.store.bin.filter((x) => x.name === name);
    return e[e.length - 1];
  }

  test('준비 거부 — 없음·번호 다름·모양 다름·두 번·이름 겹침(newName 안내)·쓸 수 없는 이름·최종 이름 겹침', async () => {
    const h = harness();
    const eA = await binned(h, 'A');
    const eB = await binned(h, 'B');
    h.store.projects = h.store.projects.concat(['B']); // 같은 이름 활성
    const otherRev = binnedProjectRevision({ name: 'A', dir: eA.dir, deletedAt: 1 });
    const r = await h.call('trash_restore', {
      target: 'project',
      items: [
        { name: 'Zed', revision: binnedProjectRevision(eA) },
        { name: 'A', revision: otherRev },
        { name: 'A', revision: 'r1.x' },
        { name: 'B', revision: binnedProjectRevision(eB) },
      ],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(`items[0] 「Zed」: ${PROJECT_BRING_BACK_GONE_REASON}`);
    expect(t).toContain(`items[1] 「A」: ${PROJECT_BRING_BACK_CHANGED_REASON}`);
    expect(t).toContain(`items[2] 「A」: ${PROJECT_BRING_BACK_MALFORMED}`);
    expect(t).toContain(`items[3] 「B」: ${projectBringBackTakenReason('B', false)}`);
    expect(h.bringRuns).toHaveLength(0);
    const r1 = await h.call('trash_restore', { target: 'project', items: [{ name: 'B', revision: binnedProjectRevision(eB), newName: 'bad/name' }] });
    expect(text(r1)).toMatch(/items\[0\] 「B」: 「bad\/name」 는 프로젝트 이름으로 쓸 수 없습니다/);
    const r2 = await h.call('trash_restore', {
      target: 'project',
      items: [
        { name: 'A', revision: binnedProjectRevision(eA) },
        { name: 'A', revision: binnedProjectRevision(eA) },
      ],
    });
    expect(text(r2)).toMatch(/같은 휴지통 기록을 한 호출에 두 번/);
    const r3 = await h.call('trash_restore', {
      target: 'project',
      items: [
        { name: 'A', revision: binnedProjectRevision(eA), newName: 'X' },
        { name: 'B', revision: binnedProjectRevision(eB), newName: 'x' },
      ],
    });
    expect(text(r3)).toContain(PROJECT_BRING_BACK_SAME_FINAL);
    const r4 = await h.call('trash_restore', { target: 'project', items: [{ name: 'A', revision: binnedProjectRevision(eA), newName: 'c' }] });
    expect(text(r4)).toContain(projectBringBackTakenReason('c', true));
  });

  test('신 배치: 같은 이름 활성이 있으면 newName 으로 되살림(열지 않음), 되돌리기 한 번에 다시 휴지통으로', async () => {
    const h = harness();
    const eA = await binned(h, 'A');
    h.store.projects = h.store.projects.concat(['A']);
    const r = await h.call('trash_restore', { target: 'project', items: [{ name: 'A', revision: binnedProjectRevision(eA), newName: 'A2' }] });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.results).toEqual([{ name: 'A', status: 'restored', restoredAs: 'A2', folder: '' }]);
    expect(d.undo.label).toBe('에이전트: 휴지통에서 프로젝트 되살리기: A2');
    expect(h.store.calls).toContain(`restore:A:${eA.dir}:A2`);
    expect(h.past()).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({ tool: 'trash_restore', changedCount: 1, targets: ['A2'] });
    expect(h.recorded[0].undoEntryId).toBe(h.past()[0].id);
    await h.service.undo(undefined);
    // 되돌리면 최종 이름(A2)이 다시 휴지통으로(기록 함수의 규칙 그대로)
    expect(h.store.projects).not.toContain('A2');
    expect(h.store.bin.map((e) => e.name)).toEqual(['A2']);
  });

  test('구 배치: 같은 이름 활성이 있으면 반드시 거부(서비스를 부르지 않음), newName 도 거부', async () => {
    const h = harness({ workspace: false });
    const eA = await binned(h, 'A');
    h.store.projects = h.store.projects.concat(['A']);
    const r = await h.call('trash_restore', { target: 'project', items: [{ name: 'A', revision: binnedProjectRevision(eA) }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(PROJECT_BRING_BACK_LEGACY_TAKEN);
    const r2 = await h.call('trash_restore', { target: 'project', items: [{ name: 'A', revision: binnedProjectRevision(eA), newName: 'A2' }] });
    expect(text(r2)).toContain(PROJECT_BRING_BACK_LEGACY_NEW_NAME);
    expect(h.bringRuns).toHaveLength(0);
    expect(h.store.calls.filter((c) => c.startsWith('restore:'))).toEqual([]);
  });

  test('구 배치: 실행 직전 재확인에서 같은 이름이 생겼으면 그 대상에서 멈춘다(서비스를 부르지 않음)', async () => {
    const h = harness({ workspace: false });
    const eA = await binned(h, 'A');
    const r = await h.call('trash_restore', { target: 'project', items: [{ name: 'A', revision: binnedProjectRevision(eA) }] }, 'plan');
    expect(data(r).toRestore).toEqual([{ name: 'A', restoreAs: 'A' }]);
    // 준비는 통과한 계획을 앱 쪽에 직접 — 그사이 같은 이름 활성
    h.store.projects = h.store.projects.concat(['A']);
    const req: AgentProjectBringBackRequest = {
      targets: [{ name: 'A', revision: binnedProjectRevision(eA) }],
      label: 'L',
      recheck: (t, bin) => (h.store.projects.includes(t.name) ? PROJECT_BRING_BACK_LEGACY_TAKEN : bin.length ? null : 'gone'),
    };
    const out = await bringBackProjectsForAgent(req, undefined, { service: h.service, env: h.env });
    expect(out.results).toEqual([{ name: 'A', status: 'failed', reason: PROJECT_BRING_BACK_LEGACY_TAKEN }]);
    expect(h.store.calls.filter((c) => c.startsWith('restore:'))).toEqual([]);
  });

  test('실패 뒤는 skipped', async () => {
    const h = harness();
    const eA = await binned(h, 'A');
    const eB = await binned(h, 'B');
    const eC = await binned(h, 'C');
    const req: AgentProjectBringBackRequest = {
      targets: [eA, eB, eC].map((e) => ({ name: e.name, dir: e.dir, revision: binnedProjectRevision(e) })),
      label: 'L',
      recheck: (t) => (t.name === 'B' ? '막힘' : null),
    };
    const out = await bringBackProjectsForAgent(req, undefined, { service: h.service, env: h.env });
    expect(out.results.map((x) => [x.name, x.status])).toEqual([['A', 'done'], ['B', 'failed'], ['C', 'skipped']]);
    expect(h.store.projects).toContain('A');
    expect(h.past()).toHaveLength(1);
  });
});

// ── 휴지통 목록 ──

describe('project_list trash: true', () => {
  test('최근 것 먼저·씬 템플릿 표시·revision(삭제 결과와 같은 함수)·물리 폴더는 내지 않음, 열린 프로젝트 없이', async () => {
    const h = harness();
    h.store.bin = [
      { name: 'Old', deletedAt: 1000, dir: 'Old__1' },
      { name: 'Tpl', deletedAt: 3000, dir: 'Tpl__1', sceneTemplate: true },
      { name: 'Zero', deletedAt: 0, dir: 'Zero__1' },
    ];
    const r = await h.call('project_list', { trash: true });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.trash).toBe(true);
    expect(d.total).toBe(3);
    expect(d.items).toEqual([
      { name: 'Tpl', trashedAt: new Date(3000).toISOString(), sceneTemplate: true, revision: binnedProjectRevision(h.store.bin[1]) },
      { name: 'Old', trashedAt: new Date(1000).toISOString(), revision: binnedProjectRevision(h.store.bin[0]) },
      { name: 'Zero', trashedAt: null, revision: binnedProjectRevision(h.store.bin[2]) },
    ]);
    expect(JSON.stringify(d)).not.toMatch(/__1/);
    const page = data(await h.call('project_list', { trash: true, offset: 1, limit: 1 }));
    expect(page.items.map((x: any) => x.name)).toEqual(['Old']);
    expect(page.nextOffset).toBe(2);
  });

  test('휴지통을 읽지 못하면 오류', async () => {
    const h = harness();
    (h.deps as any).projectBin = async () => {
      throw new Error('scan');
    };
    const r = await h.call('project_list', { trash: true });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/프로젝트 휴지통을 읽지 못해/);
  });
});

describe('확인 창 글·요약', () => {
  test('프로젝트 갈래의 줄과 요약', async () => {
    const h = harness();
    const prev = data(await h.call('delete', { target: 'project', list_revision: h.rev(), names: ['A', 'Tpl', 'Open'] }, 'plan'));
    const t = buildAgentConfirmText({ tool: 'delete', summary: '프로젝트 3개를 휴지통으로', preview: prev });
    expect(t).toContain('· 프로젝트 「A」 → 프로젝트 휴지통');
    expect(t).toContain('· 씬 템플릿 「Tpl」 → 프로젝트 휴지통');
    expect(t).toContain('거부될 항목 1개');
    const t2 = buildAgentConfirmText({ tool: 'trash_restore', summary: 's', preview: { target: 'project', toRestore: [{ name: 'A', restoreAs: 'A2' }] } });
    expect(t2).toContain('· 휴지통의 「A」 → 프로젝트 「A2」로 되살리기(열지 않음)');
    // 씬 갈래는 종전대로 줄 없음
    expect(buildAgentConfirmText({ tool: 'delete', summary: 's', preview: { type: 'scene', toTrash: [{ name: 'A' }] } }).split('\n\n')).toHaveLength(3);
    expect(SCENE_DELETE_DEF.describe(SCENE_DELETE_DEF.parse({ target: 'project', list_revision: 'r', names: ['A'] }), {} as any)).toBe('「A」 프로젝트를 휴지통으로');
    expect(TRASH_RESTORE_DEF.describe(TRASH_RESTORE_DEF.parse({ target: 'project', items: [{ name: 'A', revision: 'r' }, { name: 'B', revision: 'r' }] }), {} as any)).toBe(
      '휴지통에서 프로젝트 2개 되살리기',
    );
  });
});

describe('앱 쪽 읽기 — readProjectBinForAgent', () => {
  test('getDeletedProjects 그대로 + 기록의 템플릿 몫에서 씬 템플릿 표시(읽기만), 빈 이름은 뺌', async () => {
    const index = jest.requireMock('..');
    const peek = jest.fn((name: string) => (name === 'Tpl' ? { favorite: false, template: { sceneTemplate: true } } : undefined));
    index.trashService = {
      getDeletedProjects: jest.fn(async () => [
        { name: 'A', deletedAt: 5, dir: 'A__1' },
        { name: 'Tpl', deletedAt: 7, dir: 'Tpl__1' },
        { name: ' ', deletedAt: 1 },
      ]),
      peekProjectSidecar: peek,
    };
    expect(await readProjectBinForAgent()).toEqual([
      { name: 'A', deletedAt: 5, dir: 'A__1' },
      { name: 'Tpl', deletedAt: 7, dir: 'Tpl__1', sceneTemplate: true },
    ]);
    expect(peek).toHaveBeenCalledWith('Tpl', 'Tpl__1');
  });
});

describe('개정 번호의 대체 값 "last_read"(2026-12-08) — 프로젝트 삭제·복원', () => {
  beforeEach(() => resetIssuedRevisionsForTest());

  test('delete 의 list_revision — 읽기 전엔 거절, project_list 뒤엔 통과, 결과의 trash.revision 으로 trash_restore 가 "last_read" 로 통과', async () => {
    const h = harness();
    const r0 = await h.call('delete', { target: 'project', list_revision: 'last_read', names: ['A'] });
    expect(r0.isError).toBe(true);
    expect(text(r0)).toContain(REVISION_LIST_UNREAD);
    expect(h.binRuns).toHaveLength(0);
    await h.call('project_list', {});
    const r1 = await h.call('delete', { target: 'project', list_revision: 'last_read', names: ['A'] });
    expect(r1.isError).toBeFalsy();
    expect(h.store.projects).not.toContain('A');
    const rr = await h.call('trash_restore', { target: 'project', items: [{ name: 'A', revision: 'last_read' }] });
    expect(rr.isError).toBeFalsy();
    expect(data(rr).results[0]).toMatchObject({ name: 'A', status: 'restored', restoredAs: 'A' });
  });

  test('trash_restore — 휴지통 기록을 읽지 않았으면 거절, 같은 이름 기록이 여럿이면 "last_read" 로는 고르지 않음(긴 번호는 그대로)', async () => {
    const h = harness();
    h.store.bin = [{ name: 'Z', deletedAt: 1, dir: 'Z-1' }];
    const r0 = await h.call('trash_restore', { target: 'project', items: [{ name: 'Z', revision: 'last_read' }] });
    expect(text(r0)).toContain(`items[0] 「Z」: ${REVISION_UNREAD}`);
    h.store.bin = [
      { name: 'Z', deletedAt: 1, dir: 'Z-1' },
      { name: 'Z', deletedAt: 2, dir: 'Z-2' },
    ];
    await h.call('project_list', { trash: true });
    const r1 = await h.call('trash_restore', { target: 'project', items: [{ name: 'Z', revision: 'last_read' }] });
    expect(r1.isError).toBe(true);
    expect(text(r1)).toContain(`items[0] 「Z」: ${PROJECT_BRING_BACK_LAST_READ_AMBIGUOUS}`);
    expect(h.bringRuns).toHaveLength(0);
    const r2 = await h.call('trash_restore', { target: 'project', items: [{ name: 'Z', revision: binnedProjectRevision(h.store.bin[1]) }] });
    expect(r2.isError).toBeFalsy();
    expect(h.bringRuns[0].targets.map((t: any) => t.dir ?? t.name)).toEqual(['Z-2']);
  });
});
