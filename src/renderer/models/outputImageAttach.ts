/**
 * 생성 이미지를 공용 설정의 캐릭터 레퍼런스·바이브로 바로 붙이기(2026-12-11 사용자 요청 — 이미지 우클릭 메뉴
 * 「캐릭터 레퍼런스에 추가」·「바이브에 추가」, AppContextMenu 의 Image·GallaryImage·HistoryImage 세 메뉴).
 *
 * · 붙는 곳 = 지금 고른 작업 종류(session.selectedWorkflow — 이미지생성)의 공용 설정. 사전 세팅 패널의 레퍼런스·바이브 버튼으로
 *   파일을 올리는 것과 같은 칸·같은 저장 함수·같은 처음 값(레퍼런스 = referenceDefaults, 바이브 = vibeEditorSpec.VIBE_NEW_DEFAULTS).
 *   변형 씬의 이미지에서 불러도 붙는 곳은 같다(변형 씬 프리셋 안의 레퍼런스·바이브는 다루지 않는다). 캐릭터 프리셋도 다루지 않는다.
 * · 잠금은 화면 버튼과 같은 판정(레퍼런스 = referenceEditorSpec.blockReason, 바이브 = vibeEditorSpec.vibeLockReason) — 걸리면 붙이지
 *   않고 사유를 돌려준다(메뉴 항목은 숨기지 않는다).
 * · 캐릭터 프리셋 순차 생성 중(일시정지 포함)에는 붙이지 않는다 — 도는 동안 공용 설정의 캐릭터 항목을 바꿔 끼우고 끝날 때 시작 전으로
 *   되돌리므로, 그사이에 붙인 것이 말없이 사라진다(에이전트 image_attach 와 같은 차단).
 * · 여러 장 = 한 번에 붙이고 되돌리기 1항목(editWorkflowFields 한 번). 이름표는 화면과 같은 「캐릭터 레퍼런스 추가」·「바이브 이미지 추가」,
 *   여러 장이면 뒤에 「N장」. 못 읽은 장은 건너뛰고 수를 알린다(전부 못 읽으면 실패).
 * · 캐릭터 레퍼런스의 Anlas 소모는 경고·확인하지 않는다(사용자 방침 2026-12-06).
 */
import { runInAction } from 'mobx';
import { backend, cyclingSessionService, imageService, workFlowService } from '.';
import { dataUriToBase64 } from './ImageService';
import { normalizeModelVersion } from '../backends/genVendors/naiModelCapabilities';
import { ModelVersion } from '../backends/imageGen';
import { referencesForModel } from '../backends/genVendors/naiReference';
import { editWorkflowFields } from './presetUndo';
import { readReferenceDefaults, referenceDefaultsFamily } from './referenceDefaults';
import { referenceEditorSpec, referenceLockText } from './referenceEditorSpec';
import { ReferenceItem, VibeItem } from './types';
import type { Session } from './types';
import { attachedNameOfFile } from './attachedImageName';
import { UNDO_TEXT } from './undoService';
import type { UndoService } from './undoService';
import { VIBE_NEW_DEFAULTS, vibeLockReason } from './vibeEditorSpec';

export type OutputAttachKind = 'reference' | 'vibe';

export const OUTPUT_ATTACH_TEXT = {
  noProject: '열린 프로젝트가 없습니다.',
  noWorkflow: '고른 작업 종류가 없어 붙일 곳이 없습니다. 사전 세팅 패널을 한 번 열어 주세요.',
  noField: (kind: OutputAttachKind) =>
    kind === 'reference'
      ? '지금 작업 종류의 공용 설정에는 캐릭터 레퍼런스 칸이 없습니다.'
      : '지금 작업 종류의 공용 설정에는 바이브 칸이 없습니다.',
  cycling: '캐릭터 프리셋 순차 생성 중에는 공용 설정에 붙일 수 없습니다. 끝난 뒤 다시 시도해 주세요.',
  vibeNoModel: '이 모델(V5)은 바이브를 지원하지 않습니다.',
  vibeReferences: '캐릭터 레퍼런스를 사용 중이라 바이브를 쓸 수 없습니다(V4.5).',
  readFailed: '이미지를 읽지 못했습니다.',
  storeFailed: '이미지를 저장하지 못했습니다.',
  changed: '붙이는 사이에 프로젝트나 작업 종류가 바뀌어 붙이지 않았습니다.',
  done: (kind: OutputAttachKind, count: number, skipped: number) =>
    `${kind === 'reference' ? '캐릭터 레퍼런스' : '바이브'} ${count}장 추가${skipped > 0 ? ` (${skipped}장은 읽지 못함)` : ''}`,
} as const;

