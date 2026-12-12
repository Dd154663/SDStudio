// AI 에이전트 — 사전 세팅·로컬 캐릭터 프리셋 휴지통 갈래(2026-12-12): delete 의 target: 'preset'·'character_preset',
// trash_restore 의 같은 두 대상, preset_detail 의 trash: true 를 실제 객체(Session·CharacterPreset)·실제 되돌리기 서비스·실제 실행기 배선
// (agentWriteRuntime·agentPresetTrashApp)으로 확인한다. 무거운 index.ts 는 mock(agentPieceBin.test.ts 와 같은 방식).
//   · 입력 검사(갈래마다 칸·workflow 는 사전 세팅만·덮어쓰기 거부)·권한 모드(지우기는 「전체 허용」에서만, 되살리기는 「편집 허용」부터)·계획 모드 미리보기 불변
//   · 번호 대조(listRevision·캐릭터 프리셋 revision·"last_read")·마지막 하나·없는 이름·카드 화면 종류·관리 창 거부
//   · 결과(휴지통 id·새 선택·푼 적용)·한 호출 = 되돌리기 1항목(되돌리면 선택·적용까지)
//   · 되살리기: 같은 이름이면 기본 거부·rename·skip·다른 종류 id·적용이 풀린 채 알림·되돌리기 기록 없음
//   · 휴지통 목록(에이전트 표시·쪽 나누기)·확인 창 글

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
  cyclingSessionService: { state: 'idle' },
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    reloadPieceLibraryDB: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, characterPresetsOpen: false } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }), setAppState: () => {} }));

