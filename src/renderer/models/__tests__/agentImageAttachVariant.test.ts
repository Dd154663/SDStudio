// AI 에이전트 — inpaint_image(변형 씬의 원본 이미지·마스크·Focused 영역 — 2026-12-12 에 image_attach 의 옛 variant 칸에서 도구째 분리).
//   · 입력: 다른 칸과 섞으면 거부·항목 모양·같은 씬 두 번
//   · 준비 거부(파일을 읽지 않음): 개정 번호·미러 씬 image·I2I 에 mask/focus·원본 없는 씬 mask·영역 없는 켜기·편집 창에 열린 씬
//   · 실제 Session·UndoService·실행기 배선(agentWriteRuntime → models/agentImageAttachVariantApp → i2iBatchFlow.assignAttachedImageToScene):
//     image 만(해상도·크기가 다른 마스크 참조 비움·Focused 맞춤·강도 그대로) / image + mask(새 이미지 크기 기준) / mask 만 / focus(보통·상한 거부·끄기·
//     안쪽과 안 겹침 안내) / 여러 씬 = 되돌리기 1항목·한 번에 전부 복원 / 저장 뒤 재확인 실패 / 같은 그림 / 계획 모드 / "last_read"
//   · 떼어 낸 공용 함수(화면 「일괄 이미지 첨부」와 같은 알맹이)
// 바깥 파일 읽기는 실행기의 imageAttachRead 를 갈아 끼우고, 첨부 파일 저장·읽기는 imageService·readVibeImageSize 가짜로(대입·기록은 실제 그대로).

jest.mock('..', () => ({
  isMobile: false,
  backend: {
    lookupTag: async () => undefined,
    getConfig: async () => ({}),
    searchTags: async () => [],
    queryProjectLock: jest.fn(async () => ({ locked: true, mine: true })),
    readExternalImage: jest.fn(),
  },
  gameService: { getOutputs: (_s: unknown, sc: { imageMap?: string[] }) => [...(sc.imageMap ?? [])] },
  imageService: { storeVibeImage: jest.fn(), fetchVibeImage: jest.fn() },
  taskQueueService: {},
  promptService: {},
  globalPieceService: { library: new Map() },
  workFlowService: {},
  cyclingSessionService: { state: 'idle' },
  trashService: { getDeletedScenes: () => [] },
  sessionService: {
    isMirror: jest.fn(() => false),
    flushAllNow: jest.fn(async () => {}),
    entries: new Map(),
  },
}));
jest.mock('../AppService', () => ({ appState: { curSession: undefined, characterPresetsOpen: false } }));
jest.mock('../ImageService', () => ({ dataUriToBase64: (d: string) => d.split(',')[1], getMainImagePath: () => '' }));
jest.mock('../appStateRef', () => ({ getAppState: () => ({ pushMessage: () => {} }), setAppState: () => {} }));
jest.mock('../../componenets/BrushTool', () => ({ getImageDimensions: jest.fn() }));
// 캔버스 대신 글자로(크기·사각형이 그대로 보이게)
jest.mock('../maskRectImage', () => ({
  maskPngFromRects: (w: number, h: number, rects: unknown) => `MASK:${w}x${h}:${JSON.stringify(rects)}`,
}));
jest.mock('../variantBatchFlow', () => ({ readVibeImageSize: jest.fn() }));

