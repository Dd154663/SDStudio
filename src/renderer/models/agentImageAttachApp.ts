// AI 에이전트 — image_attach(이미지 붙이기)를 실제 앱에 잇는 곳(models/agent 의 순수 파일은 파일·저장·기록 함수·앱 상태를 모른다).
//
// 부르는 쪽은 실행기(agent/agentWriteRuntime.ts)의 imageAttachModel·imageAttachRead·imageAttachStore·imageAttachAssign 넷뿐. 기능을 꺼 두어(끄는 스위치)
// 없으면 접속점이 없어 부르는 길이 없다.
// · 모델(referenceModelForAgent): 사전 세팅 편집기와 같은 조회 — normalizeModelVersion(getConfig().modelVersion), 못 읽으면 V4.5.
//   레퍼런스를 받는가는 referenceEditorSpec(화면의 레퍼런스 버튼 잠금과 같은 판정).
// · 읽기(readImageFileForAgent): backend.readExternalImage(main 이 절대 경로·네트워크 경로·확장자·보통 파일·크기를 본다) → 바이트
//   시그니처(imageFormats.importImageMimeFromBase64 — PNG·JPEG·WebP) → <img> 디코드(loadImageElement, 시그니처의 MIME) → 가로·세로 1 이상.
//   던지지 않는다.
// · 저장(storeImageForAgent): 사람 화면과 같은 함수 — 대표 이미지 = imageService.storeVibeImage(session, b, false, true)
//   (CharacterPresetCards 의 storeVibe), 레퍼런스 = imageService.storeReferenceImageWithSize(session, b). 프로젝트 상태는 바꾸지 않는다.
// · 대입(assignAttachedImagesForAgent, 동기, 기록 하나):
//     캐릭터 프리셋 = editCharacterPresets 한 번(이 파일과 agentCharacterPresetApp 만 부름 — 표 C5). 대표 이미지 대입 + 레퍼런스 뒤에 더함.
//       같은 기록 안에서 있던 프리셋 객체·그 프리셋의 있던 레퍼런스가 하나도 빠지지 않았는지 보고, 빠졌으면 통째로 되돌린다
//       (snapCharacterState/restoreCharacterState — 되돌린 뒤라 기록 전후가 같아 항목이 생기지 않음).
//       새 레퍼런스 기본값 = referenceDefaultsFor(전역 모델) — 캐릭터 프리셋 편집기(CharacterPresetInnerEditor)와 같은 값.
//       요청이 항목마다 종류·세기를 주면 그 값을 쓴다(「같은 의상 선호」·Fidelity 는 받지 않음 — 종류의 기본·기본값).
//     공용 설정 = editWorkflowFields(session, {shared}, [['shared', 칸]], label, 더하기) — 사람 화면(CharacterReferenceEditor.referenceChange)과
//       같은 기록 함수·같은 기본값(readReferenceDefaults(referenceDefaultsFamily(모델))). 있던 항목이 빠졌으면 같은 기록 안에서 되돌린다.
//     고치기(req.edits — edit_references, 2026-12-05): 같은 기록 안에서 더하기 전에, 있던 항목을 그 자리에서 고친다(화면과 같이 종류를
//       바꾸면 preferSameOutfit 을 지움). 번호 = 더하기 전 목록. path·이미지 파일은 건드리지 않는다. 번호가 목록 밖이면 gone.
// · 2026-12-10: 생성 이미지 읽기(readOutputImageForAgent — 경로 관문 outputImagePath + 이미지 보기와 같은 원본 직접 읽기, 검사는 바깥 파일과
//   같은 inspectImageForAgent)와 바이브(add_vibes·edit_vibes). 바이브 저장 = storeVibeImage(session, b, false, true)(VibeEditor·캐릭터
//   프리셋 편집기와 같음), 새 항목 = VibeItem.fromJSON({ path, info, strength })(값이 없으면 vibeEditorSpec.VIBE_NEW_DEFAULTS), 고치기 =
//   항목의 strength·info 대입(화면 setWorkflowItemValue 와 같은 자리 대입). 캐릭터 프리셋은 같은 editCharacterPresets 기록 안, 공용 설정은
//   같은 editWorkflowFields 기록에 바이브 칸을 함께 넣는다(한 호출 = 1항목). 있던 바이브 항목이 빠졌으면 레퍼런스와 같이 통째로 되돌린다.
// · 2026-12-12: 빼기(req.removeReferences·removeVibes — 더하기 전 목록의 번호). 같은 기록 안에서 고치기 다음, 더하기 전에 목록에서 거른다
//   (사람 화면 CharacterReferenceEditor·VibeEditor·캐릭터 프리셋 편집기의 삭제 버튼과 같이 항목만 — 이미지 파일·인코딩 캐시 파일은 지우지
//   않음). 줄어듦 확인은 「남길 항목」 기준(뺄 번호 밖의 항목이 빠졌으면 통째로 되돌림).
// · 2026-12-12: 대표 이미지 비우기(req.clearRepresentativeImage — 캐릭터 프리셋만). 같은 editCharacterPresets 기록 안에서 참조를 빈 글자로
//   (캐릭터 프리셋 편집 창의 대표 이미지 「삭제」와 같음 — 이미지 파일은 지우지 않음, 되돌리기로 다시 붙음).
import { runInAction } from 'mobx';
import { backend, imageService } from '.';
import { appState } from './AppService';
import { loadImageElement } from '../backends/loadImageElement';
import { ModelVersion } from '../backends/imageGen';
import { normalizeModelVersion } from '../backends/genVendors/naiModelCapabilities';
import { importImageMimeFromBase64 } from './imageFormats';
import { editCharacterPresets, editWorkflowFields, restoreCharacterState, snapCharacterState } from './presetUndo';
import { readReferenceDefaults, referenceDefaultsFamily, referenceDefaultsFor } from './referenceDefaults';
import { referenceEditorSpec } from './referenceEditorSpec';
import { VIBE_NEW_DEFAULTS, vibeEditorSpec } from './vibeEditorSpec';
import { outputImagePath, readProjectImageRaw } from './agentImageViewApp';
import { ReferenceItem, VibeItem } from './types';
import type { Session } from './types';
import type { AgentSceneView, AgentSessionView } from './agent/agentReadTools';
import type { UndoService } from './undoService';
import type { ExternalImageReadResult } from '../backend';
import type {
  AgentImageAttachAssign,
  AgentImageAttachRunOutcome,
  AgentImageReadOutcome,
  AgentReferenceModel,
  AgentVibeEdit,
} from './agent/agentWriteShared';

