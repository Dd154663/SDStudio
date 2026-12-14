// AI 에이전트 — 프로젝트 캐릭터 프리셋 읽기(preset_read 의 characterPresets: true)와 쓰기(character_preset_write).
//   · 순수 준비 단계(planCharacterPresetWrite): 정상 경로 전부와 거부 사유 전부
//   · 실제 Session·UndoService·실행기 배선(agentWriteRuntime → models/agentCharacterPresetApp): 되돌리기 1항목, 되돌리기 한 번에 처음과 같음,
//     목록에 없는 프리셋 그대로, 복제는 같은 바이브·레퍼런스 파일·글로벌 링크 끊음, 이름 변경에 적용 태그가 따라감, notes,
//     관리 창·순차 생성·입력 중 거부, 계획 모드는 아무것도 바꾸지 않음, 줄어듦 확인이 실제로 막고 통째로 되돌림
//   · 읽기: 모양·applied·개정 번호의 변화·이미지 칸은 개수·있음만
// 무거운 index.ts 와 AppService 는 mock — 적용·해제 코어는 실제 AppState 의 메서드를 mock 객체에 묶어 쓴다(화면과 같은 함수).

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
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, characterPresetsOpen: false } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1] }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }), setAppState: () => {} }));

import { CharacterPreset, ReferenceItem, Session, VibeItem } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { setWorkflowField } from '../presetUndo';
import { resetEditingScenesForTest } from '../sceneEditingRegistry';
import { appliedCharacterPresetNamesOf } from '../appliedCharacterPreset';
import { applyCharacterPresetWriteForAgent } from '../agentCharacterPresetApp';
import type { CharacterPresetStepRunner } from '../agentCharacterPresetApp';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import {
  CHARACTER_PRESET_APPLIED_NOTE,
  CHARACTER_PRESET_EMPTY_APPLY_NOTE,
  CHARACTER_PRESET_CYCLING,
  CHARACTER_PRESET_INTEGER_NAME,
  CHARACTER_PRESET_MANAGER_OPEN,
  CHARACTER_PRESET_NO_WORKFLOW,
  CHARACTER_PRESET_WRITE_DEF,
  CHARACTER_PRESET_WRITE_DESCRIPTION,
  characterPresetSnapshotOf,
  parseCharacterPresetWrite,
  planCharacterPresetWrite,
} from '../agent/agentCharacterPresetWrite';
import type { CharacterPresetSnapshot, CharacterPresetWriteInput } from '../agent/agentCharacterPresetWrite';
import { ALL_OR_NOTHING_HEAD, CREATE_REVISION_NOT_ADD_ONLY, HUMAN_TYPING_PRESET } from '../agent/agentWriteShared';
import { createRevisionOf } from '../agent/agentRevision';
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

// 실제 AppState 의 적용·해제 코어를 mock 객체에 묶는다(화면과 같은 함수 — 토스트·창 상태는 건드리지 않는 코어만)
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