import { InpaintScene, Session } from '../types';
import { PromptService } from '../PromptService';
import { WorkFlowService, WorkFlowCategoryFlag as WFF } from '../workflows/WorkFlowService';
import { SDI2IDef, SDImageGenDef, SDInpaintDef, SDMirrorDef } from '../workflows/SDWorkFlow';
import { UndoService, UNDO_TEXT } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';
import { registerEditingScene, resetEditingScenesForTest } from '../sceneEditingRegistry';
import { resolutionForImageSize, imageResolutionSize } from '../inpaintResolution';
import { splitAttachTargets } from '../i2iBatch';
import { assignAttachedImageToScene } from '../i2iBatchFlow';
import { clampFocusRect, FOCUS_MAX_AREA } from '../focusedInpaint';
import { agentRuntimeDeps } from '../agent/agentRuntime';
import { agentWriteOps } from '../agent/agentWriteRuntime';
import { AGENT_ACTIONS, AgentReadDeps } from '../agent/agentReadTools';
import { callEndpointAction, endpointToolList } from '../agent/agentEndpoint';
import { revisionOfScene } from '../agent/agentRevision';
import { MASK_VIEW_HINT, ratioRectToPixels } from '../agent/agentMaskRects';
import { resetIssuedRevisionsForTest } from '../agent/agentRevisionMemory';
import { editingSceneReason } from '../agent/agentGate';
import {
  IMAGE_ATTACH_DEF,
  IMAGE_ATTACH_DESCRIPTION,
  IMAGE_ATTACH_VARIANT_MAX,
  INPAINT_IMAGE_DEF,
  INPAINT_IMAGE_DESCRIPTION,
  RECHECK_AFTER_STORE_HEAD,
} from '../agent/agentImageAttach';
import {
  focusEdgeNote,
  focusPixelsOf,
  focusRedrawRect,
  VARIANT_FOCUS_NO_RECT,
  VARIANT_IMAGE_WORKFLOWS,
  VARIANT_MASK_CLEARED,
  VARIANT_NO_CHANGE,
  VARIANT_SAME_IMAGE,
  VARIANT_UNDO_NOTE,
  variantImageWorkflowReason,
  variantInpaintOnlyReason,
  variantNoImageReason,
} from '../agent/agentImageAttachVariant';
import { ALL_OR_NOTHING_HEAD, REVISION_CHANGED } from '../agent/agentWriteShared';
import type { AgentImageReadOutcome, AgentWriteOps } from '../agent/agentWriteShared';
import type { ActionKind, AgentWriteReadiness } from '../agent/agentActions';
import type { AgentPermissionMode } from '../agent/agentPermission';
import type { AgentActivityRecord } from '../agentActivity';

const index = jest.requireMock('..');
const appStateMock = jest.requireMock('../AppService').appState;
const sizeMock = jest.requireMock('../variantBatchFlow').readVibeImageSize as jest.Mock;

const svc = new WorkFlowService();
svc.addWorkFlow(WFF.General, SDImageGenDef);
svc.addWorkFlow(WFF.I2I, SDInpaintDef);
svc.addWorkFlow(WFF.I2I, SDI2IDef);
svc.addWorkFlow(WFF.I2I, SDMirrorDef);
index.workFlowService = svc;
index.promptService = new PromptService();

const KINDS: ActionKind[] = ['read', 'edit'];
const okWrite: AgentWriteReadiness = { projectOpen: true, readOnlyMirror: false, lockMine: true, resourceBusy: false, editingScenes: [] };
const data = (r: any) => r.structuredContent as any;
const text = (r: any) => r.content?.[0]?.text as string;

/** 첨부 파일(가짜) — 이름 → 크기·내용 */
const files = new Map<string, { width: number; height: number; content: string }>();
let stores: string[] = [];
let seq = 0;
let storeHook: (() => void) | undefined;

/** 바깥 파일(가짜) */
const outside: Record<string, AgentImageReadOutcome> = {
  'C:\\new.png': { ok: true, base64: 'NEW', bytes: 100, width: 800, height: 1200, format: 'png' },
  'C:\\big.png': { ok: true, base64: 'BIG', bytes: 100, width: 1600, height: 1600, format: 'png' },
  'C:\\same.png': { ok: true, base64: 'ORIG', bytes: 100, width: 1000, height: 1500, format: 'png' },
};

function makeService() {
  return new UndoService({
    curSession: () => appStateMock.curSession,
    isMirror: () => false,
    toast: jest.fn(),
    now: () => 1000,
    confirm: async () => true,
  });
}

function variant(s: Session, name: string, wf: string, preset: Record<string, unknown> = {}): InpaintScene {
  const sc = new InpaintScene();
  sc.name = name;
  sc.workflowType = wf;
  sc.preset = svc.buildPreset(wf);
  Object.assign(sc.preset, preset);
  sc.resolution = 'portrait';
  s.addScene(sc);
  return sc;
}

function makeSession() {
  const s = new Session();
  s.name = '프로젝트';
  s.id = 'uuid-image-attach-variant';
  s.presets = new Map<string, any[]>([['SDImageGen', [svc.buildPreset('SDImageGen')]]]);
  s.presetShareds = new Map<string, any>([['SDImageGen', svc.buildShared('SDImageGen')]]);
  s.selectedWorkflow = { workflowType: 'SDImageGen', presetName: '' };
  // 인페인트: 원본 1000×1500, 같은 크기 마스크, Focused 켜짐(사각형 있음)
  const inp = variant(s, 'P', 'SDInpaint', {
    image: 'orig.png',
    mask: 'mask_old.png',
    strength: 0.7,
    focusEnabled: true,
    focusX: 504,
    focusY: 704,
    focusW: 400,
    focusH: 400,
  });
  const i2i = variant(s, 'Q', 'SDI2I', { image: 'orig.png', strength: 0.4, noise: 0.1 });
  const mirror = variant(s, 'M', 'SDMirror', { image: 'orig.png' });
  const empty = variant(s, 'E', 'SDInpaint', { image: '', mask: '' });
  appStateMock.curSession = s;
  return { s, inp, i2i, mirror, empty };
}

