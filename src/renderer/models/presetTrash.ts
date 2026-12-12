// 사전 세팅(그림체)·로컬 캐릭터 프리셋 휴지통의 규칙(2026-12-12 사용자 결정 — 프로젝트 파일 안 칸 하나·사람 삭제도 담음 — 기한은 같은 날 14일로).
// 서비스를 불러오지 않는 규칙 모듈(jest __tests__/presetTrash.test.ts). 저장 모양은 presetTrashFormat.ts. 구성은 조각 휴지통(pieceTrash.ts)을 따른다.
//
// · 범위 = 이 프로젝트의 사전 세팅(session.presets)과 로컬 캐릭터 프리셋(session.characterPresets). 글로벌 쪽은 다루지 않는다(글로벌 휴지통).
// · 사람(사전 세팅 편집기·캐릭터 프리셋 창)과 에이전트가 같은 함수로 지운다 — 프리셋 하나 = 한 항목.
//   되돌리기에 기록하는 「삭제」는 presetTrashUndo.ts 의 deletePresetsRecorded·deleteCharacterPresetsRecorded(이 모듈의 movePresetsToTrash·
//   moveCharacterPresetsToTrash 를 감싼다). 휴지통 화면의 복원·영구 삭제·비우기는 기록하지 않는다(조각·글로벌 휴지통과 같음).
// · 그림체(사전 세팅)는 작업 종류마다 마지막 하나는 못 지운다(종전 화면 규칙 그대로) — 지우면 0개가 되는 요청은 하나도 옮기지 않는다.
// · 캐릭터 프리셋을 지울 때 적용 해제는 **모든 작업 종류의 공용 설정에서** 한 번에 한다(releaseAppliedCharacterPresets).
//   휴지통에서 되살릴 때는 프리셋만 — 적용 상태는 되살리지 않는다(사용자 결정 4. Ctrl+Z 는 기록이 적용 상태까지 되살린다).
// · 보관 기한 14일(projectJsonTrashRetention.ts — 사람·에이전트 같음): 그 프로젝트를 쓰기 가능하게 열 때 expirePresetTrash 가
//   기한 지난 항목을 뺀다(projectJsonTrashExpiry.ts). 항목마다 넣은 시각(deletedAt)과, 에이전트가 넣었으면 그 표시(agent)를 남긴다.
// · 복원 = 원래 이름·원래 자리(넘치면 끝). 같은 이름이 이미 있으면 정책: 'rename'(번호를 붙인 새 이름 — 그 도메인의 기존 규칙:
//   사전 세팅 = Session.uniquePresetName「X1」, 캐릭터 프리셋 = Session.uniqueCharacterPresetName「X1」) / 'skip'(휴지통에 남김).
//   덮어쓰기는 없다. 정책이 없는데 겹치면 아무것도 바꾸지 않고 겹친 목록을 돌려준다(부르는 쪽이 묻거나 거절).
// · 영구 삭제·비우기도 이미지 파일은 지우지 않는다(프리셋이 가리키는 그림 파일은 다른 프리셋·씬과 함께 쓰일 수 있음 — 종전 삭제와 같음).
// · 저장은 기존 자동 저장(RS.watch → persist)만 — 이 모듈은 MobX 대입만 한다(runInAction). 잠금·파일 쓰기 없음.
import { runInAction } from 'mobx';
import { workFlowService } from '.';
import { CharacterPreset } from './types';
import type { ICharacterPreset, Session } from './types';
import { appliedCharacterPresetNamesOf } from './appliedCharacterPreset';
import type { TrashOrigin, TrashSceneAgentMark } from './agentTrashMark';
import type { PresetTrashItem, PresetTrashKind } from './presetTrashFormat';
import { isKnownTrashTime, isProjectJsonTrashExpired } from './projectJsonTrashRetention';
import type { ProjectJsonTrashExpireResult } from './projectJsonTrashRetention';

export type { PresetTrashItem, PresetTrashKind } from './presetTrashFormat';

/** 같은 이름이 이미 있을 때의 정책(덮어쓰기는 만들지 않는다) */
export type PresetTrashConflictPolicy = 'rename' | 'skip';