/** 지금 생성 모델과 레퍼런스를 받는가(사전 세팅 편집기와 같은 조회). 던지지 않는다. */
export async function referenceModelForAgent(
  getModel: () => Promise<unknown> = async () => (await backend.getConfig()).modelVersion,
): Promise<AgentReferenceModel> {
  let version: string = ModelVersion.V4_5;
  try {
    version = normalizeModelVersion(await getModel());
  } catch {
    version = ModelVersion.V4_5;
  }
  const spec = referenceEditorSpec(version);
  const vibe = vibeEditorSpec(version);
  return {
    version,
    supported: spec.supported,
    ...(spec.blockReason ? { blockReason: spec.blockReason } : {}),
    outfit: spec.outfit,
    strengthMax: spec.strengthMax,
    vibe: { supported: vibe.supported, exclusiveWithReferences: vibe.exclusiveWithReferences },
  };
}

/** 읽기에 끼울 수 있는 것(테스트용 — 기본은 앱의 것) */
export interface ImageReadDeps {
  readFile?: (path: string, maxBytes: number) => Promise<ExternalImageReadResult>;
  /** data URI 를 디코드해 가로·세로를 돌려준다(못 열면 던짐) */
  decode?: (dataUri: string) => Promise<{ width: number; height: number }>;
  /** 프로젝트 데이터 파일 하나를 접두사 없는 base64 로(없으면 undefined) — 생성 이미지 읽기 */
  readData?: (path: string) => Promise<string | undefined>;
}

const decodeNow = async (dataUri: string) => {
  const img = await loadImageElement(dataUri);
  return { width: img.naturalWidth, height: img.naturalHeight };
};

const FORMAT_OF = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/webp': 'webp' } as const;

