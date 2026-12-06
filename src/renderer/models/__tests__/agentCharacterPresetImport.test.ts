// AI 에이전트 — character_preset_write 의 import_global(글로벌 캐릭터 프리셋을 지금 프로젝트로 불러오기, 2026-12-06 실기 빈 곳)와
// copy_from 이 글로벌과 맞을 때의 안내.
//   · 실제 Session·UndoService·실행기 배선(agentWriteRuntime → models/agentCharacterPresetApp → 실제 instantiateGlobalCharacterPresetsRecorded).
//   · 글로벌 서비스는 가짜(메모리) — instantiateIntoSession 의 뜻(링크 사본 재사용·갱신·「X (글로벌)」 접미)만 흉내 낸다. 실제 서비스의 뜻은
//     copyNameRuleM2·templateReplaceSemantics 테스트가 지킨다.
//   · added·updated·unchanged·없는 id·다른 칸과 함께·일부 실패·도중 관리 창 열림·계획 모드·되돌리기 1항목.

const mockGlobal: any = {};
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
  get globalCharacterPresetService() {
    return mockGlobal;
  },
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, characterPresetsOpen: false } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }), setAppState: () => {} }));

import { CharacterPreset, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDImageGenDef, SDImageGenEasyDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { resetEditingScenesForTest } from '../sceneEditingRegistry';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import {
  CHARACTER_PRESET_GLOBALS_UNREADABLE,
  CHARACTER_PRESET_IMPORT_ALONE,
  CHARACTER_PRESET_MANAGER_OPEN,
  CHARACTER_PRESET_WRITE_DESCRIPTION,
  parseCharacterPresetWrite,
} from '../agent/agentCharacterPresetWrite';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';

const index = jest.requireMock('..');
const appStateMock = jest.requireMock('../AppService').appState;

const svc = new WorkFlowService();
svc.addWorkFlow(WFF.General, SDImageGenEasyDef);
svc.addWorkFlow(WFF.General, SDImageGenDef);
index.workFlowService = svc;
index.promptService = new PromptService();

// 적용 코어는 실제 AppState 의 메서드를 mock 객체에 묶는다(agentCharacterPresetWrite.test 와 같은 방식)
const RealAppState = jest.requireActual('../AppService').AppState;
for (const m of ['applyCharacterPresetToSession', 'removeAppliedCharacterPresetsQuiet', 'removeAppliedCharacterPresetCore']) {
  appStateMock[m] = RealAppState.prototype[m];
}

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

interface GEntry {
  id: string;
  name: string;
  updatedAt: number;
  prompt: string;
}

/** 가짜 글로벌 서비스 — instantiateIntoSession 의 뜻만(이미지 복사는 기다림 한 번으로 흉내) */
function setGlobals(entries: GEntry[], opts: { loaded?: boolean; fail?: string[]; onInstantiate?: (id: string) => void } = {}) {
  let list = entries.slice();
  mockGlobal.loaded = opts.loaded !== false;
  mockGlobal.loadFailed = opts.loaded === false;
  mockGlobal.load = jest.fn(async () => {});
  mockGlobal.list = () => list;
  mockGlobal.get = (id: string) => list.find((e) => e.id === id);
  mockGlobal.setList = (next: GEntry[]) => (list = next);
  mockGlobal.instantiateIntoSession = jest.fn(async (session: Session, id: string) => {
    opts.onInstantiate?.(id);
    const entry = list.find((e) => e.id === id);
    if (!entry) throw new Error('프리셋을 찾을 수 없습니다');
    const existing = session.getCharacterPresets().find((p) => p.fromGlobalId === id);
    if (existing && existing.fromGlobalRev === entry.updatedAt) return existing;
    await Promise.resolve();
    if (opts.fail?.includes(id)) throw new Error(`이미지 복사 실패: ${id}`);
    const p = new CharacterPreset();
    p.name = entry.name;
    p.characterPrompt = entry.prompt;
    p.fromGlobalId = id;
    p.fromGlobalRev = entry.updatedAt;
    const taken = (n: string) => session.hasCharacterPreset(n) && session.getCharacterPreset(n) !== existing;
    if (taken(p.name)) p.name = `${p.name} (글로벌)`;
    if (existing) session.updateCharacterPreset(existing.name, p);
    else session.addCharacterPreset(p);
    return p;
  });
}

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-character-import';
  const base = svc.buildPreset('SDImageGen');
  base.name = '기본';
  s.presets = new Map<string, any[]>([['SDImageGen', [base]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const a = new CharacterPreset();
  a.name = 'Alice';
  a.characterPrompt = 'local alice';
  s.addCharacterPreset(a);
  appStateMock.curSession = s;
  appStateMock.characterPresetsOpen = false;
  index.cyclingSessionService = { state: 'idle' };
  return s;
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, 'character_preset_write', args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

const revOf = async (deps: AgentReadDeps) => data(await runAgentTool('preset_detail', { characterPresets: true }, deps)).revision as string;
const names = (s: Session) => Array.from(s.characterPresets.keys());
const json = (s: Session) => JSON.stringify(Array.from(s.characterPresets.entries()).map(([k, v]) => [k, v.toJSON()]));

const G = (id: string, name: string, updatedAt = 1, prompt = `${name} global`): GEntry => ({ id, name, updatedAt, prompt });

afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('import_global — 입력 검증', () => {
  test('혼자만·id 배열·겹침·상한, 옛 모양 호출은 그대로', () => {
    expect(parseCharacterPresetWrite({ revision: 'r', import_global: ['g1', 'g2'] })).toEqual({
      revision: 'r',
      presets: [],
      apply: [],
      unapply: [],
      globalIds: ['g1', 'g2'],
    });
    for (const extra of [{ presets: [{ name: 'X' }] }, { order: ['A'] }, { apply: ['A'] }, { unapply: ['A'] }]) {
      expect(() => parseCharacterPresetWrite({ revision: 'r', import_global: ['g1'], ...extra })).toThrow(CHARACTER_PRESET_IMPORT_ALONE);
    }
    expect(() => parseCharacterPresetWrite({ revision: 'r', import_global: [] })).toThrow(/id 1개 이상/);
    expect(() => parseCharacterPresetWrite({ revision: 'r', import_global: 'g1' })).toThrow(/id 1개 이상/);
    expect(() => parseCharacterPresetWrite({ revision: 'r', import_global: ['g1', 'g1'] })).toThrow(/두 번/);
    expect(() => parseCharacterPresetWrite({ revision: 'r', import_global: Array.from({ length: 21 }, (_, i) => `g${i}`) })).toThrow(/20개까지/);
    expect(() => parseCharacterPresetWrite({ revision: 'r', import_global: [''] })).toThrow(/characterPresets 에 있는 id/);
    // 옛 모양
    expect(parseCharacterPresetWrite({ revision: 'r', order: ['A'] }).globalIds).toBeUndefined();
    expect(CHARACTER_PRESET_WRITE_DESCRIPTION).toContain('import_global');
  });
});

describe('import_global — 실행', () => {
  test('added: 「X (글로벌)」 접미 포함, 결과 imported·새 revision, 되돌리기 1항목(화면과 같은 기록 함수), 이어서 apply 가 그 이름으로 통함', async () => {
    const s = makeSession();
    setGlobals([G('g1', 'Alice'), G('g2', 'Bob')]);
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = json(s);
    const rev = await revOf(deps);
    const r = await call(deps, { revision: rev, import_global: ['g1', 'g2'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).imported).toEqual([
      { id: 'g1', name: 'Alice (글로벌)', status: 'added' },
      { id: 'g2', name: 'Bob', status: 'added' },
    ]);
    expect(names(s)).toEqual(['Alice', 'Alice (글로벌)', 'Bob']);
    expect(data(r).revision).toBe(await revOf(deps));
    expect(data(r).revision).not.toBe(rev);
    const label = UNDO_TEXT.agentCharacterPresetFromGlobal(['Alice (글로벌)', 'Bob']);
    expect(data(r).undo.label).toBe(label);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(recs.map((x) => x.label)).toEqual([label]);
    // 결과의 이름을 그대로 apply 에
    const ap = await call(deps, { revision: data(r).revision, apply: ['Alice (글로벌)'] });
    expect(ap.isError).toBeFalsy();
    expect(data(ap).applied).toEqual(['Alice (글로벌)']);
    await service.undo(s);
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('unchanged(같은 글로벌 사본이 그대로) = 바뀐 것 없음, updated(글로벌이 바뀜) = 그 사본을 자리에서 갱신', async () => {
    const s = makeSession();
    setGlobals([G('g2', 'Bob', 1)]);
    const service = makeService();
    const deps = depsWith(service);
    let r = await call(deps, { revision: await revOf(deps), import_global: ['g2'] });
    expect(data(r).imported[0].status).toBe('added');
    // 그대로
    r = await call(deps, { revision: await revOf(deps), import_global: ['g2'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).imported).toEqual([{ id: 'g2', name: 'Bob', status: 'unchanged' }]);
    expect(data(r).undo.label).toBeNull();
    expect(service.entries(s).past).toHaveLength(1);
    // 미리보기도 unchanged
    r = await call(deps, { revision: await revOf(deps), import_global: ['g2'] }, 'plan');
    expect(data(r).preview).toBe(true);
    expect(data(r).imported).toEqual([{ id: 'g2', name: 'Bob', status: 'unchanged' }]);
    // 글로벌이 바뀜 → updated
    mockGlobal.setList([G('g2', 'Bob', 2, 'new bob')]);
    r = await call(deps, { revision: await revOf(deps), import_global: ['g2'] });
    expect(data(r).imported).toEqual([{ id: 'g2', name: 'Bob', status: 'updated' }]);
    expect(names(s)).toEqual(['Alice', 'Bob']);
    expect(s.getCharacterPreset('Bob')!.characterPrompt).toBe('new bob');
    expect(service.entries(s).past).toHaveLength(2);
  });

  test('거부: 없는 id(있는 id·이름 목록을 함께)·관리 창 열림·목록 읽기 실패·revision 바뀜 — 아무것도 바꾸지 않음. 계획 모드도 불변', async () => {
    const s = makeSession();
    setGlobals([G('g1', 'Alice'), G('g2', 'Bob')]);
    const service = makeService();
    const deps = depsWith(service);
    const before = json(s);
    const rev = await revOf(deps);
    let r = await call(deps, { revision: rev, import_global: ['g1', 'zz'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/모르는 글로벌 캐릭터 프리셋 id 「zz」/);
    expect(data(r).unknownGlobalIds).toEqual(['zz']);
    expect(data(r).globalCharacterPresets).toEqual([
      { id: 'g1', name: 'Alice' },
      { id: 'g2', name: 'Bob' },
    ]);
    appStateMock.characterPresetsOpen = true;
    r = await call(deps, { revision: rev, import_global: ['g1'] });
    expect(data(r).problems.map((p: any) => p.reason)).toEqual([CHARACTER_PRESET_MANAGER_OPEN]);
    appStateMock.characterPresetsOpen = false;
    r = await call(deps, { revision: 'bad', import_global: ['g1'] });
    expect(r.isError).toBe(true);
    r = await call(deps, { revision: rev, import_global: ['g1'] }, 'plan');
    expect(data(r).preview).toBe(true);
    expect(data(r).imported).toEqual([{ id: 'g1', name: 'Alice', status: 'added' }]);
    expect(mockGlobal.instantiateIntoSession).not.toHaveBeenCalled();
    setGlobals([G('g1', 'Alice')], { loaded: false });
    r = await call(deps, { revision: rev, import_global: ['g1'] });
    expect(data(r).problems[0].reason).toBe(CHARACTER_PRESET_GLOBALS_UNREADABLE);
    expect(mockGlobal.load).toHaveBeenCalled();
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('일부 실패: 실패 항목은 failed 에 사유와 함께, 성공한 것만 들어감(1항목). 전부 실패면 거부 결과', async () => {
    const s = makeSession();
    setGlobals([G('g1', 'Carol'), G('g2', 'Dave')], { fail: ['g2'] });
    const service = makeService();
    const deps = depsWith(service);
    let r = await call(deps, { revision: await revOf(deps), import_global: ['g1', 'g2'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).imported).toEqual([{ id: 'g1', name: 'Carol', status: 'added' }]);
    expect(data(r).failed).toEqual([{ id: 'g2', reason: '이미지 복사 실패: g2' }]);
    expect(names(s)).toEqual(['Alice', 'Carol']);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.agentCharacterPresetFromGlobal(['Carol'])]);
    r = await call(deps, { revision: await revOf(deps), import_global: ['g2'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/하나도 불러오지 못했습니다/);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('도중에 관리 창이 열리면 다음 항목부터 시작하지 않음(앞 항목은 들어감)', async () => {
    const s = makeSession();
    setGlobals([G('g1', 'Carol'), G('g2', 'Dave')], {
      onInstantiate: (id) => {
        if (id === 'g1') appStateMock.characterPresetsOpen = true;
      },
    });
    const deps = depsWith(makeService());
    const r = await call(deps, { revision: await revOf(deps), import_global: ['g1', 'g2'] });
    expect(data(r).imported.map((x: any) => x.id)).toEqual(['g1']);
    expect(data(r).failed).toEqual([{ id: 'g2', reason: CHARACTER_PRESET_MANAGER_OPEN }]);
    expect(names(s)).toEqual(['Alice', 'Carol']);
    expect(mockGlobal.instantiateIntoSession).toHaveBeenCalledTimes(1);
  });
});

describe('copy_from 이 글로벌과 맞을 때', () => {
  test('글로벌 이름·id 와 맞으면 사유에 import_global 안내, 못 읽으면 지금 사유 그대로', async () => {
    makeSession();
    setGlobals([G('g9', 'Eve')]);
    const deps = depsWith(makeService());
    const rev = await revOf(deps);
    for (const from of ['Eve', 'g9']) {
      const r = await call(deps, { revision: rev, presets: [{ name: 'New', copy_from: from }] });
      expect(r.isError).toBe(true);
      expect(text(r)).toMatch(/import_global 에 id 를/);
      expect(text(r)).toMatch(/g9/);
    }
    let r = await call(deps, { revision: rev, presets: [{ name: 'New', copy_from: 'Nobody' }] });
    expect(text(r)).toMatch(/preset_detail\(characterPresets: true\)로 이름을 확인하세요/);
    setGlobals([G('g9', 'Eve')], { loaded: false });
    r = await call(deps, { revision: rev, presets: [{ name: 'New', copy_from: 'Eve' }] });
    expect(text(r)).not.toMatch(/import_global/);
  });
});
