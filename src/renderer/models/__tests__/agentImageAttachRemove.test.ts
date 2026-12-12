// AI 에이전트 — image_attach 의 빼기(2026-12-12 사용자 결정): remove_references·remove_vibes.
//   · 입력: 번호 정수·{ index } 꼴 / 같은 번호 두 번·edit 와 겹침·음수·빈 배열 거부 / 빼기만 있는 호출
//   · 실행: 캐릭터 프리셋·공용 설정에서 빼기(여러 개) = 되돌리기 1항목, 되돌리기 한 번에 처음과 같음 / 처리 순서 고치기 → 빼기 → 더하기 /
//     공용 설정은 살아 있는 배열을 지킴 / 이 호출로 뺀 켜진 레퍼런스는 V4.5 바이브 잠금에 세지 않음
//   · 거부: 목록 밖 번호·공용 설정의 fromPreset 항목(화면은 삭제 대신 프리셋 해제) — 아무것도 바뀌지 않음
//   · 계획 모드 미리보기 / 파일을 지우는 호출이 없음(이미지 파일·인코딩 캐시는 남음) / 되돌리기 이름표

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
    readExternalImage: jest.fn(),
    existFile: jest.fn(async () => true),
    readDataFile: jest.fn(),
    deleteFile: jest.fn(async () => {}),
    trashFile: jest.fn(async () => {}),
  },
  gameService: { getOutputs: (_s: unknown, sc: { imageMap: string[] }) => [...(sc.imageMap ?? [])] },
  imageService: { storeVibeImage: jest.fn(), storeReferenceImageWithSize: jest.fn() },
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

import { CharacterPreset, PromptPiece, ReferenceItem, Scene, Session, VibeItem } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { resetEditingScenesForTest } from '../sceneEditingRegistry';
import { appliedCharacterPresetNamesOf } from '../appliedCharacterPreset';
import { assignAttachedImagesForAgent } from '../agentImageAttachApp';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction } from '../agent/agentEndpoint';
import { IMAGE_ATTACH_CLEAR_NOTE, IMAGE_ATTACH_DESCRIPTION, IMAGE_ATTACH_REMOVE_NOTE, parseImageAttach } from '../agent/agentImageAttach';
import type { AgentImageReadOutcome, AgentReferenceModel, AgentWriteOps } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';
import { ModelVersion } from '../../backends/imageGen';
import { referenceEditorSpec } from '../referenceEditorSpec';
import { vibeEditorSpec } from '../vibeEditorSpec';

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

function modelOf(version: string, supported = true): AgentReferenceModel {
  const ref = referenceEditorSpec(version);
  const vibe = vibeEditorSpec(version);
  return { version, supported, outfit: ref.outfit, strengthMax: ref.strengthMax, vibe: { ...vibe } };
}
const V45 = modelOf(ModelVersion.V4_5);
const V5 = modelOf(ModelVersion.V5);

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

const ref = (path: string, extra: Record<string, unknown> = {}) =>
  ReferenceItem.fromJSON({ path, info: 1, strength: 0.6, fidelity: 1, referenceType: 'character', ...extra } as any);
