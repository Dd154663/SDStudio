// AI 에이전트 묶음 3 — project_folder(프로젝트 폴더 정리: 만들기·옮기기·색·순서·즐겨찾기).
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
import { applyProjectFolderForAgent, resetAgentProjectFolderForTest } from '../agentProjectFolderApp';
import type { AgentFolderAppEnv } from '../agentProjectFolderApp';
import {
  agentFolderPathProblem,
  folderColorProblem,
  PROJECT_FOLDER_ALL_UNCHANGED,
  PROJECT_FOLDER_CREATE_UNDO_NOTE,
  PROJECT_FOLDER_DEF,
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
  /** 다른 창에서 열린 프로젝트 — moveToFolder 가 조용히 반환(잠금 조회와 별개로 흉내) */
  silent = new Set<string>();
  calls: string[] = [];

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
      hasFolderTemplate: async () => false,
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
    writer,
  } as unknown as AgentReadDeps;
  const ctx: ActionContext<AgentReadDeps> = { platform: 'desktop', deps, write: okWrite, connection: 'mcp' };
  const reg = createActionRegistry<AgentReadDeps>([PROJECT_FOLDER_DEF as any]);
  const call = (args: unknown, mode: 'plan' | 'edit-auto' | 'auto' = 'auto') =>
    callEndpointAction(reg, 'project_folder', args, ctx, mode);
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

describe('project_folder — 정의', () => {
  test('등록 검사·종류 edit·범위 workspace·확인 없음·undo·annotations(edit 의 값), 등록부 맨 뒤', () => {
    expect(() => validateActionDef(PROJECT_FOLDER_DEF as any)).not.toThrow();
    const d = PROJECT_FOLDER_DEF;
    expect({ kind: d.kind, scope: d.scope, humanConfirm: d.humanConfirm, recovery: d.recovery }).toEqual({
      kind: 'edit',
      scope: 'workspace',
      humanConfirm: false,
      recovery: 'undo',
    });
    expect(annotationsForDef(d as any)).toEqual(annotationsForKind('edit'));
    expect((d.inputSchema as any).required).toEqual(['revision', 'ops']);
    expect(JSON.stringify(d.inputSchema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    // 그 뒤에 묶음 3 파트 3-6 의 긴 작업 도구 둘
    // 묶음 4 — 맨 뒤에 queue_edit
    expect(AGENT_ACTIONS.defs.slice(-12).map((x) => x.name)).toEqual(['project_folder', 'job_status', 'job_cancel', 'project_batch_create', 'scene_write', 'character_preset_write', 'image_attach', 'queue_edit', 'queue_run', 'image_view', 'image_mark', 'image_use']);
  });

  test('입력 검사: 모르는 op·칸, 빈 ops, 상한 초과', () => {
    expect(() => d().parse({ revision: 'r', ops: [] })).toThrow();
    expect(() => d().parse({ revision: 'r', ops: [{ op: 'rename', path: 'a' }] })).toThrow('op');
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

describe('project_folder — 준비(전부 아니면 전무)', () => {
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

describe('project_folder — 실행', () => {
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
    expect(h.recorded[0]).toMatchObject({ tool: 'project_folder', label: '에이전트: 폴더 정리: 3가지', undoEntryId: h.past()[0].id });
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

  test('폴더 이름 변경·삭제·폴더 템플릿 지정을 부르지 않는다(실행 중에도, 소스에도)', async () => {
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
      expect(src).not.toMatch(/renameFolder|deleteFolder|setFolderTemplate|moveProjectsToFolderRecorded/);
    }
  });
});

describe('project_folder — 개정 번호의 대체 값 "last_read"(2026-12-08)', () => {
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