import { runInAction } from 'mobx';
import { CharacterPreset, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import {
  CHARACTER_PRESET_RELEASED_NOTE,
  CHARACTER_PRESET_RESTORED_NOTE,
  PRESET_BIN_PREPARE_HEAD,
  PRESET_BIN_WORKFLOW_PRESET_ONLY,
  PRESET_BRING_BACK_GONE_REASON,
  PRESET_BRING_BACK_NO_UNDO,
  PRESET_PAGE_TRASH_ONLY,
  PRESET_TRASH_CHARACTER_NO_WORKFLOW,
  PRESET_TRASH_NO_NAME,
  parsePresetDetailRequest,
} from '../agent/agentPresetBin';
import { CHARACTER_PRESET_MANAGER_OPEN } from '../agent/agentCharacterPresetWrite';
import { PIECE_ON_CONFLICT_OVERWRITE } from '../agent/agentPieceBin';
import { SCENE_DELETE_DEF } from '../agent/agentSceneDelete';
import { TRASH_RESTORE_DEF } from '../agent/agentSceneTrash';
import { presetBinForAgent, presetBinPlanForAgent } from '../agentPresetTrashApp';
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

function charPreset(name: string): CharacterPreset {
  const p = new CharacterPreset();
  p.name = name;
  p.characterPrompt = `${name} girl`;
  p.characterUC = '';
  p.backgroundPrompt = '';
  return p;
}

function stylePreset(type: string, name: string) {
  const p = svc.buildPreset(type);
  p.name = name;
  return p;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-preset-bin';
  s.presets = new Map<string, any[]>([
    ['SDImageGen', [stylePreset('SDImageGen', '기본'), stylePreset('SDImageGen', '둘째'), stylePreset('SDImageGen', '셋째')]],
    ['SDImageGenEasy', [stylePreset('SDImageGenEasy', '카드1'), stylePreset('SDImageGenEasy', '카드2')]],
  ]);
  s.presetShareds = new Map<string, any>([
    ['SDImageGen', svc.buildShared('SDImageGen')],
    ['SDImageGenEasy', svc.buildShared('SDImageGenEasy')],
  ]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  s.addCharacterPreset(charPreset('A'));
  s.addCharacterPreset(charPreset('B'));
  appStateMock.curSession = s;
  appStateMock.characterPresetsOpen = false;
  index.cyclingSessionService.state = 'idle';
  return s;
}

/** 공용 설정에 캐릭터 프리셋 A 가 적용된 모양(fromPreset 태그 항목)을 만든다 */
function applyA(s: Session) {
  runInAction(() => {
    const shared = s.presetShareds.get('SDImageGen');
    shared.characterPrompts = [{ id: 'cp-a', prompt: 'A girl', uc: '', enabled: true, position: { x: 0.5, y: 0.5 }, fromPreset: 'A' }];
    shared._appliedPresetName = 'A';
  });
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

async function listRev(deps: AgentReadDeps): Promise<string> {
  return data(await runAgentTool('preset_detail', {}, deps)).listRevision;
}

async function charRev(deps: AgentReadDeps): Promise<string> {
  return data(await runAgentTool('preset_detail', { characterPresets: true }, deps)).revision;
}

const styleNames = (s: Session, type = 'SDImageGen') => (s.presets.get(type) ?? []).map((p: any) => p.name);
const charNames = (s: Session) => Array.from(s.characterPresets.keys());

beforeEach(() => resetIssuedRevisionsForTest());
afterEach(() => flushSceneFieldEdit());

describe('입력 검사', () => {
  test('delete: preset 은 workflow·list_revision·names, character_preset 은 workflow 없이', () => {
    expect(SCENE_DELETE_DEF.parse({ target: 'preset', list_revision: 'r1.a.b', names: ['둘째'] })).toEqual({ target: 'preset', listRevision: 'r1.a.b', names: ['둘째'] });
    expect(SCENE_DELETE_DEF.parse({ target: 'preset', workflow: 'SDImageGen', list_revision: 'r1.a.b', names: ['둘째'] })).toEqual({
      target: 'preset',
      workflow: 'SDImageGen',
      listRevision: 'r1.a.b',
      names: ['둘째'],
    });
    expect(SCENE_DELETE_DEF.parse({ target: 'character_preset', list_revision: 'r1.a.b', names: ['A'] })).toEqual({ target: 'character_preset', listRevision: 'r1.a.b', names: ['A'] });
    expect(() => SCENE_DELETE_DEF.parse({ target: 'character_preset', workflow: 'SDImageGen', list_revision: 'r1.a.b', names: ['A'] })).toThrow(PRESET_BIN_WORKFLOW_PRESET_ONLY);
    expect(() => SCENE_DELETE_DEF.parse({ target: 'preset', names: ['A'] })).toThrow('list_revision');
    expect(() => SCENE_DELETE_DEF.parse({ target: 'preset', list_revision: 'r1.a.b' })).toThrow('names');
    expect(() => SCENE_DELETE_DEF.parse({ target: 'preset', list_revision: 'r1.a.b', names: [''] })).toThrow('names[0]');
    expect(() => SCENE_DELETE_DEF.parse({ target: 'preset', group: 'g', list_revision: 'r1.a.b', names: ['A'] })).toThrow();
    // 다른 갈래는 workflow 를 받지 않는다(종전 「알 수 없는 입력」 그대로)
    expect(() => SCENE_DELETE_DEF.parse({ workflow: 'SDImageGen', list_revision: 'r1.a.b', names: ['A'] })).toThrow();
    expect(SCENE_DELETE_DEF.targetScenes!(SCENE_DELETE_DEF.parse({ target: 'preset', list_revision: 'r1.a.b', names: ['A'] }), {} as any)).toEqual([]);
    expect((SCENE_DELETE_DEF.inputSchema as any).properties.target.enum).toEqual(['scene', 'project', 'piece', 'image', 'preset', 'character_preset']);
  });

  test('trash_restore: items 는 id 만, on_conflict 는 rename·skip(덮어쓰기 없음)', () => {
    expect(TRASH_RESTORE_DEF.parse({ target: 'preset', items: [{ id: 'st-1' }] })).toEqual({ target: 'preset', ids: ['st-1'] });
    expect(TRASH_RESTORE_DEF.parse({ target: 'character_preset', items: [{ id: 'st-1' }], on_conflict: 'skip' })).toEqual({
      target: 'character_preset',
      ids: ['st-1'],
      onConflict: 'skip',
    });
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'preset', items: [{ id: 'a' }], on_conflict: 'overwrite' })).toThrow(PIECE_ON_CONFLICT_OVERWRITE);
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'preset', items: [{ name: 'A' }] })).toThrow();
    expect(() => TRASH_RESTORE_DEF.parse({ target: 'preset', items: [{ id: '' }] })).toThrow('id');
  });

  test('preset_detail: trash 는 name 없이, 캐릭터 프리셋 휴지통은 workflow 없이, offset·limit 은 trash 와만', () => {
    expect(parsePresetDetailRequest({ trash: true })).toEqual({ mode: 'trash', kind: 'preset', workflow: undefined, offset: 0, limit: 30 });
    expect(parsePresetDetailRequest({ trash: true, characterPresets: true, limit: 5, offset: 2 })).toEqual({
      mode: 'trash',
      kind: 'characterPreset',
      workflow: undefined,
      offset: 2,
      limit: 5,
    });
    expect(() => parsePresetDetailRequest({ trash: true, name: 'x' })).toThrow(PRESET_TRASH_NO_NAME);
    expect(() => parsePresetDetailRequest({ trash: true, characterPresets: true, workflow: 'SDImageGen' })).toThrow(PRESET_TRASH_CHARACTER_NO_WORKFLOW);
    expect(() => parsePresetDetailRequest({ limit: 5 })).toThrow(PRESET_PAGE_TRASH_ONLY);
    expect(() => parsePresetDetailRequest({ trash: true, limit: 101 })).toThrow();
    // 종전 상세 읽기는 그대로
    expect(parsePresetDetailRequest({ workflow: 'SDImageGen' })).toEqual({ mode: 'detail', workflow: 'SDImageGen', name: undefined });
  });
});