/** 바깥 이미지 파일 하나를 읽고 실제로 이미지인지 본다. 던지지 않는다. */
export async function readImageFileForAgent(
  path: string,
  maxBytes: number,
  deps: ImageReadDeps = {},
): Promise<AgentImageReadOutcome> {
  let read: ExternalImageReadResult;
  try {
    read = await (deps.readFile ?? ((p, m) => backend.readExternalImage(p, m)))(path, maxBytes);
  } catch {
    return { ok: false, reason: 'read-failed' };
  }
  if (!read.ok) return { ok: false, reason: read.reason, ...(typeof read.bytes === 'number' ? { bytes: read.bytes } : {}) };
  return inspectImageForAgent(read.base64, read.bytes, deps);
}

/**
 * 대화에 붙인 이미지의 원본을 읽고 실제로 이미지인지 본다(2026-12-13). load = 그 번호의 원본(없으면 null — 앱 안 대화가 준다).
 * 검사는 바깥 파일과 같다. 아무것도 쓰지 않는다. 던지지 않는다.
 */
export async function readChatAttachmentForAgent(
  load: () => Promise<{ data: string } | null>,
  maxBytes: number,
  deps: ImageReadDeps = {},
): Promise<AgentImageReadOutcome> {
  let got: { data: string } | null;
  try {
    got = await load();
  } catch {
    return { ok: false, reason: 'read-failed' };
  }
  if (!got || typeof got.data !== 'string' || !got.data) return { ok: false, reason: 'missing' };
  const bytes = base64Bytes(got.data);
  if (bytes > maxBytes) return { ok: false, reason: 'too-large', bytes };
  return inspectImageForAgent(got.data, bytes, deps);
}

/** 읽은 바이트가 실제 이미지인가(시그니처 → 디코드 → 가로·세로 1 이상) — 바깥 파일·생성 이미지 공용. 던지지 않는다. */
async function inspectImageForAgent(base64: string, bytes: number, deps: ImageReadDeps): Promise<AgentImageReadOutcome> {
  const mime = importImageMimeFromBase64(base64);
  if (!mime) return { ok: false, reason: 'not-image', bytes };
  let size: { width: number; height: number };
  try {
    size = await (deps.decode ?? decodeNow)(`data:${mime};base64,${base64}`);
  } catch {
    return { ok: false, reason: 'decode-failed', bytes };
  }
  if (!(size.width >= 1 && size.height >= 1)) return { ok: false, reason: 'empty-size', bytes };
  return { ok: true, base64, bytes, width: size.width, height: size.height, format: FORMAT_OF[mime] };
}

/** base64 글자 수 → 바이트 수 */
function base64Bytes(base64: string): number {
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - pad);
}

/**
 * 생성 이미지 한 장(그 씬의 결과 폴더 + 파일 이름 — 경로 관문 outputImagePath)을 읽고 실제로 이미지인지 본다. 읽기는 이미지 보기와 같은
 * 프로젝트 데이터 읽기(backend.readDataFile — 이미지 목록 캐시·썸네일 파일을 만들지 않음). 이름이 맨 파일 이름이 아니면 읽지 않는다
 * (준비 단계가 이미 거름 — 한 번 더). 원본은 건드리지 않는다. 던지지 않는다.
 */
export async function readOutputImageForAgent(
  session: AgentSessionView,
  scene: AgentSceneView,
  name: string,
  maxBytes: number,
  deps: ImageReadDeps = {},
): Promise<AgentImageReadOutcome> {
  if (!name || /[\\/]/.test(name) || name === '.' || name === '..') return { ok: false, reason: 'missing' };
  let base64: string | undefined;
  try {
    base64 = await (deps.readData ?? readProjectImageRaw)(outputImagePath(session, scene, name));
  } catch {
    return { ok: false, reason: 'read-failed' };
  }
  if (!base64) return { ok: false, reason: 'missing' };
  const bytes = base64Bytes(base64);
  if (bytes > maxBytes) return { ok: false, reason: 'too-large', bytes };
  return inspectImageForAgent(base64, bytes, deps);
}

/** 읽은 이미지를 프로젝트에 저장(사람 화면과 같은 함수 — 머리 주석). 대표 이미지·바이브는 원본 크기를 적지 않는다(0). */
export async function storeImageForAgent(
  session: Session,
  kind: 'representative' | 'reference' | 'vibe',
  base64: string,
): Promise<{ path: string; srcWidth: number; srcHeight: number }> {
  if (kind === 'representative' || kind === 'vibe') {
    const path = await imageService.storeVibeImage(session, base64, false, true);
    return { path, srcWidth: 0, srcHeight: 0 };
  }
  return imageService.storeReferenceImageWithSize(session, base64);
}

