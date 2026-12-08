// AI 에이전트 — 프로젝트 조각 휴지통 갈래(2026-12-08): delete 의 target: 'piece'·trash_restore 의 target: 'piece'·piece_list 의 trash: true 를
// 실제 객체(Session·PieceLibrary·Piece)·실제 되돌리기 서비스·실제 실행기 배선(agentWriteRuntime·agentPieceTrashApp)으로 확인한다.
// 무거운 index.ts 는 mock(agentPieceEdit.test.ts 와 같은 방식).
//   · 입력 검사(갈래마다 칸·덮어쓰기 거부)·권한 모드(지우기는 자동에서만, 되살리기는 편집 자동부터)·계획 모드 미리보기 불변
//   · 번호 대조(그룹 revision·"last_read")·전역 그룹/조각 거부·조각 입력 중 거부
//   · 결과(휴지통 id·쓰는 곳 수·globalFallback true/false/null)·항목마다 되돌리기 1항목·그룹 통째
//   · 되살리기: 같은 이름 조각과 부딪치면 기본 거부·rename·skip·빈 조각 채움·없는 id·되돌리기 기록 없음
//   · 휴지통 목록·확인 창 글·앱 쪽 파일 함수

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
    reloadPieceLibraryDB: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { runInAction } from 'mobx';
