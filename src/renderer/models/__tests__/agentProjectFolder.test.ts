// AI 에이전트 묶음 3 — project_manage(프로젝트 폴더 정리: 만들기·옮기기·색·순서·즐겨찾기).
//   · 정의(순수 agent/agentProjectFolder.ts) + 앱 쪽(models/agentProjectFolderApp.ts)을 메모리 가짜 저장소(undoProjectFolder.test 의
//     FakeStore 와 같은 규칙)와 실제 UndoService 로 잇는다 — 다른 revision 전부 거절, 준비 사유 전부, create → move → order 한 호출,
//     즐겨찾기 이미 같음 = unchanged·전부 unchanged = 실행 안 함, 계획 모드 = 실행기 부르지 않음, 중간 실패 = 뒤 skipped·앞은 유지·부분 안내,
//     잠금 조회가 래퍼보다 먼저·잠금이면 래퍼 안 부름, 묶음 하나(되돌리기 한 번에 전부), 알림의 되돌리기 단추, 새 listRevision,
//     폴더 이름 변경·삭제·폴더 템플릿 지정을 부르지 않음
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

import * as fs from 'fs';
import * as path from 'path';
import { GLOBAL_UNDO_SCOPE, UndoService } from '../undoService';
import type { ProjectFolderOps } from '../projectFolderUndo';
import type { ProjectDeleteUndoOps } from '../projectDeleteUndo';
import { applyProjectFolderForAgent, resetAgentProjectFolderForTest } from '../agentProjectFolderApp';
import type { AgentFolderAppEnv } from '../agentProjectFolderApp';
import {
  agentFolderPathProblem,
  folderColorProblem,
  PROJECT_FOLDER_ALL_UNCHANGED,
  PROJECT_FOLDER_CREATE_UNDO_NOTE,
  PROJECT_FOLDER_DEF,
  PROJECT_FOLDER_DELETE_NOTE,
  PROJECT_FOLDER_DUPLICATE_MISSING_NOTE,
  PROJECT_FOLDER_DUPLICATE_NOTE,
  PROJECT_FOLDER_DUPLICATE_PARTIAL_NOTE,
  PROJECT_FOLDER_RENAME_TEMPLATE_NOTE,
  PROJECT_FOLDER_PARTIAL_NOTE,
  PROJECT_FOLDER_REVISION_CHANGED,
  PROJECT_FOLDER_REVISION_MALFORMED,
  PROJECT_FOLDER_SIDECAR_UNKNOWN_NOTE,
  PROJECT_FOLDER_UNDO_NOTE,
} from '../agent/agentProjectFolder';
import type { AgentFolderRunRequest, AgentFolderSidecarState } from '../agent/agentProjectFolder';
import { snapshotListRevision } from '../agent/agentProjectList';
import { noteIssuedRevisions, resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
import { REVISION_LIST_UNREAD } from '../agent/agentWriteShared';
import { createActionRegistry, validateActionDef } from '../agent/agentActions';
import type { ActionContext, AgentWriteReadiness } from '../agent/agentActions';
import { annotationsForDef, annotationsForKind, callEndpointAction } from '../agent/agentEndpoint';
import { PROJECT_FOLDER_DESCRIPTION } from '../agent/agentToolDefs';
import { AGENT_ACTIONS } from '../agent/agentReadTools';
import type { AgentProjectListSnapshot, AgentReadDeps } from '../agent/agentReadTools';
import type { AgentWorkspaceAppliedActivity, AgentWriteOps } from '../agent/agentWriteShared';
import { AGENT_ACTIVITY_TEXT, createAgentActivityNotifier } from '../agentActivity';
import type { ToastAction } from '../toastKind';

// SessionService 의 폴더·사이드카 규칙을 흉내 내는 가짜(신 배치 — undoProjectFolder.test 의 FakeStore 와 같은 규칙)
class FakeStore {
  projects: string[] = [];
  favorites = new Set<string>();
  folders: string[] = [];
  folderColors: Record<string, string> = {};
  folderOrder: string[] = [];
  folderMap: Record<string, string | null> = {};
  /** 다른 창에서 열린 프로젝트 — moveToFolder·renameProject 가 조용히 반환(잠금 조회와 별개로 흉내) */
  silent = new Set<string>();
  /** 폴더 복제에서 사본을 만들지 못하고 건너뛰는 원본(서비스가 실패를 삼키는 것을 흉내) */
  cloneSkip = new Set<string>();
  /** 폴더 복제가 이 원본 차례에서 던진다 */
  cloneThrowAt: string | null = null;
  /** 폴더 기본 템플릿이 지정된 폴더(hasFolderTemplate) */
  templated = new Set<string>();
  calls: string[] = [];

  /** SessionService.cloneFolder 흉내(이미지 없이) — 대상 폴더·하위 폴더를 만들고, 원본마다 사본(이름이 겹치면 「 (2)」) */
  async cloneFolder(src: string, target: string): Promise<void> {
    this.calls.push(`clone:${src}:${target}`);
    if (!this.folders.includes(src)) throw new Error('원본 폴더를 찾을 수 없습니다.');
    if (this.folders.includes(target)) throw new Error('이미 존재하는 폴더입니다.');
    const sources = this.ops().getProjectsInFolder(src);
    if (sources.length === 0) throw new Error('원본 폴더에 복제할 프로젝트가 없습니다.');
    await this.ops().createFolder(target);
    for (const orig of sources) {
      if (this.cloneThrowAt === orig) throw new Error('디스크 오류');
      if (this.cloneSkip.has(orig)) continue;
      let name = orig;
      let i = 2;
      while (this.projects.includes(name)) name = `${orig} (${i++})`;
      this.projects.push(name);
      const f = this.folderMap[orig];
      this.folderMap[name] = f && f !== src ? target + f.slice(src.length) : target;
    }
  }

  ops(): ProjectFolderOps {
    return {
      listProjects: () => this.projects.slice(),
      listFolders: () => this.folders.slice(),
      isFavorite: (n) => this.favorites.has(n),
      setFavorite: async (n, on) => {
        this.calls.push(`fav:${n}:${on}`);
        if (on) this.favorites.add(n);
        else this.favorites.delete(n);
      },
      getFolderColor: (f) => this.folderColors[f],
      setFolderColor: async (f, c) => {
        this.calls.push(`color:${f}:${c}`);
        if (c) this.folderColors[f] = c;
        else delete this.folderColors[f];
      },
      getOrderedFolders: () => {
        const known = this.folderOrder.filter((f) => this.folders.includes(f));
        const rest = this.folders.filter((f) => !known.includes(f)).sort();
        return [...known, ...rest];
      },
      setFolderOrder: async (order) => {
        this.calls.push(`order:${order.join(',')}`);
        const seen = new Set<string>();
        const cleaned: string[] = [];
        for (const f of order) if (this.folders.includes(f) && !seen.has(f)) seen.add(f), cleaned.push(f);
        for (const f of this.folders) if (!seen.has(f)) cleaned.push(f);
        this.folderOrder = cleaned;
      },
      getFolderOf: (n) => this.folderMap[n] ?? null,
      moveToFolder: async (n, f) => {
        this.calls.push(`move:${n}:${f}`);
        if (this.silent.has(n)) return;
        if ((this.folderMap[n] ?? null) === f) return;
        if (f !== null && !this.folders.includes(f)) throw new Error('대상 폴더가 없습니다.');
        this.folderMap[n] = f;
      },
      renameFolder: async (from, to) => {
        this.calls.push(`rename:${from}:${to}`);
        if (!this.folders.includes(from)) throw new Error('폴더를 찾을 수 없습니다.');
        if (this.folders.includes(to)) throw new Error('이미 존재하는 폴더입니다.');
        const mapPath = (f: string) => (f === from ? to : f.startsWith(from + '/') ? to + f.slice(from.length) : f);
        this.folders = this.folders.map(mapPath);
        this.folderOrder = this.folderOrder.map(mapPath);
        const colors: Record<string, string> = {};
        for (const [k, v] of Object.entries(this.folderColors)) colors[mapPath(k)] = v;
        this.folderColors = colors;
        for (const [n, f] of Object.entries(this.folderMap)) if (f !== null) this.folderMap[n] = mapPath(f);
      },
      createFolder: async (folder) => {
        if (this.folders.includes(folder)) throw new Error('이미 존재하는 폴더입니다.');
        this.calls.push(`create:${folder}`);
        const toAdd: string[] = [];
        let cur: string | null = folder;
        while (cur) {
          if (!this.folders.includes(cur)) toAdd.unshift(cur);
          const i: number = cur.lastIndexOf('/');
          cur = i >= 0 ? cur.slice(0, i) : null;
        }
        for (const f of toAdd) {
          this.folders.push(f);
          this.folderOrder.push(f);
        }
      },
      deleteFolder: async (folder) => {
        this.calls.push(`delete:${folder}`);
        this.folders = this.folders.filter((f) => f !== folder && !f.startsWith(folder + '/'));
        this.folderOrder = this.folderOrder.filter((f) => this.folders.includes(f));
        delete this.folderColors[folder];
      },
      getProjectsInFolder: (folder) =>
        Object.keys(this.folderMap).filter((n) => {
          const f = this.folderMap[n];
          return f === folder || (f !== null && f.startsWith(folder + '/'));
        }),
      hasFolderTemplate: async (f) => this.templated.has(f),
      loadProject: async (n) => {
        this.calls.push(`load:${n}`);
        return this.projects.includes(n);
      },
      renameProject: async (from, to) => {
        this.calls.push(`renameProject:${from}:${to}`);
        if (this.silent.has(from)) return;
        if (!this.projects.includes(from)) throw new Error('Resource not found');
        if (this.projects.includes(to)) throw new Error('Resource already exists');
        this.projects = this.projects.map((n) => (n === from ? to : n));
        this.folderMap[to] = this.folderMap[from] ?? null;
        delete this.folderMap[from];
        if (this.favorites.delete(from)) this.favorites.add(to);
      },
    };
  }
}

const okWrite: AgentWriteReadiness = { projectOpen: false, readOnlyMirror: false, lockMine: false, resourceBusy: false, editingScenes: [] };

interface HarnessOpts {
  /** 준비 단계의 다른 창 조회(deps.projectOpenElsewhere) */
  elsewhereAtPrepare?: string[];
  sidecar?: AgentFolderSidecarState | null;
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
  store.projects = ['A', 'B', 'C', 'Hid', 'Busy', 'Tpl'];
  store.folders = ['Work', 'Old'];
  store.folderOrder = ['Work', 'Old'];
  store.folderMap = { A: 'Work', B: null, C: null, Hid: null, Busy: null, Tpl: null };
  store.favorites = new Set(['C']);
  store.folderColors = { Work: '#0ea5e9' };
  const ops = store.ops();
  const state = {
    hidden: ['Hid', 'Tpl'],
    sceneTemplates: ['Tpl'],
    busy: new Set<string>(['Busy']),
    /** 실행 중 다른 창 잠금(env.lockedElsewhere) */
    lockedAtRun: new Set<string>(),
    /** 예약 생성이 남은 프로젝트(deps.queue·env.queueBlocked) */
    queueRemains: {} as Record<string, number>,
    /** 진행 중인 이미지 포함 복제 작업 번호 */
    deepJob: undefined as string | undefined,
    /** 만들기 작업의 진행 중 표시 */
    making: false,
    sidecar: (o.sidecar === undefined ? { favorites: false, folderColors: false, folderOrder: false } : o.sidecar) as AgentFolderSidecarState | null,
  };
  const env: AgentFolderAppEnv = {
    read: ops,
    ops,
    hidden: (n) => state.hidden.includes(n),
    busy: (n) => state.busy.has(n),
    lockedElsewhere: async (n) => {
      store.calls.push(`query:${n}`);
      return state.lockedAtRun.has(n);
    },
    sidecar: () => state.sidecar,
    sceneTemplate: (n) => state.sceneTemplates.includes(n),
    nameRegistered: () => false,
    queueBlocked: (n) => ((state.queueRemains[n] ?? 0) > 0 ? `남은 ${state.queueRemains[n]}장` : null),
    deepCopyRunning: () => state.deepJob,
    cloneFolder: (src, target) => store.cloneFolder(src, target),
    beginMaking: () => {
      if (state.making) return false;
      state.making = true;
      return true;
    },
    endMaking: () => {
      state.making = false;
    },
  };
  const snap = (): AgentProjectListSnapshot => ({
    listState: 'ready',
    names: store.projects.slice(),
    folderOf: Object.fromEntries(store.projects.map((n) => [n, store.folderMap[n] ?? ''])),
    folders: ops.getOrderedFolders().map((p) => (store.folderColors[p] ? { path: p, color: store.folderColors[p] } : { path: p })),
    favorites: [...store.favorites],
    sceneTemplates: state.sceneTemplates.slice(),
    hidden: state.hidden.slice(),
    templatesUnavailable: false,
    recent: [],
    current: null,
  });
  const recorded: AgentWorkspaceAppliedActivity[] = [];
  const runs: AgentFolderRunRequest[] = [];
  const writer = {
    resourceBusyNow: () => false,
    isWindowHidden: () => false,
    flushHiddenWindow: async () => {},
    recordApplied: () => {},
    recordWorkspaceApplied: (rec: AgentWorkspaceAppliedActivity) => recorded.push(rec),
    projectBusyByName: (n: string) => state.busy.has(n),
    projectFolderSidecar: () => state.sidecar,
    applyProjectFolder: jest.fn((req: AgentFolderRunRequest, signal?: AbortSignal) => {
      runs.push(req);
      return applyProjectFolderForAgent(req, signal, { service, env });
    }),
  } as unknown as AgentWriteOps;
  const deps = {
    getSession: () => undefined,
    projectList: snap,
    projectOpenElsewhere: async (n: string) => (o.elsewhereAtPrepare ?? []).includes(n),
    queue: () => ({ projectRemains: { ...state.queueRemains }, runningProject: null }),
    jobs: {
      list: () => (state.deepJob ? [{ jobId: state.deepJob, kind: 'project_create', status: 'running' }] : []),
    },
    writer,
  } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, write: okWrite, connection: 'mcp' };
  const reg = createActionRegistry<AgentReadDeps>([PROJECT_FOLDER_DEF as any]);
  const call = (args: unknown, mode: 'plan' | 'edit-auto' | 'auto' = 'auto') =>
    callEndpointAction(reg, 'project_manage', args, ctx, mode);
  const rev = () => snapshotListRevision(snap());
  const past = () => service.entries(GLOBAL_UNDO_SCOPE).past;
  return { service, store, state, env, snap, rev, call, recorded, runs, writer, past };
}