export interface ImageAttachAssignOptions {
  /** 되돌리기 서비스(테스트용 — 기본은 앱의 것) */
  service?: UndoService;
}

const errText = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e));

function newReferenceItems(
  refs: AgentImageAttachAssign['references'],
  defaults: { strength: number; fidelity: number; referenceType: string },
): ReferenceItem[] {
  return refs.map((r) =>
    ReferenceItem.fromJSON({
      path: r.path,
      info: 1.0,
      // 종류·세기는 요청이 주면 그 값, 없으면 새 레퍼런스 기본값(값의 범위·모델 판정은 준비 단계가 끝냄)
      strength: r.strength ?? defaults.strength,
      fidelity: defaults.fidelity,
      referenceType: r.referenceType ?? defaults.referenceType,
      ...(r.srcWidth > 0 && r.srcHeight > 0 ? { srcWidth: r.srcWidth, srcHeight: r.srcHeight } : {}),
      ...(r.srcName ? { srcName: r.srcName } : {}),
    } as any),
  );
}

function addedOf(items: readonly ReferenceItem[]) {
  return items.map((i) => ({ referenceType: String(i.referenceType), strength: Number(i.strength) }));
}

type ReferenceEdits = NonNullable<AgentImageAttachAssign['edits']>;

/** 고칠 번호가 모두 지금 목록 안에 있는가(준비 단계가 이미 봤다 — 대입 직전에 한 번 더) */
function editsFit(list: readonly unknown[], edits: ReferenceEdits): boolean {
  return edits.every((e) => Number.isInteger(e.index) && e.index >= 0 && e.index < list.length && !!list[e.index]);
}

/** 고칠 항목들의 지금 값(실패 때 제자리로 — 공용 설정은 항목을 그 자리에서 고치므로) */
function snapEditValues(list: readonly ReferenceItem[], edits: ReferenceEdits) {
  return edits.map((e) => {
    const item = list[e.index];
    return { item, referenceType: item.referenceType, strength: item.strength, enabled: item.enabled, preferSameOutfit: item.preferSameOutfit };
  });
}

function restoreEditValues(snap: ReturnType<typeof snapEditValues>): void {
  for (const s of snap) {
    s.item.referenceType = s.referenceType;
    s.item.strength = s.strength;
    s.item.enabled = s.enabled;
    s.item.preferSameOutfit = s.preferSameOutfit;
  }
}

/**
 * 이미 붙은 항목을 그 자리에서 고친다(사람 화면 CharacterReferenceEditor 와 같이 — 종류를 바꾸면 「같은 의상 선호」 명시 값을 지운다).
 * runInAction 안에서 부른다.
 */
function applyEdits(list: readonly ReferenceItem[], edits: ReferenceEdits): void {
  for (const e of edits) {
    const item = list[e.index];
    if (e.referenceType !== undefined) {
      item.referenceType = e.referenceType;
      item.preferSameOutfit = undefined;
    }
    if (e.strength !== undefined) item.strength = e.strength;
    if (e.enabled !== undefined) item.enabled = e.enabled;
  }
}

// ── 바이브(2026-12-10 — add_vibes·edit_vibes) ──

/** 새 바이브 항목 — 화면 두 편집기와 같은 VibeItem.fromJSON, 값은 요청이 주면 그 값, 없으면 새 바이브 기본값(vibeEditorSpec) */
function newVibeItems(vibes: NonNullable<AgentImageAttachAssign['vibes']>): VibeItem[] {
  return vibes.map((v) =>
    VibeItem.fromJSON({
      path: v.path,
      info: v.info ?? VIBE_NEW_DEFAULTS.info,
      strength: v.strength ?? VIBE_NEW_DEFAULTS.strength,
      ...(v.srcName ? { srcName: v.srcName } : {}),
    } as any),
  );
}

function vibesFit(list: readonly unknown[], edits: readonly AgentVibeEdit[]): boolean {
  return edits.every((e) => Number.isInteger(e.index) && e.index >= 0 && e.index < list.length && !!list[e.index]);
}