import { Piece, PieceLibrary, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { configurePieceUndo, touchPieceEdit } from '../pieceUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import {
  PIECE_BIN_EFFECT_NOTE,
  PIECE_BIN_GLOBAL_GROUP_REASON,
  PIECE_BIN_GLOBAL_PIECE_REASON,
  PIECE_BIN_PREPARE_HEAD,
  PIECE_BIN_TYPE_SCENE_ONLY,
  PIECE_BRING_BACK_GONE_REASON,
  PIECE_BRING_BACK_NO_UNDO,
  PIECE_BRING_BACK_PREPARE_HEAD,
  PIECE_FILLED_NOTE,
  PIECE_ON_CONFLICT_OVERWRITE,
  PIECE_ON_CONFLICT_PIECE_ONLY,
  PIECE_RENAMED_NOTE,
  PIECE_TRASH_NO_QUERY,
  PIECE_TRASH_PROJECT_ONLY,
  pieceBringBackNotice,
  pieceConflictReason,
} from '../agent/agentPieceBin';
import { SCENE_DELETE_DEF } from '../agent/agentSceneDelete';
import { TRASH_RESTORE_DEF } from '../agent/agentSceneTrash';
import { pieceBinForAgent, pieceBinPlanForAgent } from '../agentPieceTrashApp';
import { HUMAN_TYPING_PIECE, REVISION_LIST_CHANGED } from '../agent/agentWriteShared';
import { resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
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

configurePieceUndo({ globalLibrary: () => index.globalPieceService.library, onRestored: () => {}, onGlobalRestored: () => {} });

const KINDS: ActionKind[] = ['read', 'edit', 'delete'];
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

const lib = (name: string, pieces: [string, string, boolean?][]) =>
  PieceLibrary.fromJSON({ version: 1, name, pieces: pieces.map(([n, p, m]) => ({ name: n, prompt: p, ...(m !== undefined ? { multi: m } : {}) })) });

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-piece-bin';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = 'masterpiece';
  s.presets = new Map<string, any[]>([['SDImageGen', [preset]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  s.library = new Map([
    ['hair', lib('hair', [['long', 'long hair'], ['short', 'short hair']])],
    // 조각 안의 참조 — mood.happy 가 <hair.long> 을 씀(쓰는 곳 수의 조각 칸)
    ['mood', lib('mood', [['happy', 'smile, <hair.long>', false]])],
  ]);
  for (const [name, prompt] of [
    ['S', '<hair.long>, 1girl'],
    ['T', '<hair.long>, <hair.long>, 2girls'],
  ]) {
    const sc = new Scene();
    sc.name = name;
    sc.slots = [[PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id: `${name}-1` } as any)]];
    s.addScene(sc);
  }
  // 전역: 같은 이름 그룹 hair(조각 long·gl), 전역에만 있는 그룹 gonly
  index.globalPieceService.library = new Map([
    ['hair', lib('hair', [['long', 'global long'], ['gl', 'global only piece']])],
    ['gonly', lib('gonly', [['x', 'gx']])],
  ]);
  index.globalPieceService.loadFailed = false;
  appStateMock.curSession = s;
  return s;
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(deps: AgentReadDeps, tool: string, args: unknown, mode: AgentPermissionMode = 'auto') {
  return callEndpointAction(AGENT_ACTIONS, tool, args, { platform: 'desktop', deps, write: okWrite, connection: 'mcp' }, mode, KINDS);
}

async function groupRev(deps: AgentReadDeps, group: string): Promise<string> {
  const groups = data(await runAgentTool('piece_list', { scope: 'project', group }, deps)).groups as any[];
  return groups.find((g) => g.scope === 'project' && g.group === group).revision;
}

const names = (s: Session, g: string) => s.library.get(g)?.pieces.map((p) => p.name);

function addPiece(s: Session, group: string, name: string, prompt: string) {
  const l = s.library.get(group)!;
  runInAction(() => {
    l.pieces = l.pieces.concat([Piece.fromJSON({ name, prompt } as any)]);
  });
}

beforeEach(() => resetIssuedRevisionsForTest());
afterEach(() => flushSceneFieldEdit());

describe('입력 검사', () => {
  test('delete: target piece 는 group·list_revision 필수, type 은 못 씀, group 은 조각 갈래에서만', () => {
    expect(SCENE_DELETE_DEF.parse({ target: 'piece', group: 'hair', list_revision: 'r1.a.b', names: ['long'] })).toEqual({
      target: 'piece',
      group: 'hair',
      listRevision: 'r1.a.b',
      names: ['long'],
    });
    expect(SCENE_DELETE_DEF.parse({ target: 'piece', group: 'hair', list_revision: 'r1.a.b' })).toEqual({ target: 'piece', group: 'hair', listRevision: 'r1.a.b' });
    expect(() => SCENE_DELETE_DEF.parse({ target: 'piece', list_revision: 'r1.a.b' })).toThrow('group');
    expect(() => SCENE_DELETE_DEF.parse({ target: 'piece', group: 'hair' })).toThrow('list_revision');
    expect(() => SCENE_DELETE_DEF.parse({ target: 'piece', type: 'scene', group: 'hair', list_revision: 'r1.a.b' })).toThrow(PIECE_BIN_TYPE_SCENE_ONLY);
    expect(() => SCENE_DELETE_DEF.parse({ group: 'hair', list_revision: 'r1.a.b', names: ['A'] })).toThrow();
    expect(() => SCENE_DELETE_DEF.parse({ target: 'piece', group: 'hair', list_revision: 'r1.a.b', names: [''] })).toThrow('names[0]');
    expect(() => SCENE_DELETE_DEF.parse({ target: 'what', list_revision: 'r1.a.b', names: ['A'] })).toThrow("'piece'");
    // 씬 갈래는 종전 그대로(names 필수)
    expect(() => SCENE_DELETE_DEF.parse({ list_revision: 'r1.a.b' })).toThrow();
    expect(SCENE_DELETE_DEF.targetScenes!(SCENE_DELETE_DEF.parse({ target: 'piece', group: 'hair', list_revision: 'r1.a.b' }), {} as any)).toEqual([]);
  });

  test('trash_restore: 조각은 items 의 id 만, on_conflict 는 rename·skip(덮어쓰기는 열지 않음), 조각 갈래에서만', () => {
    expect(TRASH_RESTORE_DEF.parse({ target: 'piece', items: [{ id: 'a' }, { id: 'b' }] })).toEqual({ target: 'piece', ids: ['a', 'b'] });
    expect(TRASH_RESTORE_DEF.parse({ target: 'piece', items: [{ id: 'a' }], on_conflict: 'rename' })).toEqual({ target: 'piece', ids: ['a'], onConflict: 'rename' });
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'piece', items: [{ id: 'a' }], on_conflict: 'overwrite' })).toThrow(PIECE_ON_CONFLICT_OVERWRITE);
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'piece', items: [{ id: 'a' }], on_conflict: 'x' })).toThrow('on_conflict');
    expect(() => TRASH_RESTORE_DEF.parse({ items: [{ name: 'A', revision: 'r1.a.b' }], on_conflict: 'skip' })).toThrow(PIECE_ON_CONFLICT_PIECE_ONLY);
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'piece', items: [{ name: 'A' }] })).toThrow();
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'piece', items: [{ id: '' }] })).toThrow('id');
    expect(() => TRASH_RESTORE_DEF.parse({ items: [{ id: 'a' }] })).toThrow();
    const schema = TRASH_RESTORE_DEF.inputSchema as any;
    expect(schema.properties.on_conflict.enum).toEqual(['rename', 'skip']);
  });

  test('piece_list: trash 는 참·거짓, trash: true 는 이 프로젝트만·query 와 함께 못 씀', () => {
    const def = AGENT_ACTIONS.find('piece_list')!;
    expect(() => def.parse({ trash: 'yes' })).toThrow('trash');
    expect(() => def.parse({ trash: true, scope: 'global' })).toThrow(PIECE_TRASH_PROJECT_ONLY);
    expect(() => def.parse({ trash: true, query: 'a' })).toThrow(PIECE_TRASH_NO_QUERY);
    expect(() => def.parse({ trash: true, scope: 'project', group: 'hair', offset: 0, limit: 5 })).not.toThrow();
    expect(() => def.parse({ trash: false, scope: 'all' })).not.toThrow();
    expect(def.kind).toBe('read');
  });
});

