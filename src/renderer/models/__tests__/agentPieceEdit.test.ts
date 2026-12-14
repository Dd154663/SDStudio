// AI 에이전트 A4 파트 5 — piece_edit(이 프로젝트의 프롬프트 조각 편집: 그룹 추가·조각 추가·글/multi 고침)를 실제 객체(Session·PieceLibrary·Piece)·
// 실제 되돌리기 서비스(UndoService — 프로젝트 스택과 전역 스택)·실제 실행기 배선(agentWriteRuntime)으로 확인한다. 무거운 index.ts 는 mock
// (agentPresetArrange.test.ts 와 같은 방식).
//   · 연산 각각·순서의 뜻(방금 만든 그룹에 조각)·한 호출 = 되돌리기 1항목·되돌리기 한 번에 라이브러리가 처음과 같음·기록은 프로젝트 스택에만
//   · 전부 아니면 전무·번호 대조(그 그룹을 사람이 고치면 거부, 다른 그룹은 통과)·이름 규칙(화면 + 참조 문법)·같은 이름·전역 거부·가려짐 알림
//   · multi·계획 모드 불변·조각 입력 중이면 piece_edit 만 거부·작성 방식(엄격)·뒤처리(자동완성 사전 갱신)·범위 밖 불변
//   · 글을 고친 뒤 프롬프트 미리보기(scene_read 의 preview)가 새 글·화면 경로와 같은 그룹/조각·확인 창 글·설명·이름표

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
    reloadPieceLibraryDB: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }) }));

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import fs from 'fs';
import path from 'path';
import { runInAction, spy } from 'mobx';
import { Piece, PieceLibrary, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { GLOBAL_UNDO_SCOPE, UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { configurePieceUndo, editPieceGroups, editPieceLibrary, touchPieceEdit } from '../pieceUndo';
import {
  addPieceGroupTo,
  appendPieceTo,
  newPieceGroupJSON,
  newPieceJSON,
  pieceGroupNameRules,
  pieceNameRules,
  pieceReferenceNameProblem,
} from '../pieceLibraryOps';
import { validateName } from '../nameRules';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import {
  COPY_NEED_GROUP_REVISION,
  COPY_NEED_LIBRARY_REVISION,
  GLOBAL_GROUP_REASON,
  GLOBAL_PIECE_REASON,
  GLOBAL_PIECES_UNREADABLE,
  GLOBAL_SOURCE_MISSING,
  IMPORT_GLOBAL_NOTE,
  NEED_LIBRARY_REVISION,
  PIECE_EDIT_DESCRIPTION,
  PIECE_TEXT_NOTE,
  piecesToAdd,
  TO_GLOBAL_ALONE,
  TO_GLOBAL_NOTE,
} from '../agent/agentPieceEdit';
import { globalPiecesUnreadableForAgent, sendPieceGroupsToGlobalForAgent } from '../agentPieceGlobalApp';
import type { AgentWorkspaceActivityRecord } from '../agentActivity';
import {
  ALL_OR_NOTHING_HEAD,
  CREATE_REVISION_NOT_ADD_ONLY,
  HUMAN_TYPING_PIECE,
  humanConflictReason,
  REVISION_LIST_CHANGED,
  REVISION_LIST_UNREAD,
  STYLE_REFUSED_HEAD,
} from '../agent/agentWriteShared';
import { resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import { createRevisionOf } from '../agent/agentRevision';
import type { PromptStyleMode } from '../agent/promptStyleCheck';
import type { AgentActivityRecord } from '../agentActivity';
import { agentLabelBody } from '../agentActivity';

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

// 전역 조각 Map(globalPieceService.library 의 mock) — pieceUndo 가 전역 스택을 고를 수 있게 배선(앱의 models/index 와 같은 배선)
configurePieceUndo({ globalLibrary: () => index.globalPieceService.library, onRestored: () => {}, onGlobalRestored: () => {} });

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

const lib = (name: string, pieces: [string, string, boolean?][]) =>
  PieceLibrary.fromJSON({ version: 1, name, pieces: pieces.map(([n, p, m]) => ({ name: n, prompt: p, ...(m !== undefined ? { multi: m } : {}) })) });

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-piece-edit';
  const preset = svc.buildPreset('SDImageGen');
  preset.name = '기본';
  preset.frontPrompt = 'masterpiece';
  s.presets = new Map<string, any[]>([['SDImageGen', [preset]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  s.library = new Map([
    ['hair', lib('hair', [['long', 'long hair'], ['short', 'short hair']])],
    ['mood', lib('mood', [['happy', 'smile\nlaugh', true]])],
  ]);
  const sc = new Scene();
  sc.name = 'S';
  sc.slots = [[PromptPiece.fromJSON({ prompt: '<hair.long>, 1girl', characterPrompts: [], enabled: true, id: 's-1' } as any)]];
  s.addScene(sc);
  // 전역: 같은 이름의 그룹 hair(조각 long·gl), 전역에만 있는 그룹 gonly
  index.globalPieceService.library = new Map([
    ['hair', lib('hair', [['long', 'global long'], ['gl', 'global only piece']])],
    ['gonly', lib('gonly', [['x', 'gx']])],
  ]);
  // 가짜 전역 조각 서비스(GlobalPieceService 와 같은 모양 — 읽기 실패면 addLibrary 가 말없이 아무것도 안 함, 넣으면 저장 예약)
  index.globalPieceService.loadFailed = false;
  index.globalPieceService.scheduleSave = jest.fn();
  index.globalPieceService.addLibrary = jest.fn((name: string, l: PieceLibrary) => {
    if (index.globalPieceService.loadFailed) return;
    index.globalPieceService.library.set(name, l);
    index.globalPieceService.scheduleSave();
  });
  appStateMock.curSession = s;
  return s;
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[], wrecs?: AgentWorkspaceActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({
      service,
      ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}),
      // to_global(전역 스택) 기록 — 실제 앱은 recordAgentWorkspaceActivity(알림 단추가 전역 항목을 봄)
      ...(wrecs ? { workspaceActivity: (r: AgentWorkspaceActivityRecord) => wrecs.push(r) } : {}),
    }),
  };
}

async function globalGroupRev(deps: AgentReadDeps, group: string): Promise<string> {
  const groups = data(await runAgentTool('piece_list', { scope: 'global', group }, deps)).groups as any[];
  return groups.find((g) => g.scope === 'global' && g.group === group).revision;
}

function call(
  deps: AgentReadDeps,
  args: unknown,
  opts: { mode?: AgentPermissionMode; promptStyle?: PromptStyleMode; name?: string } = {},
) {
  return callEndpointAction(
    AGENT_ACTIONS,
    opts.name ?? 'piece_edit',
    args,
    { platform: 'desktop', deps, write: okWrite, ...(opts.promptStyle ? { promptStyle: opts.promptStyle } : {}) },
    opts.mode ?? 'edit-auto',
    KINDS,
  );
}

async function libRev(deps: AgentReadDeps): Promise<string> {
  return data(await runAgentTool('piece_list', { scope: 'project' }, deps)).libraryRevision;
}

async function groupRev(deps: AgentReadDeps, group: string): Promise<string> {
  const groups = data(await runAgentTool('piece_list', { scope: 'project', group }, deps)).groups as any[];
  return groups.find((g) => g.scope === 'project' && g.group === group).revision;
}

const libJson = (m: Map<string, PieceLibrary>) => JSON.stringify(Array.from(m.entries()).map(([k, v]) => [k, v.toJSON()]));
const pieceNames = (s: Session, g: string) => s.library.get(g)!.pieces.map((p) => p.name);

beforeEach(() => {
  index.sessionService.flushAllNow.mockClear();
  index.sessionService.reloadPieceLibraryDB.mockClear();
  index.sessionService.entries = new Map();
  for (const k of Object.keys(mockDict)) delete mockDict[k];
});
afterEach(() => {
  flushSceneFieldEdit();
});

describe('piece_edit — 연산 각각', () => {
  test('add_group: 화면 「조각그룹 추가」와 같은 빈 그룹을 맨 끝에, 새 그룹 번호·새 libraryRevision, 자동완성 사전 갱신', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'add_group', group: '  pose ' }] });
    expect(r.isError).toBeFalsy();
    expect(Array.from(s.library.keys())).toEqual(['hair', 'mood', 'pose']);
    expect(s.library.get('pose')!.toJSON()).toEqual(PieceLibrary.fromJSON(newPieceGroupJSON('pose')).toJSON());
    expect(s.library.get('pose')).toBeInstanceOf(PieceLibrary);
    const d = data(r);
    expect(d.ops).toEqual([{ at: 0, op: 'add_group', group: 'pose', index: 2, changed: true }]);
    expect(d.libraryRevision).toBe(await libRev(deps));
    expect(d.groups).toEqual([{ group: 'pose', revision: await groupRev(deps, 'pose') }]);
    expect(index.sessionService.reloadPieceLibraryDB).toHaveBeenCalledTimes(1);
    expect(index.sessionService.reloadPieceLibraryDB).toHaveBeenCalledWith(s);
  });

  test('add_piece: 그룹 맨 끝에 글·multi를 덮은 조각, 같은 호출의 add_group 그룹에는 번호 없이', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = await call(deps, {
      library_revision: await libRev(deps),
      ops: [
        { op: 'add_piece', group: 'hair', name: ' bob ', text: 'bob cut', revision: await groupRev(deps, 'hair') },
        { op: 'add_group', group: 'pose' },
        { op: 'add_piece', group: 'pose', name: 'sit', text: 'sitting\nkneeling', multi: true },
        { op: 'add_piece', group: 'pose', name: 'empty' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(pieceNames(s, 'hair')).toEqual(['long', 'short', 'bob']);
    expect(s.library.get('hair')!.pieces[2]).toBeInstanceOf(Piece);
    expect(s.library.get('hair')!.pieces[2].toJSON()).toEqual({ name: 'bob', prompt: 'bob cut', multi: false });
    expect(s.library.get('pose')!.toJSON().pieces).toEqual([
      { name: 'sit', prompt: 'sitting\nkneeling', multi: true },
      // 글 없이 추가 = 화면 「조각 추가」의 처음 값 그대로
      newPieceJSON('empty'),
    ]);
    const d = data(r);
    expect(d.groups.map((g: any) => g.group)).toEqual(['hair', 'pose']);
    expect(d.groups[0].revision).toBe(await groupRev(deps, 'hair'));
    expect(d.ops[0]).toMatchObject({ op: 'add_piece', group: 'hair', name: 'bob', reference: '<hair.bob>', index: 2, changed: true });
  });

  test('edit_piece: 글 통째로 바꿈·multi, 같은 그룹의 연산은 같은 revision, 같은 값이면 바뀐 것 없음(기록·갱신 없음)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const rev = await groupRev(deps, 'hair');
    const r = await call(deps, {
      ops: [
        { op: 'edit_piece', group: 'hair', name: 'long', text: 'very long hair', revision: rev },
        { op: 'edit_piece', group: 'hair', name: 'short', multi: true, revision: rev },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(s.library.get('hair')!.toJSON().pieces).toEqual([
      { name: 'long', prompt: 'very long hair', multi: undefined },
      { name: 'short', prompt: 'short hair', multi: true },
    ]);
    expect(data(r).ops[0]).toMatchObject({ before: 'long hair', after: 'very long hair', changed: true });
    expect(data(r).notes).toContain(PIECE_TEXT_NOTE);
    // 글·multi 만 바꾸면 화면과 같이 자동완성 사전은 다시 읽지 않는다(사전은 이름만 담음)
    expect(index.sessionService.reloadPieceLibraryDB).not.toHaveBeenCalled();
    // 같은 값 = 바뀐 것 없음
    const same = await call(deps, { ops: [{ op: 'edit_piece', group: 'mood', name: 'happy', text: 'smile\nlaugh', multi: true, revision: await groupRev(deps, 'mood') }] });
    expect(same.isError).toBeFalsy();
    expect(data(same).changedCount).toBe(0);
    expect(service.entries(s).past).toHaveLength(1);
    // 다른 revision 을 섞으면 입력 오류
    const mixed = await call(deps, {
      ops: [
        { op: 'edit_piece', group: 'hair', name: 'long', text: 'a', revision: await groupRev(deps, 'hair') },
        { op: 'edit_piece', group: 'hair', name: 'short', text: 'b', revision: rev },
      ],
    });
    expect(mixed.isError).toBe(true);
    expect(text(mixed)).toContain('같은 revision');
  });

  test('글을 고친 뒤 그 조각을 쓰는 씬의 프롬프트 미리보기(scene_read의 preview)가 새 글로 나온다', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const before = data(await runAgentTool('scene_read', { names: ['S'], preview: true }, deps));
    expect(before.combinations[0].prompt).toContain('long hair');
    const r = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'long', text: 'silver hair', revision: await groupRev(deps, 'hair') }] });
    expect(r.isError).toBeFalsy();
    const after = data(await runAgentTool('scene_read', { names: ['S'], preview: true }, deps));
    expect(after.combinations[0].prompt).toContain('silver hair');
    expect(after.combinations[0].prompt).not.toContain('long hair');
    // 프로젝트 것이 먼저 쓰인다(전역 hair.long 의 글은 안 나옴)
    expect(after.combinations[0].prompt).not.toContain('global long');
  });
});