function depsWith(service: UndoService, recs?: AgentActivityRecord[]) {
  const reads: string[] = [];
  const base = agentWriteOps({ service, ...(recs ? { activity: (r: AgentActivityRecord) => recs.push(r) } : {}) });
  const writer: AgentWriteOps = {
    ...base,
    imageAttachRead: async (path) => {
      reads.push(path);
      return outside[path] ?? { ok: false, reason: 'missing' };
    },
  };
  const deps: AgentReadDeps = { ...agentRuntimeDeps(), writer };
  return { deps, reads };
}

function call(deps: AgentReadDeps, args: unknown, mode: AgentPermissionMode = 'edit-auto') {
  return callEndpointAction(AGENT_ACTIONS, 'inpaint_image', args, { platform: 'desktop', deps, write: okWrite }, mode, KINDS);
}

const rev = (s: Session, sc: InpaintScene) => revisionOfScene(s as any, sc as any);
const state = (sc: InpaintScene) =>
  JSON.stringify({ r: [sc.resolution, sc.resolutionWidth, sc.resolutionHeight], p: sc.preset.toJSON ? sc.preset.toJSON() : sc.preset });
const labels = (service: UndoService, s: Session) => service.entries(s).past.map((e) => e.label);

beforeEach(() => {
  resetIssuedRevisionsForTest();
  index.sessionService.entries = new Map();
  files.clear();
  files.set('orig.png', { width: 1000, height: 1500, content: 'data:image/png;base64,ORIG' });
  files.set('mask_old.png', { width: 1000, height: 1500, content: 'data:image/png;base64,MASK' });
  stores = [];
  seq = 0;
  storeHook = undefined;
  index.imageService.storeVibeImage = jest.fn(async (_s: unknown, b64: string, prime: boolean) => {
    expect(prime).toBe(true);
    stores.push(b64);
    seq += 1;
    const name = `v_${seq}.png`;
    const m = /^MASK:(\d+)x(\d+):/.exec(b64);
    const src = Object.values(outside).find((o) => o.ok && o.base64 === b64) as Extract<AgentImageReadOutcome, { ok: true }> | undefined;
    files.set(name, { width: m ? Number(m[1]) : (src?.width ?? 0), height: m ? Number(m[2]) : (src?.height ?? 0), content: b64 });
    storeHook?.();
    return name;
  });
  index.imageService.fetchVibeImage = jest.fn(async (_s: unknown, p: string) => files.get(p)?.content);
  sizeMock.mockImplementation(async (_s: unknown, p: string | undefined) => {
    const f = p ? files.get(p) : undefined;
    return f ? { width: f.width, height: f.height } : undefined;
  });
});
afterEach(() => {
  flushSceneFieldEdit();
  resetEditingScenesForTest();
});

// ── 1. 정의·입력 ──

