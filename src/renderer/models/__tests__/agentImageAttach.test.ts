// AI 에이전트 — image_attach(이미지 붙이기).
//   · 입력 거부 · 준비 단계 거부 전부(개정 번호·없는 프리셋·관리 창·순차 생성·공용 설정 조건·모델)
//   · 실제 Session·UndoService·실행기 배선(agentWriteRuntime → models/agentImageAttachApp): 대표 이미지 + 레퍼런스 2장 = 되돌리기 1항목,
//     되돌리기 한 번에 처음과 같음 / 공용 설정 레퍼런스 더하기 / 읽기 실패·이미지 아님·너무 큼이면 아무것도 바뀌지 않음 /
//     읽은 뒤·저장한 뒤 재확인 실패 / 계획 모드는 파일을 읽지 않음 / 개정 번호가 대표 이미지 갈아 끼움을 잡음
//   · 앱 파일: 읽기 검사(시그니처·디코드·크기)·모델 판정·저장 함수
// 읽기·저장·모델은 실행기의 imageAttachRead·imageAttachStore·imageAttachModel 을 갈아 끼워 넣는다(대입은 실제 앱 파일 그대로).

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
    readExternalImage: jest.fn(),
  },
  gameService: { getOutputs: () => [] },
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

import { CharacterPreset, ReferenceItem, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDImageGenEasyDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { resetEditingScenesForTest } from '../sceneEditingRegistry';
import { appliedCharacterPresetNamesOf } from '../appliedCharacterPreset';
import {
  assignAttachedImagesForAgent,
  readChatAttachmentForAgent,
  readImageFileForAgent,
  referenceModelForAgent,
  storeImageForAgent,
} from '../agentImageAttachApp';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps, runAgentTool } from '../agent/agentReadTools';
import { callEndpointAction, endpointToolList } from '../agent/agentEndpoint';
import { CHARACTER_PRESET_CYCLING, CHARACTER_PRESET_MANAGER_OPEN } from '../agent/agentCharacterPresetWrite';
import {
  IMAGE_ATTACH_ANLAS_NOTE,
  IMAGE_ATTACH_APPLIED_NOTE,
  IMAGE_ATTACH_CYCLING_SHARED,
  IMAGE_ATTACH_DEF,
  IMAGE_ATTACH_DESCRIPTION,
  IMAGE_ATTACH_EDIT_NO_MODEL,
  IMAGE_ATTACH_EDITS_MAX,
  IMAGE_ATTACH_ENABLE_NOTE,
  IMAGE_ATTACH_NO_CHANGE,
  IMAGE_ATTACH_MAX_BYTES,
  IMAGE_ATTACH_OPTIONS_NO_MODEL,
  IMAGE_ATTACH_PREVIEW_NOTE,
  READ_FAILED_HEAD,
  RECHECK_AFTER_STORE_HEAD,
  RECHECK_BEFORE_STORE_HEAD,
  STORE_FAILED_HEAD,
  parseImageAttach,
  IMAGE_ATTACH_ATTACHMENT_MISSING,
  IMAGE_ATTACH_ATTACHMENT_ONLY_IN_APP,
  imageSourceReadReasonText,
  sourceLabel,
  sourceView,
} from '../agent/agentImageAttach';
import { withAttachmentReader } from '../agent/agentChatAttachment';
import { ALL_OR_NOTHING_HEAD, REVISION_LIST_CHANGED } from '../agent/agentWriteShared';
import type { AgentImageReadOutcome, AgentReferenceModel, AgentWriteOps } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';
import { EXTERNAL_IMAGE_MAX_BYTES_CEILING } from '../../../main/externalImageRead';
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

// 의상·세기 상한은 화면과 같은 판정(referenceEditorSpec)의 값 — V4.5 와 V5 는 수를 박아 고정한다
// 바이브 사정(2026-12-10)도 화면과 같은 판정(vibeEditorSpec) — V4.5 는 수를 박아 고정한다
const V45: AgentReferenceModel = {
  version: ModelVersion.V4_5,
  supported: true,
  outfit: false,
  strengthMax: 2,
  vibe: { supported: true, exclusiveWithReferences: true },
};
const V5: AgentReferenceModel = {
  version: ModelVersion.V5,
  supported: true,
  outfit: true,
  strengthMax: 5,
  vibe: { supported: false, exclusiveWithReferences: false },
};
const specPart = (version: string) => {
  const spec = referenceEditorSpec(version);
  const vibe = vibeEditorSpec(version);
  return { outfit: spec.outfit, strengthMax: spec.strengthMax, vibe: { supported: vibe.supported, exclusiveWithReferences: vibe.exclusiveWithReferences } };
};
const V5M: AgentReferenceModel = { version: ModelVersion.V5Medium, supported: false, blockReason: 'v5-medium', ...specPart(ModelVersion.V5Medium) };
const V4: AgentReferenceModel = { version: ModelVersion.V4, supported: false, blockReason: 'v4', ...specPart(ModelVersion.V4) };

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
  Object.assign(p, extra);
  return p;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-image-attach';
  const base = svc.buildPreset('SDImageGen');
  base.name = '기본';
  s.presets = new Map<string, any[]>([['SDImageGen', [base]], ['SDI2I', []]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
  const ref = ReferenceItem.fromJSON({ path: 'ref_a.png', info: 1, strength: 0.6, fidelity: 1, referenceType: 'character' } as any);
  const a = preset('A', { characterReferences: [ref], representativeImage: 'rep_a.png' });
  const b = preset('B');
  s.addCharacterPreset(a);
  s.addCharacterPreset(b);
  appStateMock.curSession = s;
  appStateMock.characterPresetsOpen = false;
  index.cyclingSessionService = { state: 'idle' };
  return { s, a, b, base, ref };
}

interface Fakes {
  model?: AgentReferenceModel;
  read?: (path: string, maxBytes: number) => Promise<AgentImageReadOutcome>;
  store?: (session: unknown, kind: 'representative' | 'reference' | 'vibe', base64: string) => Promise<{ path: string; srcWidth: number; srcHeight: number }>;
}

const okRead = (path: string): AgentImageReadOutcome => ({ ok: true, base64: `B64:${path}`, bytes: 1234, width: 640, height: 480, format: 'png' });

function depsWith(service: UndoService, fakes: Fakes = {}, recs?: AgentActivityRecord[]) {
  const reads: string[] = [];
  const stores: string[] = [];
  let seq = 0;
  const base = agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) });
  const writer: AgentWriteOps = {
    ...base,
    imageAttachModel: async () => fakes.model ?? V45,
    imageAttachRead: async (path, maxBytes) => {
      reads.push(path);
      return fakes.read ? fakes.read(path, maxBytes) : okRead(path);
    },
    imageAttachStore: async (session, kind, b64) => {
      stores.push(`${kind}:${b64}`);
      if (fakes.store) return fakes.store(session, kind, b64);
      seq += 1;
      return kind === 'representative'
        ? { path: `vibe_${seq}.png`, srcWidth: 0, srcHeight: 0 }
        : { path: `refnew_${seq}.png`, srcWidth: 640, srcHeight: 480 };
    },
  };
  const deps: AgentReadDeps = { ...agentRuntimeDeps(), writer };
  return { deps, reads, stores };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, 'image_attach', args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