const data = (r: any) => {
  if (r.structuredContent) return r.structuredContent;
  const t: string = r.content[0].text;
  const i = t.indexOf('{');
  return JSON.parse(i > 0 ? t.slice(i) : t);
};
const text = (r: any): string => r.content.map((c: any) => c.text).join('\n');

beforeEach(() => resetAgentProjectFolderForTest());

describe('project_manage — 정의', () => {
  test('등록 검사·종류 edit·범위 workspace·확인 없음·undo·annotations(edit 의 값), 등록부 맨 뒤', () => {
    expect(() => validateActionDef(PROJECT_FOLDER_DEF as any)).not.toThrow();
    const d = PROJECT_FOLDER_DEF;
    expect({ kind: d.kind, scope: d.scope, humanConfirm: d.humanConfirm }).toEqual({
      kind: 'edit',
      scope: 'workspace',
      humanConfirm: false,
    });
    // 되살릴 길: 보통 undo, 폴더 복제(duplicate — 호출에 혼자)는 trash(묶음 6)
    const rec = d.recovery as (i: unknown, c: unknown) => string;
    expect(typeof rec).toBe('function');
    expect(rec(d.parse({ revision: 'r', ops: [{ op: 'favorite', project: 'A', on: true }] }), {})).toBe('undo');
    expect(rec(d.parse({ revision: 'r', ops: [{ op: 'rename', project: 'A', name: 'B' }] }), {})).toBe('undo');
    expect(rec(d.parse({ revision: 'r', ops: [{ op: 'duplicate', folder: 'Work' }] }), {})).toBe('trash');
    expect(annotationsForDef(d as any)).toEqual(annotationsForKind('edit'));
    expect((d.inputSchema as any).required).toEqual(['revision', 'ops']);
    expect(JSON.stringify(d.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    // 그 뒤에 묶음 3 파트 3-6 의 긴 작업 도구 둘
    // 묶음 4 — 맨 뒤에 queue_edit
    expect(AGENT_ACTIONS.defs.slice(-13).map((x) => x.name)).toEqual(['project_manage', 'job_status', 'job_cancel', 'project_batch_create', 'scene_write', 'character_preset_write', 'image_attach', 'queue_edit', 'queue_run', 'image_view', 'image_mark', 'image_derive', 'inpaint_image']);
  });

  test('입력 검사: 모르는 op·칸, 빈 ops, 상한 초과', () => {
    expect(() => d().parse({ revision: 'r', ops: [] })).toThrow();
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'remove', path: 'a' }] })).toThrow('op');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'rename', path: 'a' }] })).toThrow('path');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'create', path: 'a', color: '#000000' }] })).toThrow('color');
    expect(() => d().parse({ revision: 'r', ops: Array.from({ length: 21 }, () => ({ op: 'create', path: 'a' })) })).toThrow('20');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'move', projects: Array.from({ length: 51 }, (_x, i) => `p${i}`), folder: '' }] })).toThrow('50');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'color', folder: 'W' }] })).toThrow('color');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'favorite', project: 'A' }] })).toThrow('on');
    expect(() => d().parse({ ops: [{ op: 'create', path: 'a' }] })).toThrow('revision');
  });

  test('이름 규칙 — 사람 규칙 + 앞뒤 공백·끝 점·대소문자만 다른 폴더·같은 이름 프로젝트(대소문자 무시) 거부', () => {
    const folders = ['Work', 'Work/Sub'];
    const projects = ['Proj'];
    expect(agentFolderPathProblem('New', folders, projects)).toEqual({ ok: true, created: ['New'] });
    expect(agentFolderPathProblem('Work/Sub/Deep', folders, projects)).toEqual({ ok: true, created: ['Work/Sub/Deep'] });
    expect(agentFolderPathProblem('X/Y', folders, projects)).toEqual({ ok: true, created: ['X', 'X/Y'] });
    const bad = (p: string) => {
      const r = agentFolderPathProblem(p, folders, projects);
      return r.ok ? null : r.problem;
    };
    expect(bad(' New')).toMatch(/공백/);
    expect(bad('New ')).toMatch(/공백/);
    expect(bad('Work/ S')).toMatch(/공백/);
    expect(bad('New.')).toMatch(/점/);
    expect(bad('.hidden')).not.toBeNull();
    expect(bad('a//b')).not.toBeNull();
    for (const c of ['a:b', 'a?b', 'a*b', 'a<b', 'a|b', 'a"b', 'a\\b']) expect(bad(c)).not.toBeNull();
    expect(bad('Work')).not.toBeNull();
    expect(bad('work')).toMatch(/대소문자/);
    expect(bad('WORK/new')).toMatch(/대소문자/);
    expect(bad('proj')).toMatch(/프로젝트/);
    expect(bad('Z/PROJ')).toMatch(/프로젝트/);
    expect(folderColorProblem('#0ea5e9')).toBeNull();
    expect(folderColorProblem(null)).toBeNull();
    expect(folderColorProblem('#0EA5E9')).toMatch(/소문자/);
    expect(folderColorProblem('#fff')).not.toBeNull();
    expect(folderColorProblem('red')).not.toBeNull();
  });
});

