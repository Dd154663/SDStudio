// AI 에이전트 — image_attach(이미지 붙이기)를 실제 앱에 잇는 곳(models/agent 의 순수 파일은 파일·저장·기록 함수·앱 상태를 모른다).
//
// 부르는 쪽은 실행기(agent/agentWriteRuntime.ts)의 imageAttachModel·imageAttachRead·imageAttachStore·imageAttachAssign 넷뿐. 숨김 스위치가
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
import { ReferenceItem } from './types';
import type { Session } from './types';
import type { UndoService } from './undoService';
import type { ExternalImageReadResult } from '../backend';
import type {
  AgentImageAttachAssign,
  AgentImageAttachRunOutcome,
  AgentImageReadOutcome,
  AgentReferenceModel,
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
  return {
    version,
    supported: spec.supported,
    ...(spec.blockReason ? { blockReason: spec.blockReason } : {}),
    outfit: spec.outfit,
    strengthMax: spec.strengthMax,
  };
}

/** 읽기에 끼울 수 있는 것(테스트용 — 기본은 앱의 것) */
export interface ImageReadDeps {
  readFile?: (path: string, maxBytes: number) => Promise<ExternalImageReadResult>;
  /** data URI 를 디코드해 가로·세로를 돌려준다(못 열면 던짐) */
  decode?: (dataUri: string) => Promise<{ width: number; height: number }>;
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
  const mime = importImageMimeFromBase64(read.base64);
  if (!mime) return { ok: false, reason: 'not-image', bytes: read.bytes };
  let size: { width: number; height: number };
  try {
    size = await (deps.decode ?? decodeNow)(`data:${mime};base64,${read.base64}`);
  } catch {
    return { ok: false, reason: 'decode-failed', bytes: read.bytes };
  }
  if (!(size.width >= 1 && size.height >= 1)) return { ok: false, reason: 'empty-size', bytes: read.bytes };
  return { ok: true, base64: read.base64, bytes: read.bytes, width: size.width, height: size.height, format: FORMAT_OF[mime] };
}

/** 읽은 이미지를 프로젝트에 저장(사람 화면과 같은 함수 — 머리 주석). 대표 이미지는 원본 크기를 적지 않는다(0). */
export async function storeImageForAgent(
  session: Session,
  kind: 'representative' | 'reference',
  base64: string,
): Promise<{ path: string; srcWidth: number; srcHeight: number }> {
  if (kind === 'representative') {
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
  let outcome: AgentImageAttachRunOutcome = { ok: false, reason: 'failed' };
  editCharacterPresets(
    session,
    label,
    () => {
      try {
        runInAction(() => {
          if (req.representativeImage !== undefined) target.representativeImage = req.representativeImage;
          // 고치기 먼저(번호 = 더하기 전 목록) — 같은 기록 안(실패하면 restoreCharacterState 가 통째로 되돌림)
          applyEdits(oldRefs, edits);
          if (items.length > 0) target.characterReferences = oldRefs.concat(items);
        });
      } catch (e) {
        restoreCharacterState(session, before);
        outcome = { ok: false, reason: 'failed', detail: errText(e) };
        return;
      }
      // 있던 프리셋 객체·그 프리셋의 있던 레퍼런스가 하나도 빠지지 않았는가 — 빠졌으면 통째로 되돌린다(이 도구는 지우지 않는다)
      const now = new Set(Array.from(session.characterPresets.values()));
      const nowRefs = new Set(target.characterReferences ?? []);
      if (objects.some((p) => !now.has(p)) || oldRefs.some((r) => !nowRefs.has(r))) {
        restoreCharacterState(session, before);
        outcome = { ok: false, reason: 'shrank' };
        return;
      }
      outcome = { ok: true, referenceCount: target.characterReferences.length, added: addedOf(items), ...editedOf(oldRefs, edits) };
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
  let outcome: AgentImageAttachRunOutcome = { ok: false, reason: 'failed' };
  editWorkflowFields(
    session,
    { shared },
    [['shared', field]],
    label,
    () => {
      try {
        // 사람 화면(CharacterReferenceEditor)과 같이 있던 항목은 그 자리에서 고치고(번호 = 더하기 전 목록), 새 항목은 살아 있는 배열 뒤에 더한다
        runInAction(() => {
          applyEdits(oldItems, edits);
          for (const item of items) list.push(item);
        });
      } catch (e) {
        runInAction(() => {
          restoreEditValues(editSnap);
          list.splice(0, list.length, ...oldItems);
        });
        outcome = { ok: false, reason: 'failed', detail: errText(e) };
        return;
      }
      const now = new Set(shared[field] ?? []);
      if (shared[field] !== list || oldItems.some((r) => !now.has(r))) {
        runInAction(() => {
          shared[field] = list;
          restoreEditValues(editSnap);
          list.splice(0, list.length, ...oldItems);
        });
        outcome = { ok: false, reason: 'shrank' };
        return;
      }
      outcome = { ok: true, referenceCount: list.length, added: addedOf(items), ...editedOf(oldItems, edits) };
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