describe('inpaint_image — 정의·입력', () => {
  test('스키마: scenes 항목 칸·설명 100자 이하·$ref 없음, 도구 설명 600자 이하, image_attach 에는 variant 칸이 없음, 대상 워크플로우는 화면 「일괄 이미지 첨부」와 같음', () => {
    const v = (INPAINT_IMAGE_DEF.inputSchema as any).properties.scenes;
    expect((INPAINT_IMAGE_DEF.inputSchema as any).required).toEqual(['scenes']);
    expect(Object.keys((INPAINT_IMAGE_DEF.inputSchema as any).properties)).toEqual(['scenes']);
    expect(v).toMatchObject({ type: 'array', minItems: 1, maxItems: IMAGE_ATTACH_VARIANT_MAX });
    expect(v.items).toMatchObject({ type: 'object', required: ['scene', 'revision'], additionalProperties: false });
    expect(Object.keys(v.items.properties)).toEqual(['scene', 'revision', 'image', 'mask', 'focus']);
    expect(Object.keys(v.items.properties.image.properties)).toEqual(['path', 'scene', 'name', 'type']);
    expect(Object.keys(v.items.properties.focus.properties)).toEqual(['x', 'y', 'w', 'h', 'enabled']);
    for (const k of ['mask', 'focus']) expect(v.items.properties[k].description.length).toBeLessThanOrEqual(100);
    expect(JSON.stringify(v)).not.toMatch(/\$ref|oneOf|anyOf|allOf|nullable/);
    expect(INPAINT_IMAGE_DESCRIPTION.length).toBeLessThanOrEqual(600);
    expect(INPAINT_IMAGE_DESCRIPTION).toContain('scenes');
    expect([INPAINT_IMAGE_DEF.kind, INPAINT_IMAGE_DEF.recovery, INPAINT_IMAGE_DEF.humanConfirm]).toEqual(['edit', 'undo', false]);
    const tools = endpointToolList(AGENT_ACTIONS, 'desktop').tools as any[];
    expect(tools.find((t) => t.name === 'inpaint_image').inputSchema.properties.scenes).toBeDefined();
    // 떼어 낸 뒤 image_attach 는 변형 씬을 받지 않는다(옛 칸 이름은 남기지 않음 — 설명은 새 도구를 가리킴)
    expect(tools.find((t) => t.name === 'image_attach').inputSchema.properties.variant).toBeUndefined();
    expect(IMAGE_ATTACH_DESCRIPTION).not.toMatch(/(?<![A-Za-z_])variant(?![A-Za-z_])/);
    expect(IMAGE_ATTACH_DESCRIPTION).toContain('inpaint_image');
    expect(() => IMAGE_ATTACH_DEF.parse({ variant: [{ scene: 'P', revision: 'r', focus: { enabled: false } }] })).toThrow('알 수 없는 입력 「variant」');
    // 받는 워크플로우 = splitAttachTargets 가 대상으로 두는 것
    const all = ['SDI2I', 'SDInpaint', 'SDMirror', 'SDImageEdit'].map((workflowType) => ({ workflowType }));
    expect(splitAttachTargets(all).targets.map((x) => x.workflowType)).toEqual([...VARIANT_IMAGE_WORKFLOWS]);
  });

  test('받는 칸은 scenes 하나(다른 칸은 거부), 항목 모양 거부', () => {
    const parse = (a: unknown) => () => INPAINT_IMAGE_DEF.parse(a);
    const one = { scene: 'P', revision: 'r', focus: { enabled: false } };
    expect(parse({ scenes: [one], revision: 'r' })).toThrow('알 수 없는 입력 「revision」');
    expect(parse({ scenes: [one], character_preset: 'A' })).toThrow('알 수 없는 입력 「character_preset」');
    expect(parse({})).toThrow('1~20');
    expect(parse({ scenes: [] })).toThrow('1~20');
    expect(parse({ scenes: Array.from({ length: 21 }, (_, i) => ({ ...one, scene: `S${i}` })) })).toThrow('20개까지');
    expect(parse({ scenes: [{ scene: 'P', revision: 'r' }] })).toThrow('image·mask·focus 중 하나 이상');
    expect(parse({ scenes: [{ scene: 'P', focus: { enabled: false } }] })).toThrow('revision');
    expect(parse({ scenes: [one, one] })).toThrow('같은 씬 「P」');
    expect(parse({ scenes: [{ ...one, focus: { x: 0.1, y: 0.1, w: 0.2 } }] })).toThrow('x·y·w·h 넷을 함께');
    expect(parse({ scenes: [{ ...one, focus: { x: 0.1, y: 0.1, w: 1.2, h: 0.2 } }] })).toThrow('0~1');
    expect(parse({ scenes: [{ ...one, focus: {} }] })).toThrow('바꿀 칸이 없습니다');
    expect(parse({ scenes: [{ ...one, focus: { enabled: 'no' } }] })).toThrow('true·false');
    expect(parse({ scenes: [{ ...one, mask: { rects: Array.from({ length: 9 }, () => ({ x: 0, y: 0, w: 0.1, h: 0.1 })) } }] })).toThrow('1~8');
    expect(parse({ scenes: [{ ...one, image: { path: 'C:\\a.png', scene: 'A', name: 'x.png' } }] })).toThrow('하나만');
    expect(parse({ scenes: [{ ...one, color: 1 }] })).toThrow('color');
    expect(INPAINT_IMAGE_DEF.parse({ scenes: [{ scene: 'P', revision: 'r', image: 'C:\\a.png', focus: { x: 0, y: 0, w: 0.5, h: 0.5 } }] })).toEqual({
      variant: [{ at: 0, scene: 'P', revision: 'r', image: { path: 'C:\\a.png' }, focus: { rect: { x: 0, y: 0, w: 0.5, h: 0.5 }, enabled: true } }],
    });
    expect(INPAINT_IMAGE_DEF.targetScenes!(INPAINT_IMAGE_DEF.parse({ scenes: [one] }) as any, {} as any)).toEqual([{ type: 'inpaint', name: 'P' }]);
  });
});

// ── 2. 준비 거부 ──