const d = () => PROJECT_FOLDER_DEF;

describe('project_manage — 준비(전부 아니면 전무)', () => {
  test('다른 revision 이면 전부 거절(실행기 안 부름) — 바뀐 경우·모양이 다른 경우', async () => {
    const h = harness();
    const r1 = await h.call({ revision: 'r1.zzzz.yyyy', ops: [{ op: 'create', path: 'New' }] });
    expect(r1.isError).toBe(true);
    expect(text(r1)).toMatch(/revision/);
    const old = h.rev();
    h.store.favorites.add('A');
    const r2 = await h.call({ revision: old, ops: [{ op: 'create', path: 'New' }] });
    expect(r2.isError).toBe(true);
    expect(text(r2)).toContain(PROJECT_FOLDER_REVISION_CHANGED);
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    expect(h.store.calls).toEqual([]);
    expect([PROJECT_FOLDER_REVISION_CHANGED, PROJECT_FOLDER_REVISION_MALFORMED]).toContain(
      text(r1).split('\n').find((l) => l.startsWith('- revision'))!.replace('- revision: ', ''),
    );
  });

  test('준비 사유를 전부 모아 거절 — 없는 것·중복·숨김·바쁨·순열 아님·색·이름 규칙(대소문자·끝 점·공백)', async () => {
    const h = harness();
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'move', projects: ['Nope'], folder: 'Work' },
        { op: 'move', projects: ['B'], folder: 'Ghost' },
        { op: 'favorite', project: 'Hid', on: true },
        { op: 'favorite', project: 'Tpl', on: true },
        { op: 'favorite', project: 'Busy', on: true },
        { op: 'order', folders: ['Work'] },
        { op: 'color', folder: 'Work', color: '#FFFFFF' },
        { op: 'color', folder: 'Ghost', color: '#ffffff' },
        { op: 'create', path: 'work' },
        { op: 'create', path: 'Trail.' },
        { op: 'create', path: ' Lead' },
        { op: 'create', path: 'a' },
        { op: 'move', projects: ['C', 'C'], folder: 'Old' },
        { op: 'favorite', project: 'A', on: true },
        { op: 'favorite', project: 'A', on: false },
        { op: 'create', path: 'b' },
      ],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain('아무것도 바꾸지 않았습니다');
    for (const phrase of [
      '「Nope」 가 작업 공간 목록에 없습니다',
      '폴더 「Ghost」 가 없습니다',
      '내부에서 쓰는 프로젝트',
      '숨김 씬 템플릿',
      '불러오기 중',
      '빠진 경로: Old',
      '소문자',
      '대소문자만 다른 폴더 「Work」',
      '점(.)으로 끝',
      '앞이나 끝에 공백',
      '두 번 옮기려',
      '두 번 바꾸려',
    ]) {
      expect(t).toContain(phrase);
    }
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    expect(h.store.calls).toEqual([]);
  });

  test('하위 폴더의 마디가 같은 이름(대소문자 무시)의 프로젝트와 겹치면 거절', async () => {
    const h = harness();
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'create', path: 'Parent/a' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('프로젝트 「A」');
  });

  test('다른 창에 열린 프로젝트(준비 조회) — 옮길 것만 묻고 거절', async () => {
    const h = harness({ elsewhereAtPrepare: ['B'] });
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'move', projects: ['B'], folder: 'Work' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('다른 SDStudio 창에 열려 있어');
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
  });

  test('사이드카 저장이 막힌 값은 그 조작만 거절(옮기기는 상관없음), 알 수 없으면 한 줄 안내', async () => {
    const h = harness({ sidecar: { favorites: true, folderColors: false, folderOrder: false } });
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'favorite', project: 'A', on: true }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('favorites.json');
    const ok = await h.call({ revision: h.rev(), ops: [{ op: 'move', projects: ['B'], folder: 'Work' }] });
    expect(ok.isError).toBeFalsy();
    const h2 = harness({ sidecar: null });
    const r2 = await h2.call({ revision: h2.rev(), ops: [{ op: 'favorite', project: 'A', on: true }] });
    expect(r2.isError).toBeFalsy();
    expect(data(r2).note).toContain(PROJECT_FOLDER_SIDECAR_UNKNOWN_NOTE);
  });
});