/** 사용자 문구 단일 출처(실패 사유) */
export const PRESET_TRASH_TEXT = {
  notInTrash: '휴지통에 없는 항목입니다(이미 복원했거나 영구 삭제했습니다).',
  lastPreset: '마지막 사전 세팅은 삭제할 수 없습니다',
  unknownWorkflow: (type: string) => `이 버전이 모르는 작업 종류(${type})의 사전 세팅이라 복원하지 못했습니다.`,
  brokenData: '저장된 내용이 깨져 복원하지 못했습니다.',
  conflict: (names: string) => `같은 이름이 이미 있어 복원하지 않았습니다: ${names}`,
} as const;

const deepCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

let idSeq = 0;
/** 휴지통 항목 id — 이 프로젝트 휴지통 안에서 겹치지 않는 글 */
export function newPresetTrashId(taken: (id: string) => boolean, now: number = Date.now()): string {
  for (;;) {
    idSeq = (idSeq + 1) % 1679616;
    const id = `st-${now.toString(36)}-${idSeq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    if (!taken(id)) return id;
  }
}

/** 휴지통 배열 — 칸이 없는 세션 모양(테스트 가짜·옛 객체)도 빈 휴지통으로 */
function trashOf(session: Session): readonly PresetTrashItem[] {
  return session.presetTrash ?? [];
}

function hasTrashId(session: Session, id: string): boolean {
  return trashOf(session).some((t) => t.id === id);
}

/** 넣은 주체 표시 — 에이전트일 때만(사람은 표시 없음). 모양은 씬 휴지통 표시와 같다(agentTrashMark.ts) */
export function presetTrashAgentMark(origin: TrashOrigin | undefined, now: number): TrashSceneAgentMark | undefined {
  if (!origin || origin.by !== 'agent') return undefined;
  return { at: now, byAgent: true, ...(origin.tool ? { tool: origin.tool } : {}) };
}

export interface PresetTrashMoveOptions {
  /** 삭제 시각(ms, 기본 Date.now()) */
  now?: number;
  /** 넣은 주체 — 에이전트면 항목에 표시를 남긴다(없으면 사람) */
  origin?: TrashOrigin;
  /** 이름 → 이 id 로 만든다(다시 실행이 같은 항목을 되살릴 때). 이미 휴지통에 있으면 새 id */
  ids?: Readonly<Record<string, string>>;
  /** 이름 → 넣은 표시를 이것으로(다시 실행이 처음 표시를 그대로 다시 달 때 — origin 보다 앞섬) */
  agentMarks?: Readonly<Record<string, TrashSceneAgentMark | undefined>>;
}

/** 휴지통으로 옮긴 결과 */
export interface PresetTrashMoveResult {
  /** 만든 항목(사본) — 옮긴 순서대로 */
  items: PresetTrashItem[];
  /** 지금 목록에 없어 옮기지 못한 이름 */
  missing: string[];
  /** 하나도 옮기지 않은 사유(사전 세팅 — 지우면 그 작업 종류가 0개가 됨). 있으면 items 는 빈 배열 */
  refused?: string;
}

function makeItem(
  session: Session,
  kind: PresetTrashKind,
  name: string,
  index: number,
  data: Record<string, unknown>,
  now: number,
  opts: PresetTrashMoveOptions,
  taken: (id: string) => boolean,
  workflowType?: string,
): PresetTrashItem {
  const wanted = opts.ids?.[name];
  const mark = opts.agentMarks && name in opts.agentMarks ? opts.agentMarks[name] : presetTrashAgentMark(opts.origin, now);
  return {
    id: wanted && !taken(wanted) ? wanted : newPresetTrashId(taken, now),
    kind,
    name,
    ...(kind === 'preset' ? { workflowType } : {}),
    index,
    deletedAt: now,
    data: deepCopy(data),
    ...(mark ? { agent: { ...mark } } : {}),
  };
}

function uniqueNames(names: readonly string[]): string[] {
  return Array.from(new Set(names));
}

/**
 * 사전 세팅(그림체)을 휴지통으로(기록 없음). 같은 이름이 여럿이면 첫 것. 지우면 그 작업 종류가 0개가 되면 하나도 옮기지 않고 refused.
 * 지금 고른 사전 세팅을 지웠으면 선택을 남은 첫 사전 세팅으로 옮긴다(일괄 삭제 창의 종전 규칙).
 */
export function movePresetsToTrash(
  session: Session,
  workflowType: string,
  names: readonly string[],
  opts: PresetTrashMoveOptions = {},
): PresetTrashMoveResult {
  const list = session.presets.get(workflowType) ?? [];
  const wanted = uniqueNames(names);
  const missing = wanted.filter((n) => !list.some((p) => p?.name === n));
  const targets = wanted.filter((n) => !missing.includes(n));
  const result: PresetTrashMoveResult = { items: [], missing };
  if (targets.length === 0) return result;
  if (list.length - targets.length < 1) {
    result.refused = PRESET_TRASH_TEXT.lastPreset;
    return result;
  }
  const now = opts.now ?? Date.now();
  runInAction(() => {
    const trash = [...trashOf(session)];
    const taken = (x: string) => trash.some((t) => t.id === x);
    const removed = new Set<any>();
    for (const name of targets) {
      const index = list.findIndex((p) => p?.name === name && !removed.has(p));
      if (index < 0) continue;
      const preset = list[index];
      const item = makeItem(session, 'preset', name, index, preset.toJSON(), now, opts, taken, workflowType);
      trash.push(item);
      result.items.push(item);
      removed.add(preset);
    }
    const rest = list.filter((p) => !removed.has(p));
    session.presets.set(workflowType, rest);
    session.presetTrash = trash;
    const sel = session.selectedWorkflow;
    if (sel?.workflowType === workflowType && sel.presetName && targets.includes(sel.presetName)) {
      session.selectedWorkflow = { workflowType, presetName: rest[0]?.name };
    }
  });
  return { ...result, items: deepCopy(result.items) };
}

// ── 캐릭터 프리셋 적용 해제 ─────────────────────────────────────────────────

/** 적용 해제 결과 — 작업 종류별로 공용 설정에서 뺀 항목 수(캐릭터 프롬프트·바이브·레퍼런스). 0인 종류는 넣지 않는다 */
export interface AppliedCharacterReleaseResult {
  byWorkflow: Record<string, number>;
  total: number;
}

/**
 * 그 이름들의 캐릭터 프리셋 적용 항목(fromPreset 태그가 붙은 캐릭터 프롬프트·바이브·레퍼런스)을 **모든 작업 종류의 공용 설정에서** 뺀다
 * (기록 없음 — 부르는 쪽이 기록을 연다). 수동 항목·다른 프리셋 항목은 그대로. 마지막 적용 표시(_appliedPresetName)가 그 이름이면
 * 그 공용 설정에 남은 적용 프리셋 중 마지막으로(없으면 빈 글) — AppService.removeAppliedCharacterPresetCore 와 같은 판정을 종류마다.
 */
export function releaseAppliedCharacterPresets(
  session: Session,
  names: readonly string[],
): AppliedCharacterReleaseResult {
  const out: AppliedCharacterReleaseResult = { byWorkflow: {}, total: 0 };
  const set = new Set(names);
  if (set.size === 0) return out;
  const tagged = (x: any) => !!x && typeof x === 'object' && set.has(x.fromPreset);
  runInAction(() => {
    for (const [type, shared] of session.presetShareds.entries()) {
      if (!shared || typeof shared !== 'object') continue;
      let n = 0;
      for (const key of ['vibes', 'characterReferences', 'characterPrompts'] as const) {
        const items = shared[key];
        if (!Array.isArray(items) || !items.some(tagged)) continue;
        const kept = items.filter((x: any) => !tagged(x));
        n += items.length - kept.length;
        shared[key] = kept;
      }
      if (typeof shared._appliedPresetName === 'string' && set.has(shared._appliedPresetName)) {
        const remaining = appliedCharacterPresetNamesOf({
          selectedWorkflow: { workflowType: type },
          presetShareds: session.presetShareds,
        });
        shared._appliedPresetName = remaining[remaining.length - 1] || '';
      }
      if (n > 0) {
        out.byWorkflow[type] = n;
        out.total += n;
      }
    }
  });
  return out;
}

export interface CharacterPresetTrashMoveResult extends PresetTrashMoveResult {
  /** 함께 푼 적용 항목(작업 종류별 개수) */
  released: AppliedCharacterReleaseResult;
}

/**
 * 로컬 캐릭터 프리셋을 휴지통으로(기록 없음) — 먼저 그 이름들의 적용을 모든 작업 종류에서 풀고(releaseAppliedCharacterPresets) 목록에서 뺀다.
 * 목록에 없는 이름은 missing(그 이름의 적용 해제도 하지 않음).
 */
export function moveCharacterPresetsToTrash(
  session: Session,
  names: readonly string[],
  opts: PresetTrashMoveOptions = {},
): CharacterPresetTrashMoveResult {
  const wanted = uniqueNames(names);
  const missing = wanted.filter((n) => !session.characterPresets.has(n));
  const targets = wanted.filter((n) => !missing.includes(n));
  const result: CharacterPresetTrashMoveResult = { items: [], missing, released: { byWorkflow: {}, total: 0 } };
  if (targets.length === 0) return result;
  const now = opts.now ?? Date.now();
  result.released = releaseAppliedCharacterPresets(session, targets);
  runInAction(() => {
    const trash = [...trashOf(session)];
    const taken = (x: string) => trash.some((t) => t.id === x);
    const keys = Array.from(session.characterPresets.keys());
    for (const name of targets) {
      const preset = session.characterPresets.get(name)!;
      const item = makeItem(
        session,
        'characterPreset',
        name,
        keys.indexOf(name),
        preset.toJSON() as unknown as Record<string, unknown>,
        now,
        opts,
        taken,
      );
      trash.push(item);
      result.items.push(item);
    }
    const drop = new Set(targets);
    session.characterPresets = new Map(Array.from(session.characterPresets.entries()).filter(([k]) => !drop.has(k)));
    session.presetTrash = trash;
  });
  return { ...result, items: deepCopy(result.items) };
}

// ── 복원 ──────────────────────────────────────────────────────────────────

/** 이름이 겹쳐 정책이 필요한 항목 */
export interface PresetTrashConflict {
  itemId: string;
  kind: PresetTrashKind;
  workflowType?: string;
  name: string;
}

/** 항목 하나의 복원 결과 */
export interface PresetTrashRestoreEntry {
  itemId: string;
  kind?: PresetTrashKind;
  workflowType?: string;
  /** 휴지통에 있던 이름 */
  name: string;
  /** restored = 원래 이름으로 / renamed = 번호를 붙인 새 이름으로 / skipped = 이름이 겹쳐 휴지통에 남김 / failed = 복원 못 함(휴지통에 남김) */
  status: 'restored' | 'renamed' | 'skipped' | 'failed';
  /** 실제로 쓰인 이름(restored·renamed) */
  as?: string;
  /** failed 의 사유 */
  reason?: string;
}

export interface PresetTrashRestoreResult {
  /** false = 정책 없이 이름이 겹쳐 아무것도 바꾸지 않음(conflicts 를 보고 묻거나 거절) */
  applied: boolean;
  /** applied false 일 때 겹친 항목(true 면 빈 배열) */
  conflicts: PresetTrashConflict[];
  /** 휴지통에 없던 id(그사이 복원·영구 삭제) — entries 에도 failed 로 들어간다 */
  missing: string[];
  /** 요청한 id 순서대로(중복 제거) 항목마다 결과 */
  entries: PresetTrashRestoreEntry[];
}

export interface PresetTrashRestoreOptions {
  /** 사전 세팅 JSON → 객체(기본 workFlowService.presetFromJSON — 모르는 종류면 null) */
  presetFromJSON?: (json: any) => any;
}

function nameTaken(session: Session, item: PresetTrashItem, name: string): boolean {
  if (item.kind === 'characterPreset') return session.characterPresets.has(name);
  return (session.presets.get(item.workflowType!) ?? []).some((p) => p?.name === name);
}

/** 이름이 겹칠 항목(아무것도 바꾸지 않음) — ids 순서대로 되살린다고 보고 앞 항목이 차지할 이름도 셈한다 */
export function planPresetTrashRestore(session: Session, ids: readonly string[]): PresetTrashConflict[] {
  const out: PresetTrashConflict[] = [];
  const claimed = new Set<string>();
  const key = (t: PresetTrashItem, n: string) => (t.kind === 'preset' ? `p\0${t.workflowType}\0${n}` : `c\0${n}`);
  for (const id of uniqueNames(ids)) {
    const item = trashOf(session).find((t) => t.id === id);
    if (!item) continue;
    if (nameTaken(session, item, item.name) || claimed.has(key(item, item.name))) {
      out.push({
        itemId: id,
        kind: item.kind,
        ...(item.workflowType ? { workflowType: item.workflowType } : {}),
        name: item.name,
      });
    } else {
      claimed.add(key(item, item.name));
    }
  }
  return out;
}

/**
 * 휴지통 → 프로젝트(기록 없음 — 휴지통 화면·에이전트용. 되돌리기 기록은 하지 않는다).
 * policy 가 없는데 같은 이름이 있으면 아무것도 바꾸지 않고 { applied: false, conflicts } 를 돌려준다.
 * 사전 세팅 JSON 을 되살리지 못하면(모르는 종류 → null, 예외) 그 항목은 failed + 사유와 함께 휴지통에 그대로 둔다.
 * 캐릭터 프리셋은 프리셋만 되살린다(적용 상태는 되살리지 않음). 선택은 바꾸지 않는다.
 */
export function restoreFromPresetTrash(
  session: Session,
  ids: readonly string[],
  policy?: PresetTrashConflictPolicy,
  opts: PresetTrashRestoreOptions = {},
): PresetTrashRestoreResult {
  const result: PresetTrashRestoreResult = { applied: true, conflicts: [], missing: [], entries: [] };
  const order = uniqueNames(ids);
  if (!policy) {
    const conflicts = planPresetTrashRestore(session, order);
    if (conflicts.length > 0) {
      result.applied = false;
      result.conflicts = conflicts;
      result.missing = order.filter((id) => !hasTrashId(session, id));
      return result;
    }
  }
  const fromJSON = opts.presetFromJSON ?? ((json: any) => workFlowService.presetFromJSON(json));
  runInAction(() => {
    const trash = [...trashOf(session)];
    for (const id of order) {
      const at = trash.findIndex((t) => t.id === id);
      if (at < 0) {
        result.missing.push(id);
        result.entries.push({ itemId: id, name: '', status: 'failed', reason: PRESET_TRASH_TEXT.notInTrash });
        continue;
      }
      const item = trash[at];
      const base: PresetTrashRestoreEntry = {
        itemId: id,
        kind: item.kind,
        ...(item.workflowType ? { workflowType: item.workflowType } : {}),
        name: item.name,
        status: 'restored',
      };
      let as = item.name;
      if (nameTaken(session, item, as)) {
        if (policy !== 'rename') {
          result.entries.push({ ...base, status: 'skipped' });
          continue;
        }
        as =
          item.kind === 'preset'
            ? session.uniquePresetName(item.workflowType!, item.name)
            : session.uniqueCharacterPresetName(item.name);
      }
      if (item.kind === 'preset') {
        let preset: any;
        try {
          preset = fromJSON(deepCopy(item.data));
        } catch (e) {
          preset = null;
        }
        if (!preset) {
          result.entries.push({ ...base, status: 'failed', reason: PRESET_TRASH_TEXT.unknownWorkflow(item.workflowType!) });
          continue;
        }
        preset.name = as;
        const list = [...(session.presets.get(item.workflowType!) ?? [])];
        list.splice(Math.min(item.index, list.length), 0, preset);
        session.presets.set(item.workflowType!, list);
      } else {
        let preset: CharacterPreset;
        try {
          preset = CharacterPreset.fromJSON(deepCopy(item.data) as unknown as ICharacterPreset);
        } catch (e) {
          result.entries.push({ ...base, status: 'failed', reason: PRESET_TRASH_TEXT.brokenData });
          continue;
        }
        preset.name = as;
        const entries = Array.from(session.characterPresets.entries());
        entries.splice(Math.min(item.index, entries.length), 0, [as, preset]);
        session.characterPresets = new Map(entries);
      }
      trash.splice(at, 1);
      result.entries.push({ ...base, status: as === item.name ? 'restored' : 'renamed', as });
    }
    session.presetTrash = trash;
  });
  return result;
}

// ── 영구 삭제·비우기·목록 ──────────────────────────────────────────────────

/** 고른 항목을 영구 삭제(기록 없음 — 되돌릴 수 없음, 이미지 파일은 지우지 않음). 반환 = 지운 항목 수(없던 id 는 셈하지 않음) */
export function purgePresetTrashItems(session: Session, ids: readonly string[]): number {
  const drop = new Set(ids);
  const n = trashOf(session).filter((t) => drop.has(t.id)).length;
  if (n === 0) return 0;
  runInAction(() => {
    session.presetTrash = trashOf(session).filter((t) => !drop.has(t.id));
  });
  return n;
}

/** 목록·비우기의 거르기 — kind, 사전 세팅이면 workflowType 까지 */
export interface PresetTrashFilter {
  kind?: PresetTrashKind;
  workflowType?: string;
}

function matches(t: PresetTrashItem, f: PresetTrashFilter | undefined): boolean {
  if (!f) return true;
  if (f.kind && t.kind !== f.kind) return false;
  if (f.workflowType !== undefined && t.workflowType !== f.workflowType) return false;
  return true;
}

/**
 * 보관 기한(projectJsonTrashRetention — 14일)이 지난 항목을 영구 삭제(기록 없음 — 되돌릴 수 없음, 이미지 파일은 지우지 않음).
 * deletedAt 이 0·숫자 아님·미래면 지우지 않고 now 를 적어 넣는다(한 주기 유예). 사람·에이전트(agent 표시) 항목 구분 없음.
 * 바뀐 것이 없으면 배열을 갈아 끼우지 않는다(자동 저장이 일어나지 않음). 부르는 자리는 projectJsonTrashExpiry.ts.
 * 반환 모양은 pieceTrash.expirePieceTrash 와 같다.
 */
export function expirePresetTrash(session: Session, now: number = Date.now()): ProjectJsonTrashExpireResult {
  const result: ProjectJsonTrashExpireResult = { removed: 0, stamped: 0 };
  const next: PresetTrashItem[] = [];
  for (const t of trashOf(session)) {
    if (isProjectJsonTrashExpired(t.deletedAt, now)) {
      result.removed++;
    } else if (!isKnownTrashTime(t.deletedAt) || t.deletedAt > now) {
      result.stamped++;
      next.push({ ...t, deletedAt: now });
    } else {
      next.push(t);
    }
  }
  if (result.removed > 0 || result.stamped > 0) {
    runInAction(() => {
      session.presetTrash = next;
    });
  }
  return result;
}

/** 휴지통 비우기(기록 없음 — 되돌릴 수 없음, 이미지 파일은 지우지 않음). filter 를 주면 그 항목만. 반환 = 지운 항목 수 */
export function emptyPresetTrash(session: Session, filter?: PresetTrashFilter): number {
  const n = trashOf(session).filter((t) => matches(t, filter)).length;
  if (n === 0) return 0;
  runInAction(() => {
    session.presetTrash = trashOf(session).filter((t) => !matches(t, filter));
  });
  return n;
}

/** 목록 읽기용 요약 */
export interface PresetTrashSummary {
  id: string;
  kind: PresetTrashKind;
  name: string;
  workflowType?: string;
  deletedAt: number;
  /** 에이전트가 넣었는가 */
  byAgent: boolean;
}

/** 휴지통 목록 — 최근 삭제 순(같은 시각이면 들어온 순서의 역순). filter 로 kind·workflowType 거르기 */
export function listPresetTrash(session: Session, filter?: PresetTrashFilter): PresetTrashSummary[] {
  return trashOf(session)
    .map((t, order) => ({ t, order }))
    .filter(({ t }) => matches(t, filter))
    .sort((a, b) => b.t.deletedAt - a.t.deletedAt || b.order - a.order)
    .map(({ t }) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      ...(t.workflowType ? { workflowType: t.workflowType } : {}),
      deletedAt: t.deletedAt,
      byAgent: !!t.agent?.byAgent,
    }));
}

/** 항목 수(거르기 포함) — 진입 버튼의 「휴지통 (N)」 */
export function countPresetTrash(session: Session, filter?: PresetTrashFilter): number {
  return trashOf(session).filter((t) => matches(t, filter)).length;
}

/** 항목 하나(깊은 사본) — 없으면 undefined */
export function getPresetTrashItem(session: Session, id: string): PresetTrashItem | undefined {
  const t = trashOf(session).find((x) => x.id === id);
  return t ? deepCopy(t) : undefined;
}

// ── 되돌리기 전용(presetTrashUndo.ts) — 휴지통 화면·에이전트는 부르지 않는다 ─────────────

/** 그 id 들의 항목을 휴지통에서 뺀다(되돌리기: 삭제를 되돌려 프리셋이 돌아왔을 때). 없는 id 는 건너뜀. 반환 = 뺀 수 */
export function takeBackPresetTrashItems(session: Session, ids: readonly string[]): number {
  return purgePresetTrashItems(session, ids);
}

/** 항목을 휴지통에 다시 넣는다(다시 실행). 같은 id 가 이미 있으면 그 항목은 건너뜀. 반환 = 넣은 수 */
export function putBackPresetTrashItems(session: Session, items: readonly PresetTrashItem[]): number {
  const add = items.filter((t) => !hasTrashId(session, t.id));
  if (add.length === 0) return 0;
  runInAction(() => {
    session.presetTrash = [...trashOf(session), ...deepCopy(add)];
  });
  return add.length;
}