describe('delete 의 target: piece', () => {
  test('자동: 조각마다 휴지통 항목·되돌리기 1항목, 결과에 id·쓰는 곳 수·globalFallback, 되돌리면 제자리', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const rev = await groupRev(deps, 'hair');
    const r = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: rev, names: ['long', 'short'] });
    expect(r.isError).toBeFalsy();
    expect(names(s, 'hair')).toEqual([]);
    expect(s.pieceTrash).toHaveLength(2);
    const d = data(r);
    expect(d.target).toBe('piece');
    expect(d.trashedCount).toBe(2);
    const ids = s.pieceTrash.map((x) => x.id);
    expect(d.results).toEqual([
      {
        kind: 'piece',
        name: 'long',
        status: 'trashed',
        trash: { id: expect.any(String) },
        reference: '<hair.long>',
        // 씬 S·T(T 는 두 번 써도 한 곳), 조각 mood.happy
        uses: { scenes: 2, presets: 0, pieces: 1, characterPresets: 0 },
        globalFallback: true,
      },
      {
        kind: 'piece',
        name: 'short',
        status: 'trashed',
        trash: { id: expect.any(String) },
        reference: '<hair.short>',
        uses: { scenes: 0, presets: 0, pieces: 0, characterPresets: 0 },
        globalFallback: false,
      },
    ]);
    expect(ids).toEqual(expect.arrayContaining(d.results.map((x: any) => x.trash.id)));
    expect(d.note).toBe(PIECE_BIN_EFFECT_NOTE);
    expect(PIECE_BIN_EFFECT_NOTE).toContain('trash_restore');
    expect(d.groupRevision).toBe(await groupRev(deps, 'hair'));
    const past = service.entries(s).past;
    expect(past.map((e) => e.label)).toEqual([`에이전트: ${UNDO_TEXT.pieceRemove('hair', 'long')}`, `에이전트: ${UNDO_TEXT.pieceRemove('hair', 'short')}`]);
    expect(d.undo.labels).toEqual(past.map((e) => e.label));
    // 항목이 둘이라 알림의 단추를 잇지 않는다
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'delete', changedCount: 2, targets: ['<hair.long>', '<hair.short>'] });
    expect(recs[0].undoEntryId).toBeUndefined();
    expect(index.sessionService.reloadPieceLibraryDB).toHaveBeenCalled();
    await service.undo(s);
    expect(names(s, 'hair')).toEqual(['short']);
    await service.undo(s);
    expect(names(s, 'hair')).toEqual(['long', 'short']);
    expect(s.pieceTrash).toHaveLength(0);
  });

  test('조각 하나면 알림 단추를 잇고, names 생략 = 그룹 통째(groupRevision null)', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const one = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: await groupRev(deps, 'hair'), names: ['short'] });
    expect(one.isError).toBeFalsy();
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
    const g = await call(deps, 'delete', { target: 'piece', group: 'mood', list_revision: await groupRev(deps, 'mood') });
    expect(g.isError).toBeFalsy();
    const d = data(g);
    expect(s.library.has('mood')).toBe(false);
    expect(d.groupRevision).toBeNull();
    expect(d.results).toEqual([
      {
        kind: 'group',
        status: 'trashed',
        trash: { id: expect.any(String) },
        pieces: [{ name: 'happy', reference: '<mood.happy>', uses: { scenes: 0, presets: 0, pieces: 0, characterPresets: 0 }, globalFallback: false }],
      },
    ]);
    expect(service.entries(s).past.map((e) => e.label).slice(-1)).toEqual([`에이전트: ${UNDO_TEXT.pieceGroupRemove('mood')}`]);
    await service.undo(s);
    expect(names(s, 'mood')).toEqual(['happy']);
  });

  test('"last_read" 는 기존 규칙대로, 읽은 뒤 바뀐 그룹은 거부(아무것도 지우지 않음)', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const old = await groupRev(deps, 'hair');
    const ok = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: 'last_read', names: ['short'] });
    expect(ok.isError).toBeFalsy();
    expect(names(s, 'hair')).toEqual(['long']);
    const stale = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: old, names: ['long'] });
    expect(stale.isError).toBe(true);
    expect(text(stale)).toContain(PIECE_BIN_PREPARE_HEAD);
    expect(text(stale)).toContain(REVISION_LIST_CHANGED.slice(0, 10));
    expect(names(s, 'hair')).toEqual(['long']);
  });

  test('전역 그룹·전역 조각·없는 조각은 거부 — 하나라도 있으면 아무것도 지우지 않음', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const g = await call(deps, 'delete', { target: 'piece', group: 'gonly', list_revision: 'r1.a.b' });
    expect(g.isError).toBe(true);
    expect(text(g)).toContain(PIECE_BIN_GLOBAL_GROUP_REASON('gonly'));
    const p = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: await groupRev(deps, 'hair'), names: ['long', 'gl'] });
    expect(p.isError).toBe(true);
    expect(text(p)).toContain(PIECE_BIN_GLOBAL_PIECE_REASON('hair', 'gl'));
    const twice = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: await groupRev(deps, 'hair'), names: ['long', 'long'] });
    expect(twice.isError).toBe(true);
    expect(names(s, 'hair')).toEqual(['long', 'short']);
    expect(s.pieceTrash).toHaveLength(0);
  });

  test('전역 조각을 읽지 못하면 globalFallback 은 null', async () => {
    makeSession();
    index.globalPieceService.loadFailed = true;
    const deps = depsWith(makeService());
    const r = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: await groupRev(deps, 'hair'), names: ['long'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).results[0].globalFallback).toBeNull();
  });

  test('권한 모드: 편집 자동은 거부, 계획은 미리보기만(바뀌지 않음) — 확인 창 글', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const rev = await groupRev(deps, 'hair');
    const denied = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: rev, names: ['long'] }, 'edit-auto');
    expect(denied.isError).toBe(true);
    expect(names(s, 'hair')).toEqual(['long', 'short']);
    const pv = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: rev, names: ['long', 'gl'] }, 'plan');
    const d = data(pv);
    expect(d.preview).toBe(true);
    expect(d.toTrash).toEqual([
      { kind: 'piece', name: 'long', reference: '<hair.long>', uses: { scenes: 2, presets: 0, pieces: 1, characterPresets: 0 }, globalFallback: true },
    ]);
    expect(d.refused).toEqual([{ name: 'gl', reason: PIECE_BIN_GLOBAL_PIECE_REASON('hair', 'gl') }]);
    expect(names(s, 'hair')).toEqual(['long', 'short']);
    expect(s.pieceTrash).toHaveLength(0);
    const t = buildAgentConfirmText({ tool: 'delete', summary: '조각 삭제', preview: d, seconds: 45 });
    expect(t).toContain('· 조각 <hair.long> → 조각 휴지통 — 씬 2·조각 1곳에서 씀');
    expect(t).toContain('거부될 항목 1개');
  });

  test('사람이 조각 편집 칸에 쓰는 중이면 거부', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const hair = s.library.get('hair')!;
    touchPieceEdit(s, hair, hair.pieces[1], { service, watch: () => () => {} });
    const r = await call(deps, 'delete', { target: 'piece', group: 'mood', list_revision: await groupRev(deps, 'mood') });
    expect(text(r)).toBe(HUMAN_TYPING_PIECE);
    expect(s.library.has('mood')).toBe(true);
  });
});