const listRev = async (deps: AgentReadDeps) => data(await runAgentTool('preset_read', { characterPresets: true }, deps)).revision as string;
const presetRev = async (deps: AgentReadDeps) => data(await runAgentTool('preset_read', {}, deps)).revision as string;
const json = (s: Session) =>
  JSON.stringify({ p: Array.from(s.characterPresets.entries()).map(([k, v]) => [k, v.toJSON()]), sh: s.presetShareds.get('SDImageGen') });

beforeEach(() => {
  index.sessionService.entries = new Map();
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

// ── 1. 입력 ──

describe('image_attach — 입력 검증', () => {
  test('거부: 둘 다 없음·대표 이미지만 공용·빈 배열·9장·긴 경로·같은 경로 두 번(대소문자·구분자 무시)·모르는 키', () => {
    expect(() => parseImageAttach({ revision: 'r' })).toThrow('하나 이상');
    expect(() => parseImageAttach({ revision: 'r', representative_image: 'C:\\a.png' })).toThrow('character_preset과 함께');
    expect(() => parseImageAttach({ revision: 'r', add_references: [] })).toThrow('1개 이상');
    expect(() => parseImageAttach({ revision: 'r', add_references: Array.from({ length: 9 }, (_, i) => `C:\\${i}.png`) })).toThrow('8개까지');
    expect(() => parseImageAttach({ revision: 'r', add_references: ['C:\\' + 'a'.repeat(1000) + '.png'] })).toThrow('1~1000자');
    expect(() => parseImageAttach({ revision: 'r', add_references: [''] })).toThrow('1~1000자');
    expect(() => parseImageAttach({ revision: 'r', add_references: [3] })).toThrow('{ path, referenceType?, strength? }');
    expect(() => parseImageAttach({ revision: 'r', add_references: [{}] })).toThrow('add_references[0].path');
    // type 은 생성 이미지의 씬 종류(2026-12-10) — 경로와 함께 주면 referenceType 으로 안내
    expect(() => parseImageAttach({ revision: 'r', add_references: [{ path: 'C:\\a.png', type: 'style' }] })).toThrow('referenceType에 넣으세요');
    expect(() => parseImageAttach({ revision: 'r', add_references: [{ path: 'C:\\a.png', kind: 'style' }] })).toThrow('모르는 칸 「kind」');
    expect(() => parseImageAttach({ revision: 'r', add_references: [{ path: 'C:\\a.png', referenceType: '의상' }] })).toThrow(
      'character·style·character&style·costume',
    );
    for (const bad of [-0.1, Number.NaN, '0.5']) {
      expect(() => parseImageAttach({ revision: 'r', add_references: [{ path: 'C:\\a.png', strength: bad }] })).toThrow('0 이상의 수');
    }
    // 레퍼런스끼리: 같은 경로(대소문자·구분자 무시) + 같은 종류만 거부
    expect(() => parseImageAttach({ revision: 'r', add_references: ['C:\\Pics\\a.png', 'c:/pics/A.PNG'] })).toThrow('같은 종류로 두 번');
    expect(() =>
      parseImageAttach({
        revision: 'r',
        add_references: [
          { path: 'C:\\a.png', referenceType: 'style' },
          { path: 'C:\\a.png', referenceType: 'style', strength: 1 },
        ],
      }),
    ).toThrow('같은 종류로 두 번');
    expect(() => parseImageAttach({ revision: 'r', add_references: ['C:\\a.png'], vibes: ['x'] })).toThrow();
    expect(() => parseImageAttach({ add_references: ['C:\\a.png'] })).toThrow('revision');
  });

  test('통과 모양', () => {
    expect(parseImageAttach({ revision: 'r', character_preset: 'A', representative_image: 'C:\\a.png' })).toEqual({
      revision: 'r',
      characterPreset: 'A',
      // 출처 객체(2026-12-10 — 경로 아니면 생성 이미지)
      representativeImage: { path: 'C:\\a.png' },
      addReferences: [],
    });
    // 경로 문자열(처음 모양)도 받는다 — { path } 와 같다
    expect(parseImageAttach({ revision: 'r', add_references: ['C:\\a.png', { path: 'C:\\b.webp' }] })).toEqual({
      revision: 'r',
      addReferences: [{ path: 'C:\\a.png' }, { path: 'C:\\b.webp' }],
    });
    // 종류·세기(세기는 소수 둘째 자리까지)
    expect(
      parseImageAttach({ revision: 'r', add_references: [{ path: 'C:\\a.png', referenceType: 'character&style', strength: 0.456 }] }).addReferences,
    ).toEqual([{ path: 'C:\\a.png', referenceType: 'character&style', strength: 0.46 }]);
    // 같은 그림을 대표 이미지와 레퍼런스 둘 다에, 레퍼런스끼리는 종류가 다르면
    expect(
      parseImageAttach({
        revision: 'r',
        character_preset: 'A',
        representative_image: 'C:\\Pics\\a.png',
        add_references: ['c:/pics/A.PNG', { path: 'C:\\Pics\\a.png', referenceType: 'costume' }],
      }).addReferences,
    ).toEqual([{ path: 'c:/pics/A.PNG' }, { path: 'C:\\Pics\\a.png', referenceType: 'costume' }]);
  });

  test('정의: 이름·종류·되돌리기·예외 없음·스키마·설명 길이·상한이 main의 천장과 같음', () => {
    expect(IMAGE_ATTACH_DEF).toMatchObject({ name: 'image_attach', title: '이미지 붙이기', kind: 'edit', humanConfirm: false, recovery: 'undo' });
    expect((IMAGE_ATTACH_DEF as any).exception).toBeUndefined();
    const schema = IMAGE_ATTACH_DEF.inputSchema as any;
    expect(schema.additionalProperties).toBe(false);
    // 변형 씬 갈래를 inpaint_image 로 떼어 낸 뒤(2026-12-12) revision 은 다시 스키마의 최상위 필수
    expect(schema.required).toEqual(['revision']);
    expect(() => IMAGE_ATTACH_DEF.parse({ add_references: ['C:\\a.png'] })).toThrow('revision');
    expect(Object.keys(schema.properties)).toEqual([
      'revision',
      'character_preset',
      'representative_image',
      'clear_representative_image', // 2026-12-12 대표 이미지 비우기
      'add_references',
      'edit_references',
      'remove_references',
      'add_vibes',
      'edit_vibes',
      'remove_vibes',
    ]);
    const edit = schema.properties.edit_references;
    expect(edit).toMatchObject({ type: 'array', minItems: 1, maxItems: IMAGE_ATTACH_EDITS_MAX });
    expect(edit.description.length).toBeLessThanOrEqual(100);
    expect(edit.items).toMatchObject({ type: 'object', required: ['index'], additionalProperties: false });
    expect(Object.keys(edit.items.properties)).toEqual(['index', 'referenceType', 'strength', 'enabled']);
    expect(JSON.stringify(schema)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    expect(IMAGE_ATTACH_DESCRIPTION.length).toBeLessThanOrEqual(600);
    const item = schema.properties.add_references.items;
    // 출처 = 경로 아니면 생성 이미지(2026-12-10) — 「둘 중 하나」는 파싱이 본다(스키마에 required·oneOf 없음)
    expect(item).toMatchObject({ type: 'object', additionalProperties: false });
    expect(item.required).toBeUndefined();
    expect(item.properties.type.enum).toEqual(['scene', 'inpaint']);
    expect(Object.keys(schema.properties.edit_vibes.items.properties)).toEqual(['index', 'strength', 'info']);
    for (const k of ['add_vibes', 'edit_vibes', 'edit_references']) expect(schema.properties[k].description.length).toBeLessThanOrEqual(100);
    expect(item.properties.referenceType.enum).toEqual(['character', 'style', 'character&style', 'costume']);
    for (const phrase of ['원본은 그대로', '절대 경로', 'PNG·JPEG·WebP', '20MB', '{scene, name, type?}', 'scene_read의 images', 'preset_read(characterPresets: true)', '공용 설정', '뒤에 더하고', '대표 이미지 교체', 'edit_references(종류·강도·켬끔)', 'edit_vibes(강도·정보 추출)', 'remove_references·remove_vibes는 목록에서만 뺌(파일은 남음)']) {
      expect(IMAGE_ATTACH_DESCRIPTION).toContain(phrase);
    }
    expect(IMAGE_ATTACH_MAX_BYTES).toBe(EXTERNAL_IMAGE_MAX_BYTES_CEILING);
    const listed = endpointToolList(AGENT_ACTIONS, 'desktop').tools.find((t: any) => t.name === 'image_attach') as any;
    expect(listed.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false });
  });
});

// ── 2. 실제 객체·실행기 ──

describe('image_attach — 캐릭터 프리셋', () => {
  test('대표 이미지 + 레퍼런스 2장 = 되돌리기 1항목, 되돌리기 한 번에 처음과 같다, 있던 레퍼런스는 그대로 앞에', async () => {
    const { s, a, b, ref } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const { deps, reads, stores } = depsWith(service, {}, recs);
    const before = json(s);
    const r = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      representative_image: 'C:\\pics\\rep.png',
      add_references: ['C:\\pics\\r1.png', 'C:\\pics\\r2.webp'],
    });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual(['C:\\pics\\rep.png', 'C:\\pics\\r1.png', 'C:\\pics\\r2.webp']);
    expect(stores).toEqual(['representative:B64:C:\\pics\\rep.png', 'reference:B64:C:\\pics\\r1.png', 'reference:B64:C:\\pics\\r2.webp']);
    expect(a.representativeImage).toBe('vibe_1.png');
    expect(a.characterReferences[0]).toBe(ref);
    expect(a.characterReferences.map((x) => x.path)).toEqual(['ref_a.png', 'refnew_2.png', 'refnew_3.png']);
    expect(a.characterReferences[1].toJSON()).toMatchObject({ info: 1, srcWidth: 640, srcHeight: 480 });
    // 붙일 때 원래 이름을 적는다(PC 파일 = 파일 이름만 — 폴더 경로는 적지 않음)
    expect(a.characterReferences.map((r) => r.srcName)).toEqual([undefined, 'r1.png', 'r2.webp']);
    expect(b.characterReferences).toEqual([]);
    const label = UNDO_TEXT.agentImageAttachPreset('A');
    expect(label).toBe('에이전트: 캐릭터 프리셋 이미지 붙이기: A');
    expect(service.entries(s).past.map((x) => x.label)).toEqual([label]);
    expect(data(r)).toMatchObject({
      ok: true,
      project: '프로젝트',
      target: { kind: 'character_preset', name: 'A' },
      representativeImage: { source: 'C:\\pics\\rep.png', width: 640, height: 480, bytes: 1234 },
      addedReferences: [
        { source: 'C:\\pics\\r1.png', width: 640, height: 480, bytes: 1234 },
        { source: 'C:\\pics\\r2.webp' },
      ],
      referenceCount: 3,
      revision: await listRev(deps),
      undo: { label },
      notes: [IMAGE_ATTACH_ANLAS_NOTE],
    });
    expect(typeof data(r).addedReferences[0].referenceType).toBe('string');
    expect(typeof data(r).addedReferences[0].strength).toBe('number');
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'image_attach', label, changedCount: 3, targets: ['A'] });
    const after = json(s);
    await service.undo(s);
    expect(json(s)).toBe(before);
    expect(s.characterPresets.get('A')!.representativeImage).toBe('rep_a.png');
    await service.redo(s);
    expect(json(s)).toBe(after);
  });

  test('적용 중인 프리셋이면 notes에 적용분 안내, 모델이 레퍼런스를 받지 않아도 프리셋 안 레퍼런스는 막지 않음', async () => {
    const { s, a } = makeSession();
    appStateMock.applyCharacterPresetToSession(s, 'SDImageGen', a, 'character');
    const service = makeService();
    const { deps } = depsWith(service, { model: V4 });
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', add_references: ['C:\\r.png'] });
    expect(r.isError).toBeFalsy();
    expect(data(r).notes).toEqual([`「A」: ${IMAGE_ATTACH_APPLIED_NOTE}.`, IMAGE_ATTACH_ANLAS_NOTE]);
    const r2 = await call(deps, { revision: await listRev(deps), character_preset: 'B', representative_image: 'C:\\b.png' });
    expect(data(r2).notes).toBeUndefined();
  });

  test('준비 거부: 개정 번호·없는 프리셋·관리 창·순차 생성(일시정지 포함) — 파일을 읽지 않고 아무것도 바뀌지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps, reads } = depsWith(service);
    const before = json(s);
    const rev = await listRev(deps);
    const stale = await call(deps, { revision: (await presetRev(deps)), character_preset: 'A', add_references: ['C:\\r.png'] });
    expect(stale.isError).toBe(true);
    const gone = await call(deps, { revision: rev, character_preset: '없음', add_references: ['C:\\r.png'] });
    expect(text(gone)).toContain(ALL_OR_NOTHING_HEAD);
    expect(text(gone)).toContain('「없음」');
    appStateMock.characterPresetsOpen = true;
    const open = await call(deps, { revision: rev, character_preset: 'A', add_references: ['C:\\r.png'] });
    expect(text(open)).toContain(CHARACTER_PRESET_MANAGER_OPEN);
    appStateMock.characterPresetsOpen = false;
    for (const state of ['running', 'paused']) {
      index.cyclingSessionService = { state };
      const cyc = await call(deps, { revision: rev, character_preset: 'A', add_references: ['C:\\r.png'] });
      expect(text(cyc)).toContain(CHARACTER_PRESET_CYCLING);
    }
    index.cyclingSessionService = { state: 'idle' };
    expect(reads).toEqual([]);
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('개정 번호가 대표 이미지 갈아 끼움·레퍼런스 path 변경을 잡는다', async () => {
    const { a } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const rev = await listRev(deps);
    a.representativeImage = 'other.png';
    expect(await listRev(deps)).not.toBe(rev);
    const r = await call(deps, { revision: rev, character_preset: 'A', add_references: ['C:\\r.png'] });
    expect(text(r)).toContain(REVISION_LIST_CHANGED);
    const rev2 = await listRev(deps);
    a.characterReferences[0].path = 'swapped.png';
    expect(await listRev(deps)).not.toBe(rev2);
    // 읽기 결과에는 파일 이름을 내보내지 않는다
    const row = data(await runAgentTool('preset_read', { characterPresets: true }, deps)).characterPresets.find((p: any) => p.name === 'A');
    expect(JSON.stringify(row)).not.toMatch(/other\.png|swapped\.png/);
  });

  test('읽기 실패·이미지 아님·너무 큼이 하나라도 있으면 저장도 대입도 없고 칸별 사유', async () => {
    const { s } = makeSession();
    const service = makeService();
    const outcomes: Record<string, AgentImageReadOutcome> = {
      'C:\\rep.png': { ok: false, reason: 'missing' },
      'C:\\r1.png': { ok: false, reason: 'not-image', bytes: 10 },
      'C:\\r2.png': { ok: false, reason: 'too-large', bytes: 25 * 1024 * 1024 },
      'C:\\r3.png': okRead('C:\\r3.png'),
    };
    const { deps, reads, stores } = depsWith(service, { read: async (p, max) => (expect(max).toBe(IMAGE_ATTACH_MAX_BYTES), outcomes[p]) });
    const before = json(s);
    const r = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      representative_image: 'C:\\rep.png',
      add_references: ['C:\\r1.png', 'C:\\r2.png', 'C:\\r3.png'],
    });
    expect(r.isError).toBe(true);
    expect(reads).toHaveLength(4);
    expect(stores).toEqual([]);
    const t = text(r);
    expect(t).toContain(READ_FAILED_HEAD);
    expect(t).toContain('representative_image 「C:\\rep.png」: 그 경로에 파일이 없습니다');
    expect(t).toContain('add_references[0] 「C:\\r1.png」: 내용이 PNG·JPEG·WebP 이미지가 아닙니다');
    expect(t).toContain('add_references[1] 「C:\\r2.png」: 파일이 25.0MB 상한(20.0MB)을 넘습니다');
    expect(t).not.toContain('r3.png');
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('읽기 함수가 던져도 실패로 답하고 아무것도 바뀌지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service, { read: async () => { throw new Error('boom'); } });
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', add_references: ['C:\\r.png'] });
    expect(text(r)).toContain('파일을 읽지 못했습니다');
    expect(json(s)).toBe(before);
  });

  test('읽는 사이 사람이 고치면 저장하지 않음(재확인 1), 저장하는 사이 바뀌면 대입하지 않음(재확인 2 — 파일은 남음)', async () => {
    const { s, b } = makeSession();
    const service = makeService();
    const one = depsWith(service, {
      read: async (p) => {
        b.characterPrompt = '사용자가 고침';
        return okRead(p);
      },
    });
    const r1 = await call(one.deps, { revision: await listRev(one.deps), character_preset: 'A', add_references: ['C:\\r.png'] });
    expect(text(r1)).toContain(RECHECK_BEFORE_STORE_HEAD);
    expect(text(r1)).toContain(REVISION_LIST_CHANGED);
    expect(one.stores).toEqual([]);
    const before = json(s);
    const two = depsWith(service, {
      store: async (_s, kind) => {
        appStateMock.characterPresetsOpen = true;
        return { path: 'x.png', srcWidth: 1, srcHeight: 1, kind } as any;
      },
    });
    const r2 = await call(two.deps, { revision: await listRev(two.deps), character_preset: 'A', add_references: ['C:\\r.png'] });
    appStateMock.characterPresetsOpen = false;
    expect(text(r2)).toContain(RECHECK_AFTER_STORE_HEAD);
    expect(text(r2)).toContain(CHARACTER_PRESET_MANAGER_OPEN);
    expect(data(r2).filesLeft).toBe(true);
    expect(two.stores).toHaveLength(1);
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('저장 중 두 번째가 실패하면 대입 없음 + 이미 저장한 파일이 남는다고 답함', async () => {
    const { s } = makeSession();
    const service = makeService();
    let n = 0;
    const { deps } = depsWith(service, {
      store: async () => {
        n += 1;
        if (n === 2) throw new Error('disk full');
        return { path: `p${n}.png`, srcWidth: 1, srcHeight: 1 };
      },
    });
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', add_references: ['C:\\r1.png', 'C:\\r2.png'] });
    expect(text(r)).toContain(STORE_FAILED_HEAD);
    expect(text(r)).toContain('disk full');
    expect(data(r).filesLeft).toBe(true);
    expect(json(s)).toBe(before);
  });

  test('계획 모드는 파일을 읽지 않고 아무것도 바꾸지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps, reads, stores } = depsWith(service);
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', representative_image: 'C:\\rep.png' }, 'plan');
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ preview: true, target: { kind: 'character_preset', name: 'A' }, representativeImage: 'C:\\rep.png' });
    expect(data(r).notes[0]).toBe(IMAGE_ATTACH_PREVIEW_NOTE);
    expect(reads).toEqual([]);
    expect(stores).toEqual([]);
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

describe('image_attach — 공용 설정 레퍼런스', () => {
  test('더하기 = 되돌리기 1항목, 기본값은 화면과 같은 계열 기본값, 되돌리면 처음과 같음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const shared = s.presetShareds.get('SDImageGen');
    const old = ReferenceItem.fromJSON({ path: 'm.png', info: 1, strength: 1, fidelity: 1, referenceType: 'character' } as any);
    shared.characterReferences = [old];
    const before = json(s);
    const r = await call(deps, { revision: await presetRev(deps), add_references: ['C:\\r1.png', 'C:\\r2.png'] });
    expect(r.isError).toBeFalsy();
    expect(shared.characterReferences[0]).toBe(old);
    expect(shared.characterReferences.map((x: any) => x.path)).toEqual(['m.png', 'refnew_1.png', 'refnew_2.png']);
    const label = UNDO_TEXT.agentReferenceAdd(2);
    expect(label).toBe('에이전트: 레퍼런스 추가 2장');
    expect(service.entries(s).past.map((x) => x.label)).toEqual([label]);
    expect(data(r)).toMatchObject({ target: { kind: 'shared', workflow: 'SDImageGen' }, referenceCount: 3, revision: await presetRev(deps), notes: [IMAGE_ATTACH_ANLAS_NOTE] });
    expect(data(r).addedReferences[0]).toMatchObject({ referenceType: 'character', strength: shared.characterReferences[1].strength });
    await service.undo(s);
    expect(json(s)).toBe(before);
  });

  test('모델이 레퍼런스를 받지 않으면 모델별 사유로 거부(V5 Medium·V4), 순차 생성 중 거부, 변형 작업 종류 거부', async () => {
    const { s } = makeSession();
    const service = makeService();
    const before = json(s);
    for (const [model, phrase] of [
      [V5M, 'V5 Full(High)·Curated에서만'],
      [V4, 'V4 계열'],
    ] as const) {
      const { deps, reads } = depsWith(service, { model });
      const r = await call(deps, { revision: await presetRev(deps), add_references: ['C:\\r.png'] });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain(phrase);
      expect(text(r)).toContain('레퍼런스 버튼이 잠겨');
      expect(reads).toEqual([]);
    }
    const { deps } = depsWith(service);
    index.cyclingSessionService = { state: 'paused' };
    const cyc = await call(deps, { revision: await presetRev(deps), add_references: ['C:\\r.png'] });
    expect(text(cyc)).toContain(IMAGE_ATTACH_CYCLING_SHARED);
    index.cyclingSessionService = { state: 'idle' };
    const rev = await presetRev(deps);
    s.selectedWorkflow = { workflowType: 'SDI2I' };
    const i2i = await call(deps, { revision: rev, add_references: ['C:\\r.png'] });
    expect(text(i2i)).toContain('레퍼런스 칸이 없습니다');
    s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '기본' };
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('종류·세기를 준 항목은 그 값, 안 준 항목은 기본값 — 캐릭터 프리셋과 공용 설정 모두', async () => {
    const { s, a } = makeSession();
    const service = makeService();
    const { deps, reads } = depsWith(service, { model: V5 });
    const shared = s.presetShareds.get('SDImageGen');
    const r = await call(deps, {
      revision: await presetRev(deps),
      add_references: [{ path: 'C:\\r1.png', referenceType: 'costume', strength: 2.5 }, 'C:\\r2.png', { path: 'C:\\r1.png', referenceType: 'style' }],
    });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual(['C:\\r1.png', 'C:\\r2.png', 'C:\\r1.png']);
    const added = shared.characterReferences;
    expect(added).toHaveLength(3);
    expect(added[0]).toMatchObject({ referenceType: 'costume', strength: 2.5 });
    expect(added[2].referenceType).toBe('style');
    expect(added[2].strength).toBe(added[1].strength);
    expect(data(r).addedReferences.map((x: any) => x.referenceType)).toEqual(['costume', added[1].referenceType, 'style']);
    expect(data(r).addedReferences[0].strength).toBe(2.5);
    await service.undo(s);
    expect(shared.characterReferences).toHaveLength(0);
    // 캐릭터 프리셋: 대표 이미지와 같은 파일을 레퍼런스로도
    const p = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      representative_image: 'C:\\same.png',
      add_references: [{ path: 'C:\\same.png', referenceType: 'character&style', strength: 0.3 }],
    });
    expect(p.isError).toBeFalsy();
    expect(a.characterReferences).toHaveLength(2);
    expect(a.characterReferences[1]).toMatchObject({ referenceType: 'character&style', strength: 0.3 });
    expect(a.representativeImage).not.toBe('rep_a.png');
  });

  test('의상은 받는 모델에서만, 세기는 모델 상한까지 — 파일을 읽기 전에 거부(두 대상 모두)', async () => {
    const { s } = makeSession();
    const service = makeService();
    const before = json(s);
    const { deps, reads } = depsWith(service); // V4.5: 의상 없음·상한 2
    const costume = await call(deps, { revision: await presetRev(deps), add_references: [{ path: 'C:\\r.png', referenceType: 'costume' }] });
    expect(costume.isError).toBe(true);
    expect(text(costume)).toContain('add_references[0].referenceType');
    expect(text(costume)).toContain('의상(costume) 레퍼런스를 받지 않습니다');
    const strong = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      add_references: ['C:\\ok.png', { path: 'C:\\r.png', strength: 2.5 }],
    });
    expect(strong.isError).toBe(true);
    expect(text(strong)).toContain('add_references[1].strength');
    expect(text(strong)).toContain('강도 상한 2를 넘습니다');
    // 상한 그대로는 통과
    const edge = await call(deps, { revision: await presetRev(deps), add_references: [{ path: 'C:\\r.png', strength: 2 }] }, 'plan');
    expect(edge.isError).toBeFalsy();
    expect(reads).toEqual([]);
    expect(json(s)).toBe(before);
    // 모델을 못 읽었는데 종류·세기를 줬으면 캐릭터 프리셋 대상도 거부(안 줬으면 종전대로 통과)
    const noModel = depsWith(service);
    (noModel.deps.writer as any).imageAttachModel = async () => {
      throw new Error('x');
    };
    const refused = await call(noModel.deps, {
      revision: await listRev(noModel.deps),
      character_preset: 'A',
      add_references: [{ path: 'C:\\r.png', referenceType: 'style' }],
    });
    expect(text(refused)).toContain(IMAGE_ATTACH_OPTIONS_NO_MODEL);
    const plain = await call(noModel.deps, { revision: await listRev(noModel.deps), character_preset: 'A', add_references: ['C:\\r.png'] }, 'plan');
    expect(plain.isError).toBeFalsy();
  });

  test('관리 창이 열려 있어도 공용 설정은 막지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const rev = await presetRev(deps);
    appStateMock.characterPresetsOpen = true;
    const ok = await call(deps, { revision: rev, add_references: ['C:\\r.png'] });
    expect(ok.isError).toBeFalsy();
    appStateMock.characterPresetsOpen = false;
    expect(s.presetShareds.get('SDImageGen').characterReferences).toHaveLength(1);
  });
});

