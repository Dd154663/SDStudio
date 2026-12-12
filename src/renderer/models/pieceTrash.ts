// 프로젝트 조각 휴지통의 규칙(2026-12-08 — 사용자 결정 일곱: 프로젝트 파일 안 칸·프로젝트 조각만·사람 삭제도 담음 — 기한은 2026-12-12 에 14일로).
// 서비스를 불러오지 않는 규칙 모듈(jest __tests__/pieceTrash.test.ts). 저장 모양은 pieceTrashFormat.ts.
//
// · 범위 = 프로젝트 조각(session.library)만. 전역 조각(GlobalPieceService·global_pieces.json)은 다루지 않는다.
// · 사람(PieceEditor)과 에이전트가 같은 함수로 지운다 — 조각 하나 = 한 항목, 그룹 통째 = 한 항목.
//   되돌리기에 기록하는 「삭제」는 pieceUndo.ts 의 deletePieceRecorded·deletePieceGroupRecorded(이 모듈의 movePieceToTrash·
//   moveGroupToTrash 를 감싼다). 휴지통 화면의 복원·영구 삭제·비우기는 기록하지 않는다(글로벌 휴지통과 같음) — 이 모듈의
//   restoreFromPieceTrash·purgePieceTrashItem·emptyPieceTrash 를 그대로 부른다.
// · 보관 기한 14일(2026-12-12 사용자 결정 — projectJsonTrashRetention.ts 단일 출처): 그 프로젝트를 쓰기 가능하게 열 때
//   expirePieceTrash 가 기한 지난 항목을 뺀다(projectJsonTrashExpiry.ts). 그 밖의 영구 삭제·비우기는 사람이 화면에서.
// · 복원 = 원래 그룹·원래 이름·원래 자리. 그룹이 없어졌으면 다시 만든다(원래 그룹 순서 자리, 넘치면 끝).
//   같은 이름의 조각이 이미 있으면:
//     - 있는 쪽이 빈 조각(prompt 가 비었거나 공백만) → 묻지 않고 그 객체에 글·multi 를 채운다(객체 유지 — 열린 편집기 보호)
//     - 글이 든 조각 → 정책: 'rename'(「X (2)」 — nameInput.numberedName) / 'skip'(휴지통에 남김) /
//       'overwrite'(있던 조각을 휴지통에 새 항목으로 옮긴 뒤 그 객체의 글을 바꿈 — 덮인 글을 잃지 않게)
//     - 정책이 없는데 그런 충돌이 있으면 아무것도 바꾸지 않고 충돌 목록을 돌려준다(부르는 쪽이 묻거나 거절)
//   그룹 항목은 같은 이름의 그룹이 있으면 그 그룹에 조각마다 위 규칙(skip 으로 남은 조각만 가진 채 항목이 남는다).
// · 자동완성 사전 갱신(sessionService.reloadPieceLibraryDB)은 부르는 쪽 몫(되돌리기·다시 실행은 pieceUndo 가 onRestored 로 부름).
// · 저장은 기존 자동 저장(RS.watch → persist)만 — 이 모듈은 MobX 대입만 한다(runInAction). 잠금·파일 쓰기 없음.
import { runInAction } from 'mobx';
import { Piece, PieceLibrary } from './types';
import type { IPiece, IPieceLibrary, Session } from './types';
import { numberedName } from './nameInput';
import type { PieceTrashItem } from './pieceTrashFormat';
import { isKnownTrashTime, isProjectJsonTrashExpired } from './projectJsonTrashRetention';
import type { ProjectJsonTrashExpireResult } from './projectJsonTrashRetention';

export type { PieceTrashItem } from './pieceTrashFormat';

/** 같은 이름의 글이 든 조각과 부딪칠 때의 정책 */
export type PieceTrashConflictPolicy = 'rename' | 'skip' | 'overwrite';

/** 그룹을 가리키는 값 — 이름(라이브러리 키) 또는 그 프로젝트의 그룹 객체 */
export type PieceGroupRef = string | PieceLibrary;
/** 조각을 가리키는 값 — 이름(같은 이름이 여럿이면 앞의 것) 또는 조각 객체 */
export type PieceRef = string | Piece;

/** 사용자 문구 단일 출처(실패 사유) */
export const PIECE_TRASH_TEXT = {
  notInTrash: '휴지통에 없는 항목입니다(이미 복원했거나 영구 삭제했습니다).',
  conflict: (names: string) => `같은 이름의 조각에 글이 들어 있어 되살리지 않았습니다: ${names}`,
  pieceGone: (group: string, name: string) => `조각 ${group}.${name}이(가) 지금 없습니다.`,
  groupGone: (group: string) => `조각그룹 ${group}이(가) 지금 없습니다.`,
} as const;

const deepCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** 빈 조각 — prompt 가 없거나 공백만 */
export function isEmptyPiecePrompt(prompt: string | undefined | null): boolean {
  return !prompt || prompt.trim() === '';
}

let idSeq = 0;
/** 휴지통 항목 id — 이 프로젝트 휴지통 안에서 겹치지 않는 글 */
export function newPieceTrashId(taken: (id: string) => boolean, now: number = Date.now()): string {
  for (;;) {
    idSeq = (idSeq + 1) % 1679616;
    const id = `pt-${now.toString(36)}-${idSeq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
    if (!taken(id)) return id;
  }
}

function hasTrashId(session: Session, id: string): boolean {
  return session.pieceTrash.some((t) => t.id === id);
}

function groupNameOf(session: Session, group: PieceGroupRef): string | undefined {
  if (typeof group === 'string') return session.library.has(group) ? group : undefined;
  for (const [name, lib] of session.library.entries()) if (lib === group) return name;
  return undefined;
}

/** 라이브러리 Map 의 name 그룹을 index 자리로(넘치면 끝) — 그룹 객체는 그대로, Map 만 새로 */
function placeGroupAt(session: Session, name: string, lib: PieceLibrary, index: number): void {
  const entries = Array.from(session.library.entries()).filter(([k]) => k !== name);
  entries.splice(Math.min(Math.max(0, index), entries.length), 0, [name, lib]);
  session.library = new Map(entries);
}

function makePieceItem(
  session: Session,
  group: string,
  index: number,
  piece: IPiece,
  now: number,
  id?: string,
): PieceTrashItem {
  const groupIndex = Array.from(session.library.keys()).indexOf(group);
  return {
    id: id && !hasTrashId(session, id) ? id : newPieceTrashId((x) => hasTrashId(session, x), now),
    kind: 'piece',
    group,
    index,
    ...(groupIndex >= 0 ? { groupIndex } : {}),
    deletedAt: now,
    piece: deepCopy(piece),
  };
}

export interface PieceTrashMoveOptions {
  /** 삭제 시각(ms, 기본 Date.now()) */
  now?: number;
  /** 이 id 로 만든다(다시 실행이 같은 항목을 되살릴 때). 이미 휴지통에 있으면 새 id */
  id?: string;
}

/**
 * 조각 하나를 휴지통으로(기록 없음). 그룹·조각이 없으면 아무것도 하지 않고 undefined.
 * 반환 = 만든 항목의 사본.
 */
export function movePieceToTrash(
  session: Session,
  group: PieceGroupRef,
  piece: PieceRef,
  opts: PieceTrashMoveOptions = {},
): PieceTrashItem | undefined {
  const name = groupNameOf(session, group);
  if (name === undefined) return undefined;
  const lib = session.library.get(name)!;
  const index = typeof piece === 'string' ? lib.pieces.findIndex((p) => p.name === piece) : lib.pieces.indexOf(piece);
  if (index < 0) return undefined;
  const item = makePieceItem(session, name, index, lib.pieces[index].toJSON(), opts.now ?? Date.now(), opts.id);
  runInAction(() => {
    lib.pieces.splice(index, 1);
    session.pieceTrash = [...session.pieceTrash, item];
  });
  return deepCopy(item);
}

/** 조각그룹 통째를 휴지통으로(기록 없음). 그룹이 없으면 undefined. 반환 = 만든 항목의 사본 */
export function moveGroupToTrash(
  session: Session,
  group: PieceGroupRef,
  opts: PieceTrashMoveOptions = {},
): PieceTrashItem | undefined {
  const name = groupNameOf(session, group);
  if (name === undefined) return undefined;
  const lib = session.library.get(name)!;
  const now = opts.now ?? Date.now();
  const item: PieceTrashItem = {
    id: opts.id && !hasTrashId(session, opts.id) ? opts.id : newPieceTrashId((x) => hasTrashId(session, x), now),
    kind: 'group',
    group: name,
    index: Array.from(session.library.keys()).indexOf(name),
    deletedAt: now,
    library: deepCopy(lib.toJSON()),
  };
  runInAction(() => {
    session.library.delete(name);
    session.pieceTrash = [...session.pieceTrash, item];
  });
  return deepCopy(item);
}

// ── 복원 ──────────────────────────────────────────────────────────────────

/** 정책이 필요한 충돌 하나(같은 이름의 글이 든 조각) */
export interface PieceTrashConflict {
  itemId: string;
  group: string;
  piece: string;
  /** 지금 있는 조각의 글 */
  existingPrompt: string;
  /** 휴지통 쪽 글 */
  trashedPrompt: string;
}

export interface PieceTrashRestorePlan {
  /** 휴지통에 없는 id */
  missing: string[];
  /** 정책이 필요한 충돌 */
  conflicts: PieceTrashConflict[];
  /** 같은 이름의 빈 조각이라 묻지 않고 채울 자리 */
  fills: { itemId: string; group: string; piece: string }[];
  /** 없어서 다시 만들 그룹 이름 */
  recreateGroups: string[];
}

/** 항목의 조각 목록 — 원래 자리 순번과 함께 */
function itemPieces(item: PieceTrashItem): { json: IPiece; index: number }[] {
  if (item.kind === 'piece') return item.piece ? [{ json: item.piece, index: item.index }] : [];
  return (item.library?.pieces ?? []).map((json, index) => ({ json, index }));
}

function uniqueIds(ids: readonly string[]): string[] {
  return Array.from(new Set(ids));
}

/**
 * 복원 계획(아무것도 바꾸지 않음) — 여러 항목을 ids 순서대로 되살린다고 보고 셈한다(앞 항목이 되살린 조각도 「있는 조각」).
 * 충돌을 만난 조각은 그대로 있다고 본다.
 */
export function planPieceTrashRestore(session: Session, ids: readonly string[]): PieceTrashRestorePlan {
  const plan: PieceTrashRestorePlan = { missing: [], conflicts: [], fills: [], recreateGroups: [] };
  // 그룹 이름 → (조각 이름 → 지금 글) — 건드리는 그룹만 지금 상태에서 옮겨 와 흉내 낸다
  const sim = new Map<string, Map<string, string>>();
  const simGroup = (name: string): Map<string, string> | undefined => {
    let g = sim.get(name);
    if (g) return g;
    const lib = session.library.get(name);
    if (!lib) return undefined;
    g = new Map();
    for (const p of lib.pieces) if (!g.has(p.name)) g.set(p.name, p.prompt);
    sim.set(name, g);
    return g;
  };
  for (const id of uniqueIds(ids)) {
    const item = session.pieceTrash.find((t) => t.id === id);
    if (!item) {
      plan.missing.push(id);
      continue;
    }
    const pieces = itemPieces(item);
    let g = simGroup(item.group);
    if (!g) {
      plan.recreateGroups.push(item.group);
      g = new Map();
      for (const { json } of pieces) if (!g.has(json.name)) g.set(json.name, json.prompt);
      sim.set(item.group, g);
      continue;
    }
    for (const { json } of pieces) {
      if (!g.has(json.name)) {
        g.set(json.name, json.prompt);
      } else if (isEmptyPiecePrompt(g.get(json.name))) {
        plan.fills.push({ itemId: id, group: item.group, piece: json.name });
        g.set(json.name, json.prompt);
      } else {
        plan.conflicts.push({
          itemId: id,
          group: item.group,
          piece: json.name,
          existingPrompt: g.get(json.name)!,
          trashedPrompt: json.prompt,
        });
      }
    }
  }
  return plan;
}

/** 복원된 조각 하나 */
export interface PieceTrashRestored {
  itemId: string;
  group: string;
  /** 휴지통에 있던 이름 */
  piece: string;
  /** 실제로 쓰인 이름(rename 이면 「X (2)」, 그 밖에는 piece 와 같음) */
  as: string;
  /** added = 새로 넣음 / filled = 같은 이름 빈 조각에 채움 / renamed = 새 이름으로 넣음 / overwritten = 있던 조각을 휴지통으로 보내고 글을 바꿈 */
  how: 'added' | 'filled' | 'renamed' | 'overwritten';
}

export interface PieceTrashRestoreResult {
  /** false = 정책 없이 충돌이 있어 아무것도 바꾸지 않음(conflicts 를 보고 묻거나 거절) */
  applied: boolean;
  /** applied false 일 때 충돌 목록(true 면 빈 배열) */
  conflicts: PieceTrashConflict[];
  /** 휴지통에 없던 id(그사이 복원·영구 삭제) */
  missing: string[];
  restored: PieceTrashRestored[];
  /** skip 으로 휴지통에 남긴 조각 */
  skipped: { itemId: string; group: string; piece: string }[];
  /** 다시 만든 그룹 이름 */
  recreatedGroups: string[];
  /** 휴지통에서 빠진 항목 id(전부 되살아남) — skip 으로 일부가 남은 항목은 들어가지 않는다 */
  removedItemIds: string[];
  /** overwrite 로 있던 조각을 옮겨 새로 만든 휴지통 항목 id */
  overwrittenTrashIds: string[];
}

export interface PieceTrashRestoreOptions {
  /** overwrite 로 만드는 새 항목의 삭제 시각(ms, 기본 Date.now()) */
  now?: number;
}

/**
 * 휴지통 → 프로젝트 조각(기록 없음 — 휴지통 화면용. 되돌리기 기록은 하지 않는다).
 * policy 가 없는데 글이 든 같은 이름 조각과 부딪치면 아무것도 바꾸지 않고 { applied: false, conflicts } 를 돌려준다.
 * 자동완성 사전 갱신(sessionService.reloadPieceLibraryDB)은 부르는 쪽이 한다(restored 가 비지 않았을 때).
 */
export function restoreFromPieceTrash(
  session: Session,
  ids: readonly string[],
  policy?: PieceTrashConflictPolicy,
  opts: PieceTrashRestoreOptions = {},
): PieceTrashRestoreResult {
  const result: PieceTrashRestoreResult = {
    applied: true,
    conflicts: [],
    missing: [],
    restored: [],
    skipped: [],
    recreatedGroups: [],
    removedItemIds: [],
    overwrittenTrashIds: [],
  };
  const plan = planPieceTrashRestore(session, ids);
  result.missing = plan.missing;
  if (!policy && plan.conflicts.length > 0) {
    result.applied = false;
    result.conflicts = plan.conflicts;
    return result;
  }
  const now = opts.now ?? Date.now();
  runInAction(() => {
    const trash = [...session.pieceTrash];
    const taken = (x: string) => trash.some((t) => t.id === x);
    for (const id of uniqueIds(ids)) {
      const at = trash.findIndex((t) => t.id === id);
      if (at < 0) continue;
      const item = trash[at];
      const pieces = itemPieces(item);
      const lib = session.library.get(item.group);
      if (!lib) {
        // 그룹이 없어졌다 — 다시 만든다(그룹 항목 = 그룹 JSON 통째, 조각 항목 = 그 조각 하나의 새 그룹)
        const json: IPieceLibrary =
          item.kind === 'group' && item.library
            ? deepCopy(item.library)
            : { version: 1, name: item.group, pieces: item.piece ? [deepCopy(item.piece)] : [] };
        const where = item.kind === 'group' ? item.index : item.groupIndex ?? Number.MAX_SAFE_INTEGER;
        placeGroupAt(session, item.group, PieceLibrary.fromJSON(json), where);
        result.recreatedGroups.push(item.group);
        for (const { json: p } of pieces) result.restored.push({ itemId: id, group: item.group, piece: p.name, as: p.name, how: 'added' });
        trash.splice(at, 1);
        result.removedItemIds.push(id);
        continue;
      }
      const left: IPiece[] = [];
      for (const { json, index } of pieces) {
        const existing = lib.pieces.find((p) => p.name === json.name);
        if (!existing) {
          lib.pieces.splice(Math.min(index, lib.pieces.length), 0, Piece.fromJSON(deepCopy(json)));
          result.restored.push({ itemId: id, group: item.group, piece: json.name, as: json.name, how: 'added' });
        } else if (isEmptyPiecePrompt(existing.prompt)) {
          existing.prompt = json.prompt;
          existing.multi = json.multi;
          result.restored.push({ itemId: id, group: item.group, piece: json.name, as: json.name, how: 'filled' });
        } else if (policy === 'rename') {
          const as = numberedName(json.name, (n) => lib.pieces.some((p) => p.name === n));
          lib.pieces.splice(Math.min(index, lib.pieces.length), 0, Piece.fromJSON({ ...deepCopy(json), name: as }));
          result.restored.push({ itemId: id, group: item.group, piece: json.name, as, how: 'renamed' });
        } else if (policy === 'overwrite') {
          // 덮인 글을 잃지 않게 — 있던 조각을 먼저 휴지통 새 항목으로
          const groupIndex = Array.from(session.library.keys()).indexOf(item.group);
          const saved: PieceTrashItem = {
            id: newPieceTrashId(taken, now),
            kind: 'piece',
            group: item.group,
            index: lib.pieces.indexOf(existing),
            ...(groupIndex >= 0 ? { groupIndex } : {}),
            deletedAt: now,
            piece: deepCopy(existing.toJSON()),
          };
          trash.push(saved);
          result.overwrittenTrashIds.push(saved.id);
          existing.prompt = json.prompt;
          existing.multi = json.multi;
          result.restored.push({ itemId: id, group: item.group, piece: json.name, as: json.name, how: 'overwritten' });
        } else {
          // 'skip'(정책 없이 여기 오는 일은 계획과 어긋날 때뿐 — 덜 바꾸는 쪽으로 남긴다)
          left.push(deepCopy(json));
          result.skipped.push({ itemId: id, group: item.group, piece: json.name });
        }
      }
      const cur = trash.findIndex((t) => t.id === id);
      if (left.length === 0) {
        trash.splice(cur, 1);
        result.removedItemIds.push(id);
      } else if (item.kind === 'group' && item.library && left.length !== item.library.pieces.length) {
        trash[cur] = { ...item, library: { ...item.library, pieces: left } };
      }
    }
    session.pieceTrash = trash;
  });
  return result;
}

// ── 영구 삭제·비우기·목록 ──────────────────────────────────────────────────

/** 항목 하나를 영구 삭제(기록 없음 — 되돌릴 수 없음). 없으면 false */
export function purgePieceTrashItem(session: Session, id: string): boolean {
  if (!hasTrashId(session, id)) return false;
  runInAction(() => {
    session.pieceTrash = session.pieceTrash.filter((t) => t.id !== id);
  });
  return true;
}

/**
 * 보관 기한(projectJsonTrashRetention — 14일)이 지난 항목을 영구 삭제(기록 없음 — 되돌릴 수 없음, 영구 삭제와 같은 수준).
 * deletedAt 이 0·숫자 아님·미래면 지우지 않고 now 를 적어 넣는다(한 주기 유예). 사람·에이전트 항목 구분 없음.
 * 바뀐 것이 없으면 배열을 갈아 끼우지 않는다(자동 저장이 일어나지 않음). 부르는 자리는 projectJsonTrashExpiry.ts.
 */
export function expirePieceTrash(session: Session, now: number = Date.now()): ProjectJsonTrashExpireResult {
  const result: ProjectJsonTrashExpireResult = { removed: 0, stamped: 0 };
  const cur = session.pieceTrash ?? [];
  const next: PieceTrashItem[] = [];
  for (const t of cur) {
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
      session.pieceTrash = next;
    });
  }
  return result;
}

/** 휴지통 비우기(기록 없음 — 되돌릴 수 없음). 반환 = 지운 항목 수 */
export function emptyPieceTrash(session: Session): number {
  const n = session.pieceTrash.length;
  if (n === 0) return 0;
  runInAction(() => {
    session.pieceTrash = [];
  });
  return n;
}

/** 목록 읽기용 요약 */
export interface PieceTrashSummary {
  id: string;
  kind: 'piece' | 'group';
  /** 원래 그룹 이름 */
  group: string;
  /** 표시 이름 — 조각 = 조각 이름, 그룹 = 그룹 이름 */
  name: string;
  /** 담긴 조각 수(조각 항목 = 1) */
  pieceCount: number;
  /** 담긴 조각 이름(그룹 항목 = 순서대로 전부) */
  pieceNames: string[];
  /** 조각 항목의 글(그룹 항목 = undefined) */
  prompt?: string;
  deletedAt: number;
}

/** 휴지통 목록 — 최근 삭제 순(같은 시각이면 들어온 순서의 역순) */
export function listPieceTrash(session: Session): PieceTrashSummary[] {
  return session.pieceTrash
    .map((t, order) => ({ t, order }))
    .sort((a, b) => b.t.deletedAt - a.t.deletedAt || b.order - a.order)
    .map(({ t }) => {
      const names = itemPieces(t).map((p) => p.json.name);
      return {
        id: t.id,
        kind: t.kind,
        group: t.group,
        name: t.kind === 'piece' ? t.piece?.name ?? '' : t.group,
        pieceCount: names.length,
        pieceNames: names,
        ...(t.kind === 'piece' ? { prompt: t.piece?.prompt ?? '' } : {}),
        deletedAt: t.deletedAt,
      };
    });
}

/** 항목 하나(깊은 사본) — 없으면 undefined */
export function getPieceTrashItem(session: Session, id: string): PieceTrashItem | undefined {
  const t = session.pieceTrash.find((x) => x.id === id);
  return t ? deepCopy(t) : undefined;
}