const vibeOf = (path: string) => VibeItem.fromJSON({ path, info: 1, strength: 0.6 } as any);

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-image-attach-remove';
  const base = svc.buildPreset('SDImageGen');
  base.name = '기본';
  s.presets = new Map<string, any[]>([['SDImageGen', [base]], ['SDI2I', []]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const a = new CharacterPreset();
  a.name = 'A';
  a.characterPrompt = 'A girl';
  a.characterReferences = [ref('r0.png'), ref('r1.png'), ref('r2.png')];
  a.vibes = [vibeOf('v0.png'), vibeOf('v1.png')];
  s.addCharacterPreset(a);
  const sc = new Scene();
  sc.name = '씬1';
  sc.slots = [[PromptPiece.fromJSON({ prompt: 'a', characterPrompts: [], enabled: true, id: '씬1-1' } as any)]];
  sc.imageMap = ['s1.png'];
  s.addScene(sc);
  appStateMock.curSession = s;
  appStateMock.characterPresetsOpen = false;
  index.cyclingSessionService = { state: 'idle' };
  return { s, a, shared: s.presetShareds.get('SDImageGen') };
}

const okRead = (key: string): AgentImageReadOutcome => ({ ok: true, base64: `B64:${key}`, bytes: 1234, width: 640, height: 480, format: 'png' });

function depsWith(service: UndoService, model: AgentReferenceModel = V45, recs?: AgentActivityRecord[]) {
  const reads: string[] = [];
  const stores: string[] = [];
  let seq = 0;
  const base = agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) });
  const writer: AgentWriteOps = {
    ...base,
    imageAttachModel: async () => model,
    imageAttachRead: async (path) => {
      reads.push(path);
      return okRead(path);
    },
    imageAttachReadOutput: async (_session, scene, name) => {
      reads.push(`${scene.name}/${name}`);
      return okRead(name);
    },
    imageAttachStore: async (_session, kind, b64) => {
      stores.push(`${kind}:${b64}`);
      seq += 1;
      return kind === 'reference' ? { path: `refnew_${seq}.png`, srcWidth: 640, srcHeight: 480 } : { path: `vibenew_${seq}.png`, srcWidth: 0, srcHeight: 0 };
    },
  };
  const deps: AgentReadDeps = { ...agentRuntimeDeps(), writer };
  return { deps, reads, stores };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, 'image_attach', args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

const listRev = async (deps: AgentReadDeps) => data(await runAgentTool('preset_detail', { characterPresets: true }, deps)).revision as string;
const presetRev = async (deps: AgentReadDeps) => data(await runAgentTool('preset_detail', {}, deps)).revision as string;
const json = (s: Session) =>
  JSON.stringify({ p: Array.from(s.characterPresets.entries()).map(([k, v]) => [k, v.toJSON()]), sh: s.presetShareds.get('SDImageGen') });
const paths = (list: { path: string }[]) => list.map((x) => x.path);

/** 파일을 지우거나 옮기는 호출이 하나도 없었는가 */
function expectNoFileRemoval() {
  expect(index.backend.deleteFile).not.toHaveBeenCalled();
  expect(index.backend.trashFile).not.toHaveBeenCalled();
}