describe('project_manage — 실행', () => {
  test('create → move → order 한 호출 = 묶음 하나(이름표 「폴더 정리: 3가지」), 새 listRevision, 되돌리기 한 번에 전부', async () => {
    const h = harness();
    const before = h.rev();
    const r = await h.call({
      revision: before,
      ops: [
        { op: 'create', path: 'New/Sub' },
        { op: 'move', projects: ['A', 'B'], folder: 'New/Sub' },
        { op: 'order', folders: ['New', 'New/Sub', 'Old', 'Work'] },
      ],
    });
    expect(r.isError).toBeFalsy();
    const out = data(r);
    expect(out.results.map((x: any) => x.status)).toEqual(['applied', 'applied', 'applied']);
    expect(out.results[0].createdFolders).toEqual(['New', 'New/Sub']);
    expect(out.results[1].projects).toEqual([
      { name: 'A', status: 'applied' },
      { name: 'B', status: 'applied' },
    ]);
    expect(h.store.folderMap.A).toBe('New/Sub');
    expect(h.store.folderMap.B).toBe('New/Sub');
    expect(h.store.ops().getOrderedFolders()).toEqual(['New', 'New/Sub', 'Old', 'Work']);
    expect(out.listRevision).toBe(h.rev());
    expect(out.listRevision).not.toBe(before);
    expect(out.note).toContain(PROJECT_FOLDER_UNDO_NOTE);
    expect(out.note).toContain(PROJECT_FOLDER_CREATE_UNDO_NOTE);
    // 전역 스택에 한 항목
    expect(h.past().map((e) => e.label)).toEqual(['에이전트: 폴더 정리: 3가지']);
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({ tool: 'project_manage', label: '에이전트: 폴더 정리: 3가지', undoEntryId: h.past()[0].id });
    expect(h.recorded[0].targets).toEqual(['New/Sub', 'A', 'B']);
    // 되돌리기 한 번 = 순서·이동·폴더 만들기 전부(폴더는 비었으니 지워진다)
    expect(await h.service.undo()).toBe(true);
    expect(h.store.folderMap.A).toBe('Work');
    expect(h.store.folderMap.B).toBeNull();
    expect(h.store.folders).toEqual(['Work', 'Old']);
    expect(h.store.ops().getOrderedFolders()).toEqual(['Work', 'Old']);
    expect(h.past()).toHaveLength(0);
    expect(h.rev()).toBe(before);
  });

  test('색 지정·해제와 즐겨찾기 — 하나만 바뀌면 그 조작 이름표, 즐겨찾기는 지금 값이 다를 때만 래퍼', async () => {
    const h = harness();
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'color', folder: 'Work', color: null },
        { op: 'favorite', project: 'C', on: true },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).results.map((x: any) => x.status)).toEqual(['applied', 'unchanged']);
    expect(h.store.folderColors.Work).toBeUndefined();
    expect(h.store.calls.filter((c) => c.startsWith('fav:'))).toEqual([]);
    expect(h.past().map((e) => e.label)).toEqual(['에이전트: 폴더 색 변경: Work']);
  });

  test('모두 이미 그 값 = 실행기를 부르지 않음(되돌리기 기록 없음)', async () => {
    const h = harness();
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'favorite', project: 'C', on: true },
        { op: 'move', projects: ['A'], folder: 'Work' },
        { op: 'color', folder: 'Work', color: '#0ea5e9' },
        { op: 'order', folders: ['Work', 'Old'] },
      ],
    });
    expect(r.isError).toBeFalsy();
    const out = data(r);
    expect(out.changed).toBe(false);
    expect(out.results.every((x: any) => x.status === 'unchanged')).toBe(true);
    expect(out.note).toContain(PROJECT_FOLDER_ALL_UNCHANGED);
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    expect(h.past()).toHaveLength(0);
    expect(h.recorded).toHaveLength(0);
  });

  test('계획 모드 = 미리보기(실행기 안 부름, 「아무것도 바꾸지 않았습니다」, 조작별 바뀔 것)', async () => {
    const h = harness();
    const r = await h.call(
      {
        revision: h.rev(),
        ops: [
          { op: 'create', path: 'New' },
          { op: 'favorite', project: 'C', on: true },
        ],
      },
      'plan',
    );
    const out = data(r);
    expect(out.preview).toBe(true);
    expect(out.note).toContain('아무것도 바꾸지 않았습니다');
    expect(out.ops).toEqual([
      { index: 0, op: 'create', willChange: true, path: 'New', wouldCreate: ['New'] },
      { index: 1, op: 'favorite', willChange: false, project: 'C', on: true },
    ]);
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    expect(h.store.calls).toEqual([]);
    // 편집 자동 = 실행
    const run = await h.call({ revision: h.rev(), ops: [{ op: 'create', path: 'New' }] }, 'edit-auto');
    expect(data(run).results[0].status).toBe('applied');
  });

  test('중간 실패 — 뒤 조작은 skipped, 앞 조작은 그대로, 부분 안내, 바뀐 것은 되돌리기 한 번', async () => {
    const h = harness();
    h.state.lockedAtRun.add('B');
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'favorite', project: 'A', on: true },
        { op: 'move', projects: ['B'], folder: 'Old' },
        { op: 'color', folder: 'Old', color: '#ff0000' },
      ],
    });
    const out = data(r);
    expect(out.results.map((x: any) => x.status)).toEqual(['applied', 'failed', 'skipped']);
    expect(out.results[1].reason).toContain('다른 SDStudio 창');
    expect(out.results[2].reason).toBeDefined();
    expect(out.changed).toBe(true);
    expect(out.ok).toBe(false);
    expect(out.note).toContain(PROJECT_FOLDER_PARTIAL_NOTE);
    expect(text(r)).toContain('실패가 있었습니다');
    expect(r.isError).toBeFalsy();
    expect(h.store.favorites.has('A')).toBe(true);
    expect(h.store.folderMap.B).toBeNull();
    expect(h.store.folderColors.Old).toBeUndefined();
    expect(h.past()).toHaveLength(1);
    expect(h.recorded[0].undoEntryId).toBe(h.past()[0].id);
    expect(await h.service.undo()).toBe(true);
    expect(h.store.favorites.has('A')).toBe(false);
  });

  test('첫 조작부터 실패하면 바뀐 것 없음(오류로 답하고 기록 없음)', async () => {
    const h = harness();
    h.state.lockedAtRun.add('B');
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'move', projects: ['B'], folder: 'Old' },
        { op: 'favorite', project: 'A', on: true },
      ],
    });
    expect(r.isError).toBe(true);
    expect(data(r).results.map((x: any) => x.status)).toEqual(['failed', 'skipped']);
    expect(h.store.favorites.has('A')).toBe(false);
    expect(h.past()).toHaveLength(0);
    expect(h.recorded).toHaveLength(0);
  });

  test('옮기기: 잠금 조회가 래퍼(서비스 호출)보다 먼저, 잠금이면 래퍼를 부르지 않음, 조용히 돌아오면 failed', async () => {
    const h = harness();
    h.state.lockedAtRun.add('C');
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'move', projects: ['B', 'C'], folder: 'Old' }] });
    const out = data(r);
    expect(h.store.calls).toEqual(['query:B', 'move:B:Old', 'query:C']);
    expect(out.results[0].status).toBe('failed');
    expect(out.results[0].projects).toEqual([
      { name: 'B', status: 'applied' },
      { name: 'C', status: 'failed', reason: expect.stringContaining('다른 SDStudio 창') },
    ]);
    expect(out.changed).toBe(true);
    expect(h.past()).toHaveLength(1);
    // 조용한 반환(잠금 조회는 통과했지만 서비스가 옮기지 않음)
    const h2 = harness();
    h2.store.silent.add('B');
    const r2 = await h2.call({ revision: h2.rev(), ops: [{ op: 'move', projects: ['B'], folder: 'Old' }] });
    expect(data(r2).results[0].status).toBe('failed');
    expect(data(r2).results[0].projects[0].reason).toContain('반영되지 않았습니다');
    expect(h2.past()).toHaveLength(0);
  });

  test('최상위로 옮기기(folder 빈 글자 = 서비스의 null)', async () => {
    const h = harness();
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'move', projects: ['A'], folder: '' }] });
    expect(data(r).results[0].status).toBe('applied');
    expect(h.store.folderMap.A).toBeNull();
    expect(h.store.calls).toContain('move:A:null');
    expect(h.past().map((e) => e.label)).toEqual(['에이전트: 프로젝트 폴더 이동: A → 최상위']);
  });

  test('준비 뒤 실행 직전에 사용자가 바꿨으면 그 조작은 unchanged(래퍼 안 부름)', async () => {
    const h = harness();
    const rev = h.rev();
    const real = h.writer.applyProjectFolder!;
    (h.writer as any).applyProjectFolder = jest.fn((req: AgentFolderRunRequest, signal?: AbortSignal) => {
      h.store.favorites.add('A');
      return real(req, signal);
    });
    const r = await h.call({ revision: rev, ops: [{ op: 'favorite', project: 'A', on: true }] });
    expect(data(r).results[0].status).toBe('unchanged');
    expect(h.store.calls).toEqual([]);
  });

  test('동시에 둘은 하지 않는다(두 번째 = in-progress)', async () => {
    const h = harness();
    const req: AgentFolderRunRequest = { ops: [{ op: 'move', projects: ['B'], folder: 'Old' }], label: '에이전트: x' };
    const first = applyProjectFolderForAgent(req, undefined, { service: h.service, env: h.env });
    const second = await applyProjectFolderForAgent(req, undefined, { service: h.service, env: h.env });
    expect(second).toEqual({ changed: false, results: [], refused: 'in-progress' });
    expect((await first).changed).toBe(true);
  });

  test('알림 — 그 호출의 전역 되돌리기 항목에 단추', async () => {
    const h = harness();
    await h.call({ revision: h.rev(), ops: [{ op: 'favorite', project: 'A', on: true }, { op: 'create', path: 'New' }] });
    const notes: { text: string; action?: ToastAction }[] = [];
    const undo = jest.fn();
    const n = createAgentActivityNotifier({
      attended: () => true,
      onAttend: () => () => {},
      notify: (t, action) => notes.push(action ? { text: t, action } : { text: t }),
      curSession: () => undefined,
      service: h.service,
      flushEdit: () => {},
      undo,
    });
    n.reportWorkspace(h.recorded[0]);
    expect(notes[0].text).toBe(AGENT_ACTIVITY_TEXT.single('폴더 정리: 2가지'));
    expect(notes[0].action!.label).toBe(AGENT_ACTIVITY_TEXT.undoButton);
    notes[0].action!.run();
    expect(undo).toHaveBeenCalledTimes(1);
  });

  test('폴더 삭제·폴더 템플릿 지정과 기록 없는 이름 변경을 부르지 않는다(실행 중에도, 소스에도)', async () => {
    const h = harness();
    await h.call({
      revision: h.rev(),
      ops: [
        { op: 'create', path: 'New' },
        { op: 'move', projects: ['B'], folder: 'New' },
        { op: 'color', folder: 'New', color: '#22c55e' },
        { op: 'order', folders: ['Old', 'New', 'Work'] },
        { op: 'favorite', project: 'B', on: true },
      ],
    });
    expect(h.store.calls.some((c) => c.startsWith('rename:') || c.startsWith('delete:'))).toBe(false);
    for (const f of ['../agentProjectFolderApp.ts', '../agent/agentProjectFolder.ts']) {
      const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
      // 폴더 이름 변경은 묶음 6 부터 기록 래퍼(renameFolderRecorded)로만 — 기록 없는 원본 호출은 없다
      // 폴더 지우기는 2026-12-12 부터 빈 폴더만, 기록 함수(deleteFolderRecorded)로만 — 기록 없는 원본(deleteFolder( · deleteFolderInto)은 없다
      expect(src).not.toMatch(/\brenameFolder\(|\.renameProject\(|\bdeleteFolder\(|\.deleteFolder\b|deleteFolderInto|setFolderTemplate|moveProjectsToFolderRecorded|withImages/);
    }
    // 앱 파일의 폴더 지우기 호출은 기록 함수 한 곳뿐
    const appSrc = fs.readFileSync(path.join(__dirname, '../agentProjectFolderApp.ts'), 'utf8');
    expect(appSrc.match(/await deleteFolderRecorded\(/g)).toHaveLength(1);
    // 폴더 복제는 이미지 없이만(화면 「설정만 복사」와 같은 서비스 호출)
    const app = fs.readFileSync(path.join(__dirname, '../agentProjectFolderApp.ts'), 'utf8');
    expect(app.match(/sessionService\.cloneFolder\([^)]*\)/g)).toEqual(['sessionService.cloneFolder(source, target, false)']);
  });
});

describe('project_manage — 개정 번호의 대체 값 "last_read"(2026-12-08)', () => {
  beforeEach(() => resetIssuedRevisionsForTest());

  test('읽기 전엔 거절(실행기 안 부름), 지금 listRevision 을 내준 뒤엔 통과, 결과의 새 번호로 이어서 통과, 사람이 바꾸면 거절', async () => {
    const h = harness();
    const r0 = await h.call({ revision: 'last_read', ops: [{ op: 'create', path: 'New' }] });
    expect(r0.isError).toBe(true);
    expect(text(r0)).toContain(REVISION_LIST_UNREAD);
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    // project_list 가 준 listRevision 을 흉내(읽기 도구가 이 등록부에 없어 기억에 직접 넣는다)
    noteIssuedRevisions([h.rev()]);
    const r1 = await h.call({ revision: 'last_read', ops: [{ op: 'create', path: 'New' }] });
    expect(r1.isError).toBeFalsy();
    expect(h.store.folders).toContain('New');
    // 결과의 listRevision 이 기억돼 다시 읽지 않고 이어서 통과
    const r2 = await h.call({ revision: 'last_read', ops: [{ op: 'create', path: 'New2' }] });
    expect(r2.isError).toBeFalsy();
    expect(h.store.folders).toContain('New2');
    h.store.favorites.add('A');
    const r3 = await h.call({ revision: 'last_read', ops: [{ op: 'create', path: 'New3' }] });
    expect(r3.isError).toBe(true);
    expect(text(r3)).toContain(REVISION_LIST_UNREAD);
    expect(h.store.folders).not.toContain('New3');
  });
});

// ── 묶음 6(2026-12-12) — rename(프로젝트·숨김 씬 템플릿·폴더)·duplicate(폴더, 이미지 없이) ──

describe('project_manage — rename·duplicate 입력', () => {
  test('rename 은 project·folder 중 정확히 하나, 폴더 name 에 "/" 거절, duplicate 는 혼자만', () => {
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'rename', name: 'x' }] })).toThrow('정확히 하나');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'rename', project: 'A', folder: 'Work', name: 'x' }] })).toThrow('정확히 하나');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'rename', project: 'A' }] })).toThrow('name');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'rename', folder: 'Work', name: 'a/b' }] })).toThrow('마지막 마디');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'duplicate', folder: 'Work', name: 'a/b' }] })).toThrow('마지막 마디');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'duplicate' }] })).toThrow('folder');
    expect(() =>
      d().parse({ revision: 'r', ops: [{ op: 'duplicate', folder: 'Work' }, { op: 'favorite', project: 'A', on: true }] }),
    ).toThrow('섞지 않습니다');
    expect(d().parse({ revision: 'r', ops: [{ op: 'rename', project: 'A', name: 'B' }] }).ops[0]).toEqual({
      op: 'rename',
      target: 'project',
      from: 'A',
      name: 'B',
    });
    expect(d().parse({ revision: 'r', ops: [{ op: 'duplicate', folder: 'Work' }] }).ops[0]).toEqual({ op: 'duplicate', folder: 'Work' });
  });
});