describe('inpaint_image — 준비 거부(파일을 읽지 않고 아무것도 바뀌지 않음)', () => {
  test('개정 번호·미러 씬 image·I2I 에 mask/focus·원본 없는 씬 mask·영역 없는 켜기 — 사유를 모두 모음', async () => {
    const { s, inp, i2i, mirror, empty } = makeSession();
    const service = makeService();
    const { deps, reads } = depsWith(service);
    const before = [inp, i2i, mirror, empty].map(state);
    const stale = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, i2i), focus: { enabled: false } }] });
    expect(text(stale)).toContain(ALL_OR_NOTHING_HEAD);
    expect(text(stale)).toContain(REVISION_CHANGED);
    const r = await call(deps, {
      scenes: [
        { scene: 'M', revision: rev(s, mirror), image: 'C:\\new.png' },
        { scene: 'Q', revision: rev(s, i2i), mask: { rects: [{ x: 0, y: 0, w: 0.5, h: 0.5 }] }, focus: { enabled: false } },
        { scene: 'E', revision: rev(s, empty), mask: { rects: [{ x: 0, y: 0, w: 0.5, h: 0.5 }] }, focus: { enabled: true } },
        { scene: '없음', revision: 'r', focus: { enabled: false } },
      ],
    });
    expect(r.isError).toBe(true);
    const t = text(r);
    expect(t).toContain(variantImageWorkflowReason('이미지 미러(SDMirror)'));
    expect(t).toContain(variantInpaintOnlyReason('mask', '이미지 투 이미지(SDI2I)'));
    expect(t).toContain(variantInpaintOnlyReason('focus', '이미지 투 이미지(SDI2I)'));
    expect(t).toContain(variantNoImageReason('mask'));
    expect(t).toContain(VARIANT_FOCUS_NO_RECT);
    expect(t).toContain('「없음」');
    expect(reads).toEqual([]);
    expect(stores).toEqual([]);
    expect([inp, i2i, mirror, empty].map(state)).toEqual(before);
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('편집 창에 열린 씬이면 거부(그 씬 이름), 닫으면 통과', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps, reads } = depsWith(service);
    const off = registerEditingScene(inp);
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), focus: { enabled: false } }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(editingSceneReason('P'));
    expect(reads).toEqual([]);
    expect(inp.preset.focusEnabled).toBe(true);
    off();
    const ok = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), focus: { enabled: false } }] });
    expect(ok.isError).toBeFalsy();
    expect(inp.preset.focusEnabled).toBe(false);
  });

  test('계획 모드 = 미리보기(바꿀 씬·원본을 바꾸는가), 파일을 읽지도 저장하지도 않음', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps, reads } = depsWith(service);
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), image: 'C:\\new.png', mask: { rects: [{ x: 0, y: 0, w: 0.5, h: 0.5 }] } }] }, 'plan');
    expect(data(r)).toMatchObject({
      ok: true,
      preview: true,
      target: { kind: 'variant' },
      scenes: [{ scene: 'P', workflowType: 'SDInpaint', image: 'C:\\new.png', replacesImage: true, maskRects: 1 }],
    });
    expect(reads).toEqual([]);
    expect(stores).toEqual([]);
    expect(sizeMock).not.toHaveBeenCalled();
    expect(service.entries(s).past).toHaveLength(0);
  });
});

// ── 3. 실제 객체·실행기 ──