function snapVibeValues(list: readonly VibeItem[], edits: readonly AgentVibeEdit[]) {
  return edits.map((e) => {
    const item = list[e.index];
    return { item, strength: item.strength, info: item.info };
  });
}

function restoreVibeValues(snap: ReturnType<typeof snapVibeValues>): void {
  for (const s of snap) {
    s.item.strength = s.strength;
    s.item.info = s.info;
  }
}

/** 이미 붙은 바이브를 그 자리에서 고친다(화면 VibeEditor 의 setWorkflowItemValue 와 같이 항목 값 대입). runInAction 안에서 부른다. */
function applyVibeEdits(list: readonly VibeItem[], edits: readonly AgentVibeEdit[]): void {
  for (const e of edits) {
    const item = list[e.index];
    if (e.strength !== undefined) item.strength = e.strength;
    if (e.info !== undefined) item.info = e.info;
  }
}

function vibeOutcomeOf(list: readonly VibeItem[], added: readonly VibeItem[], oldList: readonly VibeItem[], edits: readonly AgentVibeEdit[]) {
  return {
    vibeCount: list.length,
    addedVibes: added.map((v) => ({ strength: Number(v.strength), info: Number(v.info) })),
    ...(edits.length > 0
      ? { editedVibes: edits.map((e) => ({ index: e.index, strength: Number(oldList[e.index].strength), info: Number(oldList[e.index].info) })) }
      : {}),
  };
}

// ── 빼기(2026-12-12 — remove_references·remove_vibes) ──

/** 뺄 번호가 모두 지금 목록 안에 있는가(준비 단계가 이미 봤다 — 대입 직전에 한 번 더) */
function indicesFit(list: readonly unknown[], indices: readonly number[]): boolean {
  return indices.every((i) => Number.isInteger(i) && i >= 0 && i < list.length && !!list[i]);
}

/** 뺄 번호를 거른 남은 항목(순서 그대로) — 화면 편집기의 삭제(목록 filter)와 같은 결과. 파일은 건드리지 않는다 */
function keptOf<T>(list: readonly T[], removed: readonly number[]): T[] {
  return list.filter((_, i) => !removed.includes(i));
}

function editedOf(list: readonly ReferenceItem[], edits: ReferenceEdits) {
  if (edits.length === 0) return {};
  return {
    edited: edits.map((e) => {
      const item = list[e.index];
      return { index: e.index, referenceType: String(item.referenceType), strength: Number(item.strength), enabled: item.enabled !== false };
    }),
  };
}