describe('piece_edit — 되돌리기·스택·전부 아니면 전무·대조', () => {
  test('한 호출 = 프로젝트 스택 1항목, 되돌리기 한 번에 라이브러리가 처음과 같고 다시 실행도 됨, 전역 스택에는 기록 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = libJson(s.library);
    const globalBefore = libJson(index.globalPieceService.library);
    const hairObj = s.library.get('hair')!;
    const r = await call(deps, {
      library_revision: await libRev(deps),
      ops: [
        { op: 'add_group', group: 'pose' },
        { op: 'add_piece', group: 'pose', name: 'sit', text: 'sitting' },
        { op: 'edit_piece', group: 'hair', name: 'long', text: 'x hair', multi: true, revision: await groupRev(deps, 'hair') },
        { op: 'add_piece', group: 'hair', name: 'bob', revision: await groupRev(deps, 'hair') },
      ],
    });
    expect(r.isError).toBeFalsy();
    const label = UNDO_TEXT.agentPieceEdit(4);
    expect(label).toBe('에이전트: 조각 편집 4건');
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    // 전역 스택에 쌓는 것은 to_global 하나뿐(2026-12-08 — 아래 「전역과의 그룹 복사」) — 이 프로젝트를 고치는 연산은 여전히 프로젝트 스택에만
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    expect(data(r).undo.label).toBe(label);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'piece_edit', label, changedCount: 4, targets: ['pose', '<pose.sit>', '<hair.long>', '<hair.bob>'] });
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
    const after = libJson(s.library);
    await service.undo(s);
    expect(libJson(s.library)).toBe(before);
    // 되살릴 때 지금 그룹 객체를 다시 쓴다(열린 편집기 칸 유지 — pieceUndo 계약)
    expect(s.library.get('hair')).toBe(hairObj);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    await service.redo(s);
    expect(libJson(s.library)).toBe(after);
    expect(libJson(index.globalPieceService.library)).toBe(globalBefore);
  });

  test('중간 연산이 틀리면 아무것도 바꾸지 않고 몇 번째 연산이 왜 안 되는지(없는 그룹·없는 조각·같은 이름·빈 이름·참조 문법)', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = libJson(s.library);
    const lr = await libRev(deps);
    const hr = await groupRev(deps, 'hair');
    const cases: [unknown[], string][] = [
      [[{ op: 'add_group', group: 'pose' }, { op: 'add_piece', group: 'nope', name: 'a', revision: hr }], '「nope」 그룹'],
      [[{ op: 'add_piece', group: 'hair', name: 'bob', revision: hr }, { op: 'edit_piece', group: 'hair', name: 'nope', text: 'x', revision: hr }], '「hair」 그룹에 「nope」 조각이'],
      [[{ op: 'add_piece', group: 'hair', name: 'bob', revision: hr }, { op: 'add_piece', group: 'hair', name: 'bob', revision: hr }], '같은 이름의 조각이 이미 있습니다: bob'],
      [[{ op: 'add_piece', group: 'hair', name: ' long ', revision: hr }], '같은 이름의 조각이 이미 있습니다: long'],
      [[{ op: 'add_group', group: 'pose' }, { op: 'add_group', group: 'hair' }], '같은 이름의 조각그룹이 이미 있습니다: hair'],
      [[{ op: 'add_group', group: '   ' }], '이름을 입력해 주세요.'],
      [[{ op: 'add_piece', group: 'hair', name: 'a.b', revision: hr }], '<그룹.이름>으로 가리킬 수 없습니다'],
      [[{ op: 'add_group', group: 'g<x>' }], '<그룹.이름>으로 가리킬 수 없습니다'],
    ];
    for (const [ops, reason] of cases) {
      const r = await call(deps, { library_revision: lr, ops });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain(reason);
      expect(data(r).reason).toBe(ALL_OR_NOTHING_HEAD);
    }
    expect(libJson(s.library)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(index.sessionService.reloadPieceLibraryDB).not.toHaveBeenCalled();
  });

  test('번호 대조: 읽은 뒤 사람이 그 그룹을 고치면 거부, 다른 그룹을 고친 것은 통과, 그룹을 더하면 add_group만 거부', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const hr = await groupRev(deps, 'hair');
    const lr = await libRev(deps);
    // 사람이 mood 에 조각 추가(화면 경로) — hair 를 고치는 호출은 통과
    const mood = s.library.get('mood')!;
    editPieceLibrary(s, mood, (g) => UNDO_TEXT.pieceAdd(g, 'sad'), () => appendPieceTo(mood, Piece.fromJSON(newPieceJSON('sad'))), { service });
    const ok = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'short', text: 'bob', revision: hr }] });
    expect(ok.isError).toBeFalsy();
    // 그 hair 를 다시 읽지 않고(낡은 번호) 고치면 거부
    const stale = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'long', text: 'x', revision: hr }] });
    expect(stale.isError).toBe(true);
    expect(data(stale).problems[0]).toEqual({ item: '「hair」 그룹', reason: REVISION_LIST_CHANGED });
    // 사람이 그룹을 더하면 libraryRevision 이 바뀌어 add_group 이 거부
    editPieceGroups(s, s.library, ['new'], UNDO_TEXT.pieceGroupAdd('new'), () => addPieceGroupTo(s.library, 'new', PieceLibrary.fromJSON(newPieceGroupJSON('new'))), { service });
    const r = await call(deps, { library_revision: lr, ops: [{ op: 'add_group', group: 'pose' }] });
    expect(data(r).problems[0].reason).toBe(REVISION_LIST_CHANGED);
    expect(s.library.has('pose')).toBe(false);
    // 입력 검증: 번호 없음·모르는 op·쓰지 않는 칸
    for (const args of [
      { ops: [{ op: 'add_group', group: 'g' }] },
      { ops: [{ op: 'add_piece', group: 'hair', name: 'a' }] },
      { ops: [{ op: 'rename_piece', group: 'hair', name: 'a' }] },
      { ops: [{ op: 'add_group', group: 'g', name: 'x' }], library_revision: lr },
      { ops: [{ op: 'edit_piece', group: 'hair', name: 'long', revision: hr }] },
      { library_revision: lr, ops: [{ op: 'add_group', group: 'g' }, { op: 'add_piece', group: 'g', name: 'a', revision: hr }] },
      { ops: [{ op: 'edit_piece', group: 'hair', name: 'long', multi: 'yes', revision: hr }] },
    ]) {
      const bad = await call(deps, args);
      expect(bad.isError).toBe(true);
    }
    expect(text(await call(deps, { ops: [{ op: 'add_group', group: 'g' }] }))).toContain(NEED_LIBRARY_REVISION);
  });
});