describe('inpaint_image — 원본 이미지', () => {
  test('image 만: 새 파일·해상도 = 이미지 크기·크기가 다른 마스크 참조 비움(결과에 적음)·Focused 맞춤·강도 그대로, 되돌리기 1항목·한 번에 복원', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const recs: AgentActivityRecord[] = [];
    const { deps, reads } = depsWith(service, recs);
    const before = state(inp);
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), image: 'C:\\new.png' }] });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual(['C:\\new.png']);
    expect(stores).toEqual(['NEW']);
    expect(inp.preset.image).toBe('v_1.png');
    expect(inp.preset.mask).toBe('');
    expect(inp.preset.strength).toBe(0.7);
    const res = resolutionForImageSize(800, 1200)!;
    expect(inp.resolution).toBe(res.resolution);
    // Focused 사각형은 화면과 같이 새 이미지(800×1200)에 맞춤
    expect([inp.preset.focusX, inp.preset.focusY, inp.preset.focusW, inp.preset.focusH]).toEqual(
      Object.values(clampFocusRect({ x: 504, y: 704, w: 400, h: 400 }, 800, 1200)!),
    );
    const label = UNDO_TEXT.agentVariantImageAttach(['P']);
    expect(label).toBe('에이전트: 변형 씬 이미지·영역: P');
    expect(labels(service, s)).toEqual([label]);
    expect(data(r)).toMatchObject({
      ok: true,
      target: { kind: 'variant' },
      scenes: [
        {
          name: 'P',
          changed: true,
          image: { source: 'C:\\new.png', width: 800, height: 1200, replaced: true },
          maskCleared: true,
          resolution: imageResolutionSize(res),
          revision: rev(s, inp),
        },
      ],
      undo: { label, note: VARIANT_UNDO_NOTE },
      notes: [`P: ${VARIANT_MASK_CLEARED}`],
    });
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({ tool: 'inpaint_image', label, changedCount: 1, targets: ['P'] });
    await service.undo(s);
    expect(state(inp)).toBe(before);
  });

  test('I2I 씬에도(노이즈·강도 그대로), 1MP 넘는 이미지면 화면과 같은 안내를 사실로, 같은 크기 마스크는 유지', async () => {
    const { s, i2i, inp } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    files.set('mask_old.png', { width: 1600, height: 1600, content: 'x' });
    const r = await call(deps, {
      scenes: [
        { scene: 'Q', revision: rev(s, i2i), image: 'C:\\big.png' },
        { scene: 'P', revision: rev(s, inp), image: { path: 'C:\\big.png' } },
      ],
    });
    expect(r.isError).toBeFalsy();
    expect([i2i.preset.image, i2i.preset.strength, i2i.preset.noise]).toEqual(['v_1.png', 0.4, 0.1]);
    expect(inp.preset.mask).toBe('mask_old.png');
    const d = data(r);
    expect(d.scenes.map((x: any) => x.maskCleared)).toEqual([undefined, undefined]);
    expect(d.notes.filter((n: string) => n.startsWith('Q: ') || n.startsWith('P: '))).toHaveLength(2);
    expect(d.notes[0]).toMatch(/1600/);
  });

  test('준 그림이 지금 원본과 같은 내용이면 새 파일도 기록도 없음', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const before = state(inp);
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), image: 'C:\\same.png' }] });
    expect(r.isError).toBeFalsy();
    expect(stores).toEqual([]);
    expect(state(inp)).toBe(before);
    expect(service.entries(s).past).toHaveLength(0);
    expect(data(r)).toMatchObject({ changed: false, note: VARIANT_NO_CHANGE, scenes: [{ name: 'P', sameImage: true }], notes: [`P: ${VARIANT_SAME_IMAGE}`] });
  });
});