describe('delete — 사전 세팅', () => {
  test('지금 고른 것을 지우면 선택이 남은 첫 것으로, 한 호출 = 되돌리기 1항목(선택까지 돌아옴), 휴지통 항목은 에이전트 표시', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const r = await call(deps, 'delete', { target: 'preset', list_revision: await listRev(deps), names: ['기본', '셋째'] });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(styleNames(s)).toEqual(['둘째']);
    expect(d.trashedCount).toBe(2);
    expect(d.results.map((x: any) => [x.name, x.status])).toEqual([
      ['기본', 'trashed'],
      ['셋째', 'trashed'],
    ]);
    expect(d.selected).toEqual({ workflow: 'SDImageGen', presetName: '둘째' });
    expect(s.selectedWorkflow?.presetName).toBe('둘째');
    expect(d.listRevision).toBe(await listRev(deps));
    expect(d.undo.label).toBe(`에이전트: ${UNDO_TEXT.presetRemove(['기본', '셋째'])}`);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([d.undo.label]);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'delete', changedCount: 2, targets: ['기본', '셋째'] });
    expect(recs[0].undoEntryId).toBe(service.entries(s).past[0].id);
    const bin = presetBinForAgent(s);
    expect(bin.map((x) => [x.name, x.kind, x.workflowType, x.byAgent])).toEqual(
      expect.arrayContaining([
        ['기본', 'preset', 'SDImageGen', true],
        ['셋째', 'preset', 'SDImageGen', true],
      ]),
    );
    expect(d.results.map((x: any) => x.trash.id).sort()).toEqual(bin.map((x) => x.id).sort());
    await service.undo(s);
    expect(styleNames(s)).toEqual(['기본', '둘째', '셋째']);
    expect(s.selectedWorkflow?.presetName).toBe('기본');
    expect(presetBinForAgent(s)).toHaveLength(0);
  });

  test('마지막 하나·없는 이름·두 번은 아무것도 지우지 않고 사유를 모두(계획 모드는 refused 와 함께 미리보기)', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const rev = await listRev(deps);
    const last = await call(deps, 'delete', { target: 'preset', list_revision: rev, names: ['기본', '둘째', '셋째'] });
    expect(last.isError).toBe(true);
    expect(text(last)).toContain(PRESET_BIN_PREPARE_HEAD);
    expect(text(last)).toContain('마지막 하나');
    const bad = await call(deps, 'delete', { target: 'preset', list_revision: rev, names: ['둘째', '없음', '둘째'] });
    expect(bad.isError).toBe(true);
    expect(data(bad).problems.map((p: any) => p.item)).toEqual(['names[1] 「없음」', 'names[2] 「둘째」']);
    expect(styleNames(s)).toEqual(['기본', '둘째', '셋째']);
    const plan = await call(deps, 'delete', { target: 'preset', list_revision: rev, names: ['기본', '없음'] }, 'plan');
    expect(plan.isError).toBeFalsy();
    expect(data(plan)).toMatchObject({ preview: true, toTrash: ['기본'], selectionAfter: '둘째' });
    expect(data(plan).refused.map((x: any) => x.name)).toEqual(['없음']);
    expect(styleNames(s)).toEqual(['기본', '둘째', '셋째']);
    // 확인 창 글
    const confirm = buildAgentConfirmText({ tool: 'delete', summary: '사전 세팅 삭제', preview: data(plan), seconds: 45 });
    expect(confirm).toContain('사전 세팅 「기본」 → 휴지통');
    expect(confirm).toContain('거부될 항목 1개');
  });

  test('「편집 허용」에서는 지우지 않는다(권한 모드)·번호가 바뀌면 거부·"last_read"', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const rev = await listRev(deps);
    const denied = await call(deps, 'delete', { target: 'preset', list_revision: rev, names: ['둘째'] }, 'edit-auto');
    expect(denied.isError).toBe(true);
    expect(styleNames(s)).toHaveLength(3);
    runInAction(() => {
      s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '둘째' };
    });
    const stale = await call(deps, 'delete', { target: 'preset', list_revision: rev, names: ['셋째'] });
    expect(stale.isError).toBe(true);
    expect(styleNames(s)).toHaveLength(3);
    await listRev(deps);
    const ok = await call(deps, 'delete', { target: 'preset', list_revision: 'last_read', names: ['셋째'] });
    expect(ok.isError).toBeFalsy();
    expect(styleNames(s)).toEqual(['기본', '둘째']);
  });

  test('그림체 카드 화면 종류는 지우지 않는다(사유에만 화면 이름)', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = await call(deps, 'delete', { target: 'preset', workflow: 'SDImageGenEasy', list_revision: await listRev(deps), names: ['카드1'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('이지 모드');
    expect(styleNames(s, 'SDImageGenEasy')).toEqual(['카드1', '카드2']);
  });
});