describe('project_manage — rename(프로젝트)', () => {
  test('바꾸고(래퍼 = 불러오기 → 이름 변경) 묶음 하나, 되돌리기 한 번에 옛 이름, 결과에 renamedTo', async () => {
    const h = harness();
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'rename', project: 'A', name: 'A2' }] });
    expect(r.isError).toBeFalsy();
    const out = data(r);
    expect(out.results[0]).toMatchObject({ op: 'rename', status: 'applied', project: 'A', name: 'A2', renamedTo: 'A2' });
    expect(h.store.projects).toContain('A2');
    expect(h.store.folderMap.A2).toBe('Work');
    expect(h.store.calls).toEqual(['query:A', 'load:A', 'renameProject:A:A2']);
    expect(h.past().map((e) => e.label)).toEqual(['에이전트: 프로젝트 이름 변경: A → A2']);
    expect(h.recorded[0]).toMatchObject({ undoEntryId: h.past()[0].id, targets: ['A2'] });
    expect(out.note).toContain(PROJECT_FOLDER_UNDO_NOTE);
    expect(await h.service.undo()).toBe(true);
    expect(h.store.projects).toContain('A');
    expect(h.store.projects).not.toContain('A2');
  });

  test('숨김 씬 템플릿은 된다(안내 한 줄), 내부용 숨김·바쁨·없는 것은 거절', async () => {
    const h = harness();
    const ok = await h.call({ revision: h.rev(), ops: [{ op: 'rename', project: 'Tpl', name: 'Tpl2' }] });
    expect(data(ok).results[0].status).toBe('applied');
    expect(data(ok).note).toContain(PROJECT_FOLDER_RENAME_TEMPLATE_NOTE);
    const h2 = harness();
    const r = await h2.call({
      revision: h2.rev(),
      ops: [
        { op: 'rename', project: 'Hid', name: 'X1' },
        { op: 'rename', project: 'Busy', name: 'X2' },
        { op: 'rename', project: 'Nope', name: 'X3' },
      ],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    for (const phrase of ['내부에서 쓰는 프로젝트', '불러오기 중', '「Nope」 가 작업 공간 목록에 없습니다']) expect(t).toContain(phrase);
    expect(h2.writer.applyProjectFolder).not.toHaveBeenCalled();
  });

  test('이름 규칙 — 같은 이름 프로젝트(대소문자 무시)·대소문자만 바꾸기·폴더 마디와 같은 이름·끝 점 거절, 같은 이름 그대로는 unchanged', async () => {
    const h = harness();
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'rename', project: 'A', name: 'b' },
        { op: 'rename', project: 'C', name: 'c' },
        { op: 'rename', project: 'B', name: 'work' },
        { op: 'rename', project: 'Tpl', name: 'T.' },
      ],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    for (const phrase of ['대소문자만 다른 프로젝트 「B」', '대소문자만 바꾸는', '폴더 「Work」', '점(.)으로 끝']) expect(t).toContain(phrase);
    const same = await h.call({ revision: h.rev(), ops: [{ op: 'rename', project: 'A', name: 'A' }] });
    expect(data(same).changed).toBe(false);
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
  });

  test('예약이 남은 프로젝트·이미지 포함 복제 작업 중·다른 창에 열림(준비 조회)은 거절', async () => {
    const h = harness({ elsewhereAtPrepare: ['C'] });
    h.state.queueRemains.A = 4;
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'rename', project: 'A', name: 'A2' },
        { op: 'rename', project: 'B', name: 'B2' },
      ],
    });
    expect(text(r)).toContain('예약 생성이 있어(남은 4장)');
    const h2 = harness({ elsewhereAtPrepare: ['C'] });
    h2.state.deepJob = 'job-1';
    expect(text(await h2.call({ revision: h2.rev(), ops: [{ op: 'rename', project: 'B', name: 'B2' }] }))).toContain('작업 번호 job-1');
    h2.state.deepJob = undefined;
    const r3 = await h2.call({ revision: h2.rev(), ops: [{ op: 'rename', project: 'C', name: 'C2' }] });
    expect(text(r3)).toContain('다른 SDStudio 창에 열려 있어 이름을 바꾸지 않습니다');
    expect(h2.writer.applyProjectFolder).not.toHaveBeenCalled();
  });

  test('실행 때 다른 창 잠금이면 래퍼를 부르지 않고 failed, 조용히 돌아오면 failed·기록 없음', async () => {
    const h = harness();
    h.state.lockedAtRun.add('B');
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'rename', project: 'B', name: 'B2' }] });
    expect(r.isError).toBe(true);
    expect(data(r).results[0].reason).toContain('다른 SDStudio 창');
    expect(h.store.calls).toEqual(['query:B']);
    const h2 = harness();
    h2.store.silent.add('B');
    const r2 = await h2.call({ revision: h2.rev(), ops: [{ op: 'rename', project: 'B', name: 'B2' }] });
    expect(data(r2).results[0]).toMatchObject({ status: 'failed', reason: expect.stringContaining('반영되지 않았습니다') });
    expect(h2.past()).toHaveLength(0);
  });

  test('같은 호출의 뒤 조작은 바뀐 이름을 본다(rename → favorite)', async () => {
    const h = harness();
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'rename', project: 'B', name: 'B2' },
        { op: 'favorite', project: 'B2', on: true },
      ],
    });
    expect(data(r).results.map((x: any) => x.status)).toEqual(['applied', 'applied']);
    expect(h.store.favorites.has('B2')).toBe(true);
    expect(h.past()).toHaveLength(1);
    expect(await h.service.undo()).toBe(true);
    expect(h.store.projects).toContain('B');
    expect(h.store.favorites.has('B')).toBe(false);
  });
});