// ── 2-2. edit_references(이미 붙은 레퍼런스의 종류·세기·켬끔 고치기) ──

describe('image_attach — edit_references 입력', () => {
  test('거부: 빈 배열·상한 초과·객체 아님·모르는 칸·index 꼴·enabled 꼴·고칠 칸 없음·같은 index 두 번·세기 음수', () => {
    const p = (edit: unknown) => () => parseImageAttach({ revision: 'r', edit_references: edit });
    expect(p([])).toThrow('1개 이상');
    expect(p(Array.from({ length: IMAGE_ATTACH_EDITS_MAX + 1 }, (_, i) => ({ index: i, enabled: true })))).toThrow(`${IMAGE_ATTACH_EDITS_MAX}개까지`);
    expect(p([3])).toThrow('{ index, referenceType?, strength?, enabled? }');
    expect(p([{ index: 0, path: 'x.png' }])).toThrow('모르는 칸 「path」');
    expect(p([{ index: 0, fidelity: 1 }])).toThrow('모르는 칸 「fidelity」');
    for (const bad of [-1, 1.5, '0', undefined]) expect(p([{ index: bad, enabled: true }])).toThrow('0 이상의 정수');
    expect(p([{ index: 0, enabled: 'yes' }])).toThrow('true·false');
    expect(p([{ index: 0 }])).toThrow('편집할 칸이 없습니다');
    expect(p([{ index: 0, strength: -0.5 }])).toThrow('0 이상의 수');
    expect(p([{ index: 0, referenceType: '의상' }])).toThrow('character·style·character&style·costume');
    expect(p([{ index: 1, enabled: true }, { index: 1, strength: 1 }])).toThrow('같은 index(1)를 두 번');
    // 셋 다 없으면 셋의 이름을 알린다
    expect(() => parseImageAttach({ revision: 'r' })).toThrow('representative_image·add_references·edit_references·remove_references·add_vibes·edit_vibes·remove_vibes 중 하나 이상');
  });

  test('통과: 파일 없이 고치기만, 세기는 소수 둘째 자리, 옛 모양 호출에는 칸이 생기지 않음', () => {
    expect(parseImageAttach({ revision: 'r', edit_references: [{ index: 0, referenceType: 'style', strength: 0.456, enabled: false }] })).toEqual({
      revision: 'r',
      addReferences: [],
      editReferences: [{ index: 0, referenceType: 'style', strength: 0.46, enabled: false }],
    });
    expect(parseImageAttach({ revision: 'r', add_references: ['C:\\a.png'] })).not.toHaveProperty('editReferences');
  });
});