beforeEach(() => {
  index.sessionService.entries = new Map();
  index.backend.deleteFile.mockClear();
  index.backend.trashFile.mockClear();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

// ── 1. 입력 ──

describe('입력', () => {
  test('번호 정수와 { index } 꼴, 빼기만 있는 호출도 통과', () => {
    expect(parseImageAttach({ revision: 'r', remove_references: [2, { index: 0 }] })).toEqual({
      revision: 'r',
      addReferences: [],
      removeReferences: [2, 0],
    });
    expect(parseImageAttach({ revision: 'r', character_preset: 'A', remove_vibes: [1] }).removeVibes).toEqual([1]);
    // 다른 번호면 고치기와 함께 통과
    expect(() => parseImageAttach({ revision: 'r', edit_references: [{ index: 1, strength: 0.3 }], remove_references: [0] })).not.toThrow();
  });

  test('거부: 같은 번호 두 번·고치기와 겹침(레퍼런스·바이브)·음수·소수·문자열·빈 배열', () => {
    const p = (extra: Record<string, unknown>) => () => parseImageAttach({ revision: 'r', ...extra });
    expect(p({ remove_references: [1, 1] })).toThrow('같은 번호(1)');
    expect(p({ remove_vibes: [0, { index: 0 }] })).toThrow('같은 번호(0)');
    expect(p({ edit_references: [{ index: 2, enabled: false }], remove_references: [2] })).toThrow('edit_references 와 remove_references');
    expect(p({ edit_vibes: [{ index: 0, info: 0.5 }], remove_vibes: [0] })).toThrow('edit_vibes 와 remove_vibes');
    expect(p({ remove_references: [-1] })).toThrow('remove_references[0]');
    expect(p({ remove_references: [0.5] })).toThrow('0 이상의 정수');
    expect(p({ remove_vibes: ['0'] })).toThrow('remove_vibes[0]');
    expect(p({ remove_vibes: [{ index: 0, strength: 1 }] })).toThrow('remove_vibes[0]');
    expect(p({ remove_references: [] })).toThrow('1개 이상');
  });

  test('설명: 빼기 문장이 있고 「빼지는 못합니다」는 없음, 600자 이하', () => {
    expect(IMAGE_ATTACH_DESCRIPTION.length).toBeLessThanOrEqual(600);
    expect(IMAGE_ATTACH_DESCRIPTION).not.toContain('빼지는 못합니다');
    for (const phrase of ['remove_references·remove_vibes', '파일은 남음', '고치기→빼기→더하기', '같은 번호를 고치고 빼면 거부']) {
      expect(IMAGE_ATTACH_DESCRIPTION).toContain(phrase);
    }
  });
});

// ── 2. 캐릭터 프리셋 ──

describe('캐릭터 프리셋', () => {
  test('레퍼런스 여럿·바이브 빼기 + 고치기 + 더하기 = 되돌리기 1항목, 순서 고치기 → 빼기 → 더하기, 되돌리기 한 번에 처음과 같음', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const { deps, reads } = depsWith(service, V45, recs);
    const keep = a.characterReferences[1];
    const before = json(s);
    const r = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      edit_references: [{ index: 1, strength: 0.3 }],
      remove_references: [0, 2],
      add_references: ['C:\\n.png'],
      remove_vibes: [1],
    });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual(['C:\\n.png']);
    expect(paths(a.characterReferences)).toEqual(['r1.png', 'refnew_1.png']);
    expect(a.characterReferences[0]).toBe(keep);
    expect(keep.strength).toBe(0.3);
    expect(paths(a.vibes)).toEqual(['v0.png']);
    expect(data(r)).toMatchObject({
      removedReferences: [0, 2],
      removedVibes: [1],
      editedReferences: [{ index: 1, strength: 0.3 }],
      referenceCount: 2,
      vibeCount: 1,
    });
    expect(data(r).notes).toContain(IMAGE_ATTACH_REMOVE_NOTE);
    // 붙이는 것이 있으면 붙이기 이름표
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentImageAttachPreset('A')]);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'image_attach', changedCount: 5 });
    expectNoFileRemoval();
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('빼기만: 파일을 읽지도 저장하지도 않고, 이름표는 빼기, 되돌리면 같은 항목(같은 경로)이 돌아옴', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const { deps, reads, stores } = depsWith(service, V5);
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', remove_references: [1] });
    expect(r.isError ? text(r) : '').toBe('');
    expect(reads).toEqual([]);
    expect(stores).toEqual([]);
    expect(paths(a.characterReferences)).toEqual(['r0.png', 'r2.png']);
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentImageRemovePreset('레퍼런스', 'A')]);
    // 결과의 개정 번호 = 뺀 뒤 읽기의 번호
    expect(data(r).revision).toBe(await listRev(deps));
    expectNoFileRemoval();
    await service.undo(s);
    expect(json(s)).toBe(before);
    // 되돌리기는 캐릭터 상태를 통째로 돌려놓는다(프리셋 객체가 바뀜) — 다시 찾는다
    expect(paths(s.getCharacterPreset('A')!.characterReferences)).toEqual(['r0.png', 'r1.png', 'r2.png']);
  });

  test('거부: 목록 밖 번호(레퍼런스·바이브) — 칸별 사유, 아무것도 바뀌지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', remove_references: [3], remove_vibes: [0, 5] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('remove_references[0]');
    expect(text(r)).toContain('3 번 레퍼런스가 없습니다');
    expect(text(r)).toContain('remove_vibes[1]');
    expect(text(r)).not.toContain('remove_vibes[0]');
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('계획 모드: 미리보기에 뺄 번호, 바뀌지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', remove_references: [0], remove_vibes: [0] }, 'plan');
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ preview: true, removeReferences: [0], removeVibes: [0] });
    expect(data(r).notes).toContain(IMAGE_ATTACH_REMOVE_NOTE);
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

// ── 3. 공용 설정 ──