describe('project_manage — rename(폴더)', () => {
  test('마지막 마디만 바꾼다 — 안의 프로젝트마다 잠금 조회 먼저, 되돌리기 한 번', async () => {
    const h = harness();
    h.store.folders = ['Work', 'Work/Sub', 'Old'];
    h.store.folderOrder = ['Work', 'Work/Sub', 'Old'];
    h.store.folderMap.B = 'Work/Sub';
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'rename', folder: 'Work/Sub', name: 'Deep' }] });
    expect(data(r).results[0]).toMatchObject({ status: 'applied', folder: 'Work/Sub', name: 'Deep', renamedTo: 'Work/Deep' });
    expect(h.store.calls).toEqual(['query:B', 'rename:Work/Sub:Work/Deep']);
    expect(h.store.folderMap.B).toBe('Work/Deep');
    expect(h.past().map((e) => e.label)).toEqual(['에이전트: 폴더 이름 변경: Work/Sub → Work/Deep']);
    expect(await h.service.undo()).toBe(true);
    expect(h.store.folderMap.B).toBe('Work/Sub');
  });

  test('있는 폴더·같은 이름 프로젝트·대소문자만 바꾸기·없는 폴더 거절, 다른 창에 열린 안의 프로젝트(준비 조회) 거절', async () => {
    const h = harness({ elsewhereAtPrepare: ['A'] });
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'rename', folder: 'Old', name: 'Work' },
        { op: 'rename', folder: 'Old', name: 'c' },
        { op: 'rename', folder: 'Ghost', name: 'X' },
      ],
    });
    const t = text(r);
    expect(t).toContain('프로젝트 「C」');
    expect(t).toContain('폴더 「Ghost」 가 없습니다');
    const r2 = await h.call({ revision: h.rev(), ops: [{ op: 'rename', folder: 'Old', name: 'old' }] });
    expect(text(r2)).toContain('대소문자만 바꾸는');
    const r3 = await h.call({ revision: h.rev(), ops: [{ op: 'rename', folder: 'Work', name: 'Job' }] });
    expect(text(r3)).toContain('폴더 이름을 바꾸지 않습니다');
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
  });

  test('폴더 이름을 바꾼 뒤 같은 호출에서 새 경로로 옮기기', async () => {
    const h = harness();
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'rename', folder: 'Old', name: 'Archive' },
        { op: 'move', projects: ['B'], folder: 'Archive' },
      ],
    });
    expect(data(r).results.map((x: any) => x.status)).toEqual(['applied', 'applied']);
    expect(h.store.folderMap.B).toBe('Archive');
  });
});