describe('piece_edit — 전역 조각·가려짐', () => {
  // 2026-12-08 — 전역과의 그룹 복사(import_global·to_global)가 열린 뒤에도 전역 조각의 편집·삭제는 그대로 거부
  test('전역에만 있는 그룹·조각은 거부(사유 안내 — 가져오기는 import_global), 전역 조각 Map은 그대로', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const globalBefore = libJson(index.globalPieceService.library);
    const g1 = await call(deps, { ops: [{ op: 'add_piece', group: 'gonly', name: 'y', revision: 'r1.a.b' }] });
    expect(text(g1)).toContain(GLOBAL_GROUP_REASON('gonly'));
    const g2 = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'gl', text: 'x', revision: await groupRev(deps, 'hair') }] });
    expect(text(g2)).toContain(GLOBAL_PIECE_REASON('hair', 'gl'));
    expect(text(g2)).toContain('SDStudio 화면');
    expect(text(g1)).toContain('op import_global');
    // 지우기·이름 바꾸기 op 는 여전히 없음
    for (const op of ['delete_group', 'delete_piece', 'rename_group']) {
      const bad = await call(deps, { ops: [{ op, group: 'gonly', revision: 'r1.a.b' }] });
      expect(bad.isError).toBe(true);
    }
    expect(index.globalPieceService.addLibrary).not.toHaveBeenCalled();
    expect(libJson(index.globalPieceService.library)).toBe(globalBefore);
    expect(pieceNames(s, 'hair')).toEqual(['long', 'short']);
  });

  test('가려짐 알림: 전역에 같은 <그룹.이름> 이 있는 조각을 추가(shadowsGlobal)·고침(alsoInGlobal) — piece_list와 같은 판정', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const hr = await groupRev(deps, 'hair');
    const r = await call(deps, {
      ops: [
        { op: 'add_piece', group: 'hair', name: 'gl', text: 'project gl', revision: hr },
        { op: 'edit_piece', group: 'hair', name: 'long', text: 'new long', revision: hr },
      ],
    });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.ops[0].shadowsGlobal).toBe(true);
    expect(d.ops[1].alsoInGlobal).toBe(true);
    expect(d.notes.join('\n')).toContain('<hair.gl>');
    expect(d.notes.join('\n')).toContain('이 프로젝트의 조각이 먼저 쓰입니다');
    // piece_list 의 판정도 같다 — 프로젝트 hair.gl 은 alsoInGlobal, 전역 hair.gl 은 이제 shadowed
    const items = data(await runAgentTool('piece_list', { group: 'hair' }, deps)).items as any[];
    expect(items.find((i) => i.scope === 'project' && i.name === 'gl')).toMatchObject({ alsoInGlobal: true, shadowed: false });
    expect(items.find((i) => i.scope === 'global' && i.name === 'gl')).toMatchObject({ shadowed: true });
    // 전역에 같은 이름의 그룹이 있는 add_group 은 알림만(빈 그룹은 아무것도 가리지 않음)
    const g = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'add_group', group: 'gonly' }] });
    expect(g.isError).toBeFalsy();
    expect(data(g).ops[0].alsoInGlobal).toBe(true);
  });
});

describe('piece_edit — 계획 모드·입력 중·작성 방식·범위 밖', () => {
  test('계획 모드: 아무것도 바꾸지 않고(MobX 변경 0건·기록 0건·갱신 없음) 바뀔 내용만', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const lr = await libRev(deps);
    const hr = await groupRev(deps, 'hair');
    const before = libJson(s.library);
    const changes: unknown[] = [];
    const dispose = spy((e: any) => {
      if (e.type === 'update' || e.type === 'add' || e.type === 'delete' || e.type === 'splice') changes.push(e);
    });
    let r: any;
    try {
      r = await call(
        deps,
        {
          library_revision: lr,
          ops: [
            { op: 'add_group', group: 'pose' },
            { op: 'add_piece', group: 'pose', name: 'sit', text: 'sitting' },
            { op: 'edit_piece', group: 'hair', name: 'long', text: 'x', revision: hr },
          ],
        },
        { mode: 'plan' },
      );
    } finally {
      dispose();
    }
    expect(changes).toEqual([]);
    expect(libJson(s.library)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(index.sessionService.reloadPieceLibraryDB).not.toHaveBeenCalled();
    const d = data(r);
    expect(d.preview).toBe(true);
    expect(d.groupsAfter).toEqual(['hair', 'mood', 'pose']);
    expect(d.libraryRevision).toBe(lr);
    expect(d.groups).toEqual([
      { group: 'pose', revision: null },
      { group: 'hair', revision: hr },
    ]);
  });

  test('조각 편집 창에서 입력 중이면 piece_edit만 거부(문구에 「입력 칸 밖을 한 번 누른 뒤」), 씬·사전 세팅 도구는 통과, 입력을 마치면 통과', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const hair = s.library.get('hair')!;
    touchPieceEdit(s, hair, hair.pieces[1], { service, watch: () => () => {} });
    hair.pieces[1].prompt = 'short hair, typing';
    const r = await call(deps, { ops: [{ op: 'edit_piece', group: 'mood', name: 'happy', text: 'grin', revision: await groupRev(deps, 'mood') }] });
    expect(text(r)).toBe(HUMAN_TYPING_PIECE);
    expect(HUMAN_TYPING_PIECE).toContain('입력 칸 밖을 한 번 누른 뒤');
    expect(s.library.get('mood')!.pieces[0].prompt).toBe('smile\nlaugh');
    // 씬 도구·사전 세팅 도구는 조각 라이브러리를 고치지 않아 통과
    const sr = data(await runAgentTool('scene_read', { names: ['S'] }, deps)).items[0].revision;
    const se = await call(deps, { edits: [{ name: 'S', revision: sr, target: 'scene_negative', text: 'blurry' }] }, { name: 'scene_prompt_edit' });
    expect(se.isError).toBeFalsy();
    const pr = data(await runAgentTool('preset_read', {}, deps)).revision;
    const pe = await call(deps, { revision: pr, edits: [{ source: 'preset', field: 'frontPrompt', text: 'best quality' }] }, { name: 'preset_edit' });
    expect(pe.isError).toBeFalsy();
    // 판정 함수 — 조각 입력 중은 pieces 대상만
    expect(humanConflictReason({ kind: 'piece' }, [], { scenes: [], workflow: true })).toBeNull();
    expect(humanConflictReason({ kind: 'piece' }, [], { scenes: [], workflow: false, pieces: true })).toBe(HUMAN_TYPING_PIECE);
    expect(humanConflictReason({ kind: 'workflow' }, [], { scenes: [], workflow: false, pieces: true })).toBeNull();
    flushSceneFieldEdit();
    const ok = await call(deps, { ops: [{ op: 'edit_piece', group: 'mood', name: 'happy', text: 'grin', revision: await groupRev(deps, 'mood') }] });
    expect(ok.isError).toBeFalsy();
  });

  test('작성 방식: 엄격이면 모르는 태그를 거부(아무것도 바꾸지 않음), multi 조각의 줄은 줄마다 구획으로 검사', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    mockDict['smile'] = { word: 'smile', category: 0, redirect: 'null' };
    const mr = await groupRev(deps, 'mood');
    const bad = await call(
      deps,
      { ops: [{ op: 'add_piece', group: 'mood', name: 'mix', text: 'smile\nmade up tag', multi: true, revision: mr }] },
      { promptStyle: 'strict' },
    );
    expect(bad.isError).toBe(true);
    expect(text(bad).startsWith(STYLE_REFUSED_HEAD)).toBe(true);
    expect(data(bad).styleCheck.unknown).toEqual([{ field: '<mood.mix>', text: 'made up tag' }]);
    expect(pieceNames(s, 'mood')).toEqual(['happy']);
    expect(service.entries(s).past).toHaveLength(0);
    const good = await call(deps, { ops: [{ op: 'add_piece', group: 'mood', name: 'mix', text: 'smile\nsmile', multi: true, revision: mr }] }, { promptStyle: 'strict' });
    expect(good.isError).toBeFalsy();
    expect(data(good).styleCheck.checked).toBeGreaterThanOrEqual(1);
  });

  test('범위 밖은 바뀌지 않는다 — 전역 조각·씬·사전 세팅·다른 조각의 이름과 순서', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const globalBefore = libJson(index.globalPieceService.library);
    const scene = JSON.stringify(s.scenes.get('S')!.toJSON());
    const presets = JSON.stringify(s.presets.get('SDImageGen')!.map((p: any) => p.toJSON()));
    const shared = JSON.stringify(s.presetShareds.get('SDImageGen').toJSON());
    const mood = JSON.stringify(s.library.get('mood')!.toJSON());
    const r = await call(deps, {
      library_revision: await libRev(deps),
      ops: [
        { op: 'add_group', group: 'pose' },
        { op: 'edit_piece', group: 'hair', name: 'short', text: 'bob', revision: await groupRev(deps, 'hair') },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(libJson(index.globalPieceService.library)).toBe(globalBefore);
    expect(JSON.stringify(s.scenes.get('S')!.toJSON())).toBe(scene);
    expect(JSON.stringify(s.presets.get('SDImageGen')!.map((p: any) => p.toJSON()))).toBe(presets);
    expect(JSON.stringify(s.presetShareds.get('SDImageGen').toJSON())).toBe(shared);
    expect(JSON.stringify(s.library.get('mood')!.toJSON())).toBe(mood);
    expect(pieceNames(s, 'hair')).toEqual(['long', 'short']);
    expect(s.library.get('hair')!.pieces[0].prompt).toBe('long hair');
    expect(Array.from(s.library.keys())).toEqual(['hair', 'mood', 'pose']);
  });

  test('저장: 프로젝트 조각의 변경은 session.toJSON의 library에 실린다(ResourceSyncService.watch의 reaction이 보는 값)', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const before = JSON.stringify(s.toJSON().library);
    const r = await call(deps, { ops: [{ op: 'add_piece', group: 'hair', name: 'bob', text: 'bob cut', revision: await groupRev(deps, 'hair') }] });
    expect(r.isError).toBeFalsy();
    const lib2 = s.toJSON().library;
    expect(JSON.stringify(lib2)).not.toBe(before);
    expect(lib2.hair.pieces.map((p: any) => p.name)).toEqual(['long', 'short', 'bob']);
  });
});