function assignToPreset(
  session: Session,
  name: string,
  req: AgentImageAttachAssign,
  label: string,
  opts: ImageAttachAssignOptions,
): AgentImageAttachRunOutcome {
  const target = session.getCharacterPreset(name);
  if (!target) return { ok: false, reason: 'gone' };
  const items = newReferenceItems(req.references, referenceDefaultsFor(req.modelVersion));
  const before = snapCharacterState(session);
  const objects = Array.from(session.characterPresets.values());
  const oldRefs = Array.isArray(target.characterReferences) ? target.characterReferences.slice() : [];
  const edits = req.edits ?? [];
  if (!editsFit(oldRefs, edits)) return { ok: false, reason: 'gone' };
  // 바이브(캐릭터 프리셋 편집기의 바이브 칸 — 대표 이미지·레퍼런스와 같은 기록)
  const oldVibes: VibeItem[] = Array.isArray(target.vibes) ? target.vibes.slice() : [];
  const vibeEdits = req.vibeEdits ?? [];
  if (!vibesFit(oldVibes, vibeEdits)) return { ok: false, reason: 'gone' };
  const vibeItems = newVibeItems(req.vibes ?? []);
  const removeRefs = req.removeReferences ?? [];
  const removeVibes = req.removeVibes ?? [];
  if (!indicesFit(oldRefs, removeRefs) || !indicesFit(oldVibes, removeVibes)) return { ok: false, reason: 'gone' };
  // 비울 대표 이미지가 그사이 없어졌으면 바꾸지 않음(전부 아니면 전무)
  if (req.clearRepresentativeImage && !(typeof target.representativeImage === 'string' && target.representativeImage.length > 0)) {
    return { ok: false, reason: 'gone' };
  }
  // 빼고 남을 항목(뺄 번호 = 더하기 전 목록) — 화면 편집기의 삭제와 같이 목록에서 거르기만(파일은 지우지 않음)
  const keptRefs = keptOf(oldRefs, removeRefs);
  const keptVibes = keptOf(oldVibes, removeVibes);
  const touchesVibes = vibeItems.length > 0 || vibeEdits.length > 0 || removeVibes.length > 0;
  let outcome: AgentImageAttachRunOutcome = { ok: false, reason: 'failed' };
  editCharacterPresets(
    session,
    label,
    () => {
      try {
        runInAction(() => {
          if (req.representativeImage !== undefined) target.representativeImage = req.representativeImage;
          // 대표 이미지 비우기 — 화면 「삭제」와 같이 참조만 빈 글자로(이미지 파일은 지우지 않음)
          else if (req.clearRepresentativeImage) target.representativeImage = '';
          // 고치기 → 빼기 → 더하기(번호 = 더하기 전 목록) — 같은 기록 안(실패하면 restoreCharacterState 가 통째로 되돌림)
          applyEdits(oldRefs, edits);
          if (items.length > 0 || removeRefs.length > 0) target.characterReferences = keptRefs.concat(items);
          applyVibeEdits(oldVibes, vibeEdits);
          if (vibeItems.length > 0 || removeVibes.length > 0) target.vibes = keptVibes.concat(vibeItems);
        });
      } catch (e) {
        restoreCharacterState(session, before);
        outcome = { ok: false, reason: 'failed', detail: errText(e) };
        return;
      }
      // 있던 프리셋 객체·그 프리셋의 남길 레퍼런스·바이브가 하나도 빠지지 않았는가 — 빠졌으면 통째로 되돌린다(뺄 번호 밖은 지우지 않는다)
      const now = new Set(Array.from(session.characterPresets.values()));
      const nowRefs = new Set(target.characterReferences ?? []);
      const nowVibes = new Set(target.vibes ?? []);
      if (objects.some((p) => !now.has(p)) || keptRefs.some((r) => !nowRefs.has(r)) || keptVibes.some((v) => !nowVibes.has(v))) {
        restoreCharacterState(session, before);
        outcome = { ok: false, reason: 'shrank' };
        return;
      }
      outcome = {
        ok: true,
        referenceCount: target.characterReferences.length,
        added: addedOf(items),
        ...editedOf(oldRefs, edits),
        ...(touchesVibes ? vibeOutcomeOf(target.vibes, vibeItems, oldVibes, vibeEdits) : {}),
      };
    },
    opts.service ? { service: opts.service } : {},
  );
  return outcome;
}