describe('project_manage — duplicate(폴더 복제, 이미지 없이)', () => {
  test('같은 부모 아래 제안 이름으로 복제 — 사본 이름(겹치면 번호), 되돌리기 기록 없음, 알림에 단추 없음, 안내', async () => {
    const h = harness();
    h.store.folders = ['Work', 'Work/Sub', 'Old'];
    h.store.folderMap.B = 'Work/Sub';
    const before = h.past().length;
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'duplicate', folder: 'Work' }] });
    expect(r.isError).toBeFalsy();
    const out = data(r);
    expect(out.results[0]).toMatchObject({
      op: 'duplicate',
      status: 'applied',
      folder: 'Work',
      name: 'Work 복사본',
      createdFolder: 'Work 복사본',
      createdProjects: [
        { source: 'A', name: 'A (2)' },
        { source: 'B', name: 'B (2)' },
      ],
    });
    expect(out.results[0].missingProjects).toBeUndefined();
    expect(h.store.folderMap['B (2)']).toBe('Work 복사본/Sub');
    expect(h.store.calls).toContain('clone:Work:Work 복사본');
    expect(h.store.calls.indexOf('query:A')).toBeLessThan(h.store.calls.indexOf('clone:Work:Work 복사본'));
    expect(out.note).toContain(PROJECT_FOLDER_DUPLICATE_NOTE);
    expect(out.note).not.toContain(PROJECT_FOLDER_UNDO_NOTE);
    expect(h.past()).toHaveLength(before);
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0].undoEntryId).toBeUndefined();
    expect(h.recorded[0].label).toBe('에이전트: 폴더 복제(이미지 미포함): Work → Work 복사본');
    expect(h.state.making).toBe(false);
  });

  test('빠진 프로젝트(서비스가 삼킨 실패)는 missingProjects 와 안내, 도중 실패면 만든 것을 적고 failed', async () => {
    const h = harness();
    h.store.folderMap.B = 'Work';
    h.store.cloneSkip.add('B');
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'duplicate', folder: 'Work', name: 'Copy' }] });
    const out = data(r);
    expect(out.results[0]).toMatchObject({ status: 'applied', missingProjects: ['B'], createdProjects: [{ source: 'A', name: 'A (2)' }] });
    expect(out.ok).toBe(false);
    expect(out.note).toContain(PROJECT_FOLDER_DUPLICATE_MISSING_NOTE);
    const h2 = harness();
    h2.store.folderMap.B = 'Work';
    h2.store.cloneThrowAt = 'B';
    const r2 = await h2.call({ revision: h2.rev(), ops: [{ op: 'duplicate', folder: 'Work', name: 'Copy' }] });
    const out2 = data(r2);
    expect(out2.results[0]).toMatchObject({ status: 'failed', createdFolder: 'Copy', createdProjects: [{ source: 'A', name: 'A (2)' }] });
    expect(out2.results[0].reason).toContain('디스크 오류');
    expect(out2.changed).toBe(true);
    expect(out2.note).toContain(PROJECT_FOLDER_DUPLICATE_PARTIAL_NOTE);
    expect(h2.state.making).toBe(false);
  });

  test('거절 — 없는 폴더·빈 폴더·있는 이름·숨김 프로젝트가 든 폴더·다른 창(준비)·다른 만들기 작업 진행 중(실행)', async () => {
    const h = harness({ elsewhereAtPrepare: ['A'] });
    h.store.folders = ['Work', 'Old', 'Empty', 'HidF'];
    h.store.folderMap.Hid = 'HidF';
    const t = async (ops: unknown[]) => text(await h.call({ revision: h.rev(), ops }));
    expect(await t([{ op: 'duplicate', folder: 'Ghost' }])).toContain('폴더 「Ghost」 가 없습니다');
    expect(await t([{ op: 'duplicate', folder: 'Empty' }])).toContain('복제할 프로젝트가 없습니다');
    expect(await t([{ op: 'duplicate', folder: 'HidF' }])).toContain('숨김 프로젝트');
    expect(await t([{ op: 'duplicate', folder: 'Work', name: 'Old' }])).not.toContain('"ok":true');
    expect(await t([{ op: 'duplicate', folder: 'Work', name: 'X' }])).toContain('복제하지 않습니다');
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    const h2 = harness();
    h2.state.making = true;
    const r = await h2.call({ revision: h2.rev(), ops: [{ op: 'duplicate', folder: 'Work', name: 'X' }] });
    expect(r.isError).toBe(true);
    expect(data(r).results[0].reason).toContain('만들기·복제 작업');
    expect(h2.store.calls.some((c) => c.startsWith('clone:'))).toBe(false);
    expect(h2.state.making).toBe(true);
  });

  test('계획 모드 = 미리보기(제안 이름·원본 목록·이미지 없음, 되돌리기 없음 안내)', async () => {
    const h = harness();
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'duplicate', folder: 'Work' }] }, 'plan');
    const out = data(r);
    expect(out.ops[0]).toMatchObject({ op: 'duplicate', name: 'Work 복사본', nameSuggested: true, wouldCreate: 'Work 복사본', projects: ['A'], images: false });
    expect(out.note).toContain(PROJECT_FOLDER_DUPLICATE_NOTE);
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
  });
});

// ── 빈 폴더 지우기(2026-12-12 — delete: 프로젝트(숨김 포함)·하위 폴더·폴더 기본 템플릿 지정이 없을 때만, 사람 화면과 같은 기록 함수) ──

/** deleteFolderRecorded 에 넘길 ops — 가짜 저장소 위에(빈 폴더만 지우므로 프로젝트 삭제·복원은 부르지 않음) */
function eraseOps(store: FakeStore): ProjectDeleteUndoOps {
  const o = store.ops();
  return {
    listProjects: o.listProjects,
    listFolders: o.listFolders,
    getFolderOf: o.getFolderOf,
    physicalDirOf: () => undefined,
    getDeletedProjects: async () => [],
    deleteProject: async () => {
      throw new Error('부르지 않음');
    },
    restoreFromTrash: async () => {
      throw new Error('부르지 않음');
    },
    moveToFolder: o.moveToFolder,
    createFolder: o.createFolder,
    deleteFolder: o.deleteFolder,
    folderDeleteTarget: (f) => (f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : null),
    getFolderColor: o.getFolderColor,
    setFolderColor: o.setFolderColor,
    getOrderedFolders: o.getOrderedFolders,
    setFolderOrder: o.setFolderOrder,
    getProjectsInFolder: o.getProjectsInFolder,
    snapshotFolderTemplates: async () => ({ assignments: [], locals: [], applications: [] }),
    restoreFolderTemplates: async () => ({ failed: 0 }),
  };
}

function eraseHarness(o: HarnessOpts = {}) {
  const h = harness(o);
  h.env.deleteOps = eraseOps(h.store);
  const queried: string[] = [];
  (h.writer as any).folderHasTemplate = async (f: string) => {
    queried.push(f);
    return h.store.templated.has(f);
  };
  return { ...h, queried };
}