describe('image_attach — edit_references 적용', () => {
  test('캐릭터 프리셋: 고치기만 = 파일을 읽지 않고 되돌리기 1항목, 종류를 바꾸면 같은 옷 지움, 되돌리면 처음과 같음', async () => {
    const { s, a, ref } = makeSession();
    ref.preferSameOutfit = true;
    ref.enabled = false;
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const { deps, reads, stores } = depsWith(service, { model: V5 }, recs);
    const before = json(s);
    const r = await call(deps, {
      revision: await listRev(deps),
      character_preset: 'A',
      edit_references: [{ index: 0, referenceType: 'style', strength: 3.2, enabled: true }],
    });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual([]);
    expect(stores).toEqual([]);
    expect(a.characterReferences[0]).toBe(ref);
    expect(ref).toMatchObject({ path: 'ref_a.png', referenceType: 'style', strength: 3.2, enabled: true });
    expect(ref.preferSameOutfit).toBeUndefined();
    const label = UNDO_TEXT.agentReferenceEditPreset('A');
    expect(label).toBe('에이전트: 캐릭터 프리셋 레퍼런스 편집: A');
    expect(service.entries(s).past.map((x) => x.label)).toEqual([label]);
    expect(data(r)).toMatchObject({
      ok: true,
      target: { kind: 'character_preset', name: 'A' },
      editedReferences: [{ index: 0, referenceType: 'style', strength: 3.2, enabled: true }],
      referenceCount: 1,
      revision: await listRev(deps),
      undo: { label },
      notes: [IMAGE_ATTACH_ENABLE_NOTE],
    });
    expect(data(r)).not.toHaveProperty('addedReferences');
    expect(recs[0]).toMatchObject({ tool: 'image_attach', label, changedCount: 1, targets: ['A'] });
    // 읽기가 고친 값을 보인다
    const row = data(await runAgentTool('preset_read', { characterPresets: true }, deps)).characterPresets.find((p: any) => p.name === 'A');
    expect(row.references).toEqual([{ index: 0, referenceType: 'style', strength: 3.2, enabled: true }]);
    await service.undo(s);
    expect(json(s)).toBe(before);
    expect(s.characterPresets.get('A')!.characterReferences[0].preferSameOutfit).toBe(true);
  });

  test('공용 설정: 고치기 + 붙이기가 한 호출 = 되돌리기 1항목, index는 더하기 전 목록, fromPreset 항목의 세기는 고침', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const shared = s.presetShareds.get('SDImageGen');
    const m0 = ReferenceItem.fromJSON({ path: 'm0.png', info: 1, strength: 1, fidelity: 1, referenceType: 'character' } as any);
    const m1 = ReferenceItem.fromJSON({ path: 'm1.png', info: 1, strength: 1, fidelity: 1, referenceType: 'character', fromPreset: 'A' } as any);
    shared.characterReferences = [m0, m1];
    // 공용 설정 읽기에 항목별 값(경로는 빼고)
    const read = data(await runAgentTool('preset_read', {}, deps));
    expect(read.values.shared.characterReferences).toEqual({
      omitted: 'references',
      count: 2,
      items: [
        { index: 0, referenceType: 'character', strength: 1, enabled: true },
        { index: 1, referenceType: 'character', strength: 1, enabled: true, fromPreset: 'A' },
      ],
    });
    expect(JSON.stringify(read)).not.toContain('m0.png');
    const before = json(s);
    const r = await call(deps, {
      revision: read.revision,
      add_references: ['C:\\r1.png'],
      edit_references: [
        { index: 0, enabled: false, strength: 0.5 },
        { index: 1, strength: 1.5, referenceType: 'style' },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect(shared.characterReferences.map((x: any) => x.path)).toEqual(['m0.png', 'm1.png', 'refnew_1.png']);
    expect(m0).toMatchObject({ enabled: false, strength: 0.5 });
    expect(m1).toMatchObject({ strength: 1.5, referenceType: 'style', enabled: true, fromPreset: 'A' });
    // 붙이는 것이 있으면 이름표는 붙이기
    expect(service.entries(s).past.map((x) => x.label)).toEqual([UNDO_TEXT.agentReferenceAdd(1)]);
    expect(data(r).editedReferences).toEqual([
      { index: 0, referenceType: 'character', strength: 0.5, enabled: false },
      { index: 1, referenceType: 'style', strength: 1.5, enabled: true },
    ]);
    // 켜는 편집이 없으면 켜기 안내 없음
    expect(data(r).notes).toEqual([IMAGE_ATTACH_ANLAS_NOTE]);
    expect(data(r).revision).toBe(await presetRev(deps));
    await service.undo(s);
    expect(json(s)).toBe(before);
    // 고치기만이면 「레퍼런스 값 변경 N개」
    const r2 = await call(deps, { revision: await presetRev(deps), edit_references: [{ index: 0, strength: 0.7 }] });
    expect(r2.isError).toBeFalsy();
    expect(service.entries(s).past.map((x) => x.label).slice(-1)).toEqual([UNDO_TEXT.agentReferenceEdit(1)]);
    expect(UNDO_TEXT.agentReferenceEdit(1)).toBe('에이전트: 레퍼런스 값 변경 1개');
  });

  test('준비 거부(전부 아니면 전무): 없는 번호·fromPreset 켬끔·의상·세기 상한 — 사유를 모두, 아무것도 바뀌지 않음', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service); // V4.5: 의상 없음·상한 2
    const shared = s.presetShareds.get('SDImageGen');
    shared.characterReferences = [
      ReferenceItem.fromJSON({ path: 'm0.png', info: 1, strength: 1, fidelity: 1, referenceType: 'character', fromPreset: 'A' } as any),
    ];
    const before = json(s);
    const r = await call(deps, {
      revision: await presetRev(deps),
      edit_references: [
        { index: 0, enabled: false, referenceType: 'costume', strength: 2.5 },
        { index: 4, strength: 1 },
      ],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(ALL_OR_NOTHING_HEAD);
    expect(t).toContain('edit_references[0].enabled');
    expect(t).toContain('character_preset_write의 unapply');
    expect(t).toContain('edit_references[0].referenceType');
    expect(t).toContain('의상(costume) 레퍼런스를 받지 않습니다');
    expect(t).toContain('edit_references[0].strength');
    expect(t).toContain('강도 상한 2를 넘습니다');
    expect(t).toContain('edit_references[1].index');
    expect(t).toContain('지금 1개(0~0)');
    // 캐릭터 프리셋의 빈 목록
    const empty = await call(deps, { revision: await listRev(deps), character_preset: 'B', edit_references: [{ index: 0, enabled: false }] });
    expect(text(empty)).toContain('이 목록에는 레퍼런스가 없습니다');
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('이미 의상인 항목은 의상을 받지 않는 모델에서도 그대로 둘 수 있음, 모델을 못 읽으면 종류·세기만 거부', async () => {
    const { s, ref } = makeSession();
    ref.referenceType = 'costume';
    const service = makeService();
    const { deps } = depsWith(service); // V4.5
    const ok = await call(deps, { revision: await listRev(deps), character_preset: 'A', edit_references: [{ index: 0, referenceType: 'costume', strength: 1 }] });
    expect(ok.isError).toBeFalsy();
    expect(ref).toMatchObject({ referenceType: 'costume', strength: 1 });
    const noModel = depsWith(service);
    (noModel.deps.writer as any).imageAttachModel = async () => {
      throw new Error('x');
    };
    const refused = await call(noModel.deps, { revision: await listRev(noModel.deps), character_preset: 'A', edit_references: [{ index: 0, strength: 0.3 }] });
    expect(text(refused)).toContain(IMAGE_ATTACH_EDIT_NO_MODEL);
    const toggled = await call(noModel.deps, { revision: await listRev(noModel.deps), character_preset: 'A', edit_references: [{ index: 0, enabled: false }] });
    expect(toggled.isError).toBeFalsy();
    expect(ref.enabled).toBe(false);
    expect(s.characterPresets.get('A')!.characterReferences[0]).toBe(ref);
  });

  test('준 값이 모두 지금 값과 같으면 바뀐 것 없음 — 대입을 부르지 않고 기록 없음, 미리보기도 같은 안내', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const assign = jest.spyOn(deps.writer as any, 'imageAttachAssign');
    const before = json(s);
    const args = { revision: await listRev(deps), character_preset: 'A', edit_references: [{ index: 0, referenceType: 'character', strength: 0.6, enabled: true }] };
    const r = await call(deps, args);
    expect(r.isError).toBeFalsy();
    expect(data(r)).toMatchObject({ ok: true, changed: false, note: IMAGE_ATTACH_NO_CHANGE, revision: args.revision });
    expect(assign).not.toHaveBeenCalled();
    expect(service.entries(s).past).toHaveLength(0);
    const pv = await call(deps, args, 'plan');
    expect(data(pv)).toMatchObject({ preview: true, editReferences: [] });
    expect(data(pv).notes).toEqual([IMAGE_ATTACH_NO_CHANGE]);
    expect(json(s)).toBe(before);
  });

  test('미리보기는 바뀌는 칸만 보이고 아무것도 바꾸지 않음, 끈 것을 켜면 Anlas 안내', async () => {
    const { s, ref } = makeSession();
    ref.enabled = false;
    const service = makeService();
    const { deps, reads } = depsWith(service);
    const before = json(s);
    const r = await call(
      deps,
      { revision: await listRev(deps), character_preset: 'A', edit_references: [{ index: 0, strength: 0.6, enabled: true }] },
      'plan',
    );
    expect(data(r)).toMatchObject({ preview: true, editReferences: [{ index: 0, enabled: true }] });
    expect(data(r).editReferences[0]).not.toHaveProperty('strength');
    expect(data(r).notes).toEqual([IMAGE_ATTACH_ENABLE_NOTE]);
    expect(reads).toEqual([]);
    expect(json(s)).toBe(before);
  });

  test('개정 번호가 사람의 세기·종류·켬끔 변경을 잡는다(캐릭터 프리셋 목록·공용 설정) — 낡은 편집은 거부', async () => {
    const { s, ref } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const list1 = await listRev(deps);
    ref.strength = 0.9;
    const list2 = await listRev(deps);
    expect(list2).not.toBe(list1);
    ref.referenceType = 'style';
    expect(await listRev(deps)).not.toBe(list2);
    const stale = await call(deps, { revision: list1, character_preset: 'A', edit_references: [{ index: 0, enabled: false }] });
    expect(text(stale)).toContain(REVISION_LIST_CHANGED);
    const shared = s.presetShareds.get('SDImageGen');
    const m = ReferenceItem.fromJSON({ path: 'm.png', info: 1, strength: 1, fidelity: 1, referenceType: 'character' } as any);
    shared.characterReferences = [m];
    const p1 = await presetRev(deps);
    m.enabled = false;
    expect(await presetRev(deps)).not.toBe(p1);
    const staleShared = await call(deps, { revision: p1, edit_references: [{ index: 0, strength: 0.5 }] });
    expect(staleShared.isError).toBe(true);
    expect(m.strength).toBe(1);
  });

  test('관리 창이 열려 있거나 순차 생성 중이면 캐릭터 프리셋 고치기도 거부', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const before = json(s);
    const rev = await listRev(deps);
    appStateMock.characterPresetsOpen = true;
    const open = await call(deps, { revision: rev, character_preset: 'A', edit_references: [{ index: 0, enabled: false }] });
    expect(text(open)).toContain(CHARACTER_PRESET_MANAGER_OPEN);
    appStateMock.characterPresetsOpen = false;
    index.cyclingSessionService = { state: 'running' };
    const cyc = await call(deps, { revision: rev, character_preset: 'A', edit_references: [{ index: 0, enabled: false }] });
    expect(text(cyc)).toContain(CHARACTER_PRESET_CYCLING);
    index.cyclingSessionService = { state: 'idle' };
    expect(json(s)).toBe(before);
  });
});

describe('assignAttachedImagesForAgent — 대상이 없거나 지금 창이 아니면 바꾸지 않음', () => {
  test('고칠 번호가 목록 밖이면 gone(아무것도 바뀌지 않음)', () => {
    const { s } = makeSession();
    const service = makeService();
    const before = json(s);
    const req = (target: any) => ({ target, references: [], modelVersion: ModelVersion.V4_5, edits: [{ index: 3, strength: 1 }] });
    expect(assignAttachedImagesForAgent(s, req({ kind: 'preset', name: 'A' }), 'L', { service })).toEqual({ ok: false, reason: 'gone' });
    expect(
      assignAttachedImagesForAgent(s, req({ kind: 'shared', workflowType: 'SDImageGen', field: 'characterReferences' }), 'L', { service }),
    ).toEqual({ ok: false, reason: 'gone' });
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('없는 프리셋 = gone, 공용 설정인데 지금 창이 아님 = not-current, 고른 작업 종류가 다름 = gone', () => {
    const { s } = makeSession();
    const service = makeService();
    const before = json(s);
    const refs = [{ path: 'n.png', srcWidth: 1, srcHeight: 1 }];
    expect(assignAttachedImagesForAgent(s, { target: { kind: 'preset', name: '없음' }, references: refs, modelVersion: ModelVersion.V4_5 }, 'L', { service })).toEqual({ ok: false, reason: 'gone' });
    expect(
      assignAttachedImagesForAgent(s, { target: { kind: 'shared', workflowType: 'SDImageGenEasy', field: 'characterReferences' }, references: refs, modelVersion: ModelVersion.V4_5 }, 'L', { service }),
    ).toEqual({ ok: false, reason: 'gone' });
    appStateMock.curSession = new Session();
    expect(
      assignAttachedImagesForAgent(s, { target: { kind: 'shared', workflowType: 'SDImageGen', field: 'characterReferences' }, references: refs, modelVersion: ModelVersion.V4_5 }, 'L', { service }),
    ).toEqual({ ok: false, reason: 'not-current' });
    appStateMock.curSession = s;
    expect(json(s)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
  });
});

// ── 3. 앱 파일 ──

const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
const JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]).toString('base64');
const WEBP_B64 = Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]).toString('base64');
const WAV_B64 = Buffer.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45]).toString('base64');