describe('delete — 캐릭터 프리셋', () => {
  test('적용 중이어도 지우고 모든 작업 종류의 적용을 풀어 released 로 알림, 되돌리면 적용까지', async () => {
    const s = makeSession();
    applyA(s);
    const service = makeService();
    const deps = depsWith(service);
    const plan = await call(deps, 'delete', { target: 'character_preset', list_revision: await charRev(deps), names: ['A'] }, 'plan');
    expect(data(plan)).toMatchObject({ preview: true, toTrash: ['A'], appliedIn: { SDImageGen: 1 } });
    const r = await call(deps, 'delete', { target: 'character_preset', list_revision: await charRev(deps), names: ['A'] });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(charNames(s)).toEqual(['B']);
    expect(d.released).toEqual({ byWorkflow: { SDImageGen: 1 }, total: 1 });
    expect(d.notes).toContain(CHARACTER_PRESET_RELEASED_NOTE);
    expect(s.presetShareds.get('SDImageGen').characterPrompts).toHaveLength(0);
    expect(d.revision).toBe(await charRev(deps));
    expect(d.undo.label).toBe(`에이전트: ${UNDO_TEXT.characterPresetRemove(['A'])}`);
    expect(service.entries(s).past).toHaveLength(1);
    await service.undo(s);
    expect(charNames(s)).toEqual(['A', 'B']);
    expect(s.presetShareds.get('SDImageGen').characterPrompts).toHaveLength(1);
    expect(presetBinForAgent(s)).toHaveLength(0);
  });

  test('캐릭터 프리셋 관리 창이 열려 있으면 거부·없는 이름은 거부', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const rev = await charRev(deps);
    appStateMock.characterPresetsOpen = true;
    const open = await call(deps, 'delete', { target: 'character_preset', list_revision: rev, names: ['A'] });
    expect(open.isError).toBe(true);
    expect(text(open)).toContain(CHARACTER_PRESET_MANAGER_OPEN);
    appStateMock.characterPresetsOpen = false;
    const missing = await call(deps, 'delete', { target: 'character_preset', list_revision: rev, names: ['Z'] });
    expect(missing.isError).toBe(true);
    expect(charNames(s)).toEqual(['A', 'B']);
  });
});