export type OutputAttachOutcome =
  | { ok: true; count: number; skipped: number; message: string }
  | { ok: false; message: string };

/** 끼울 수 있는 것(테스트용 — 기본은 앱의 것) */
export interface OutputAttachDeps {
  /** 지금 생성 모델 */
  modelVersion?: () => Promise<unknown>;
  /** 이미지 하나 읽기(data URI 또는 base64 — 못 읽으면 null·undefined·던짐) */
  fetch?: (path: string) => Promise<string | null | undefined>;
  storeReference?: (session: Session, base64: string) => Promise<{ path: string; srcWidth: number; srcHeight: number }>;
  storeVibe?: (session: Session, base64: string) => Promise<string>;
  /** 캐릭터 프리셋 순차 생성이 도는 중인가(일시정지 포함) */
  cycling?: () => boolean;
  /** 지금도 이 세션이 열린 프로젝트인가 */
  isCurrent?: (session: Session) => boolean;
  /** 항목에 적을 원래 이름(attachedImageName) — 기본은 경로의 파일 이름만 */
  nameOf?: (path: string) => string | undefined;
  service?: UndoService;
}

const FIELD_TYPE: Record<OutputAttachKind, string> = { reference: 'characterReferences', vibe: 'vibeSet' };

interface Target {
  workflowType: string;
  field: string;
  shared: any;
}

/** 붙일 칸(지금 고른 작업 종류의 공용 설정). 없으면 사유. */
function targetOf(session: Session, kind: OutputAttachKind): Target | string {
  const type = session.selectedWorkflow?.workflowType;
  if (!type) return OUTPUT_ATTACH_TEXT.noWorkflow;
  const def = workFlowService.getDef(type);
  const field = def && !def.i2i ? def.sharedVars.find((v) => v.type === FIELD_TYPE[kind]) : undefined;
  const shared: any = session.presetShareds.get(type);
  if (!field || !shared || !Array.isArray(shared[field.name])) return OUTPUT_ATTACH_TEXT.noField(kind);
  return { workflowType: type, field: field.name, shared };
}

const defaultCycling = () => {
  const state = cyclingSessionService?.state;
  return state === 'running' || state === 'paused';
};

/**
 * 생성 이미지(저장소 경로들)를 공용 설정의 레퍼런스·바이브 목록 뒤에 붙인다(머리 주석). 던지지 않는다.
 * isCurrent 를 주면 기다린 뒤에도 그 프로젝트가 열려 있는지 본다(메뉴는 appState.curSession 과 비교).
 */