describe('trash_restore 의 target: piece', () => {
  async function binLong(deps: AgentReadDeps) {
    const r = await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: await groupRev(deps, 'hair'), names: ['long'] });
    return data(r).results[0].trash.id as string;
  }

  test('되살리면 원래 자리, 되돌리기 기록 없음(단추 없는 알림), 편집 자동에서도 실행', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const id = await binLong(deps);
    const pastBefore = service.entries(s).past.length;
    const r = await call(deps, 'trash_restore', { target: 'piece', items: [{ id }] }, 'edit-auto');
    expect(r.isError).toBeFalsy();
    expect(names(s, 'hair')).toEqual(['long', 'short']);
    expect(s.pieceTrash).toHaveLength(0);
    const d = data(r);
    expect(d.restoredCount).toBe(1);
    expect(d.results).toEqual([{ id, kind: 'piece', group: 'hair', name: 'long', status: 'restored', pieces: [{ name: 'long', as: 'long', how: 'added' }] }]);
    expect(d.groups).toEqual([{ group: 'hair', revision: await groupRev(deps, 'hair') }]);
    expect(d.undo).toEqual({ label: null, note: PIECE_BRING_BACK_NO_UNDO });
    expect(service.entries(s).past.length).toBe(pastBefore);
    const last = recs[recs.length - 1];
    expect(last).toMatchObject({ tool: 'trash_restore', changedCount: 1, notice: pieceBringBackNotice(1) });
    expect(last.undoEntryId).toBeUndefined();
    // 같은 id 를 다시 부르면 없음
    const again = await call(deps, 'trash_restore', { target: 'piece', items: [{ id }] });
    expect(again.isError).toBe(true);
    expect(text(again)).toContain(PIECE_BRING_BACK_GONE_REASON);
  });

  test('글이 든 같은 이름 조각: 기본 거부(부딪친 참조·고를 값) → rename = 「long (2)」, skip = 휴지통에 남김', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const id = await binLong(deps);
    addPiece(s, 'hair', 'long', 'new long');
    const refused = await call(deps, 'trash_restore', { target: 'piece', items: [{ id }] });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain(PIECE_BRING_BACK_PREPARE_HEAD);
    expect(text(refused)).toContain(pieceConflictReason('hair', 'long'));
    expect(data(refused)).toMatchObject({ conflicts: [{ id, reference: '<hair.long>' }], onConflict: ['rename', 'skip'] });
    expect(s.pieceTrash).toHaveLength(1);
    // 미리보기(계획)는 how 를 보여 주고 바꾸지 않음
    const pv = data(await call(deps, 'trash_restore', { target: 'piece', items: [{ id }], on_conflict: 'rename' }, 'plan'));
    expect(pv.toRestore).toEqual([{ id, kind: 'piece', group: 'hair', name: 'long', pieces: [{ name: 'long', how: 'rename' }] }]);
    expect(pv.notes).toContain(PIECE_RENAMED_NOTE);
    expect(buildAgentConfirmText({ tool: 'trash_restore', summary: '조각 되살리기', preview: pv, seconds: 45 })).toContain('새 이름으로 1개');
    const skip = await call(deps, 'trash_restore', { target: 'piece', items: [{ id }], on_conflict: 'skip' });
    expect(data(skip).results[0]).toMatchObject({ status: 'skipped', skipped: ['long'], stillInTrash: true });
    expect(s.pieceTrash).toHaveLength(1);
    const ren = await call(deps, 'trash_restore', { target: 'piece', items: [{ id }], on_conflict: 'rename' });
    expect(ren.isError).toBeFalsy();
    expect(data(ren).results[0].pieces).toEqual([{ name: 'long', as: 'long (2)', how: 'renamed' }]);
    expect(data(ren).notes).toContain(PIECE_RENAMED_NOTE);
    expect(names(s, 'hair')).toEqual(expect.arrayContaining(['long', 'long (2)', 'short']));
    expect(s.library.get('hair')!.pieces.find((p) => p.name === 'long')!.prompt).toBe('new long');
    expect(s.pieceTrash).toHaveLength(0);
  });

  test('같은 이름의 빈 조각은 묻지 않고 채운다(how: filled)', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const id = await binLong(deps);
    addPiece(s, 'hair', 'long', '');
    const r = await call(deps, 'trash_restore', { target: 'piece', items: [{ id }] });
    expect(r.isError).toBeFalsy();
    expect(data(r).results[0].pieces).toEqual([{ name: 'long', as: 'long', how: 'filled' }]);
    expect(data(r).notes).toContain(PIECE_FILLED_NOTE);
    expect(s.library.get('hair')!.pieces.filter((p) => p.name === 'long').map((p) => p.prompt)).toEqual(['long hair']);
  });
});