describe('trash_restore·preset_detail 의 trash', () => {
  async function trashOne(deps: AgentReadDeps, target: 'preset' | 'character_preset', name: string): Promise<string> {
    const rev = target === 'preset' ? await listRev(deps) : await charRev(deps);
    const r = await call(deps, 'delete', { target, list_revision: rev, names: [name] });
    return data(r).results[0].trash.id;
  }

  test('휴지통 목록(에이전트 표시·작업 종류·쪽 나누기), 되살리기는 되돌리기 없이, 같은 이름이면 기본 거부 → rename·skip', async () => {
    const s = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const id = await trashOne(deps, 'preset', '둘째');
    const list = await runAgentTool('preset_detail', { trash: true, workflow: 'SDImageGen' }, deps);
    expect(data(list)).toMatchObject({ trash: true, target: 'preset', total: 1, nextOffset: null });
    expect(data(list).items).toEqual([{ id, name: '둘째', workflow: 'SDImageGen', deletedAt: expect.any(String), byAgent: true }]);
    expect(data(list).note).toContain("target: 'preset'");
    expect(data(await runAgentTool('preset_detail', { trash: true, characterPresets: true }, deps)).total).toBe(0);
    // 같은 이름을 새로 만든 뒤 되살리기 — 기본은 거부
    runInAction(() => {
      s.presets.set('SDImageGen', (s.presets.get('SDImageGen') ?? []).concat([stylePreset('SDImageGen', '둘째')]));
    });
    expect(presetBinPlanForAgent(s, [id]).map((c) => c.name)).toEqual(['둘째']);
    const refused = await call(deps, 'trash_restore', { target: 'preset', items: [{ id }] });
    expect(refused.isError).toBe(true);
    expect(data(refused).onConflict).toEqual(['rename', 'skip']);
    const skipped = await call(deps, 'trash_restore', { target: 'preset', items: [{ id }], on_conflict: 'skip' });
    expect(data(skipped).results[0]).toMatchObject({ id, status: 'skipped' });
    expect(presetBinForAgent(s)).toHaveLength(1);
    const before = service.entries(s).past.length;
    const renamed = await call(deps, 'trash_restore', { target: 'preset', items: [{ id }], on_conflict: 'rename' });
    expect(renamed.isError).toBeFalsy();
    const row = data(renamed).results[0];
    expect(row).toMatchObject({ id, name: '둘째', workflow: 'SDImageGen', status: 'renamed' });
    expect(styleNames(s)).toContain(row.as);
    expect(row.as).not.toBe('둘째');
    expect(data(renamed).undo).toEqual({ label: null, note: PRESET_BRING_BACK_NO_UNDO });
    expect(service.entries(s).past.length).toBe(before);
    expect(recs[recs.length - 1]).toMatchObject({ tool: 'trash_restore', changedCount: 1 });
    // 이미 되살린 id
    const gone = await call(deps, 'trash_restore', { target: 'preset', items: [{ id }] });
    expect(gone.isError).toBe(true);
    expect(text(gone)).toContain(PRESET_BRING_BACK_GONE_REASON);
  });

  test('캐릭터 프리셋은 적용이 풀린 채 돌아온다는 알림, 다른 종류의 id 는 거부, 확인 창 글', async () => {
    const s = makeSession();
    applyA(s);
    const deps = depsWith(makeService());
    const id = await trashOne(deps, 'character_preset', 'A');
    const wrong = await call(deps, 'trash_restore', { target: 'preset', items: [{ id }] });
    expect(wrong.isError).toBe(true);
    expect(text(wrong)).toContain("target: 'character_preset'");
    const plan = await call(deps, 'trash_restore', { target: 'character_preset', items: [{ id }] }, 'plan');
    expect(buildAgentConfirmText({ tool: 'trash_restore', summary: '캐릭터 프리셋 되살리기', preview: data(plan), seconds: 45 })).toContain('휴지통의 캐릭터 프리셋 「A」 되살리기');
    const r = await call(deps, 'trash_restore', { target: 'character_preset', items: [{ id }] }, 'edit-auto');
    expect(r.isError).toBeFalsy();
    expect(data(r).results[0]).toMatchObject({ id, name: 'A', status: 'restored', as: 'A' });
    expect(data(r).notes).toEqual([CHARACTER_PRESET_RESTORED_NOTE]);
    expect(CHARACTER_PRESET_RESTORED_NOTE).toContain('character_preset_write 의 apply');
    expect(charNames(s)).toEqual(['A', 'B']);
    expect(s.presetShareds.get('SDImageGen').characterPrompts).toHaveLength(0);
    expect(data(r).revision).toBe(await charRev(deps));
  });
});