describe('inpaint_image — 마스크·Focused', () => {
  test('image + mask: 새 이미지 크기 기준 픽셀, 옛 마스크 판정 대신 새 마스크', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const r = await call(deps, {
      scenes: [{ scene: 'P', revision: rev(s, inp), image: 'C:\\new.png', mask: { rects: [{ x: 0.5, y: 0.5, w: 0.25, h: 0.25 }] } }],
    });
    expect(r.isError).toBeFalsy();
    expect(stores).toEqual(['NEW', `MASK:800x1200:${JSON.stringify([{ x: 400, y: 600, w: 200, h: 304 }])}`]);
    expect([inp.preset.image, inp.preset.mask]).toEqual(['v_1.png', 'v_2.png']);
    expect(data(r).scenes[0]).toMatchObject({ mask: { width: 800, height: 1200, rects: [{ x: 400, y: 600, w: 200, h: 304 }] } });
    expect(data(r).scenes[0].maskCleared).toBeUndefined();
    expect(labels(service, s)).toHaveLength(1);
  });

  test('mask 만: 지금 원본 크기 기준, 경로만 바뀜(옛 파일은 남음 — 저장 말고 다른 파일 함수 없음)', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps, reads } = depsWith(service);
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), mask: { rects: [{ x: 0, y: 0, w: 0.1, h: 0.1 }] } }] });
    expect(r.isError).toBeFalsy();
    expect(reads).toEqual([]);
    expect(stores).toEqual([`MASK:1000x1500:${JSON.stringify([{ x: 0, y: 0, w: 104, h: 152 }])}`]);
    expect([inp.preset.image, inp.preset.mask, inp.resolution]).toEqual(['orig.png', 'v_1.png', 'portrait']);
    expect(files.has('mask_old.png')).toBe(true);
    await service.undo(s);
    expect(inp.preset.mask).toBe('mask_old.png');
  });

  test('focus: 준 비율 = 다시 그릴 곳 — 사방에 맥락 여백을 더한 사각형을 넣고 켬, 상한을 넘으면 한도를 적어 거부(조용히 줄이지 않음), {enabled:false} 는 사각형을 남기고 끔', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    inp.preset.focusEnabled = false;
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), focus: { x: 0.1, y: 0.1, w: 0.4, h: 0.3 } }] });
    expect(r.isError).toBeFalsy();
    // 다시 그릴 곳(8px 칸에 바깥쪽으로) 96,144 408×456 + 사방 여백 48
    const redraw = { x: 96, y: 144, w: 408, h: 456 };
    const want = { x: 48, y: 96, w: 504, h: 552 };
    expect(focusPixelsOf({ x: 0.1, y: 0.1, w: 0.4, h: 0.3 }, 1000, 1500)).toEqual({ ok: true, rect: want, redraw, want: redraw });
    expect([inp.preset.focusEnabled, inp.preset.focusX, inp.preset.focusY, inp.preset.focusW, inp.preset.focusH]).toEqual([true, 48, 96, 504, 552]);
    expect(data(r).scenes[0].focus).toEqual({ enabled: true, rect: want, redraw, context: 48 });
    // 넣은 모양을 보는 길 한 줄만
    expect(data(r).notes).toEqual([MASK_VIEW_HINT]);
    // 상한(768²) — 거부, 값·파일 그대로
    const big = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), focus: { x: 0, y: 0, w: 1, h: 1 } }] });
    expect(big.isError).toBe(true);
    expect(text(big)).toContain('768×768');
    expect(text(big)).toContain('넓이가 상한');
    expect(inp.preset.focusW).toBe(504);
    expect(stores).toEqual([]);
    expect(FOCUS_MAX_AREA).toBe(768 * 768);
    // 끄기 — 사각형은 남음
    const off = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), focus: { enabled: false } }] });
    expect(off.isError).toBeFalsy();
    expect([inp.preset.focusEnabled, inp.preset.focusW]).toEqual([false, 504]);
    expect(labels(service, s)).toHaveLength(2);
  });

  test('focus 와 mask 에 같은 비율을 주면 다시 그릴 곳 = 마스크(사용자 실기 2026-12-11), 맥락 여백 값을 따름, 이미지 가장자리는 줄어든 곳을 사실 한 줄로', async () => {
    // 실기의 값 — 832×1216 에서 얼굴 사각형
    const face = { x: 0.33, y: 0.19, w: 0.37, h: 0.22 };
    const maskPx = ratioRectToPixels(face, 832, 1216);
    expect(maskPx).toEqual({ x: 272, y: 224, w: 312, h: 280 });
    expect(focusPixelsOf(face, 832, 1216)).toEqual({ ok: true, rect: { x: 224, y: 176, w: 408, h: 376 }, redraw: maskPx, want: maskPx });
    expect(focusPixelsOf(face, 832, 1216, 96)).toEqual({ ok: true, rect: { x: 176, y: 128, w: 504, h: 472 }, redraw: maskPx, want: maskPx });
    expect(focusRedrawRect({ x: 224, y: 176, w: 408, h: 376 }, 48)).toEqual(maskPx);
    // 이미지 가장자리 — 여백을 이미지 안으로 자르므로 가장자리 48px 는 다시 그릴 수 없다
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), focus: { x: 0, y: 0, w: 0.2, h: 0.2 } }] });
    expect(r.isError).toBeFalsy();
    expect(data(r).scenes[0].focus).toEqual({ enabled: true, rect: { x: 0, y: 0, w: 248, h: 352 }, redraw: { x: 48, y: 48, w: 152, h: 256 }, context: 48 });
    expect(data(r).notes).toEqual([focusEdgeNote('P', 48, { x: 0, y: 0, w: 200, h: 304 }, { x: 48, y: 48, w: 152, h: 256 }), MASK_VIEW_HINT]);
  });

  test('mask 가 Focused 안쪽과 하나도 겹치지 않으면 사실 한 줄(거부 아님), 겹치면 없음', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const far = await call(deps, {
      scenes: [{ scene: 'P', revision: rev(s, inp), mask: { rects: [{ x: 0, y: 0, w: 0.05, h: 0.05 }] }, focus: { x: 0.5, y: 0.5, w: 0.3, h: 0.2 } }],
    });
    expect(far.isError).toBeFalsy();
    expect(data(far).notes).toEqual([expect.stringContaining('하나도 겹치지 않습니다'), MASK_VIEW_HINT]);
    expect(data(far).notes[0]).toContain('48px');
    const near = await call(deps, {
      scenes: [{ scene: 'P', revision: rev(s, inp), mask: { rects: [{ x: 0.55, y: 0.55, w: 0.1, h: 0.05 }] } }],
    });
    expect(near.isError).toBeFalsy();
    expect(data(near).notes).toEqual([MASK_VIEW_HINT]);
  });
});