describe('piece_list 의 trash: true·앱 쪽 함수', () => {
  test('목록: id·종류·그룹·이름·담긴 조각, group 으로 좁힘, 지우기 전엔 비어 있음', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    expect(data(await runAgentTool('piece_list', { trash: true }, deps))).toMatchObject({ trash: true, total: 0, items: [] });
    await call(deps, 'delete', { target: 'piece', group: 'hair', list_revision: await groupRev(deps, 'hair'), names: ['long'] });
    await call(deps, 'delete', { target: 'piece', group: 'mood', list_revision: await groupRev(deps, 'mood') });
    const all = data(await runAgentTool('piece_list', { trash: true }, deps));
    expect(all.total).toBe(2);
    expect(all.items.map((x: any) => [x.kind, x.group, x.name]).sort()).toEqual([
      ['group', 'mood', 'mood'],
      ['piece', 'hair', 'long'],
    ]);
    const hair = data(await runAgentTool('piece_list', { trash: true, group: 'hair' }, deps));
    expect(hair.items).toEqual([
      { id: expect.any(String), kind: 'piece', group: 'hair', name: 'long', deletedAt: expect.any(String), pieces: [{ name: 'long', prompt: 'long hair' }] },
    ]);
    // 앱 쪽 함수와 같은 목록, 계획은 아무것도 바꾸지 않음
    expect(pieceBinForAgent(s).map((x) => x.id).sort()).toEqual(all.items.map((x: any) => x.id).sort());
    const plan = pieceBinPlanForAgent(s, [hair.items[0].id, 'nope']);
    expect(plan.missing).toEqual(['nope']);
    expect(s.pieceTrash).toHaveLength(2);
    // 종전 목록은 그대로
    expect(data(await runAgentTool('piece_list', { scope: 'project' }, deps)).groups.map((g: any) => g.group)).toEqual(['hair']);
  });
});