function assignToShared(
  session: Session,
  workflowType: string,
  field: string,
  req: AgentImageAttachAssign,
  label: string,
  opts: ImageAttachAssignOptions,
): AgentImageAttachRunOutcome {
  // 공용 설정은 지금 창의 프로젝트·지금 고른 작업 종류만(실행기가 같은 동기 흐름에서 이미 확인함 — 여기서 한 번 더)
  if (appState.curSession !== session) return { ok: false, reason: 'not-current' };
  const flow = session.selectedWorkflow;
  if (!flow || flow.workflowType !== workflowType) return { ok: false, reason: 'gone' };
  let shared: any;
  try {
    shared = session.getCommonSetup(flow)[2];
  } catch {
    return { ok: false, reason: 'gone' };
  }
  if (!shared || !Array.isArray(shared[field])) return { ok: false, reason: 'gone' };
  const list = shared[field] as ReferenceItem[];
  const oldItems = list.slice();
  const edits = req.edits ?? [];
  if (!editsFit(oldItems, edits)) return { ok: false, reason: 'gone' };
  const editSnap = snapEditValues(oldItems, edits);
  const items = newReferenceItems(req.references, readReferenceDefaults(referenceDefaultsFamily(req.modelVersion)));
  // 바이브 칸(바이브를 더하거나 고칠 때만 — 사람 화면 VibeEditor 와 같은 기록 함수, 같은 기록 안)
  const vibeField = req.target.kind === 'shared' ? req.target.vibeField : undefined;
  const vibeEdits = req.vibeEdits ?? [];
  const vibeItems = newVibeItems(req.vibes ?? []);
  const removeRefs = req.removeReferences ?? [];
  const removeVibes = req.removeVibes ?? [];
  const touchesVibes = vibeItems.length > 0 || vibeEdits.length > 0 || removeVibes.length > 0;
  if (touchesVibes && (!vibeField || !Array.isArray(shared[vibeField]))) return { ok: false, reason: 'gone' };
  const vibeList: VibeItem[] = touchesVibes ? (shared[vibeField as string] as VibeItem[]) : [];
  const oldVibes = vibeList.slice();
  if (!vibesFit(oldVibes, vibeEdits)) return { ok: false, reason: 'gone' };
  if (!indicesFit(oldItems, removeRefs) || !indicesFit(oldVibes, removeVibes)) return { ok: false, reason: 'gone' };
  // 빼고 남을 항목(뺄 번호 = 더하기 전 목록 — 화면의 삭제 버튼과 같이 목록에서 거르기만, 파일은 지우지 않음)
  const keptItems = keptOf(oldItems, removeRefs);
  const keptVibes = keptOf(oldVibes, removeVibes);
  const vibeSnap = snapVibeValues(oldVibes, vibeEdits);
  const undoTargets: ['shared', string][] = touchesVibes ? [['shared', field], ['shared', vibeField as string]] : [['shared', field]];
  const rollback = () =>
    runInAction(() => {
      restoreEditValues(editSnap);
      list.splice(0, list.length, ...oldItems);
      if (touchesVibes) {
        restoreVibeValues(vibeSnap);
        vibeList.splice(0, vibeList.length, ...oldVibes);
      }
    });
  let outcome: AgentImageAttachRunOutcome = { ok: false, reason: 'failed' };
  editWorkflowFields(
    session,
    { shared },
    undoTargets,
    label,
    () => {
      try {
        // 사람 화면(CharacterReferenceEditor·VibeEditor)과 같이 있던 항목은 그 자리에서 고치고(번호 = 더하기 전 목록), 뺄 항목은 살아 있는
        // 배열에서 거르고(화면은 새 배열로 바꾸지만 결과 목록은 같음 — 살아 있는 배열을 지켜 줄어듦 확인을 그대로 씀), 새 항목은 뒤에 더한다
        runInAction(() => {
          applyEdits(oldItems, edits);
          if (removeRefs.length > 0) list.splice(0, list.length, ...keptItems);
          for (const item of items) list.push(item);
          applyVibeEdits(oldVibes, vibeEdits);
          if (removeVibes.length > 0) vibeList.splice(0, vibeList.length, ...keptVibes);
          for (const item of vibeItems) vibeList.push(item);
        });
      } catch (e) {
        rollback();
        outcome = { ok: false, reason: 'failed', detail: errText(e) };
        return;
      }
      const now = new Set(shared[field] ?? []);
      const nowVibes = new Set(touchesVibes ? (shared[vibeField as string] ?? []) : []);
      const vibesShrank = touchesVibes && (shared[vibeField as string] !== vibeList || keptVibes.some((v) => !nowVibes.has(v)));
      if (shared[field] !== list || keptItems.some((r) => !now.has(r)) || vibesShrank) {
        runInAction(() => {
          shared[field] = list;
          if (touchesVibes) shared[vibeField as string] = vibeList;
        });
        rollback();
        outcome = { ok: false, reason: 'shrank' };
        return;
      }
      outcome = {
        ok: true,
        referenceCount: list.length,
        added: addedOf(items),
        ...editedOf(oldItems, edits),
        ...(touchesVibes ? vibeOutcomeOf(vibeList, vibeItems, oldVibes, vibeEdits) : {}),
      };
    },
    opts.service ? { service: opts.service } : {},
  );
  return outcome;
}

/** 저장한 이미지를 대상에 붙인다(동기, 기록 하나). 실패면 바꾸지 않은 상태로 답한다. 던지지 않는다. */
export function assignAttachedImagesForAgent(
  session: Session,
  req: AgentImageAttachAssign,
  label: string,
  opts: ImageAttachAssignOptions = {},
): AgentImageAttachRunOutcome {
  try {
    return req.target.kind === 'preset'
      ? assignToPreset(session, req.target.name, req, label, opts)
      : assignToShared(session, req.target.workflowType, req.target.field, req, label, opts);
  } catch (e) {
    return { ok: false, reason: 'failed', detail: errText(e) };
  }
}
