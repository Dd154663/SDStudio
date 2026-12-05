// AI 에이전트 빈 곳 메우기 1차 — prompt_search·prompt_replace 의 scope 'character_presets'(all 에도 포함)를 실제 객체(Session·CharacterPreset)·
// 실제 배선(agentRuntimeDeps)·실제 쓰기 실행기(agentWriteOps → agentCharacterPresetApp)·실제 되돌리기 서비스로 확인한다.
//   · 찾기: 세 칸(characterPrompt·characterUC·backgroundPrompt), 고치는 도구 character_preset_write, 번호 = preset_detail 의 캐릭터 프리셋 번호
//   · 바꾸기: 씬 + 캐릭터 프리셋에 걸친 호출 = 되돌리기 1항목, 되돌리기 한 번에 전부 원래대로, 적용된 사본은 그대로, 다시 적용 알림
//   · 관리 창 열림·순차 생성 중 = 캐릭터 프리셋에 바꿀 곳이 있을 때만 거부(dry_run 은 conflicts 로), 없으면 통과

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

import { CharacterPreset, PromptPiece, Scene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { GLOBAL_UNDO_SCOPE, UndoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { resetEditingScenesForTest } from '../sceneEditingRegistry';
import { appliedCharacterPresetNamesOf } from '../appliedCharacterPreset';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { buildAgentConfirmText } from '../agent/agentConfirm';
import { CHARACTER_PRESET_CYCLING, CHARACTER_PRESET_MANAGER_OPEN } from '../agent/agentCharacterPresetWrite';
import { CHARACTER_PRESET_REAPPLY_NOTE } from '../agent/agentPromptReplace';
import { ALL_OR_NOTHING_HEAD } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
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

// 적용·해제는 화면의 AppState 메서드 그대로(agentCharacterPresetWrite.test.ts 와 같은 배선)
const RealAppState = jest.requireActual('../AppService').AppState;
for (const m of ['applyCharacterPresetToSession', 'removeAppliedCharacterPresetsQuiet', 'removeAppliedCharacterPresetCore']) {
  appStateMock[m] = RealAppState.prototype[m];
}
Object.defineProperty(appStateMock, 'appliedCharacterPresetNames', {
  get() {
    return appliedCharacterPresetNamesOf(this.curSession);
  },
});

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

function makeService() {
  return new UndoService({ curSession: () => appStateMock.curSession, isMirror: () => false, toast: jest.fn(), now: () => 1000, confirm: async () => true });
}

function charPreset(name: string, prompt: string, uc: string, bg: string): CharacterPreset {
  const p = new CharacterPreset();
  p.name = name;
  p.characterPrompt = prompt;
  p.characterUC = uc;
  p.backgroundPrompt = bg;
  return p;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-replace-character';
  const base = svc.buildPreset('SDImageGen');
  base.name = '기본';
  base.frontPrompt = 'masterpiece';
  s.presets = new Map<string, any[]>([['SDImageGen', [base]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const a = new Scene();
  a.name = 'A';
  a.slots = [[PromptPiece.fromJSON({ prompt: '1girl, smile', characterPrompts: [], enabled: true, id: 'a1' } as any)]];
  s.addScene(a);
  const ca = charPreset('CA', 'girl, smile', 'smile bad', 'park, smile');
  const cb = charPreset('CB', 'boy', '', 'room');
  s.addCharacterPreset(ca);
  s.addCharacterPreset(cb);
  appStateMock.curSession = s;
  appStateMock.characterPresetsOpen = false;
  index.cyclingSessionService = { state: 'idle' };
  return { s, a, ca, cb, base };
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]): AgentReadDeps {
  return { ...agentRuntimeDeps(), writer: agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) }) };
}

const call = (deps: AgentReadDeps, name: string, args: unknown, mode: 'edit-auto' | 'plan' = 'edit-auto') =>
  callEndpointAction(AGENT_ACTIONS, name, args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);

const search = async (deps: AgentReadDeps, args: Record<string, unknown>) => data(await runAgentTool('prompt_search' as any, { limit: 100, ...args }, deps));
const charRev = async (deps: AgentReadDeps) => data(await runAgentTool('preset_detail', { characterPresets: true }, deps)).revision as string;
const charJson = (s: Session) => JSON.stringify(Array.from(s.characterPresets.entries()).map(([k, v]) => [k, v.toJSON()]));

beforeEach(() => {
  for (const k of Object.keys(mockDict)) delete mockDict[k];
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

describe('prompt_search — scope character_presets', () => {
  test('세 칸을 찾고 고치는 도구는 character_preset_write, 번호 = preset_detail 의 캐릭터 프리셋 번호, all 에도 들어감, 요약', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const d = await search(deps, { query: 'smile', scope: 'character_presets' });
    expect(d.items.map((it: any) => it.where)).toEqual([
      { kind: 'character_preset', name: 'CA', field: 'characterPrompt' },
      { kind: 'character_preset', name: 'CA', field: 'characterUC' },
      { kind: 'character_preset', name: 'CA', field: 'backgroundPrompt' },
    ]);
    expect(d.items.every((it: any) => it.tool === 'character_preset_write')).toBe(true);
    expect(d.items[0].revision).toBe(await charRev(deps));
    expect(d.summary.characterPresets).toEqual({ results: 3, presets: 1 });
    const all = await search(deps, { query: 'smile' });
    expect(all.items.some((it: any) => it.where.kind === 'scene')).toBe(true);
    expect(all.items.filter((it: any) => it.where.kind === 'character_preset')).toHaveLength(3);
    const scenesOnly = await search(deps, { query: 'smile', scope: 'scenes' });
    expect(scenesOnly.items.some((it: any) => it.where.kind === 'character_preset')).toBe(false);
  });
});

describe('prompt_replace — scope character_presets', () => {
  test('dry_run: 아무것도 안 바꾸고 캐릭터 프리셋 수를 따로 셈, tag 일치는 다른 태그(smile bad)를 건드리지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = charJson(s);
    const r = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', dry_run: true });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.matches).toBe(3);
    expect(d.summary.characterPresets).toEqual({ places: 2, presets: 1 });
    expect(charJson(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('씬 + 캐릭터 프리셋에 걸친 호출 = 되돌리기 1항목, 되돌리기 한 번에 전부 원래대로, 다시 적용 알림, 새 번호', async () => {
    const { s, a, ca } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    const before = JSON.stringify({ c: charJson(s), a: a.toJSON() });
    const r = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 3 });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.changedCount).toBe(3);
    expect(a.slots[0][0].prompt).toBe('1girl, grin');
    expect(ca.characterPrompt).toBe('girl, grin');
    expect(ca.characterUC).toBe('smile bad');
    expect(ca.backgroundPrompt).toBe('park, grin');
    expect(s.characterPresets.get('CA')).toBe(ca);
    expect(d.characterPresetNote).toBe(CHARACTER_PRESET_REAPPLY_NOTE);
    expect(d.revisions.characterPresets).toBe(await charRev(deps));
    expect(service.entries(s).past).toHaveLength(1);
    expect(service.entries(GLOBAL_UNDO_SCOPE).past).toHaveLength(0);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'prompt_replace', changedCount: 3 });
    expect(recs[0].targets).toEqual(expect.arrayContaining(['A', 'CA']));
    await service.undo(s);
    expect(JSON.stringify({ c: charJson(s), a: a.toJSON() })).toBe(before);
    await service.redo(s);
    expect(ca.characterPrompt).toBe('girl, grin');
    expect(a.slots[0][0].prompt).toBe('1girl, grin');
  });

  test('적용 중인 캐릭터 프리셋: 원본만 바꾸고 적용된 사본(공용 설정)은 그대로 — 사본은 사전 세팅 범위(presets)에서 따로 잡힘', async () => {
    const { s, ca } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const ap = await call(deps, 'character_preset_write', { revision: await charRev(deps), apply: ['CA'] });
    expect(ap.isError).toBeFalsy();
    const sharedBefore = JSON.stringify(s.presetShareds.get('SDImageGen'));
    expect(sharedBefore).toContain('girl, smile');
    const pastBefore = service.entries(s).past.length;
    const r = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', scope: 'character_presets', expected_matches: 2 });
    expect(r.isError).toBeFalsy();
    expect(ca.characterPrompt).toBe('girl, grin');
    expect(JSON.stringify(s.presetShareds.get('SDImageGen'))).toBe(sharedBefore);
    expect(data(r).characterPresetNote).toBe(CHARACTER_PRESET_REAPPLY_NOTE);
    expect(service.entries(s).past).toHaveLength(pastBefore + 1);
  });

  test('관리 창 열림·순차 생성 중: 캐릭터 프리셋에 바꿀 곳이 있으면 거부(같은 사유 글), dry_run 은 conflicts 로, 없으면 통과', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    appStateMock.characterPresetsOpen = true;
    index.cyclingSessionService = { state: 'running' };
    const before = JSON.stringify({ c: charJson(s), a: a.toJSON() });
    const r = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', expected_matches: 3 });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(ALL_OR_NOTHING_HEAD);
    expect(text(r)).toContain(CHARACTER_PRESET_MANAGER_OPEN);
    expect(text(r)).toContain(CHARACTER_PRESET_CYCLING);
    expect(JSON.stringify({ c: charJson(s), a: a.toJSON() })).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    const dry = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', dry_run: true });
    expect(dry.isError).toBeFalsy();
    expect(data(dry).conflicts).toEqual(expect.arrayContaining([CHARACTER_PRESET_MANAGER_OPEN, CHARACTER_PRESET_CYCLING]));
    // 캐릭터 프리셋에 없는 말(1girl)이면 막지 않음
    const ok = await call(deps, 'prompt_replace', { query: '1girl', replacement: '2girls', match: 'tag', expected_matches: 1 });
    expect(ok.isError).toBeFalsy();
    expect(a.slots[0][0].prompt).toBe('2girls, smile');
    expect(data(ok)).not.toHaveProperty('characterPresetNote');
    // scope 를 좁혀도 막지 않음
    const scoped = await call(deps, 'prompt_replace', { query: 'smile', replacement: 'grin', match: 'tag', scope: 'scenes', expected_matches: 1 });
    expect(scoped.isError).toBeFalsy();
  });

  test('scope character_presets 만·확인 창 글·설명', async () => {
    const { s, a, cb } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const plan = await call(deps, 'prompt_replace', { query: 'room', replacement: 'kitchen', scope: 'character_presets', expected_matches: 1 }, 'plan');
    expect(data(plan).preview).toBe(true);
    expect(cb.backgroundPrompt).toBe('room');
    const t = buildAgentConfirmText({ tool: 'prompt_replace', summary: '모두 바꾸기', preview: data(plan), seconds: 45 });
    expect(t).toContain('캐릭터 프리셋 1개');
    const r = await call(deps, 'prompt_replace', { query: 'room', replacement: 'kitchen', scope: 'character_presets', expected_matches: 1 });
    expect(r.isError).toBeFalsy();
    expect(cb.backgroundPrompt).toBe('kitchen');
    expect(a.slots[0][0].prompt).toBe('1girl, smile');
    expect(service.entries(s).past).toHaveLength(1);
    const def = AGENT_ACTIONS.find('prompt_replace')!;
    expect(def.description).toContain('캐릭터 프리셋');
    expect((def.inputSchema as any).properties.scope.enum).toContain('character_presets');
    expect((AGENT_ACTIONS.find('prompt_search')!.inputSchema as any).properties.scope.enum).toContain('character_presets');
  });
});