describe('project_manage — 빈 폴더 지우기(delete, 2026-12-12)', () => {
  test('입력 검사·되살릴 길(undo, duplicate 가 없으면)·설명 문구와 길이', () => {
    expect(d().parse({ revision: 'r', ops: [{ op: 'delete', folder: 'Old' }] })).toMatchObject({ ops: [{ op: 'delete', folder: 'Old' }] });
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'delete' }] })).toThrow('folder');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'delete', folder: '' }] })).toThrow('folder');
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'delete', folder: 'Old', name: 'x' }] })).toThrow('name');
    // 폴더 복제는 여전히 호출에 혼자
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'delete', folder: 'Old' }, { op: 'duplicate', folder: 'Work' }] })).toThrow();
    const rec = d().recovery as (i: unknown, c: unknown) => string;
    expect(rec(d().parse({ revision: 'r', ops: [{ op: 'delete', folder: 'Old' }] }), {})).toBe('undo');
    expect(PROJECT_FOLDER_DESCRIPTION).toContain('delete — folder 하나, 빈 폴더만');
    expect(PROJECT_FOLDER_DESCRIPTION).toContain('폴더 기본 템플릿 지정이 없을 때');
    expect(PROJECT_FOLDER_DESCRIPTION).not.toContain('삭제는 못 함');
    expect(PROJECT_FOLDER_DESCRIPTION.length).toBeLessThanOrEqual(600);
  });

  test('빈 폴더 지우기 — 사람과 같은 기록 함수(묶음 1항목), 되돌리면 같은 자리·색으로', async () => {
    const h = eraseHarness();
    h.store.folders = ['Work', 'Old', 'Mid'];
    h.store.folderOrder = ['Work', 'Old', 'Mid'];
    h.store.folderColors = { Work: '#0ea5e9', Old: '#22c55e' };
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Old' }] });
    expect(r.isError).toBeFalsy();
    const out = data(r);
    expect(out.results[0]).toMatchObject({ op: 'delete', status: 'applied' });
    expect(out.note).toContain(PROJECT_FOLDER_DELETE_NOTE);
    expect(h.store.folders).toEqual(['Work', 'Mid']);
    expect(h.store.calls).toContain('delete:Old');
    expect(h.queried).toEqual(['Old']);
    expect(h.past()).toHaveLength(1);
    expect(h.past()[0].label).toBe('에이전트: 빈 폴더 삭제: Old');
    expect(await h.service.undo()).toBe(true);
    expect(h.store.ops().getOrderedFolders()).toEqual(['Work', 'Old', 'Mid']);
    expect(h.store.folderColors.Old).toBe('#22c55e');
  });

  test('앞 op 의 move 로 비운 폴더를 같은 호출에서 지움 — 묶음 1항목, 되돌리기 한 번에 폴더·색·프로젝트 자리 전부', async () => {
    const h = eraseHarness();
    const before = h.store.ops().getOrderedFolders();
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'move', projects: ['A'], folder: 'Old' },
        { op: 'delete', folder: 'Work' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(data(r).results.map((x: any) => x.status)).toEqual(['applied', 'applied']);
    expect(h.store.folders).toEqual(['Old']);
    expect(h.store.folderMap.A).toBe('Old');
    expect(h.past()).toHaveLength(1);
    expect(await h.service.undo()).toBe(true);
    expect(h.store.ops().getOrderedFolders()).toEqual(before);
    expect(h.store.folderColors.Work).toBe('#0ea5e9');
    expect(h.store.folderMap.A).toBe('Work');
  });

  test('준비 거절 — 프로젝트·숨김 프로젝트·하위 폴더·템플릿 지정·없는 폴더·두 번(실행기 안 부름, 사유 전부)', async () => {
    const h = eraseHarness();
    h.store.folders = ['Work', 'Old', 'Hidden', 'Tree', 'Tree/Leaf', 'Tmpl'];
    h.store.folderOrder = h.store.folders.slice();
    h.store.folderMap.Hid = 'Hidden';
    h.store.templated.add('Tmpl');
    const r = await h.call({
      revision: h.rev(),
      ops: [
        { op: 'delete', folder: 'Work' },
        { op: 'delete', folder: 'Hidden' },
        { op: 'delete', folder: 'Tree' },
        { op: 'delete', folder: 'Ghost' },
        { op: 'delete', folder: 'Old' },
        { op: 'delete', folder: 'Old' },
      ],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    for (const phrase of ['프로젝트 「A」 가 들어 있습니다 — 먼저 move 로', '숨김 프로젝트', '하위 폴더 「Tree/Leaf」', '폴더 「Ghost」 가 없습니다', '두 번 지우려']) {
      expect(t).toContain(phrase);
    }
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    // 템플릿 지정은 다른 사유가 없을 때 비동기로 본다
    const r2 = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Tmpl' }] });
    expect(r2.isError).toBe(true);
    expect(text(r2)).toContain('폴더 기본 템플릿이 지정되어 있어');
    // 하위 폴더는 깊은 것부터 같은 호출에서 지우면 됨
    const r3 = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Tree/Leaf' }, { op: 'delete', folder: 'Tree' }] });
    expect(r3.isError).toBeFalsy();
    expect(h.store.folders).not.toContain('Tree');
    expect(h.past()).toHaveLength(1);
    expect(h.store.calls.filter((c) => c.startsWith('delete:'))).toEqual(['delete:Tree/Leaf', 'delete:Tree']);
  });

  test('템플릿 지정을 모르면 거절 — 조회가 없거나 던짐, 템플릿 목록을 못 읽은 상태', async () => {
    const h = eraseHarness();
    (h.writer as any).folderHasTemplate = async () => {
      throw new Error('x');
    };
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Old' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('확인하지 못해 지우지 않습니다');
    delete (h.writer as any).folderHasTemplate;
    const r2 = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Old' }] });
    expect(r2.isError).toBe(true);
    // 같은 호출에서 만든 폴더는 지정이 있을 수 없어 묻지 않음
    const r3 = await h.call({ revision: h.rev(), ops: [{ op: 'create', path: 'Tmp' }, { op: 'delete', folder: 'Tmp' }] });
    expect(r3.isError).toBeFalsy();
    expect(h.store.folders).not.toContain('Tmp');
    expect(h.writer.applyProjectFolder).toHaveBeenCalledTimes(1);
  });

  test('실행 직전 재확인 — 준비 뒤 프로젝트가 들어오거나 템플릿이 지정되면 그 op 는 실패(기록 함수 안 부름)', async () => {
    const h = eraseHarness();
    const real = h.writer.applyProjectFolder as jest.Mock;
    const inner = real.getMockImplementation()!;
    real.mockImplementationOnce((req: AgentFolderRunRequest, signal?: AbortSignal) => {
      h.store.folderMap.B = 'Old';
      return inner(req, signal);
    });
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Old' }] });
    expect(data(r).results[0]).toMatchObject({ status: 'failed' });
    expect(text(r)).toContain('「B」');
    expect(h.store.folders).toContain('Old');
    expect(h.store.calls).not.toContain('delete:Old');
    h.store.folderMap.B = null;
    real.mockImplementationOnce((req: AgentFolderRunRequest, signal?: AbortSignal) => {
      h.store.templated.add('Old');
      return inner(req, signal);
    });
    const r2 = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Old' }] });
    expect(data(r2).results[0]).toMatchObject({ status: 'failed' });
    expect(text(r2)).toContain('폴더 기본 템플릿이 지정되어 있어');
    expect(h.store.folders).toContain('Old');
  });

  test('계획 모드는 미리보기만(실행기 안 부름)', async () => {
    const h = eraseHarness();
    const r = await h.call({ revision: h.rev(), ops: [{ op: 'delete', folder: 'Old' }] }, 'plan');
    const out = data(r);
    expect(out.preview).toBe(true);
    expect(out.ops[0]).toMatchObject({ op: 'delete', folder: 'Old' });
    expect(out.note).toContain(PROJECT_FOLDER_DELETE_NOTE);
    expect(h.writer.applyProjectFolder).not.toHaveBeenCalled();
    expect(h.store.folders).toContain('Old');
  });
});