describe('piece_edit — 화면 경로와 같은 결과·이름 규칙', () => {
  test('그룹 추가·조각 추가: 화면이 부르는 함수(pieceLibraryOps + editPieceGroups·editPieceLibrary)와 같은 값·자리', async () => {
    // 화면 경로(PieceEditor 의 로컬 분기와 같은 호출)
    const h = makeSession();
    const hs = makeService();
    expect(validateName('pose', pieceGroupNameRules((n) => h.library.has(n)))).toBeNull();
    const newLib = PieceLibrary.fromJSON(newPieceGroupJSON('pose'));
    editPieceGroups(h, h.library, ['pose'], UNDO_TEXT.pieceGroupAdd('pose'), () => addPieceGroupTo(h.library, 'pose', newLib), { service: hs });
    const pose = h.library.get('pose')!;
    expect(validateName('sit', pieceNameRules(pose.pieces))).toBeNull();
    editPieceLibrary(h, pose, (g) => UNDO_TEXT.pieceAdd(g, 'sit'), () => appendPieceTo(pose, Piece.fromJSON(newPieceJSON('sit'))), { service: hs });
    const screenJson = libJson(h.library);
    // 도구 경로
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'add_group', group: 'pose' }, { op: 'add_piece', group: 'pose', name: 'sit' }] });
    expect(r.isError).toBeFalsy();
    expect(libJson(s.library)).toBe(screenJson);
  });

  test('화면의 이름 검사는 참조 문법을 깨는 이름을 막지 않는다 — 도구는 거부(화면보다 엄격)', () => {
    for (const bad of ['a.b', '<a', 'a>', 'a,b', 'a##b', 'a\nb']) {
      expect(validateName(bad, pieceNameRules([]))).toBeNull();
      expect(pieceReferenceNameProblem(bad, 'piece')).not.toBeNull();
    }
    expect(validateName('a.b', pieceGroupNameRules(() => false))).toBeNull();
    expect(pieceReferenceNameProblem('a.b', 'group')).toContain('그룹 이름');
    expect(pieceReferenceNameProblem('긴 머리', 'piece')).toBeNull();
    expect(pieceReferenceNameProblem('a:b|c', 'piece')).toBeNull();
  });

  test('화면(PieceEditor)이 같은 함수를 부른다(소스 검사) — 기록 호출 수는 그대로', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', '..', 'componenets', 'PieceEditor.tsx'), 'utf8');
    expect(src).toContain('...pieceGroupNameRules((n) => source.has(n))');
    expect(src).toContain('PieceLibrary.fromJSON(newPieceGroupJSON(name))');
    expect(src).toContain('addPieceGroupTo(source, name, newLib)');
    expect(src).toContain('...pieceNameRules(curPieceLibrary.pieces)');
    expect(src).toContain('appendPieceTo(curPieceLibrary!, Piece.fromJSON(newPieceJSON(name)))');
    // 옛 콜백 안의 처음 값이 남아 있지 않다(규칙 두 벌 방지)
    expect(src).not.toMatch(/pieces\.push\(\s*Piece\.fromJSON\(\{\s*name: name,\s*prompt: ''/);
  });
});

describe('piece_edit — 이름표·확인 창 글·설명', () => {
  test('되돌리기 이름표: 바뀐 연산 하나면 그 연산(그룹 추가·조각 추가·글 고침·multi), 둘 이상이면 「조각 편집 N건」 — 기록·알림에도', async () => {
    const cases: [(deps: AgentReadDeps) => Promise<unknown>, string][] = [
      [async (deps) => ({ library_revision: await libRev(deps), ops: [{ op: 'add_group', group: 'pose' }] }), '에이전트: 조각 그룹 추가: pose'],
      [async (deps) => ({ ops: [{ op: 'add_piece', group: 'hair', name: 'bob', revision: await groupRev(deps, 'hair') }] }), '에이전트: 조각 추가: <hair.bob>'],
      [async (deps) => ({ ops: [{ op: 'edit_piece', group: 'hair', name: 'long', text: 'x', revision: await groupRev(deps, 'hair') }] }), '에이전트: 조각 글 고침: <hair.long>'],
      [async (deps) => ({ ops: [{ op: 'edit_piece', group: 'hair', name: 'long', multi: true, revision: await groupRev(deps, 'hair') }] }), '에이전트: 조각 랜덤 줄 선택 변경: <hair.long>'],
      [
        async (deps) => {
          const hr = await groupRev(deps, 'hair');
          // 첫 연산은 같은 글(바뀌지 않음) — 실제로 바뀐 것은 추가 하나
          return { ops: [{ op: 'edit_piece', group: 'hair', name: 'long', text: 'long hair', revision: hr }, { op: 'add_piece', group: 'hair', name: 'bob', revision: hr }] };
        },
        '에이전트: 조각 추가: <hair.bob>',
      ],
      [
        async (deps) => ({ library_revision: await libRev(deps), ops: [{ op: 'add_group', group: 'pose' }, { op: 'add_piece', group: 'pose', name: 'a' }] }),
        '에이전트: 조각 편집 2건',
      ],
    ];
    for (const [args, label] of cases) {
      const s = makeSession();
      const service = makeService();
      const recs: AgentActivityRecord[] = [];
      const deps = depsWith(service, recs);
      const r = await call(deps, await args(deps));
      expect(r.isError).toBeFalsy();
      expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
      expect(data(r).undo.label).toBe(label);
      expect(recs.map((x) => x.label)).toEqual([label]);
      expect(agentLabelBody(label)).toBe(label.slice('에이전트: '.length));
    }
  });

  test('확인 창의 글(5줄 상한, 글 고침은 바뀐 부분)', () => {
    const ops = [
      { op: 'add_group', group: 'pose', changed: true },
      { op: 'add_piece', group: 'pose', name: 'sit', text: 'sitting', multi: true, changed: true },
      { op: 'edit_piece', group: 'hair', name: 'long', reference: '<hair.long>', before: 'long hair, red', after: 'long hair, red, braid', multi_before: false, multi: false, changed: true },
      { op: 'edit_piece', group: 'hair', name: 'short', reference: '<hair.short>', before: 'a', after: 'a', multi_before: false, multi: true, changed: true },
      { op: 'edit_piece', group: 'hair', name: 'x', reference: '<hair.x>', before: 'a', after: 'a', multi_before: false, multi: false, changed: false },
      { op: 'add_piece', group: 'pose', name: 'empty', text: '', multi: false, changed: true },
      { op: 'add_group', group: 'z', changed: true },
    ];
    const t = buildAgentConfirmText({ tool: 'piece_edit', summary: '프로젝트 조각 편집 7개 연산', preview: { ops }, seconds: 45 });
    expect(t).toContain('· 그룹 추가 「pose」');
    expect(t).toContain('· 「pose」에 조각 추가 「sit」: 「sitting」 (랜덤 줄 선택 켬)');
    expect(t).toContain('· <hair.long> 글 고침: 더함 「braid」');
    expect(t).toContain('· <hair.short> 랜덤 줄 선택 끔 → 켬');
    expect(t).toContain('· 「pose」에 조각 추가 「empty」: (빈 글)');
    expect(t).not.toContain('<hair.x>');
    expect(t).toContain('· 외 1건');
  });

  test('설명: 읽기 → 번호, <그룹.이름>(piece_list), multi의 뜻, 못 하는 것, 모든 씬이 바뀜, 공통 규칙은 서버 안내문, 금지 낱말 없음', () => {
    const def = AGENT_ACTIONS.find('piece_edit')!;
    expect(def.kind).toBe('edit');
    expect(def.recovery).toBe('undo');
    expect(def.humanConfirm).toBe(false);
    expect(def.description).toBe(PIECE_EDIT_DESCRIPTION);
    // 2026-12-05 설명 다시 보기 — 개정 번호 두 가지의 출처와 생략 조건, 연산마다 쓰는 칸
    expect(def.description).toContain('piece_list의 groups[].revision');
    expect(def.description).toContain('add_group(group): 최상위 library_revision(piece_list의 libraryRevision) 필요');
    expect(def.description).toContain('방금 만든 그룹은 생략');
    // <그룹.이름> 의 뜻은 형제 도구 piece_list 의 설명에 한 번만(2026-12-04)
    expect(AGENT_ACTIONS.find('piece_list')!.description).toContain('<그룹.이름>');
    expect(AGENT_ACTIONS.find('piece_list')!.description).toContain('multi 조각은 줄 하나를 무작위로');
    // 2026-12-08 조각 관리 넓히기 — 전역과의 그룹 복사만 열고 전역의 편집·삭제는 여전히 못 함
    // 2026-12-08 조각 휴지통 — 프로젝트 조각의 삭제는 delete 의 target: piece 로 열림
    expect(def.description).toContain('이름 변경·전역 조각 편집은 불가, 삭제는 delete');
    expect(def.description).toContain('import_global·to_global(group, new_name?');
    expect(def.description).toContain('to_global은 혼자만');
    expect(def.description.length).toBeLessThanOrEqual(600);
    expect(def.description).toContain('그 조각을 쓰는 모든 씬이 바뀜');
    // 2026-12-04 도구 설명 다이어트 — 전부 아니면 전무·새 revision·권한 모드·preview·되돌리기 같은 공통 규칙은 서버 안내문에 한 번만 둔다
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('all or nothing');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('reverted with one undo in SDStudio');
    expect(AGENT_SERVER_INSTRUCTIONS).toContain('preview: true means nothing was changed - tell the user so');
    expect(JSON.stringify(def.inputSchema) + def.description).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    const items = (def.inputSchema as any).properties.ops.items.properties;
    for (const prop of Object.values(items) as any[]) expect(['string', 'integer', 'boolean', 'array']).toContain(prop.type);
    expect(Object.keys(items)).toEqual(['op', 'group', 'name', 'names', 'text', 'multi', 'revision', 'new_name']);
    expect(items.op.enum).toEqual(expect.arrayContaining(['import_global', 'to_global']));
    expect(items.new_name.description.length).toBeLessThanOrEqual(100);
    expect(def.targetScenes!(def.parse({ ops: [{ op: 'edit_piece', group: 'g', name: 'n', text: 'x', revision: 'r1.a.b' }] }), {} as any)).toEqual([]);
  });
});