describe('inpaint_image — 묶음·재확인', () => {
  test('여러 씬 한 호출 = 되돌리기 1항목, 한 번에 전부 복원("last_read" 로)', async () => {
    const { s, inp, i2i } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const read = await callEndpointAction(AGENT_ACTIONS, 'scene_read', { type: 'inpaint', names: ['P', 'Q'] }, { platform: 'desktop', deps, write: okWrite }, 'edit-auto', KINDS);
    expect(read.isError).toBeFalsy();
    const before = [inp, i2i].map(state);
    const r = await call(deps, {
      scenes: [
        { scene: 'Q', revision: 'last_read', image: 'C:\\new.png' },
        { scene: 'P', revision: 'last_read', mask: { rects: [{ x: 0, y: 0, w: 0.5, h: 0.5 }] }, focus: { enabled: false } },
      ],
    });
    expect(r.isError).toBeFalsy();
    const label = UNDO_TEXT.agentVariantImageAttach(['Q', 'P']);
    expect(label).toBe('에이전트: 변형 씬 이미지·영역 2개');
    expect(labels(service, s)).toEqual([label]);
    expect(data(r).scenes.map((x: any) => [x.name, x.changed])).toEqual([
      ['Q', true],
      ['P', true],
    ]);
    await service.undo(s);
    expect([inp, i2i].map(state)).toEqual(before);
  });

  test('저장하는 사이 씬이 바뀌면 대입하지 않고 파일이 남았다고 알림(기록 없음)', async () => {
    const { s, inp } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    storeHook = () => {
      inp.preset.prompt = '사람이 고침';
    };
    const r = await call(deps, { scenes: [{ scene: 'P', revision: rev(s, inp), image: 'C:\\new.png' }] });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain(RECHECK_AFTER_STORE_HEAD);
    expect(data(r).filesLeft).toBe(true);
    expect(inp.preset.image).toBe('orig.png');
    expect(service.entries(s).past).toHaveLength(0);
  });

  test('읽기 실패면 아무것도 저장하지 않음(항목별 사유)', async () => {
    const { s, inp, i2i } = makeSession();
    const service = makeService();
    const { deps } = depsWith(service);
    const r = await call(deps, {
      scenes: [
        { scene: 'Q', revision: rev(s, i2i), image: 'C:\\new.png' },
        { scene: 'P', revision: rev(s, inp), image: 'C:\\없음.png' },
      ],
    });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain('scenes[1] 「P」.image');
    expect(stores).toEqual([]);
    expect(i2i.preset.image).toBe('orig.png');
  });
});

// ── 4. 떼어 낸 공용 함수(화면 「일괄 이미지 첨부」의 대입 알맹이) ──

describe('assignAttachedImageToScene — 화면과 에이전트 공용', () => {
  test('경로·강도/노이즈(값이 있을 때만)·해상도, 인페인트는 판정한 경로가 그대로일 때만 마스크 비움·Focused 맞춤', () => {
    const { inp, i2i } = makeSession();
    const r = resolutionForImageSize(800, 1200)!;
    const cleared = assignAttachedImageToScene(inp, {
      path: 'a.png',
      workflowType: 'SDInpaint',
      values: undefined,
      resolution: r,
      width: 800,
      height: 1200,
      mask: 'reset',
      maskPath: 'mask_old.png',
    });
    expect(cleared).toBe(true);
    expect([inp.preset.image, inp.preset.mask, inp.preset.strength, inp.resolution]).toEqual(['a.png', '', 0.7, r.resolution]);
    expect(inp.preset.focusY! + inp.preset.focusH!).toBeLessThanOrEqual(1200);
    // 판정한 경로와 지금 경로가 다르면(그사이 바뀜) 비우지 않는다
    inp.preset.mask = 'other.png';
    expect(
      assignAttachedImageToScene(inp, { path: 'b.png', workflowType: 'SDInpaint', values: undefined, resolution: r, width: 800, height: 1200, mask: 'reset', maskPath: 'mask_old.png' }),
    ).toBe(false);
    expect(inp.preset.mask).toBe('other.png');
    // I2I — 값이 있으면 강도·노이즈, 마스크·Focused 는 보지 않음
    expect(
      assignAttachedImageToScene(i2i, { path: 'c.png', workflowType: 'SDI2I', values: { strength: 0.5, noise: 0.2 }, resolution: r, width: 800, height: 1200, mask: 'none', maskPath: '' }),
    ).toBe(false);
    expect([i2i.preset.image, i2i.preset.strength, i2i.preset.noise]).toEqual(['c.png', 0.5, 0.2]);
  });
});