describe('공용 설정', () => {
  test('레퍼런스·바이브 빼기 = 되돌리기 1항목, 살아 있는 배열을 지킴, 이 호출로 뺀 켜진 레퍼런스는 바이브 잠금에 세지 않음', async () => {
    const { s, shared } = makeSession();
    shared.characterReferences = [ref('sr0.png'), ref('sr1.png', { enabled: false })];
    shared.vibes = [vibeOf('sv0.png'), vibeOf('sv1.png')];
    const refList = shared.characterReferences;
    const vibeList = shared.vibes;
    const service = makeService();
    const { deps } = depsWith(service, V45);
    const before = json(s);
    // V4.5 는 켜진 레퍼런스(sr0)가 있으면 바이브 버튼이 잠김 — 같은 호출에서 그것을 빼면 통과
    const r = await call(deps, { revision: await presetRev(deps), remove_references: [0], remove_vibes: [1] });
    expect(r.isError).toBeFalsy();
    expect(shared.characterReferences).toBe(refList);
    expect(shared.vibes).toBe(vibeList);
    expect(paths(refList)).toEqual(['sr1.png']);
    expect(paths(vibeList)).toEqual(['sv0.png']);
    expect(data(r)).toMatchObject({ target: { kind: 'shared' }, removedReferences: [0], removedVibes: [1], referenceCount: 1, vibeCount: 1 });
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentImageRemove('레퍼런스·바이브', 2)]);
    expectNoFileRemoval();
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('바이브만 빼기 + 더하기: 남은 것 뒤에 새 항목, 이름표는 바이브 추가', async () => {
    const { s, shared } = makeSession();
    shared.vibes = [vibeOf('sv0.png'), vibeOf('sv1.png'), vibeOf('sv2.png')];
    const service = makeService();
    const { deps } = depsWith(service, V45);
    const r = await call(deps, { revision: await presetRev(deps), remove_vibes: [0, 2], add_vibes: [{ scene: '씬1', name: 's1.png' }] });
    expect(r.isError).toBeFalsy();
    expect(paths(shared.vibes)).toEqual(['sv1.png', 'vibenew_1.png']);
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentVibeAdd(1)]);
  });

  test('거부: 캐릭터 프리셋 적용으로 실린 항목(fromPreset — 화면은 삭제 대신 프리셋 해제)·목록 밖 번호', async () => {
    const { s, shared } = makeSession();
    shared.characterReferences = [ref('sr0.png', { fromPreset: 'B' }), ref('sr1.png')];
    const v = vibeOf('sv0.png');
    v.fromPreset = 'B';
    shared.vibes = [v];
    const service = makeService();
    const { deps } = depsWith(service, modelOf(ModelVersion.V4_5));
    const before = json(s);
    const r = await call(deps, { revision: await presetRev(deps), remove_references: [0, 1], remove_vibes: [0] }, 'plan');
    expect(r.isError).toBe(true);
    // V4.5 의 켜진 레퍼런스(sr0 — fromPreset 이라 빼지 못함)가 남으므로 바이브는 잠김 사유
    expect(text(r)).toContain('「B」');
    expect(text(r)).toContain('unapply');
    expect(text(r)).toContain('remove_references[0]');
    const far = await call(deps, { revision: await presetRev(deps), remove_references: [9] });
    expect(far.isError).toBe(true);
    expect(text(far)).toContain('9 번 레퍼런스가 없습니다');
    // 바이브 잠금이 없는 모델(V4)에서 fromPreset 바이브 빼기
    const v4 = depsWith(service, { ...modelOf(ModelVersion.V4, false), blockReason: 'v4' as const });
    const vb = await call(v4.deps, { revision: await presetRev(v4.deps), remove_vibes: [0] });
    expect(vb.isError).toBe(true);
    expect(text(vb)).toContain('remove_vibes[0]');
    expect(text(vb)).toContain('unapply');
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

// ── 4. 앱 쪽 대입·이름표 ──

describe('대입(assignAttachedImagesForAgent)·이름표', () => {
  test('뺄 번호가 목록 밖이면 gone(바뀌지 않음), 파일 함수는 부르지 않음', () => {
    const { s, a } = makeSession();
    const service = makeService();
    const before = json(s);
    const out = assignAttachedImagesForAgent(
      s,
      { target: { kind: 'preset', name: 'A' }, references: [], modelVersion: ModelVersion.V4_5, removeReferences: [7] },
      'x',
      { service },
    );
    expect(out).toEqual({ ok: false, reason: 'gone' });
    expect(json(s)).toBe(before);
    const ok = assignAttachedImagesForAgent(
      s,
      { target: { kind: 'preset', name: 'A' }, references: [], modelVersion: ModelVersion.V4_5, removeReferences: [0], removeVibes: [0] },
      'x',
      { service },
    );
    expect(ok).toMatchObject({ ok: true, referenceCount: 2, vibeCount: 1 });
    expect(paths(a.vibes)).toEqual(['v1.png']);
    expect(index.imageService.storeVibeImage).not.toHaveBeenCalled();
    expectNoFileRemoval();
  });

  test('이름표: 빼기만이면 빼기(고치기와 함께여도), 붙이는 것이 있으면 붙이기', () => {
    makeSession();
    const { deps } = depsWith(makeService());
    const label = (deps.writer as AgentWriteOps).undoLabels!.imageAttach!;
    expect(label('A', 0, 0, 0, 0, 1, 0)).toBe(UNDO_TEXT.agentImageRemovePreset('레퍼런스', 'A'));
    expect(label('A', 0, 1, 0, 0, 0, 2)).toBe(UNDO_TEXT.agentImageRemovePreset('바이브', 'A'));
    expect(label(null, 0, 0, 0, 0, 1, 2)).toBe(UNDO_TEXT.agentImageRemove('레퍼런스·바이브', 3));
    expect(label(null, 0, 0, 0, 0, 2, 0)).toBe('에이전트: 레퍼런스 빼기 2개');
    expect(label('A', 1, 0, 0, 0, 0, 0)).toBe(UNDO_TEXT.agentImageAttachPreset('A'));
  });
});

// ── 5. 대표 이미지 비우기(2026-12-12 — clear_representative_image) ──

describe('대표 이미지 비우기(clear_representative_image)', () => {
  test('입력: true 만, representative_image 와 함께 거부, 캐릭터 프리셋 전용, 이것만 있는 호출 통과', () => {
    expect(parseImageAttach({ revision: 'r', character_preset: 'A', clear_representative_image: true })).toMatchObject({
      characterPreset: 'A',
      clearRepresentativeImage: true,
    });
    const p = (extra: Record<string, unknown>) => () => parseImageAttach({ revision: 'r', ...extra });
    expect(p({ character_preset: 'A', clear_representative_image: false })).toThrow('true 만');
    expect(p({ character_preset: 'A', clear_representative_image: 'yes' })).toThrow('true 만');
    expect(p({ character_preset: 'A', clear_representative_image: true, representative_image: 'C:\\x.png' })).toThrow('함께 쓰지 않습니다');
    expect(p({ clear_representative_image: true })).toThrow('character_preset 과 함께만');
    // 아무 칸도 없을 때의 안내는 그대로(앞 부분) + 비우기 안내
    expect(p({ character_preset: 'A' })).toThrow('representative_image·add_references·edit_references·remove_references·add_vibes·edit_vibes·remove_vibes 중 하나 이상을 넣으세요');
    // 스키마 설명은 100자 이하, 도구 설명은 그대로 600자 이하
    const def = AGENT_ACTIONS.defs.find((d) => d.name === 'image_attach')!;
    const prop = (def.inputSchema as any).properties.clear_representative_image;
    expect(prop.type).toBe('boolean');
    expect(prop.description.length).toBeLessThanOrEqual(100);
    expect(IMAGE_ATTACH_DESCRIPTION.length).toBeLessThanOrEqual(600);
  });

  test('비우기만: 참조만 빈 글자로, 파일은 지우지 않음, 이름표는 비우기, 되돌리면 같은 이미지가 다시 붙음', async () => {
    const { s, a } = makeSession();
    a.representativeImage = 'rep.png';
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const { deps, reads, stores } = depsWith(service, V5, recs);
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', clear_representative_image: true });
    expect(r.isError ? text(r) : '').toBe('');
    expect(a.representativeImage).toBe('');
    expect(reads).toEqual([]);
    expect(stores).toEqual([]);
    expect(data(r)).toMatchObject({ representativeImageCleared: true });
    expect(data(r).notes).toContain(IMAGE_ATTACH_CLEAR_NOTE);
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentRepresentativeClear('A')]);
    expect(recs[0]).toMatchObject({ tool: 'image_attach', changedCount: 1 });
    expectNoFileRemoval();
    await service.undo(s);
    expect(json(s)).toBe(before);
    expect(s.getCharacterPreset('A')!.representativeImage).toBe('rep.png');
  });

  test('비우기 + 빼기 + 고치기 = 되돌리기 1항목(빼기 이름표에 대표 이미지), 되돌리기 한 번에 처음과 같음', async () => {
    const { s, a } = makeSession();
    a.representativeImage = 'rep.png';
    const service = makeService();
    const { deps } = depsWith(service, V45);
    const before = json(s);
    const r = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      clear_representative_image: true,
      edit_references: [{ index: 1, strength: 0.3 }],
      remove_references: [0],
    });
    expect(r.isError ? text(r) : '').toBe('');
    expect(a.representativeImage).toBe('');
    expect(paths(a.characterReferences)).toEqual(['r1.png', 'r2.png']);
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentImageRemovePreset('대표 이미지·레퍼런스', 'A')]);
    expectNoFileRemoval();
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('비우기 + 더하기 = 붙이기 이름표, 같은 기록 1항목', async () => {
    const { s, a } = makeSession();
    a.representativeImage = 'rep.png';
    const service = makeService();
    const { deps } = depsWith(service, V45);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', clear_representative_image: true, add_vibes: ['C:\\v.png'] });
    expect(r.isError ? text(r) : '').toBe('');
    expect(a.representativeImage).toBe('');
    expect(paths(a.vibes)).toEqual(['v0.png', 'v1.png', 'vibenew_1.png']);
    expect(service.entries(s).past).toHaveLength(1);
  });

  test('거부: 대표 이미지가 이미 없음(다른 칸이 맞아도 전부 거절), 계획 모드는 미리보기만', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', clear_representative_image: true, remove_references: [0] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('대표 이미지가 이미 없습니다');
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    a.representativeImage = 'rep.png';
    const pv = await call(deps, { revision: await listRev(deps), character_preset: 'A', clear_representative_image: true }, 'plan');
    expect(pv.isError).toBeFalsy();
    expect(data(pv)).toMatchObject({ preview: true, clearRepresentativeImage: true });
    expect(data(pv).notes).toContain(IMAGE_ATTACH_CLEAR_NOTE);
    expect(a.representativeImage).toBe('rep.png');
  });

  test('대입: 그사이 대표 이미지가 없어졌으면 gone(바뀌지 않음), 이름표 함수', () => {
    const { s, a } = makeSession();
    const service = makeService();
    const before = json(s);
    const req = { target: { kind: 'preset' as const, name: 'A' }, references: [], modelVersion: ModelVersion.V4_5, clearRepresentativeImage: true };
    expect(assignAttachedImagesForAgent(s, req, 'x', { service })).toEqual({ ok: false, reason: 'gone' });
    expect(json(s)).toBe(before);
    a.representativeImage = 'rep.png';
    expect(assignAttachedImagesForAgent(s, req, 'x', { service })).toMatchObject({ ok: true });
    expect(a.representativeImage).toBe('');
    expectNoFileRemoval();
    const { deps } = depsWith(makeService());
    const label = (deps.writer as AgentWriteOps).undoLabels!.imageAttach!;
    expect(label('A', 0, 0, 0, 0, 0, 0, true)).toBe('에이전트: 캐릭터 프리셋 대표 이미지 비우기: A');
    expect(label('A', 0, 0, 0, 0, 0, 1, true)).toBe(UNDO_TEXT.agentImageRemovePreset('대표 이미지·바이브', 'A'));
    expect(label('A', 1, 0, 0, 0, 0, 0, false)).toBe(UNDO_TEXT.agentImageAttachPreset('A'));
  });
});