describe('agentImageAttachApp', () => {
  test('읽기: 시그니처 → 디코드(시그니처의 MIME) → 크기 1 이상', async () => {
    const decode = jest.fn(async (uri: string) => ({ width: 3, height: 2, uri }));
    const file = (base64: string) => async () => ({ ok: true as const, base64, bytes: 12 });
    expect(await readImageFileForAgent('C:\\a.png', 10, { readFile: file(PNG_B64), decode })).toEqual({
      ok: true,
      base64: PNG_B64,
      bytes: 12,
      width: 3,
      height: 2,
      format: 'png',
    });
    expect(decode.mock.calls[0][0].startsWith('data:image/png;base64,')).toBe(true);
    expect(await readImageFileForAgent('C:\\a.png', 10, { readFile: file(JPG_B64), decode })).toMatchObject({ ok: true, format: 'jpeg' });
    expect(decode.mock.calls[1][0].startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(await readImageFileForAgent('C:\\a.webp', 10, { readFile: file(WEBP_B64), decode })).toMatchObject({ ok: true, format: 'webp' });
    expect(await readImageFileForAgent('C:\\a.png', 10, { readFile: file(WAV_B64), decode })).toEqual({ ok: false, reason: 'not-image', bytes: 12 });
    expect(
      await readImageFileForAgent('C:\\a.png', 10, { readFile: file(PNG_B64), decode: async () => { throw new Error('x'); } }),
    ).toEqual({ ok: false, reason: 'decode-failed', bytes: 12 });
    expect(await readImageFileForAgent('C:\\a.png', 10, { readFile: file(PNG_B64), decode: async () => ({ width: 0, height: 5 }) })).toEqual({
      ok: false,
      reason: 'empty-size',
      bytes: 12,
    });
    expect(await readImageFileForAgent('C:\\a.png', 10, { readFile: async () => ({ ok: false, reason: 'too-large', bytes: 99 }), decode })).toEqual({
      ok: false,
      reason: 'too-large',
      bytes: 99,
    });
    expect(await readImageFileForAgent('C:\\a.png', 10, { readFile: async () => { throw new Error('ipc'); }, decode })).toEqual({ ok: false, reason: 'read-failed' });
  });

  test('대화에 붙인 이미지 읽기: 없음·상한 초과·이미지가 아님·읽기 실패를 가르고, 통과하면 바깥 파일과 같은 모양', async () => {
    const decode = jest.fn(async () => ({ width: 30, height: 20 }));
    const got = await readChatAttachmentForAgent(async () => ({ data: PNG_B64 }), 1000, { decode });
    expect(got).toMatchObject({ ok: true, base64: PNG_B64, width: 30, height: 20, format: 'png' });
    expect(await readChatAttachmentForAgent(async () => null, 1000, { decode })).toEqual({ ok: false, reason: 'missing' });
    expect(await readChatAttachmentForAgent(async () => ({ data: '' }), 1000, { decode })).toEqual({ ok: false, reason: 'missing' });
    expect(await readChatAttachmentForAgent(async () => ({ data: PNG_B64 }), 3, { decode })).toMatchObject({ ok: false, reason: 'too-large' });
    expect(await readChatAttachmentForAgent(async () => ({ data: WAV_B64 }), 1000, { decode })).toMatchObject({ ok: false, reason: 'not-image' });
    expect(
      await readChatAttachmentForAgent(
        async () => {
          throw new Error('ipc');
        },
        1000,
        { decode },
      ),
    ).toEqual({ ok: false, reason: 'read-failed' });
  });

  test('읽기 기본값은 backend.readExternalImage', async () => {
    index.backend.readExternalImage.mockResolvedValueOnce({ ok: false, reason: 'network' });
    expect(await readImageFileForAgent('\\\\srv\\a.png', 5)).toEqual({ ok: false, reason: 'network' });
    expect(index.backend.readExternalImage).toHaveBeenCalledWith('\\\\srv\\a.png', 5);
  });

  test('모델: 설정 값 그대로, 못 읽으면 V4.5', async () => {
    expect(await referenceModelForAgent(async () => ModelVersion.V5Medium)).toEqual(V5M);
    expect(await referenceModelForAgent(async () => ModelVersion.V4)).toEqual(V4);
    expect(await referenceModelForAgent(async () => ModelVersion.V5)).toEqual(V5);
    expect(await referenceModelForAgent(async () => { throw new Error('x'); })).toEqual(V45);
  });

  test('저장: 대표 이미지 = storeVibeImage(session, b, false, true), 레퍼런스 = storeReferenceImageWithSize', async () => {
    const s = new Session();
    index.imageService.storeVibeImage.mockResolvedValueOnce('v.png');
    index.imageService.storeReferenceImageWithSize.mockResolvedValueOnce({ path: 'r.png', srcWidth: 4, srcHeight: 5 });
    expect(await storeImageForAgent(s, 'representative', 'B')).toEqual({ path: 'v.png', srcWidth: 0, srcHeight: 0 });
    expect(index.imageService.storeVibeImage).toHaveBeenCalledWith(s, 'B', false, true);
    expect(await storeImageForAgent(s, 'reference', 'C')).toEqual({ path: 'r.png', srcWidth: 4, srcHeight: 5 });
    expect(index.imageService.storeReferenceImageWithSize).toHaveBeenCalledWith(s, 'C');
  });
});

// ── 대화에 붙인 이미지(2026-12-13 — 출처 { attachment: 번호 }, 앱 안 대화에서만) ──

describe('image_attach — 대화에 붙인 이미지', () => {
  test('앱 안 대화의 입구(읽는 기능이 끼워짐)에서는 그 번호의 원본을 읽어 붙인다. 바깥 파일 읽기는 부르지 않는다', async () => {
    const { a } = makeSession();
    const service = makeService();
    const { deps, reads, stores } = depsWith(service);
    const asked: [number, number][] = [];
    const inApp = withAttachmentReader(deps, async (index, maxBytes) => {
      asked.push([index, maxBytes]);
      return { ok: true, base64: `ATT:${index}`, bytes: 10, width: 300, height: 200, format: 'jpeg' };
    });
    const r = await call(inApp, { revision: await listRev(inApp), character_preset: 'A', add_references: [{ attachment: 2 }] });
    expect(r.isError).toBeFalsy();
    expect(asked).toEqual([[2, IMAGE_ATTACH_MAX_BYTES]]);
    expect(reads).toEqual([]);
    expect(stores).toEqual(['reference:ATT:2']);
    expect(a.characterReferences).toHaveLength(2);
    // 원래 deps 는 그대로(읽는 기능이 새지 않는다)
    expect((deps.writer as any).imageAttachReadAttachment).toBeUndefined();
    expect(inApp.writer).not.toBe(deps.writer);
  });

  test('그 밖의 연결(읽는 기능 없음)에서는 「앱 안 대화에서만」으로 거부하고 아무것도 바꾸지 않는다. 없는 번호도 사유를 알린다', async () => {
    const { s } = makeSession();
    const service = makeService();
    const { deps, stores } = depsWith(service);
    const before = json(s);
    const r = await call(deps, { revision: await listRev(deps), character_preset: 'A', add_references: [{ attachment: 1 }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(IMAGE_ATTACH_ATTACHMENT_ONLY_IN_APP);
    expect(text(r)).toContain('대화에 붙인 이미지 1');

    const inApp = withAttachmentReader(deps, async () => ({ ok: false, reason: 'missing' }));
    const gone = await call(inApp, { revision: await listRev(inApp), character_preset: 'A', add_references: [{ attachment: 7 }] });
    expect(gone.isError).toBe(true);
    expect(text(gone)).toContain(IMAGE_ATTACH_ATTACHMENT_MISSING);
    expect(stores).toEqual([]);
    expect(json(s)).toBe(before);
  });

});
