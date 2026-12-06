// AI 에이전트 — preset_arrange 의 import_global(글로벌 사전 세팅을 지금 프로젝트로 불러오기, 2026-12-06 — character_preset_write 의 import_global 의 짝).
//   · 실제 Session·UndoService·실행기 배선(agentWriteRuntime → models/agentPresetImportApp → 실제 beginPresetListRecord).
//   · 글로벌 서비스는 가짜(메모리) — instantiateIntoSession 의 뜻(새 사본·Session.addPreset 의 숫자 접미·이미지 복사 기다림)만 흉내 낸다.
//   · 입력 검증·ops 와 함께·없는 id·같은 id·동결/받지 않는 종류·미리보기·적용(숫자 접미, 두 번 = 둘)·선택 불변·일부/전부 실패·
//     도중 다른 프로젝트·목록 읽기 실패·옛 모양 호출·ops 의 이름이 글로벌과 맞을 때의 안내·확인 창 글.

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
  get globalPresetService() {
    return mockGlobal;
  },
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }), setAppState: () => {} }));

import { Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDImageGenDef, SDImageGenEasyDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import {
  PRESET_ARRANGE_DESCRIPTION,
  PRESET_GLOBALS_UNREADABLE,
  PRESET_IMPORT_ALONE,
  parsePresetArrange,
  preparePresetImport,
  presetImportFrozenReason,
  presetImportUnsupportedReason,
} from '../agent/agentPresetArrange';
import { REVISION_OTHER_PROJECT } from '../agent/agentWriteShared';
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

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const GEN = 'SDImageGen';
const EASY = 'SDImageGenEasy';
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

interface GEntry {
  id: string;
  name: string;
  front: string;
}

/** 가짜 글로벌 서비스 — instantiateIntoSession 의 뜻만(새 사본 + addPreset, 이미지 복사는 기다림 한 번으로 흉내) */
function setGlobals(entries: GEntry[], opts: { loaded?: boolean; fail?: string[]; onInstantiate?: (id: string) => void } = {}) {
  const list = entries.slice();
  mockGlobal.loaded = opts.loaded !== false;
  mockGlobal.loadFailed = opts.loaded === false;
  mockGlobal.load = jest.fn(async () => {});
  mockGlobal.list = () => list;
  mockGlobal.get = (id: string) => list.find((e) => e.id === id);
  mockGlobal.instantiateIntoSession = jest.fn(async (session: Session, id: string, target: string) => {
    opts.onInstantiate?.(id);
    const entry = list.find((e) => e.id === id);
    if (!entry) throw new Error('프리셋을 찾을 수 없습니다');
    await Promise.resolve();
    if (opts.fail?.includes(id)) throw new Error(`이미지 복사 실패: ${id}`);
    const p = svc.buildPreset(target);
    p.name = entry.name;
    p.frontPrompt = entry.front;
    session.addPreset(p);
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

function preset(type: string, name: string) {
  const p = svc.buildPreset(type);
  p.name = name;
  return p;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-preset-import';
  s.presets = new Map<string, any[]>([
    [GEN, [preset(GEN, 'A'), preset(GEN, '수채화')]],
    [EASY, [preset(EASY, 'E1')]],
  ]);
  s.presetShareds = new Map<string, any>([
    [GEN, svc.buildShared(GEN)],
    [EASY, svc.buildShared(EASY)],
  ]);
  s.selectedWorkflow = { workflowType: GEN, presetName: 'A' };
  appStateMock.curSession = s;
  return s;
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return {
    ...agentRuntimeDeps(),
    writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }),
  };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, 'preset_arrange', args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

const listRev = async (deps: AgentReadDeps, workflow?: string) =>
  data(await runAgentTool('preset_detail', workflow ? { workflow } : {}, deps)).listRevision as string;
const names = (s: Session, type = GEN) => (s.presets.get(type) ?? []).map((p) => p.name);
const snap = (s: Session) => JSON.stringify(Array.from(s.presets.entries()).map(([k, v]) => [k, v.map((p: any) => p.toJSON())]));
const G = (id: string, name: string, front = `${name} front`): GEntry => ({ id, name, front });

afterEach(() => {
  flushSceneFieldEdit();
});

describe('import_global — 입력 검증', () => {
  test('혼자만·id 배열·겹침·상한, 옛 모양(ops 만) 호출은 그대로', () => {
    expect(parsePresetArrange({ list_revision: 'r', import_global: ['g1', 'g2'] })).toEqual({
      workflow: undefined,
      listRevision: 'r',
      ops: [],
      globalIds: ['g1', 'g2'],
    });
    expect(() => parsePresetArrange({ list_revision: 'r', import_global: ['g1'], ops: [{ op: 'add', name: 'X' }] })).toThrow(PRESET_IMPORT_ALONE);
    expect(PRESET_IMPORT_ALONE).toContain('결과의 imported[].name');
    expect(() => parsePresetArrange({ list_revision: 'r', import_global: [] })).toThrow(/id 1개 이상/);
    expect(() => parsePresetArrange({ list_revision: 'r', import_global: 'g1' })).toThrow(/id 1개 이상/);
    expect(() => parsePresetArrange({ list_revision: 'r', import_global: ['g1', 'g1'] })).toThrow(/두 번/);
    expect(() => parsePresetArrange({ list_revision: 'r', import_global: Array.from({ length: 21 }, (_, i) => `g${i}`) })).toThrow(/20개까지/);
    expect(() => parsePresetArrange({ list_revision: 'r', import_global: [''] })).toThrow(/stylePresets 에 있는 id/);
    expect(() => parsePresetArrange({ import_global: ['g1'] })).toThrow(/list_revision/);
    expect(() => parsePresetArrange({ list_revision: 'r' })).toThrow(/import_global 하나만/);
    expect(parsePresetArrange({ list_revision: 'r', ops: [{ op: 'select', name: 'A' }] })).toEqual({
      workflow: undefined,
      listRevision: 'r',
      ops: [{ op: 'select', name: 'A' }],
    });
    expect(PRESET_ARRANGE_DESCRIPTION).toContain('import_global');
    const schema: any = AGENT_ACTIONS.defs.find((d) => d.name === 'preset_arrange')!.inputSchema;
    expect(schema.required).toEqual(['list_revision']);
    expect(schema.properties.import_global.type).toBe('array');
  });
});

describe('import_global — 실행', () => {
  test('적용: 이름이 겹치면 뒤에 숫자, 결과 imported·새 listRevision, 선택 불변, 되돌리기 1항목, 이름 그대로 preset_detail·ops 에', async () => {
    const s = makeSession();
    setGlobals([G('g1', '수채화'), G('g2', '유화')]);
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = snap(s);
    const rev = await listRev(deps);
    const r = await call(deps, { list_revision: rev, import_global: ['g1', 'g2'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).imported).toEqual([
      { id: 'g1', name: '수채화1' },
      { id: 'g2', name: '유화' },
    ]);
    expect(names(s)).toEqual(['A', '수채화', '수채화1', '유화']);
    expect(mockGlobal.instantiateIntoSession.mock.calls.map((c: any[]) => [c[1], c[2]])).toEqual([
      ['g1', GEN],
      ['g2', GEN],
    ]);
    expect(s.selectedWorkflow).toEqual({ workflowType: GEN, presetName: 'A' });
    expect(data(r).selected).toEqual({ workflow: GEN, presetName: 'A' });
    expect(data(r).presetNames).toEqual(['A', '수채화', '수채화1', '유화']);
    expect(data(r).listRevision).toBe(await listRev(deps));
    expect(data(r).listRevision).not.toBe(rev);
    const label = UNDO_TEXT.agentStylePresetFromGlobal(['수채화1', '유화']);
    expect(data(r).undo.label).toBe(label);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([label]);
    expect(recs.map((x) => x.label)).toEqual([label]);
    // 결과의 이름을 그대로 preset_detail·ops 에
    const detail = data(await runAgentTool('preset_detail', { name: '수채화1' }, deps));
    expect(detail.revision).toEqual(expect.any(String));
    const sel = await call(deps, { list_revision: data(r).listRevision, ops: [{ op: 'select', name: '유화' }] });
    expect(sel.isError).toBeFalsy();
    expect(s.selectedWorkflow).toEqual({ workflowType: GEN, presetName: '유화' });
    await service.undo(s);
    await service.undo(s);
    expect(snap(s)).toBe(before);
    expect(s.selectedWorkflow).toEqual({ workflowType: GEN, presetName: 'A' });
  });

  test('두 번 부르면 둘(늘 새 사본) — 결과의 이름으로 드러남', async () => {
    const s = makeSession();
    setGlobals([G('g2', '유화')]);
    const service = makeService();
    const deps = depsWith(service);
    let r = await call(deps, { list_revision: await listRev(deps), import_global: ['g2'] });
    expect(data(r).imported).toEqual([{ id: 'g2', name: '유화' }]);
    r = await call(deps, { list_revision: await listRev(deps), import_global: ['g2'] });
    expect(data(r).imported).toEqual([{ id: 'g2', name: '유화1' }]);
    expect(names(s)).toEqual(['A', '수채화', '유화', '유화1']);
    expect(service.entries(s).past).toHaveLength(2);
  });

  test('미리보기(계획 모드): 글로벌 이름·붙을 이름·작업 종류만, 아무것도 바꾸지 않음. 확인 창 글', async () => {
    const s = makeSession();
    setGlobals([G('g1', '수채화'), G('g2', '유화')]);
    const service = makeService();
    const deps = depsWith(service);
    const before = snap(s);
    const r = await call(deps, { list_revision: await listRev(deps), import_global: ['g1', 'g2'] }, 'plan');
    expect(r.isError).toBeFalsy();
    expect(data(r).preview).toBe(true);
    expect(data(r).workflow).toBe(GEN);
    expect(data(r).imported).toEqual([
      { id: 'g1', globalName: '수채화', name: '수채화1' },
      { id: 'g2', globalName: '유화', name: '유화' },
    ]);
    expect(mockGlobal.instantiateIntoSession).not.toHaveBeenCalled();
    expect(snap(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const confirm = buildAgentConfirmText({ tool: 'preset_arrange', summary: '글로벌 사전 세팅 불러오기 2개', preview: data(r) });
    expect(confirm).toContain('글로벌 사전 세팅 「수채화」 불러오기 → 「수채화1」');
  });

  test('거부: 없는 id(있는 목록을 함께)·동결 종류 대상·revision 바뀜·목록 읽기 실패 — 아무것도 바꾸지 않음', async () => {
    const s = makeSession();
    setGlobals([G('g1', '수채화'), G('g2', '유화')]);
    const service = makeService();
    const deps = depsWith(service);
    const before = snap(s);
    const rev = await listRev(deps);
    let r = await call(deps, { list_revision: rev, import_global: ['g1', 'zz'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/모르는 글로벌 사전 세팅 id 「zz」/);
    expect(data(r).unknownGlobalIds).toEqual(['zz']);
    expect(data(r).globalStylePresets).toEqual([
      { id: 'g1', name: '수채화' },
      { id: 'g2', name: '유화' },
    ]);
    // 동결 종류(그 작업 종류 정의의 제목으로 사유)
    r = await call(deps, { workflow: EASY, list_revision: rev, import_global: ['g1'] });
    expect(r.isError).toBe(true);
    expect(data(r).problems.map((p: any) => p.reason)).toEqual([presetImportFrozenReason(SDImageGenEasyDef.title)]);
    r = await call(deps, { list_revision: 'bad', import_global: ['g1'] });
    expect(r.isError).toBe(true);
    expect(mockGlobal.instantiateIntoSession).not.toHaveBeenCalled();
    setGlobals([G('g1', '수채화')], { loaded: false });
    r = await call(deps, { list_revision: rev, import_global: ['g1'] });
    expect(data(r).problems[0].reason).toBe(PRESET_GLOBALS_UNREADABLE);
    expect(mockGlobal.load).toHaveBeenCalled();
    expect(snap(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('받지 않는 작업 종류(서비스의 targetTypes 밖)는 거부 — 준비 단계', async () => {
    const s = makeSession();
    const deps = depsWith(makeService());
    const r = preparePresetImport(
      s as any,
      deps,
      { workflow: GEN, listRevision: await listRev(deps), ops: [], globalIds: ['g1'] },
      { loaded: true, list: [{ id: 'g1', name: '수채화' }], targetTypes: [EASY], frozenTypes: [] },
    );
    expect(r.ok).toBe(false);
    expect(r.ok ? null : (r.result.structuredContent as any).problems.map((p: any) => p.reason)).toEqual([
      presetImportUnsupportedReason(SDImageGenDef.title),
    ]);
  });

  test('일부 실패: 실패 항목은 failed 에 사유와 함께, 성공한 것만 들어감(1항목). 전부 실패면 거부·기록 없음', async () => {
    const s = makeSession();
    setGlobals([G('g1', '파스텔'), G('g2', '유화')], { fail: ['g2'] });
    const service = makeService();
    const deps = depsWith(service);
    let r = await call(deps, { list_revision: await listRev(deps), import_global: ['g1', 'g2'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).imported).toEqual([{ id: 'g1', name: '파스텔' }]);
    expect(data(r).failed).toEqual([{ id: 'g2', reason: '이미지 복사 실패: g2' }]);
    expect(names(s)).toEqual(['A', '수채화', '파스텔']);
    expect(service.entries(s).past.map((e) => e.label)).toEqual([UNDO_TEXT.agentStylePresetFromGlobal(['파스텔'])]);
    r = await call(deps, { list_revision: await listRev(deps), import_global: ['g2'] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/하나도 불러오지 못했습니다/);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('도중에 창의 프로젝트가 바뀌면 다음 항목부터 시작하지 않음(앞 항목은 들어감)', async () => {
    const s = makeSession();
    const other = new Session();
    other.name = '다른';
    setGlobals([G('g1', '파스텔'), G('g2', '유화')], {
      onInstantiate: (id) => {
        if (id === 'g1') appStateMock.curSession = other;
      },
    });
    const deps = depsWith(makeService());
    const r = await call(deps, { list_revision: await listRev(deps), import_global: ['g1', 'g2'] });
    expect(data(r).imported.map((x: any) => x.id)).toEqual(['g1']);
    expect(data(r).failed).toEqual([{ id: 'g2', reason: REVISION_OTHER_PROJECT }]);
    expect(names(s)).toEqual(['A', '수채화', '파스텔']);
    expect(mockGlobal.instantiateIntoSession).toHaveBeenCalledTimes(1);
  });
});

describe('ops 의 이름이 글로벌 사전 세팅과 맞을 때', () => {
  test('목록이 이미 읽혀 있으면 사유에 import_global 안내, 안 읽혔으면 지금 사유 그대로(읽기를 부르지 않음)', async () => {
    makeSession();
    setGlobals([G('g9', '파스텔')]);
    const deps = depsWith(makeService());
    const rev = await listRev(deps);
    for (const name of ['파스텔', 'g9']) {
      const r = await call(deps, { list_revision: rev, ops: [{ op: 'duplicate', name }] });
      expect(r.isError).toBe(true);
      expect(text(r)).toMatch(/import_global 에 id 를/);
      expect(text(r)).toMatch(/g9/);
    }
    let r = await call(deps, { list_revision: rev, ops: [{ op: 'select', name: '없음' }] });
    expect(text(r)).toMatch(/presetNames 로 이름을 확인하세요/);
    setGlobals([G('g9', '파스텔')], { loaded: false });
    r = await call(deps, { list_revision: rev, ops: [{ op: 'select', name: '파스텔' }] });
    expect(text(r)).not.toMatch(/import_global/);
    expect(mockGlobal.load).not.toHaveBeenCalled();
  });
});