describe('piece_edit — order(그룹 안 조각 순서, 빈 곳 메우기 1차)', () => {
  test('입력: names는 1개 이상 이름 배열, 다른 그룹 revision 규칙 그대로(방금 만든 그룹은 revision 없이), name·text는 안 씀', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const rev = await groupRev(deps, 'hair');
    const empty = await call(deps, { ops: [{ op: 'order', group: 'hair', names: [], revision: rev }] });
    expect(empty.isError).toBe(true);
    expect(text(empty)).toContain('names는 1개 이상의 이름 배열');
    const noRev = await call(deps, { ops: [{ op: 'order', group: 'hair', names: ['short', 'long'] }] });
    expect(text(noRev)).toContain('revision(piece_list의 groups[].revision)이 필요');
    const extra = await call(deps, { ops: [{ op: 'order', group: 'hair', name: 'long', names: ['short', 'long'], revision: rev }] });
    expect(text(extra)).toContain("op 'order'에는 name를 쓰지 않습니다");
    const badItem = await call(deps, { ops: [{ op: 'order', group: 'hair', names: ['short', 3], revision: rev }] });
    expect(text(badItem)).toContain('names[1]');
  });

  test('바꾸기: 화면과 같은 조각 객체를 새 순서로, 한 호출 = 1항목, 되돌리기·다시 실행, 결과·이름표·기록', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const longObj = s.library.get('hair')!.pieces[0];
    const before = libJson(s.library);
    const r = await call(deps, { ops: [{ op: 'order', group: 'hair', names: ['short', 'long'], revision: await groupRev(deps, 'hair') }] });
    expect(r.isError).toBeFalsy();
    expect(pieceNames(s, 'hair')).toEqual(['short', 'long']);
    expect(s.library.get('hair')!.pieces[1]).toBe(longObj);
    expect(s.library.get('hair')!.toJSON().pieces).toEqual([
      { name: 'short', prompt: 'short hair', multi: undefined },
      { name: 'long', prompt: 'long hair', multi: undefined },
    ]);
    const d = data(r);
    expect(d.ops).toEqual([{ at: 0, op: 'order', group: 'hair', names: ['short', 'long'], changed: true }]);
    expect(d.groups).toEqual([{ group: 'hair', revision: await groupRev(deps, 'hair') }]);
    const label = UNDO_TEXT.agentPieceOrder('hair');
    expect(label).toBe('에이전트: 조각 순서 바꾸기: hair');
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'piece_edit', label, changedCount: 1 });
    // 순서만 바꾸면 자동완성 사전(이름만 담음)은 다시 읽지 않아도 된다 — 다시 읽어도 해는 없음, 여기서는 값만 확인
    const after = libJson(s.library);
    await service.undo(s);
    expect(libJson(s.library)).toBe(before);
    await service.redo(s);
    expect(libJson(s.library)).toBe(after);
  });

  test('거부: 빠진·없는·두 번 넣은 이름을 모두 적고 아무것도 바꾸지 않음, 그룹에 같은 이름 조각이 여럿이면 거부, 없는 그룹', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const rev = await groupRev(deps, 'hair');
    const before = libJson(s.library);
    const r = await call(deps, { ops: [{ op: 'order', group: 'hair', names: ['long', 'long', 'bob'], revision: rev }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(ALL_OR_NOTHING_HEAD);
    expect(text(r)).toContain('「hair」 그룹의 조각 이름 전부를 한 번씩');
    expect(text(r)).toContain('두 번 넣은 것: 「long」');
    expect(text(r)).toContain('없는 것: 「bob」');
    expect(text(r)).toContain('빠진 것: 「short」');
    expect(libJson(s.library)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    // 같은 이름 조각이 여럿(옛 데이터)
    runInActionPush(s, 'hair', 'long');
    const dupRev = await groupRev(deps, 'hair');
    const dup = await call(deps, { ops: [{ op: 'order', group: 'hair', names: ['short', 'long'], revision: dupRev }] });
    expect(dup.isError).toBe(true);
    expect(text(dup)).toContain('같은 이름의 조각이 여럿 있어(「long」)');
    const missing = await call(deps, { ops: [{ op: 'order', group: 'nope', names: ['a'], revision: dupRev }] });
    expect(missing.isError).toBe(true);
  });

  test('같은 순서 = 바뀐 것 없음(기록 없음), 방금 만든 그룹에 조각을 넣고 순서까지 한 호출, 계획 모드는 불변', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const same = await call(deps, { ops: [{ op: 'order', group: 'hair', names: ['long', 'short'], revision: await groupRev(deps, 'hair') }] });
    expect(same.isError).toBeFalsy();
    expect(data(same).changedCount).toBe(0);
    expect(data(same).ops[0].changed).toBe(false);
    expect(service.entries(s).past).toHaveLength(0);
    const plan = await call(
      deps,
      { ops: [{ op: 'order', group: 'hair', names: ['short', 'long'], revision: await groupRev(deps, 'hair') }] },
      { mode: 'plan' },
    );
    expect(data(plan).preview).toBe(true);
    expect(data(plan).ops[0]).toMatchObject({ op: 'order', names: ['short', 'long'], changed: true });
    expect(pieceNames(s, 'hair')).toEqual(['long', 'short']);
    expect(service.entries(s).past).toHaveLength(0);
    const r = await call(deps, {
      library_revision: await libRev(deps),
      ops: [
        { op: 'add_group', group: 'pose' },
        { op: 'add_piece', group: 'pose', name: 'a' },
        { op: 'add_piece', group: 'pose', name: 'b' },
        { op: 'order', group: 'pose', names: ['b', 'a'] },
        { op: 'edit_piece', group: 'mood', name: 'happy', text: 'grin', revision: await groupRev(deps, 'mood') },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(pieceNames(s, 'pose')).toEqual(['b', 'a']);
    expect(s.library.get('mood')!.pieces[0].prompt).toBe('grin');
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('확인 창 글·설명', () => {
    const t = buildAgentConfirmText({
      tool: 'piece_edit',
      summary: '조각 편집 1개 연산',
      preview: { ops: [{ at: 0, op: 'order', group: 'hair', names: ['short', 'long'], changed: true }] },
      seconds: 45,
    });
    expect(t).toContain('· 「hair」 조각 순서 바꾸기');
    expect(PIECE_EDIT_DESCRIPTION).toContain('order(group, names): 그 그룹 조각 이름 전부를 새 순서로');
  });
});

function runInActionPush(s: Session, group: string, name: string) {
  const l = s.library.get(group)!;
  runInAction(() => {
    l.pieces = l.pieces.concat([Piece.fromJSON({ name, prompt: 'dup' } as any)]);
  });
}

describe('piece_edit — 개정 번호의 대체 값 "last_read"(2026-12-08)', () => {
  beforeEach(() => resetIssuedRevisionsForTest());

  test('조각 그룹 revision·library_revision — 읽기 전엔 목록 문구로 거절, piece_list를 읽은 뒤 통과, 결과의 새 번호로 이어서 통과', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const before = libJson(s.library);
    const g0 = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'short', text: 'bob', revision: 'last_read' }] });
    expect(g0.isError).toBe(true);
    expect(data(g0).problems[0]).toEqual({ item: '「hair」 그룹', reason: REVISION_LIST_UNREAD });
    const l0 = await call(deps, { library_revision: 'last_read', ops: [{ op: 'add_group', group: 'pose' }] });
    expect(data(l0).problems[0].reason).toBe(REVISION_LIST_UNREAD);
    expect(libJson(s.library)).toBe(before);
    await runAgentTool('piece_list', { scope: 'project', group: 'hair' }, deps);
    const g1 = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'short', text: 'bob', revision: 'last_read' }] });
    expect(g1.isError).toBeFalsy();
    // 다시 읽지 않아도 결과의 groups[].revision 이 기억돼 있다
    const g2 = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'long', text: 'very long hair', revision: 'last_read' }] });
    expect(g2.isError).toBeFalsy();
    expect(s.library.get('hair')!.pieces.map((p) => p.prompt)).toEqual(['very long hair', 'bob']);
    await libRev(deps);
    const l1 = await call(deps, { library_revision: 'last_read', ops: [{ op: 'add_group', group: 'pose' }] });
    expect(l1.isError).toBeFalsy();
    expect(s.library.has('pose')).toBe(true);
  });
});