export async function attachOutputImagesToShared(
  session: Session | undefined,
  kind: OutputAttachKind,
  paths: readonly string[],
  deps: OutputAttachDeps = {},
): Promise<OutputAttachOutcome> {
  const fail = (message: string): OutputAttachOutcome => ({ ok: false, message });
  if (!session) return fail(OUTPUT_ATTACH_TEXT.noProject);
  const list = paths.filter((p) => typeof p === 'string' && p.length > 0);
  if (list.length === 0) return fail(OUTPUT_ATTACH_TEXT.readFailed);
  const cycling = deps.cycling ?? defaultCycling;
  const first = targetOf(session, kind);
  if (typeof first === 'string') return fail(first);
  if (cycling()) return fail(OUTPUT_ATTACH_TEXT.cycling);
  // 모델 판정(화면 버튼의 잠금과 같은 함수)
  let version: string = ModelVersion.V4_5;
  try {
    version = normalizeModelVersion(await (deps.modelVersion ?? (async () => (await backend.getConfig()).modelVersion))());
  } catch {
    version = ModelVersion.V4_5;
  }
  if (kind === 'reference') {
    const block = referenceEditorSpec(version).blockReason;
    if (block !== undefined) return fail(referenceLockText(block).label);
  } else {
    const refs = first.shared.characterReferences;
    const active = Array.isArray(refs) ? referencesForModel(refs as ReferenceItem[], version as ModelVersion).length : 0;
    const lock = vibeLockReason(version, active);
    if (lock === 'no-vibe') return fail(OUTPUT_ATTACH_TEXT.vibeNoModel);
    if (lock === 'references') return fail(OUTPUT_ATTACH_TEXT.vibeReferences);
  }
  // 읽기 → 저장(프로젝트 상태는 아직 그대로)
  const fetch = deps.fetch ?? ((p: string) => imageService.fetchImage(p));
  const storeReference = deps.storeReference ?? ((s: Session, b: string) => imageService.storeReferenceImageWithSize(s, b));
  const storeVibe = deps.storeVibe ?? ((s: Session, b: string) => imageService.storeVibeImage(s, b, false, true));
  const items: (ReferenceItem | VibeItem)[] = [];
  let skipped = 0;
  const defaults = readReferenceDefaults(referenceDefaultsFamily(version));
  for (const path of list) {
    let base64: string | undefined;
    try {
      const image = await fetch(path);
      base64 = image ? dataUriToBase64(image) : undefined;
    } catch {
      base64 = undefined;
    }
    if (!base64) {
      skipped += 1;
      continue;
    }
    // 원래 이름(에이전트 읽기의 source) — 메뉴가 씬을 알면 「씬 이름/파일 이름」, 모르면 파일 이름만
    const srcName = (deps.nameOf ?? attachedNameOfFile)(path);
    try {
      if (kind === 'reference') {
        const stored = await storeReference(session, base64);
        items.push(
          ReferenceItem.fromJSON({
            path: stored.path,
            info: 1.0,
            strength: defaults.strength,
            fidelity: defaults.fidelity,
            referenceType: defaults.referenceType,
            ...(stored.srcWidth > 0 && stored.srcHeight > 0 ? { srcWidth: stored.srcWidth, srcHeight: stored.srcHeight } : {}),
            ...(srcName ? { srcName } : {}),
          } as any),
        );
      } else {
        const stored = await storeVibe(session, base64);
        items.push(VibeItem.fromJSON({ path: stored, ...VIBE_NEW_DEFAULTS, ...(srcName ? { srcName } : {}) }));
      }
    } catch {
      return fail(OUTPUT_ATTACH_TEXT.storeFailed);
    }
  }
  if (items.length === 0) return fail(OUTPUT_ATTACH_TEXT.readFailed);
  // 기다린 뒤 다시 확인(동기) — 같은 프로젝트·같은 작업 종류·같은 공용 설정 객체, 순차 생성 아님
  if (deps.isCurrent && !deps.isCurrent(session)) return fail(OUTPUT_ATTACH_TEXT.changed);
  const again = targetOf(session, kind);
  if (typeof again === 'string' || again.shared !== first.shared || again.field !== first.field || again.workflowType !== first.workflowType) {
    return fail(OUTPUT_ATTACH_TEXT.changed);
  }
  if (cycling()) return fail(OUTPUT_ATTACH_TEXT.cycling);
  const base = kind === 'reference' ? UNDO_TEXT.referenceAdd : UNDO_TEXT.vibeAdd;
  const label = items.length > 1 ? UNDO_TEXT.imagesAddedMany(base, items.length) : base;
  editWorkflowFields(
    session,
    { shared: first.shared },
    [['shared', first.field]],
    label,
    () =>
      runInAction(() => {
        for (const item of items) first.shared[first.field].push(item);
      }),
    deps.service ? { service: deps.service } : {},
  );
  return { ok: true, count: items.length, skipped, message: OUTPUT_ATTACH_TEXT.done(kind, items.length, skipped) };
}