function preset(name: string, extra: Partial<Record<string, unknown>> = {}): CharacterPreset {
  const p = new CharacterPreset();
  p.name = name;
  p.characterPrompt = `${name} girl`;
  p.characterUC = '';
  p.backgroundPrompt = '';
  Object.assign(p, extra);
  return p;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-character-preset';
  const base = svc.buildPreset('SDImageGen');
  base.name = '기본';
  s.presets = new Map<string, any[]>([['SDImageGen', [base]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const vibe = VibeItem.fromJSON({ path: 'vibe_a.png', info: 1, strength: 0.6 } as any);
  const ref = ReferenceItem.fromJSON({ path: 'ref_a.png' } as any);
  const a = preset('A', {
    characterUC: 'bad hands',
    backgroundPrompt: 'park',
    filenamePrefix: 'a_',
    vibes: [vibe],
    characterReferences: [ref],
    representativeImage: 'rep_a.png',
    fromGlobalId: 'g-1',
    fromGlobalRev: 3,
  });
  const b = preset('B');
  const c = preset('C');
  s.addCharacterPreset(a);
  s.addCharacterPreset(b);
  s.addCharacterPreset(c);
  appStateMock.curSession = s;
  appStateMock.characterPresetsOpen = false;
  index.cyclingSessionService = { state: 'idle' };
  return { s, a, b, c, base };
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

const read = async (deps: AgentReadDeps) => data(await runAgentTool('preset_read', { characterPresets: true }, deps));
const revOf = async (deps: AgentReadDeps) => (await read(deps)).revision as string;
const names = (s: Session) => Array.from(s.characterPresets.keys());
const json = (s: Session) => JSON.stringify({ p: Array.from(s.characterPresets.entries()).map(([k, v]) => [k, v.toJSON()]), sh: s.presetShareds.get('SDImageGen') });

beforeEach(() => {
  for (const k of Object.keys(mockDict)) delete mockDict[k];
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

// ── 1. 순수 준비 단계 ──

const snap = (over: Partial<CharacterPresetSnapshot> = {}): CharacterPresetSnapshot => ({
  presets: ['A', 'B', 'C'].map((n) => ({
    name: n,
    characterPrompt: `${n} girl`,
    characterUC: '',
    backgroundPrompt: '',
    filenamePrefix: '',
    filenameSuffix: '',
    vibes: 0,
    characterReferences: 0,
    hasImage: false,
    fromGlobal: false,
  })),
  workflow: 'SDImageGen',
  applied: [],
  ...over,
});
const input = (over: Partial<CharacterPresetWriteInput>): CharacterPresetWriteInput => ({ revision: 'r', presets: [], apply: [], unapply: [], ...over });
const idle = { managerOpen: false, cycling: false };
const item = (at: number, name: string, extra: Partial<CharacterPresetWriteInput['presets'][number]> = {}) => ({ at, name, fields: {}, ...extra });
const reasons = (r: ReturnType<typeof planCharacterPresetWrite>) => (r.ok ? [] : r.problems.map((p) => p.reason));

describe('준비 단계(순수)', () => {
  test('고침·이름 변경(자리 유지)·만들기·복제(원본 글을 이어받음)·순서·적용·해제', () => {
    const r = planCharacterPresetWrite(
      snap({ applied: ['B'] }),
      input({
        presets: [
          item(0, 'A', { fields: { characterPrompt: 'A new', filenamePrefix: 'p_' } }),
          item(1, 'B', { newName: 'B2' }),
          item(2, 'D'),
          item(3, 'E', { copyFrom: 'A', fields: { backgroundPrompt: 'sea' } }),
          item(4, 'C', { fields: { characterPrompt: 'C girl' } }),
        ],
        apply: ['E'],
        unapply: ['B2'],
      }),
      idle,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = r.plan;
    expect(p.views).toEqual([
      { name: 'A', action: 'edited', changed: ['characterPrompt', 'filenamePrefix'] },
      { name: 'B2', action: 'renamed', from: 'B' },
      { name: 'D', action: 'created' },
      { name: 'E', action: 'copied', from: 'A', changed: ['backgroundPrompt'] },
      { name: 'C', action: 'unchanged' },
    ]);
    expect(p.finalNames).toEqual(['A', 'B2', 'C', 'D', 'E']);
    expect(p.ordered).toBe(false);
    // 이름 변경은 Map 끝으로 가므로 자리 유지 순서로 다시 세우는 단계가 하나 붙는다
    expect(p.steps.map((s) => s.kind)).toEqual(['edit', 'edit', 'create', 'create', 'order', 'apply', 'unapply']);
    expect(p.steps[4]).toEqual({ kind: 'order', names: ['A', 'B2', 'C', 'D', 'E'] });
    expect(p.applied).toEqual(['E']);
    expect(p.unapplied).toEqual(['B2']);
    expect(p.touched).toEqual(['A', 'B2', 'D', 'E']);
    // 작성 방식 검사 대상: 프롬프트 글만(접두는 아님), 복제본의 before = 원본 글
    expect(p.edits).toEqual([
      { field: 'A:캐릭터 프롬프트', before: 'A girl', after: 'A new' },
      { field: 'E:배경 프롬프트', before: '', after: 'sea' },
    ]);
  });

  test('order를 주면 그 순서(순서만 바꾸면 ordered true·단계 order 하나), 같은 순서면 단계 없음', () => {
    const r = planCharacterPresetWrite(snap(), input({ order: ['C', 'A', 'B'] }), idle);
    expect(r.ok && r.plan.steps).toEqual([{ kind: 'order', names: ['C', 'A', 'B'] }]);
    expect(r.ok && r.plan.ordered).toBe(true);
    const same = planCharacterPresetWrite(snap(), input({ order: ['A', 'B', 'C'] }), idle);
    expect(same.ok && same.plan.steps).toEqual([]);
    expect(same.ok && same.plan.ordered).toBe(false);
  });

  test('적용 중인 프리셋의 글을 고치면 notes(같은 호출의 apply에 있으면 notes 없음), 적용 중 아닌 것의 unapply는 notes', () => {
    const r = planCharacterPresetWrite(
      snap({ applied: ['A', 'B'] }),
      input({ presets: [item(0, 'A', { fields: { characterUC: 'x' } }), item(1, 'B', { fields: { characterPrompt: 'y' } })], apply: ['B'], unapply: ['C'] }),
      idle,
    );
    expect(r.ok && r.plan.notes).toEqual([
      '「C」은 적용 중이 아니어서 그대로 둡니다(unapply 바뀐 것 없음).',
      `「A」: ${CHARACTER_PRESET_APPLIED_NOTE}.`,
    ]);
    // 접두·접미만 고친 것은 적용분과 무관 — notes 없음
    const affix = planCharacterPresetWrite(snap({ applied: ['A'] }), input({ presets: [item(0, 'A', { fields: { filenameSuffix: '_s' } })] }), idle);
    expect(affix.ok && affix.plan.notes).toEqual([]);
  });

  test('이름 변경한 적용 중 프리셋은 새 이름으로 적용 중(해제는 새 이름으로)', () => {
    const r = planCharacterPresetWrite(snap({ applied: ['A'] }), input({ presets: [item(0, 'A', { newName: 'A2' })], unapply: ['A2'] }), idle);
    expect(r.ok && r.plan.unapplied).toEqual(['A2']);
  });

  test('거부 사유 전부 — 모두 모아서 보고하고 단계는 없다', () => {
    const cases: [CharacterPresetWriteInput, CharacterPresetSnapshot | undefined, RegExp | string][] = [
      [input({ presets: [item(0, 'A', { copyFrom: 'B' })] }), undefined, /이미 있는 이름에는 copy_from/],
      [input({ presets: [item(0, 'Z', { newName: 'Y' })] }), undefined, /없는 프리셋에는 new_name/],
      [input({ presets: [item(0, 'A'), item(1, 'A')] }), undefined, /한 항목으로 합치세요/],
      [input({ presets: [item(0, 'A', { newName: 'B' })] }), undefined, /이미 있습니다/],
      [input({ presets: [item(0, 'A', { newName: 'b' })] }), undefined, /이미 있습니다/],
      [input({ presets: [item(0, 'b')] }), undefined, /이미 있습니다/],
      [input({ presets: [item(0, '12')] }), undefined, CHARACTER_PRESET_INTEGER_NAME],
      [input({ presets: [item(0, 'A', { newName: '0' })] }), undefined, CHARACTER_PRESET_INTEGER_NAME],
      [input({ presets: [item(0, ' D')] }), undefined, /앞뒤에 공백/],
      [input({ presets: [item(0, 'D', { copyFrom: 'Q' })] }), undefined, /copy_from 「Q」 프리셋이/],
      [input({ order: ['A', 'B'] }), undefined, /빠진 이름: 「C」/],
      [input({ order: ['A', 'B', 'C', 'Q'] }), undefined, /없는 이름: 「Q」/],
      [input({ order: ['A', 'B', 'C', 'A'] }), undefined, /두 번 넣은 이름: 「A」/],
      [input({ apply: ['A'], unapply: ['A'] }), undefined, /apply와 unapply에 함께/],
      [input({ apply: ['Q'] }), undefined, /목록에 없습니다/],
      [input({ unapply: ['Q'] }), undefined, /적용 중인 항목도 없습니다/],
      [input({ apply: ['A'] }), snap({ workflow: null }), CHARACTER_PRESET_NO_WORKFLOW],
    ];
    for (const [inp, sn, pattern] of cases) {
      const r = planCharacterPresetWrite(sn ?? snap(), inp, idle);
      expect(r.ok).toBe(false);
      const all = reasons(r).join('\n');
      if (typeof pattern === 'string') expect(all).toContain(pattern);
      else expect(all).toMatch(pattern);
    }
    // 여러 문제는 모두 모은다
    const many = planCharacterPresetWrite(snap(), input({ presets: [item(0, 'A', { copyFrom: 'B' }), item(1, '7')], apply: ['Q'] }), idle);
    expect(reasons(many)).toHaveLength(3);
  });

  test('관리 창이 열려 있으면 거부, 순차 생성 중(일시정지 포함)이면 전부 거부(만들기·복제·순서도)', () => {
    expect(reasons(planCharacterPresetWrite(snap(), input({ order: ['C', 'B', 'A'] }), { managerOpen: true, cycling: false }))).toEqual([
      CHARACTER_PRESET_MANAGER_OPEN,
    ]);
    const cyc = { managerOpen: false, cycling: true };
    for (const inp of [
      input({ presets: [item(0, 'A', { fields: { characterPrompt: 'x' } })] }),
      input({ presets: [item(0, 'A', { newName: 'A2' })] }),
      input({ apply: ['A'] }),
      input({ unapply: ['A'] }),
      input({ presets: [item(0, 'D')] }),
      input({ presets: [item(0, 'E', { copyFrom: 'A' })] }),
      input({ order: ['C', 'B', 'A'] }),
    ]) {
      // 사유는 한 번만(항목마다 되풀이하지 않음)
      expect(reasons(planCharacterPresetWrite(snap({ applied: ['A'] }), inp, cyc))).toEqual([CHARACTER_PRESET_CYCLING]);
    }
  });

  test('적용해도 실리는 항목이 없는 프리셋(글·바이브·레퍼런스 없음)은 notes로 알린다', () => {
    const r = planCharacterPresetWrite(snap(), input({ presets: [item(0, 'D'), item(1, 'E', { fields: { characterPrompt: 'girl' } })], apply: ['D', 'E'] }), idle);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.plan.applied).toEqual(['D', 'E']);
    expect(r.plan.notes).toEqual([`「D」: ${CHARACTER_PRESET_EMPTY_APPLY_NOTE}.`]);
  });
});

describe('입력 검증(parse)', () => {
  test('모양이 틀린 입력은 거부', () => {
    const bad: [unknown, RegExp][] = [
      [{}, /revision가 필요합니다/],
      [{ revision: 'r' }, /하나 이상을 넣으세요/],
      [{ revision: 'r', presets: [] }, /1개 이상의 배열/],
      [{ revision: 'r', presets: [{ name: 'A', vibes: [] }] }, /알 수 없는 입력 「vibes」/],
      [{ revision: 'r', presets: [{ name: 'A', representativeImage: 'x' }] }, /알 수 없는 입력 「representativeImage」/],
      [{ revision: 'r', presets: [{ name: 'A', fromGlobalId: 'x' }] }, /알 수 없는 입력 「fromGlobalId」/],
      [{ revision: 'r', presets: [{ name: 'A', filenamePrefix: 'x'.repeat(101) }] }, /100자 이하/],
      [{ revision: 'r', presets: [{ name: 'A', characterPrompt: 'x'.repeat(8001) }] }, /8000자 이하/],
      [{ revision: 'r', presets: Array.from({ length: 51 }, (_, i) => ({ name: `n${i}` })) }, /50개까지/],
      [{ revision: 'r', apply: ['A', 'A'] }, /두 번 넣었습니다/],
      [{ revision: 'r', apply: [] }, /이름 1개 이상/],
      [{ revision: 'r', order: ['A', 3] }, /order\[1\]/],
      [{ revision: 'r', delete: ['A'] }, /delete/],
    ];
    for (const [args, pattern] of bad) expect(() => parseCharacterPresetWrite(args)).toThrow(pattern);
  });
});

// ── 2. 실제 객체·실행기 ──

describe('character_preset_write — 실제 Session·되돌리기', () => {
  test('한 호출 = 되돌리기 1항목, 되돌리기 한 번에 목록·순서·적용 항목이 처음과 같다, 목록에 없는 프리셋은 그대로', async () => {
    const { s, a, b, c } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const deps = depsWith(service, recs);
    appStateMock.applyCharacterPresetToSession(s, 'SDImageGen', b, 'character');
    const before = json(s);
    const r = await call(deps, {
      revision: await revOf(deps),
      presets: [{ name: 'A', characterPrompt: 'A girl, smile' }, { name: 'B', new_name: 'Bee' }, { name: 'D', characterPrompt: 'D boy' }],
      order: ['D', 'A', 'Bee', 'C'],
      apply: ['D'],
      unapply: ['Bee'],
    });
    expect(r.isError).toBeFalsy();
    expect(names(s)).toEqual(['D', 'A', 'Bee', 'C']);
    expect(s.characterPresets.get('A')).toBe(a);
    expect(a.characterPrompt).toBe('A girl, smile');
    expect(s.characterPresets.get('Bee')).toBe(b);
    expect(s.characterPresets.get('C')).toBe(c);
    expect(c.characterPrompt).toBe('C girl');
    expect(appliedCharacterPresetNamesOf(s)).toEqual(['D']);
    const label = UNDO_TEXT.agentCharacterPresetWrite(['A', 'Bee', 'D']);
    expect(label).toBe('에이전트: 캐릭터 프리셋 쓰기 3개');
    expect(UNDO_TEXT.agentCharacterPresetWrite(['A'])).toBe('에이전트: 캐릭터 프리셋 쓰기: A');
    expect(UNDO_TEXT.agentCharacterPresetWrite([])).toBe('에이전트: 캐릭터 프리셋 순서 바꾸기');
    expect(service.entries(s).past.map((x) => x.label)).toEqual([label]);
    expect(data(r)).toMatchObject({
      presets: [
        { name: 'A', action: 'edited', changed: ['characterPrompt'] },
        { name: 'Bee', action: 'renamed', from: 'B' },
        { name: 'D', action: 'created', changed: ['characterPrompt'] },
      ],
      ordered: true,
      applied: ['D'],
      unapplied: ['Bee'],
      undo: { label },
      revision: await revOf(deps),
    });
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'character_preset_write', label, changedCount: 3, targets: ['A', 'Bee', 'D'] });
    const after = json(s);
    await service.undo(s);
    expect(json(s)).toBe(before);
    expect(names(s)).toEqual(['A', 'B', 'C']);
    expect(appliedCharacterPresetNamesOf(s)).toEqual(['B']);
    await service.redo(s);
    expect(json(s)).toBe(after);
  });

  test('복제 = 같은 바이브·레퍼런스·대표 이미지 파일, 글로벌 링크는 끊김. 이름 변경에 적용 태그가 따라감', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    appStateMock.applyCharacterPresetToSession(s, 'SDImageGen', a, 'character');
    const r = await call(deps, { revision: await revOf(deps), presets: [{ name: 'A복사', copy_from: 'A' }, { name: 'A', new_name: 'Alpha' }] });
    expect(r.isError).toBeFalsy();
    const copy = s.characterPresets.get('A복사')!;
    expect(copy).not.toBe(a);
    expect(copy.vibes[0]).not.toBe(a.vibes[0]);
    expect(copy.vibes.map((v) => v.path)).toEqual(['vibe_a.png']);
    expect(copy.characterReferences.map((x) => x.path)).toEqual(['ref_a.png']);
    expect(copy.representativeImage).toBe('rep_a.png');
    expect([copy.fromGlobalId, copy.fromGlobalRev]).toEqual(['', 0]);
    expect([copy.characterPrompt, copy.characterUC, copy.backgroundPrompt, copy.filenamePrefix]).toEqual(['A girl', 'bad hands', 'park', 'a_']);
    expect(a.fromGlobalId).toBe('g-1');
    // 이름 변경: 자리 유지, 공용 설정의 출처 태그가 새 이름으로
    expect(names(s)).toEqual(['Alpha', 'B', 'C', 'A복사']);
    const shared = s.presetShareds.get('SDImageGen');
    expect(shared.characterPrompts.map((cp: any) => cp.fromPreset)).toEqual(['Alpha']);
    expect(shared.vibes.map((v: any) => v.fromPreset)).toEqual(['Alpha']);
    expect(appliedCharacterPresetNamesOf(s)).toEqual(['Alpha']);
    expect(data(r).presets).toEqual([
      { name: 'A복사', action: 'copied', from: 'A' },
      { name: 'Alpha', action: 'renamed', from: 'A' },
    ]);
  });

  test('적용 중인 프리셋을 고치면 적용분은 그대로 + notes, 같은 호출 apply에 넣으면 다시 적용', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    appStateMock.applyCharacterPresetToSession(s, 'SDImageGen', a, 'character');
    const shared = s.presetShareds.get('SDImageGen');
    const r1 = await call(deps, { revision: await revOf(deps), presets: [{ name: 'A', characterPrompt: 'A v2' }] });
    expect(data(r1).notes).toEqual([`「A」: ${CHARACTER_PRESET_APPLIED_NOTE}.`]);
    expect(shared.characterPrompts[0].prompt).toBe('A girl');
    const r2 = await call(deps, { revision: await revOf(deps), presets: [{ name: 'A', characterPrompt: 'A v3' }], apply: ['A'] });
    expect(data(r2).notes).toBeUndefined();
    expect(s.presetShareds.get('SDImageGen').characterPrompts.map((cp: any) => cp.prompt)).toEqual(['A v3']);
    expect(service.entries(s).past).toHaveLength(2);
  });

  test('계획 모드는 아무것도 바꾸지 않고 같은 모양 + preview: true', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = json(s);
    const r = await call(deps, { revision: await revOf(deps), presets: [{ name: 'D' }], apply: ['A'] }, 'plan');
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ preview: true, presets: [{ name: 'D', action: 'created' }], applied: ['A'], characterPresetNames: ['A', 'B', 'C', 'D'] });
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('개정 번호가 다르면 전부 거부, 바뀐 것이 없으면 기록 없음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const rev = await revOf(deps);
    s.characterPresets.get('B')!.characterPrompt = '사용자가 고침';
    const before = json(s);
    const r = await call(deps, { revision: rev, presets: [{ name: 'D' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(ALL_OR_NOTHING_HEAD);
    expect(json(s)).toBe(before);
    const same = await call(deps, { revision: await revOf(deps), presets: [{ name: 'A', characterPrompt: 'A girl' }] });
    expect(same.isError).toBeFalsy();
    expect(data(same)).toMatchObject({ presets: [{ name: 'A', action: 'unchanged' }], undo: { label: null } });
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('관리 창 열림·순차 생성 중·사전 세팅 입력 중(적용·해제가 있을 때) 거부', async () => {
    const { s, base } = makeSession();
    const service = makeService();
    const deps = depsWith(service);
    const before = json(s);
    appStateMock.characterPresetsOpen = true;
    const m = await call(deps, { revision: await revOf(deps), presets: [{ name: 'D' }] });
    expect(text(m)).toContain(CHARACTER_PRESET_MANAGER_OPEN);
    appStateMock.characterPresetsOpen = false;
    index.cyclingSessionService = { state: 'paused' };
    const cy = await call(deps, { revision: await revOf(deps), apply: ['A'] });
    expect(text(cy)).toContain(CHARACTER_PRESET_CYCLING);
    expect(json(s)).toBe(before);
    // 순차 생성 중에는 만들기도 받지 않는다
    const mk = await call(deps, { revision: await revOf(deps), presets: [{ name: 'D' }] });
    expect(text(mk)).toContain(CHARACTER_PRESET_CYCLING);
    expect(json(s)).toBe(before);
    index.cyclingSessionService = { state: 'idle' };
    setWorkflowField(s, { preset: base }, 'preset', 'frontPrompt', '1girl', { label: '사람 입력', mode: 'edit', service, watch: () => () => {} });
    const typing = await call(deps, { revision: await revOf(deps), apply: ['A'] });
    expect(text(typing)).toBe(HUMAN_TYPING_PRESET);
    expect(appliedCharacterPresetNamesOf(s)).toEqual([]);
    // 적용·해제가 없으면 입력 중이어도 통과
    const ord = await call(deps, { revision: await revOf(deps), order: ['C', 'A', 'B'] });
    expect(ord.isError).toBeFalsy();
    expect(names(s)).toEqual(['C', 'A', 'B']);
  });

  test('줄어듦 확인: 단계 중 있던 프리셋이 사라지면 통째로 되돌리고 실패(기록·알림 없음)', async () => {
    const { s } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const before = json(s);
    // 가짜 단계: 기본 실행 뒤 B 를 목록에서 빼 버린다
    const wrapStep = (run: CharacterPresetStepRunner): CharacterPresetStepRunner => (session, step) => {
      run(session, step);
      session.characterPresets = new Map(Array.from(session.characterPresets.entries()).filter(([k]) => k !== 'B'));
    };
    const direct = applyCharacterPresetWriteForAgent(s, [{ kind: 'create', name: 'D', fields: {} }], 'l', { service, wrapStep });
    expect(direct).toEqual({ ok: false, reason: 'shrank' });
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    // 도구로 불러도 같은 결과(실패로 답함)
    const base = agentWriteOps({ service, activity: (r) => recs.push(r) });
    const deps: AgentReadDeps = {
      ...agentRuntimeDeps(),
      writer: { ...base, applyCharacterPresetWrite: (session, steps, label) => applyCharacterPresetWriteForAgent(session as Session, steps, label, { service, wrapStep }) },
    };
    const r = await call(deps, { revision: await revOf(deps), presets: [{ name: 'A', characterPrompt: 'changed' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/프리셋이 사라져 통째로 되돌렸습니다/);
    expect(json(s)).toBe(before);
    expect(s.characterPresets.get('A')!.characterPrompt).toBe('A girl');
    expect(service.entries(s).past).toHaveLength(0);
    expect(recs).toHaveLength(0);
    // 단계가 던지면 failed 로 통째 되돌림
    const thrown = applyCharacterPresetWriteForAgent(s, [{ kind: 'edit', name: 'A', fields: { characterPrompt: 'z' } }, { kind: 'edit', name: 'Q', fields: {} }], 'l', { service });
    expect(thrown).toMatchObject({ ok: false, reason: 'failed' });
    expect(json(s)).toBe(before);
  });
});

// ── 3. 읽기 ──

describe('preset_read characterPresets: true', () => {
  test('모양·applied·이미지 칸은 개수·있음만, 개정 번호는 바뀌면 바뀐다', async () => {
    const { s, a } = makeSession();
    const deps = depsWith(makeService());
    const r1 = await read(deps);
    expect(r1).toMatchObject({ project: '프로젝트', appliedWorkflow: 'SDImageGen' });
    expect(r1.revision).toMatch(/^r1\./);
    expect(r1.characterPresets[0]).toEqual({
      name: 'A',
      characterPrompt: 'A girl',
      characterUC: 'bad hands',
      backgroundPrompt: 'park',
      filenamePrefix: 'a_',
      vibes: 1,
      // 바이브 항목별 정보 추출·세기(경로는 내보내지 않음 — edit_vibes 의 번호, 2026-12-10)
      vibeItems: [{ index: 0, info: 1, strength: 0.6 }],
      characterReferences: 1,
      // 항목별 종류·세기·켬끔(경로는 내보내지 않음 — edit_references 의 번호)
      references: [{ index: 0, referenceType: 'character', strength: 0.6, enabled: true }],
      hasImage: true,
      fromGlobal: true,
      applied: false,
    });
    expect(r1.characterPresets.map((p: any) => p.name)).toEqual(['A', 'B', 'C']);
    expect(r1.characterPresets[1]).not.toHaveProperty('filenamePrefix');
    // 레퍼런스가 없는 프리셋은 references 칸을 싣지 않는다
    expect(r1.characterPresets[1]).not.toHaveProperty('references');
    appStateMock.applyCharacterPresetToSession(s, 'SDImageGen', a, 'character');
    const r2 = await read(deps);
    expect(r2.characterPresets[0].applied).toBe(true);
    expect(r2.revision).not.toBe(r1.revision);
    s.selectedWorkflow = { workflowType: 'SDImageGenEasy', presetName: '' };
    const r3 = await read(deps);
    expect(r3.appliedWorkflow).toBe('SDImageGenEasy');
    expect(r3.revision).not.toBe(r2.revision);
    expect(characterPresetSnapshotOf(s as any).applied).toEqual([]);
  });

  test('characterPresets와 workflow·name을 함께 주면 거부, 정의에 입력이 실림', async () => {
    makeSession();
    const deps = depsWith(makeService());
    const r = await runAgentTool('preset_read', { characterPresets: true, workflow: 'SDImageGen' }, deps);
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/함께 쓰지 않습니다/);
  });
});

describe('정의', () => {
  test('이름·제목·종류·되돌리기, 설명 600자 이하, 등록부 맨 뒤', () => {
    expect(CHARACTER_PRESET_WRITE_DEF).toMatchObject({ name: 'character_preset_write', title: '캐릭터 프리셋 쓰기', kind: 'edit', humanConfirm: false, recovery: 'undo' });
    expect(CHARACTER_PRESET_WRITE_DESCRIPTION.length).toBeLessThanOrEqual(600);
    expect(CHARACTER_PRESET_WRITE_DEF.targetScenes!({} as any, {} as any)).toEqual([]);
    const schema = CHARACTER_PRESET_WRITE_DEF.inputSchema as any;
    expect(schema.required).toEqual(['revision']);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.presets.items.additionalProperties).toBe(false);
    expect(JSON.stringify(schema)).not.toMatch(/\$ref|oneOf|anyOf|nullable/);
  });
});

describe('읽지 않고 새로 만들기(개요의 createRevision — 2026-12-14 토큰 줄이기)', () => {
  test('새 프리셋은 목록을 읽지 않고 만들지만, 이미 있는 이름이면 읽지 않은 프리셋을 고치지 않고 거절한다', async () => {
    const { s } = makeSession();
    const deps = depsWith(makeService());
    const mark = createRevisionOf(s);
    const made = await call(deps, { revision: mark, presets: [{ name: 'N', characterPrompt: 'new girl' }], apply: ['N'] });
    expect(made.isError).toBeFalsy();
    expect(names(s)).toContain('N');
    const before = json(s);
    // 「A」는 이미 있다 — 표식으로는 편집이 되지 않는다(조용한 덮어쓰기 방지)
    const edit = await call(deps, { revision: mark, presets: [{ name: 'A', characterPrompt: 'overwritten' }] });
    expect(edit.isError).toBe(true);
    expect(text(edit)).toContain(CREATE_REVISION_NOT_ADD_ONLY);
    // 순서 바꾸기도 읽은 번호가 있어야 한다
    expect((await call(deps, { revision: mark, order: ['N', 'C', 'B', 'A'] })).isError).toBe(true);
    expect(json(s)).toBe(before);
  });

  test('골라 읽기: 이름만 읽거나 이름을 지정해 읽어도 번호는 목록 전체 기준이라 쓰기에 그대로 쓴다', async () => {
    const { s } = makeSession();
    const deps = depsWith(makeService());
    const full = await read(deps);
    const namesOnly = data(await runAgentTool('preset_read', { characterPresets: true, names_only: true }, deps));
    expect(namesOnly.characterPresets.map((p: any) => p.name)).toEqual(['A', 'B', 'C']);
    expect(JSON.stringify(namesOnly)).not.toContain('bad hands');
    const one = data(await runAgentTool('preset_read', { characterPresets: true, character_names: ['B', '없는것'] }, deps));
    expect(one.characterPresets.map((p: any) => p.name)).toEqual(['B']);
    expect(one.notFound).toEqual(['없는것']);
    expect([namesOnly.revision, one.revision]).toEqual([full.revision, full.revision]);
    expect((await call(deps, { revision: one.revision, presets: [{ name: 'B', characterPrompt: 'edited' }] })).isError).toBeFalsy();
    expect(s.characterPresets.get('B')!.characterPrompt).toBe('edited');
  });
});