// ── 2026-12-08 조각 관리 넓히기 1단계 — 전역과의 그룹 복사(import_global·to_global, 더하기만·덮어쓰지 않음) ──

describe('piece_edit — import_global(전역 그룹을 이 프로젝트로 복사)', () => {
  test('받는 쪽에 그룹 없음: 통째로 깊은 사본(맨 끝), library_revision, 프로젝트 스택 1항목·전역 0, 이름표·알림·기록, 되돌리기', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = libJson(s.library);
    const globalBefore = libJson(index.globalPieceService.library);
    const r = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'import_global', group: 'gonly' }] });
    expect(r.isError).toBeFalsy();
    expect(Array.from(s.library.keys())).toEqual(['hair', 'mood', 'gonly']);
    const copied = s.library.get('gonly')!;
    const src = index.globalPieceService.library.get('gonly') as PieceLibrary;
    expect(copied).toBeInstanceOf(PieceLibrary);
    expect(copied.pieces[0]).toBeInstanceOf(Piece);
    expect(copied.toJSON().pieces).toEqual([{ name: 'x', prompt: 'gx', multi: undefined }]);
    // 깊은 사본 — 그룹·조각 객체를 공유하지 않는다(프로젝트 쪽을 고쳐도 전역은 그대로)
    expect(copied).not.toBe(src);
    expect(copied.pieces[0]).not.toBe(src.pieces[0]);
    runInAction(() => {
      copied.pieces[0].prompt = 'changed';
    });
    expect(src.pieces[0].prompt).toBe('gx');
    runInAction(() => {
      copied.pieces[0].prompt = 'gx';
    });
    const d = data(r);
    expect(d.ops).toEqual([{ at: 0, op: 'import_global', group: 'gonly', into: 'gonly', newGroup: true, added: ['x'], skipped: [], index: 2, changed: true }]);
    expect(d.groups).toEqual([{ group: 'gonly', revision: await groupRev(deps, 'gonly') }]);
    expect(d.globalGroups).toBeUndefined();
    expect(d.notes).toContain(IMPORT_GLOBAL_NOTE(['gonly']));
    const label = `에이전트: ${UNDO_TEXT.pieceGroupFromGlobal('gonly', '새로')}`;
    expect(label).toBe('에이전트: 전역 조각그룹을 로컬로 복사(새로): gonly');
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    expect(data(r).undo.label).toBe(label);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'piece_edit', label, changedCount: 1, targets: ['gonly'] });
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
    expect(index.sessionService.reloadPieceLibraryDB).toHaveBeenCalledWith(s);
    expect(index.globalPieceService.addLibrary).not.toHaveBeenCalled();
    expect(libJson(index.globalPieceService.library)).toBe(globalBefore);
    await service.undo(s);
    expect(libJson(s.library)).toBe(before);
  });

  test('같은 이름 그룹: 없는 조각만 뒤에 더하고 겹친 이름은 건너뜀(받는 쪽 글 그대로), 그 그룹의 revision 필요, 전부 겹치면 바뀐 것 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const hr = await groupRev(deps, 'hair');
    // 번호 없이 / library_revision 만 = 거절(같은 이름 그룹에 더하는 것이라 그 그룹의 번호)
    for (const args of [{ ops: [{ op: 'import_global', group: 'hair' }] }, { library_revision: await libRev(deps), ops: [{ op: 'import_global', group: 'hair' }] }]) {
      const bad = await call(deps, args);
      expect(bad.isError).toBe(true);
      expect(text(bad)).toContain(COPY_NEED_GROUP_REVISION('hair'));
    }
    const r = await call(deps, { ops: [{ op: 'import_global', group: 'hair', revision: hr }] });
    expect(r.isError).toBeFalsy();
    expect(s.library.get('hair')!.toJSON().pieces).toEqual([
      { name: 'long', prompt: 'long hair', multi: undefined },
      { name: 'short', prompt: 'short hair', multi: undefined },
      { name: 'gl', prompt: 'global only piece', multi: undefined },
    ]);
    expect(data(r).ops[0]).toMatchObject({ op: 'import_global', group: 'hair', into: 'hair', newGroup: false, added: ['gl'], skipped: ['long'], changed: true });
    const label = `에이전트: ${UNDO_TEXT.pieceGroupFromGlobal('hair', '병합')}`;
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    // 다시 = 전부 겹침 → 바뀐 것 없음(오류 아님·기록 없음)
    const again = await call(deps, { ops: [{ op: 'import_global', group: 'hair', revision: await groupRev(deps, 'hair') }] });
    expect(again.isError).toBeFalsy();
    expect(data(again).changedCount).toBe(0);
    expect(data(again).ops[0]).toMatchObject({ added: [], skipped: ['long', 'gl'], changed: false });
    expect(data(again).undo.label).toBeNull();
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('new_name: 받는 쪽에 새 그룹(새 이름 방식), 이미 있는 이름·참조 문법 위반은 거절, 뒤 연산은 그 그룹에 번호 없이', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const lr = await libRev(deps);
    const r = await call(deps, {
      library_revision: lr,
      ops: [
        { op: 'import_global', group: 'hair', new_name: 'hair2' },
        { op: 'add_piece', group: 'hair2', name: 'extra', text: 'e' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(s.library.get('hair2')!.toJSON().pieces.map((p: any) => [p.name, p.prompt])).toEqual([
      ['long', 'global long'],
      ['gl', 'global only piece'],
      ['extra', 'e'],
    ]);
    expect(s.library.get('hair')!.toJSON().pieces.map((p: any) => p.name)).toEqual(['long', 'short']);
    expect(data(r).ops[0]).toMatchObject({ into: 'hair2', newGroup: true, added: ['long', 'gl'] });
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.agentPieceEdit(2)]);
    // 하나면 화면 이름표의 「새 이름」
    const one = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'import_global', group: 'gonly', new_name: 'g3' }] });
    expect(one.isError).toBeFalsy();
    expect(data(one).undo.label).toBe(`에이전트: ${UNDO_TEXT.pieceGroupFromGlobal('g3', '새 이름')}`);
    const before = libJson(s.library);
    const exists = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'import_global', group: 'gonly', new_name: 'mood' }] });
    expect(exists.isError).toBe(true);
    expect(text(exists)).toContain('같은 이름의 조각그룹이 이미 있습니다: mood');
    const badName = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'import_global', group: 'gonly', new_name: 'a.b' }] });
    expect(text(badName)).toContain('<그룹.이름>으로 가리킬 수 없습니다');
    expect(libJson(s.library)).toBe(before);
  });

  test('거절: 전역에 없는 그룹·전역을 읽지 못한 상태·새 그룹인데 library_revision 없음 — 아무것도 바꾸지 않음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = libJson(s.library);
    const lr = await libRev(deps);
    const missing = await call(deps, { library_revision: lr, ops: [{ op: 'import_global', group: 'nope' }] });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain(GLOBAL_SOURCE_MISSING('nope'));
    const noLib = await call(deps, { ops: [{ op: 'import_global', group: 'gonly' }] });
    expect(text(noLib)).toContain(COPY_NEED_LIBRARY_REVISION('gonly'));
    // 새 그룹이 되는데 그룹 번호를 준 경우도 같은 안내
    const wrongRev = await call(deps, { library_revision: lr, ops: [{ op: 'import_global', group: 'gonly', revision: 'r1.a.b' }] });
    expect(text(wrongRev)).toContain(COPY_NEED_LIBRARY_REVISION('gonly'));
    index.globalPieceService.loadFailed = true;
    try {
      expect(globalPiecesUnreadableForAgent()).toBe(true);
      const failed = await call(deps, { library_revision: lr, ops: [{ op: 'import_global', group: 'gonly' }] });
      expect(failed.isError).toBe(true);
      expect(text(failed)).toContain(GLOBAL_PIECES_UNREADABLE);
    } finally {
      index.globalPieceService.loadFailed = false;
    }
    // 조회가 없는 deps(옛 배선) = 확인할 수 없음 → 거절
    const noProbe = await call({ ...deps, globalPieceLoadFailed: undefined }, { library_revision: lr, ops: [{ op: 'import_global', group: 'gonly' }] });
    expect(text(noProbe)).toContain(GLOBAL_PIECES_UNREADABLE);
    expect(libJson(s.library)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('번호: 읽은 뒤 사람이 그 그룹을 고치면 거절, "last_read"는 읽기 전 거절·읽은 뒤 통과', async () => {
    resetIssuedRevisionsForTest();
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const hr = await groupRev(deps, 'hair');
    const hair = s.library.get('hair')!;
    editPieceLibrary(s, hair, (g) => UNDO_TEXT.pieceAdd(g, 'bob'), () => appendPieceTo(hair, Piece.fromJSON(newPieceJSON('bob'))), { service });
    const stale = await call(deps, { ops: [{ op: 'import_global', group: 'hair', revision: hr }] });
    expect(stale.isError).toBe(true);
    expect(data(stale).problems[0]).toEqual({ item: '「hair」 그룹', reason: REVISION_LIST_CHANGED });
    resetIssuedRevisionsForTest();
    const unread = await call(deps, { library_revision: 'last_read', ops: [{ op: 'import_global', group: 'gonly' }] });
    expect(data(unread).problems[0].reason).toBe(REVISION_LIST_UNREAD);
    await libRev(deps);
    const ok = await call(deps, { library_revision: 'last_read', ops: [{ op: 'import_global', group: 'gonly' }] });
    expect(ok.isError).toBeFalsy();
    await groupRev(deps, 'hair');
    const ok2 = await call(deps, { ops: [{ op: 'import_global', group: 'hair', revision: 'last_read' }] });
    expect(ok2.isError).toBeFalsy();
    expect(pieceNames(s, 'hair')).toEqual(['long', 'short', 'bob', 'gl']);
  });

  test('계획 모드: 바뀔 내용(더할·건너뛸 조각)만, 라이브러리·기록·전역 불변', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = libJson(s.library);
    const plan = await call(deps, { ops: [{ op: 'import_global', group: 'hair', revision: await groupRev(deps, 'hair') }] }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    expect(data(plan).ops[0]).toMatchObject({ op: 'import_global', added: ['gl'], skipped: ['long'], changed: true });
    expect(data(plan).notes).toContain(IMPORT_GLOBAL_NOTE(['hair']));
    expect(libJson(s.library)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
  });
});

describe('piece_edit — to_global(이 프로젝트 그룹을 전역으로 복사)', () => {
  test('전역에 그룹 없음: 화면과 같은 addLibrary로 깊은 사본, 전역 스택 1항목·프로젝트 0, 작업 공간 기록(전역 항목 id), 프로젝트 그대로, 되돌리기', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const wrecs: AgentWorkspaceActivityRecord[] = [];
    const deps = depsWith(service, recs, wrecs);
    const before = libJson(s.library);
    const globalBefore = libJson(index.globalPieceService.library);
    const r = await call(deps, { ops: [{ op: 'to_global', group: 'mood', revision: await groupRev(deps, 'mood') }] });
    expect(r.isError).toBeFalsy();
    const g = index.globalPieceService.library.get('mood') as PieceLibrary;
    expect(g).toBeInstanceOf(PieceLibrary);
    expect(g.toJSON().pieces).toEqual([{ name: 'happy', prompt: 'smile\nlaugh', multi: true }]);
    expect(g).not.toBe(s.library.get('mood'));
    expect(g.pieces[0]).not.toBe(s.library.get('mood')!.pieces[0]);
    expect(index.globalPieceService.addLibrary).toHaveBeenCalledTimes(1);
    expect(index.globalPieceService.addLibrary).toHaveBeenCalledWith('mood', g);
    expect(index.globalPieceService.scheduleSave).toHaveBeenCalledTimes(1);
    expect(libJson(s.library)).toBe(before);
    const label = `에이전트: ${UNDO_TEXT.pieceGroupToGlobal('mood', '새로')}`;
    expect(label).toBe('에이전트: 로컬 조각그룹을 전역으로 복사(새로): mood');
    expect(service.entries(GLOBAL_UNDO_SCOPE).past.map((e) => e.label)).toEqual([label]);
    expect(service.entries(s).past).toHaveLength(0);
    const d = data(r);
    expect(d.ops).toEqual([{ at: 0, op: 'to_global', group: 'mood', into: 'mood', newGroup: true, added: ['happy'], skipped: [], index: 2, changed: true }]);
    // 보낸 프로젝트 그룹의 번호(그대로)와 받은 전역 그룹의 번호
    expect(d.groups).toEqual([{ group: 'mood', revision: await groupRev(deps, 'mood') }]);
    expect(d.globalGroups).toEqual([{ group: 'mood', revision: await globalGroupRev(deps, 'mood') }]);
    expect(d.notes).toContain(TO_GLOBAL_NOTE(['mood']));
    expect(d.undo.label).toBe(label);
    // 알림의 되돌리기 단추가 전역 항목을 보게 작업 공간 기록으로(프로젝트 기록 없음)
    expect(recs).toHaveLength(0);
    expect(wrecs).toHaveLength(1);
    expect(wrecs[0]).toMatchObject({ tool: 'piece_edit', label, changedCount: 1, targets: ['mood'], project: '프로젝트' });
    expect(wrecs[0].undoEntryId).toBe(service.entries(GLOBAL_UNDO_SCOPE).past[0].id);
    expect(index.sessionService.reloadPieceLibraryDB).toHaveBeenCalledWith(s);
    await service.undo(s);
    expect(libJson(index.globalPieceService.library)).toBe(globalBefore);
    expect(libJson(s.library)).toBe(before);
  });

  test('같은 이름 전역 그룹: 없는 조각만 더하고 저장 예약(addLibrary 아님), 전역의 겹친 조각 글 그대로, 전부 겹치면 바뀐 것 없음', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const r = await call(deps, { ops: [{ op: 'to_global', group: 'hair', revision: await groupRev(deps, 'hair') }] });
    expect(r.isError).toBeFalsy();
    const g = index.globalPieceService.library.get('hair') as PieceLibrary;
    expect(g.toJSON().pieces).toEqual([
      { name: 'long', prompt: 'global long', multi: undefined },
      { name: 'gl', prompt: 'global only piece', multi: undefined },
      { name: 'short', prompt: 'short hair', multi: undefined },
    ]);
    expect(g.pieces[2]).not.toBe(s.library.get('hair')!.pieces[1]);
    expect(index.globalPieceService.addLibrary).not.toHaveBeenCalled();
    expect(index.globalPieceService.scheduleSave).toHaveBeenCalledTimes(1);
    expect(data(r).ops[0]).toMatchObject({ newGroup: false, added: ['short'], skipped: ['long'], changed: true });
    expect(service.entries(GLOBAL_UNDO_SCOPE).past.map((e) => e.label)).toEqual([`에이전트: ${UNDO_TEXT.pieceGroupToGlobal('hair', '병합')}`]);
    expect(pieceNames(s, 'hair')).toEqual(['long', 'short']);
    const again = await call(deps, { ops: [{ op: 'to_global', group: 'hair', revision: await groupRev(deps, 'hair') }] });
    expect(again.isError).toBeFalsy();
    expect(data(again).changedCount).toBe(0);
    expect(data(again).ops[0]).toMatchObject({ added: [], skipped: ['long', 'short'], changed: false });
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(1);
    expect(index.globalPieceService.scheduleSave).toHaveBeenCalledTimes(1);
  });

  test('new_name·여러 to_global은 한 호출 = 전역 1항목, 다른 op와 섞으면 거절, 이미 있는 전역 이름은 거절', async () => {
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const mr = await groupRev(deps, 'mood');
    const hr = await groupRev(deps, 'hair');
    const exists = await call(deps, { ops: [{ op: 'to_global', group: 'mood', new_name: 'gonly', revision: mr }] });
    expect(exists.isError).toBe(true);
    expect(text(exists)).toContain('같은 이름의 조각그룹이 이미 있습니다: gonly');
    const mixed = await call(deps, {
      ops: [
        { op: 'to_global', group: 'mood', revision: mr },
        { op: 'edit_piece', group: 'hair', name: 'long', text: 'x', revision: hr },
      ],
    });
    expect(mixed.isError).toBe(true);
    expect(text(mixed)).toContain(TO_GLOBAL_ALONE);
    const mixed2 = await call(deps, { library_revision: await libRev(deps), ops: [{ op: 'import_global', group: 'gonly' }, { op: 'to_global', group: 'mood', revision: mr }] });
    expect(text(mixed2)).toContain(TO_GLOBAL_ALONE);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    expect(service.entries(s).past).toHaveLength(0);
    const r = await call(deps, {
      ops: [
        { op: 'to_global', group: 'mood', new_name: 'mood2', revision: mr },
        { op: 'to_global', group: 'hair', revision: hr },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(Array.from(index.globalPieceService.library.keys())).toEqual(['hair', 'gonly', 'mood2']);
    const label = `에이전트: ${UNDO_TEXT.pieceGroupToGlobal('mood2, hair', '새 이름·병합')}`;
    expect(service.entries(GLOBAL_UNDO_SCOPE).past.map((e) => e.label)).toEqual([label]);
    expect(service.entries(s).past).toHaveLength(0);
    expect(data(r).globalGroups.map((g: any) => g.group)).toEqual(['mood2', 'hair']);
    // 되돌리기 한 번에 둘 다
    await service.undo(s);
    expect(Array.from(index.globalPieceService.library.keys())).toEqual(['hair', 'gonly']);
    expect((index.globalPieceService.library.get('hair') as PieceLibrary).pieces.map((p) => p.name)).toEqual(['long', 'gl']);
  });

  test('거절: 이 프로젝트에 없는 그룹·revision 없음·낡은 번호·전역 읽기 실패 / "last_read" 통과 / 계획 모드 불변', async () => {
    resetIssuedRevisionsForTest();
    const s = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const globalBefore = libJson(index.globalPieceService.library);
    const noRev = await call(deps, { ops: [{ op: 'to_global', group: 'mood' }] });
    expect(text(noRev)).toContain('revision(piece_list의 groups[].revision)이 필요');
    const missing = await call(deps, { ops: [{ op: 'to_global', group: 'nope', revision: 'r1.a.b' }] });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain('「nope」 조각 그룹이 이 프로젝트');
    // 전역에만 있는 그룹을 to_global 로 = 이 프로젝트에 없음(전역 편집이 아님)
    const globalOnly = await call(deps, { ops: [{ op: 'to_global', group: 'gonly', revision: 'r1.a.b' }] });
    expect(text(globalOnly)).toContain('「gonly」 조각 그룹이 이 프로젝트');
    const unread = await call(deps, { ops: [{ op: 'to_global', group: 'mood', revision: 'last_read' }] });
    expect(data(unread).problems[0].reason).toBe(REVISION_LIST_UNREAD);
    const mr = await groupRev(deps, 'mood');
    const mood = s.library.get('mood')!;
    editPieceLibrary(s, mood, (g) => UNDO_TEXT.pieceAdd(g, 'sad'), () => appendPieceTo(mood, Piece.fromJSON(newPieceJSON('sad'))), { service });
    const stale = await call(deps, { ops: [{ op: 'to_global', group: 'mood', revision: mr }] });
    expect(data(stale).problems[0]).toEqual({ item: '「mood」 그룹', reason: REVISION_LIST_CHANGED });
    await groupRev(deps, 'mood');
    index.globalPieceService.loadFailed = true;
    try {
      const failed = await call(deps, { ops: [{ op: 'to_global', group: 'mood', revision: 'last_read' }] });
      expect(text(failed)).toContain(GLOBAL_PIECES_UNREADABLE);
    } finally {
      index.globalPieceService.loadFailed = false;
    }
    const plan = await call(deps, { ops: [{ op: 'to_global', group: 'mood', revision: 'last_read' }] }, { mode: 'plan' });
    expect(data(plan).preview).toBe(true);
    expect(data(plan).ops[0]).toMatchObject({ op: 'to_global', newGroup: true, added: ['happy', 'sad'] });
    expect(data(plan).globalGroups).toEqual([{ group: 'mood', revision: null }]);
    expect(libJson(index.globalPieceService.library)).toBe(globalBefore);
    expect(index.globalPieceService.addLibrary).not.toHaveBeenCalled();
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    const ok = await call(deps, { ops: [{ op: 'to_global', group: 'mood', revision: 'last_read' }] });
    expect(ok.isError).toBeFalsy();
    expect((index.globalPieceService.library.get('mood') as PieceLibrary).pieces.map((p) => p.name)).toEqual(['happy', 'sad']);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(1);
  });
});

describe('piece_edit — 그룹 복사의 순수 계산·확인 창 글', () => {
  test('piecesToAdd: 받는 쪽에 없는 이름만(적힌 순서), 보내는 쪽 안의 같은 이름은 앞의 것만, 받는 쪽은 읽기만', () => {
    const to = [{ name: 'a' }];
    const r = piecesToAdd(
      [
        { name: 'a', prompt: 'A' },
        { name: 'b', prompt: 'B', multi: true },
        { name: 'b', prompt: 'B2' },
        { name: 'c' },
      ],
      to,
    );
    expect(r.added).toEqual([
      { name: 'b', prompt: 'B', multi: true },
      { name: 'c', prompt: '' },
    ]);
    expect(r.skipped).toEqual(['a', 'b']);
    expect(to).toEqual([{ name: 'a' }]);
  });

  test('확인 창: 어디서 어디로·새 그룹·더할/건너뛸 조각 수', () => {
    const t = buildAgentConfirmText({
      tool: 'piece_edit',
      summary: '조각 편집 2개 연산',
      preview: {
        ops: [
          { at: 0, op: 'import_global', group: 'gonly', into: 'g2', newGroup: true, added: ['x'], skipped: [], changed: true },
          { at: 1, op: 'import_global', group: 'hair', into: 'hair', newGroup: false, added: ['gl'], skipped: ['long'], changed: true },
        ],
      },
      seconds: 45,
    });
    expect(t).toContain('· 전역 「gonly」 → 프로젝트 「g2」 새 그룹으로 복사(조각 1개)');
    expect(t).toContain('· 전역 「hair」의 조각 1개를 프로젝트 「hair」에 더함 (겹쳐서 건너뜀 1개)');
    const t2 = buildAgentConfirmText({
      tool: 'piece_edit',
      summary: '조각 편집 1개 연산',
      preview: { ops: [{ at: 0, op: 'to_global', group: 'mood', into: 'mood', newGroup: false, added: ['a', 'b'], skipped: [], changed: true }] },
      seconds: 45,
    });
    expect(t2).toContain('· 프로젝트 「mood」의 조각 2개를 전역 「mood」에 더함');
    expect(t2).not.toContain('건너뜀');
  });
});

describe('agentPieceGlobalApp — 앱 쪽 창(가짜 전역 서비스)', () => {
  test('새 그룹 = 서비스 addLibrary, 더하기 = 그룹 끝에 사본 + scheduleSave, 바깥 이름표 하나로 전역 1항목, 돌려준 id = 그 항목', () => {
    const s = makeSession();
    const service = makeService();
    const id = sendPieceGroupsToGlobalForAgent(
      s,
      [
        { kind: 'new_group', group: 'pose', pieces: [{ name: 'a', prompt: 'pa', multi: true }], how: '새로' },
        { kind: 'append', group: 'hair', pieces: [{ name: 'short', prompt: 'p', multi: false }] },
      ],
      'L',
      { service },
    );
    const past = service.entries(GLOBAL_UNDO_SCOPE).past;
    expect(past.map((e) => e.label)).toEqual(['L']);
    expect(id).toBe(past[0].id);
    expect(service.entries(s).past).toHaveLength(0);
    expect(index.globalPieceService.addLibrary).toHaveBeenCalledTimes(1);
    expect(index.globalPieceService.addLibrary.mock.calls[0][0]).toBe('pose');
    expect(index.globalPieceService.addLibrary.mock.calls[0][1]).toBeInstanceOf(PieceLibrary);
    // addLibrary 의 저장 예약 1 + 더하기의 저장 예약 1
    expect(index.globalPieceService.scheduleSave).toHaveBeenCalledTimes(2);
    expect((index.globalPieceService.library.get('pose') as PieceLibrary).toJSON().pieces).toEqual([{ name: 'a', prompt: 'pa', multi: true }]);
    expect((index.globalPieceService.library.get('hair') as PieceLibrary).pieces.map((p) => p.name)).toEqual(['long', 'gl', 'short']);
  });

  test('사람의 「로컬 → 전역 복사」(editPieceGroups + addLibrary / 끝에 붙이기 + scheduleSave)와 같은 전역 결과·같은 스택', () => {
    // 사람 경로(PieceEditor.copyToOtherScope 의 recordTarget·doFullCopy·doMerge(건너뛰기)를 그대로 옮김)
    const s1 = makeSession();
    const human = makeService();
    const src = s1.library.get('mood')!;
    editPieceGroups(s1, index.globalPieceService.library, ['mood'], UNDO_TEXT.pieceGroupToGlobal('mood', '새로'), () => {
      const cloned = PieceLibrary.fromJSON(src.toJSON());
      cloned.name = 'mood';
      index.globalPieceService.addLibrary('mood', cloned);
    }, { service: human });
    const hairSrc = s1.library.get('hair')!;
    editPieceGroups(s1, index.globalPieceService.library, ['hair'], UNDO_TEXT.pieceGroupToGlobal('hair', '병합'), () => {
      const target = index.globalPieceService.library.get('hair') as PieceLibrary;
      runInAction(() => {
        for (const p of hairSrc.pieces) if (!target.pieces.some((t) => t.name === p.name)) target.pieces.push(Piece.fromJSON(p.toJSON()));
      });
      index.globalPieceService.scheduleSave();
    }, { service: human });
    const humanGlobal = libJson(index.globalPieceService.library);
    const humanStack = human.entries(GLOBAL_UNDO_SCOPE).past.length;

    // 에이전트 경로(piece_edit 두 번 — to_global 은 한 호출 1항목)
    makeSession();
    const service = makeService();
    const deps = depsWith(service);
    return (async () => {
      expect((await call(deps, { ops: [{ op: 'to_global', group: 'mood', revision: await groupRev(deps, 'mood') }] })).isError).toBeFalsy();
      expect((await call(deps, { ops: [{ op: 'to_global', group: 'hair', revision: await groupRev(deps, 'hair') }] })).isError).toBeFalsy();
      expect(libJson(index.globalPieceService.library)).toBe(humanGlobal);
      expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(humanStack);
    })();
  });

  test('전역을 읽지 못한 상태·조회가 던짐·이미 있는 새 그룹 이름 = 아무것도 하지 않고 던짐(기록 없음)', () => {
    const s = makeSession();
    const service = makeService();
    const globalBefore = libJson(index.globalPieceService.library);
    index.globalPieceService.loadFailed = true;
    try {
      expect(() => sendPieceGroupsToGlobalForAgent(s, [{ kind: 'new_group', group: 'pose', pieces: [], how: '새로' }], 'L', { service })).toThrow();
    } finally {
      index.globalPieceService.loadFailed = false;
    }
    Object.defineProperty(index.globalPieceService, 'loadFailed', {
      configurable: true,
      get: () => {
        throw new Error('boom');
      },
    });
    try {
      expect(globalPiecesUnreadableForAgent()).toBe(true);
    } finally {
      Object.defineProperty(index.globalPieceService, 'loadFailed', { configurable: true, writable: true, value: false });
    }
    expect(() => sendPieceGroupsToGlobalForAgent(s, [{ kind: 'new_group', group: 'gonly', pieces: [], how: '새로' }], 'L', { service })).toThrow('이미');
    expect(index.globalPieceService.addLibrary).not.toHaveBeenCalled();
    expect(libJson(index.globalPieceService.library)).toBe(globalBefore);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
  });
});

describe('읽지 않고 새로 만들기(개요의 createRevision — 2026-12-14 토큰 줄이기)', () => {
  test('새 그룹·있던 그룹에 새 조각은 읽지 않고 더하지만, 있던 조각의 글은 표식으로 바꾸지 못한다', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const mark = createRevisionOf(s);
    const added = await call(deps, {
      library_revision: mark,
      ops: [
        { op: 'add_group', group: 'pose' },
        { op: 'add_piece', group: 'pose', name: 'sit', text: 'sitting' },
        { op: 'add_piece', group: 'hair', name: 'bob', text: 'bob cut', revision: mark },
      ],
    });
    expect(added.isError).toBeFalsy();
    expect(s.library.get('pose')!.pieces.map((p) => p.name)).toEqual(['sit']);
    expect(s.library.get('hair')!.pieces.map((p) => p.name)).toEqual(['long', 'short', 'bob']);
    const edit = await call(deps, { ops: [{ op: 'edit_piece', group: 'hair', name: 'long', text: 'overwritten', revision: mark }] });
    expect(edit.isError).toBe(true);
    expect(text(edit)).toContain(CREATE_REVISION_NOT_ADD_ONLY);
    expect(s.library.get('hair')!.pieces[0].prompt).toBe('long hair');
  });
});
