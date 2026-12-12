// 프로젝트 조각 휴지통의 저장 모양(2026-12-08 — 사용자 결정 일곱: 프로젝트 파일 안 칸·프로젝트 조각만·사람 삭제도 담음·기한 없음).
// 순수 모듈 — 형식(type-only)만 불러온다. types.ts(Session.fromJSON·toJSON)와 pieceTrash.ts 가 함께 쓴다(순환 import 회피용 분리).
//
// 저장 형식: 프로젝트 파일(project.json)의 선택 칸 `pieceTrash` — 항목 배열.
//   · 비면 칸을 쓰지 않는다(조각을 지운 적 없는 프로젝트의 JSON 은 종전과 바이트까지 같음).
//   · 옛 버전이 저장하면 이 칸은 사라진다(받아들인 한계 — 보존 장치 없음).
//   · 프로젝트 복제(얕은·깊은)·JSON 파일로 내보내기에는 싣지 않는다(SessionService 가 사본에서 뺀다).
//     디스크의 project.json 을 그대로 담는 전체 백업·깊은 내보내기(tar)에는 그대로 실린다.
//   · 보관 기한 14일(2026-12-12 — projectJsonTrashRetention.ts). 정리는 프로젝트를 쓰기 가능하게 열 때(pieceTrash.expirePieceTrash).
import type { IPiece, IPieceLibrary } from './types';

/** 휴지통 항목 하나 — 조각 하나 삭제 = 한 항목, 그룹 통째 삭제 = 한 항목 */
export interface PieceTrashItem {
  /** 고유 글 — 화면·에이전트가 항목을 가리키는 값 */
  id: string;
  kind: 'piece' | 'group';
  /** 원래 그룹 이름(라이브러리 Map 의 키) */
  group: string;
  /** 원래 자리 — kind 'piece' = 그룹 안 조각 순번, kind 'group' = 그룹 순서 순번(0부터) */
  index: number;
  /** kind 'piece' 만 — 지울 때 그 그룹의 그룹 순서 순번(그룹이 없어졌을 때 다시 만들 자리) */
  groupIndex?: number;
  /** 휴지통으로 옮긴 시각(ms, 모르면 0) */
  deletedAt: number;
  /** kind 'piece' — 조각 JSON */
  piece?: IPiece;
  /** kind 'group' — 그룹 JSON 통째 */
  library?: IPieceLibrary;
}

const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** 조각 JSON 모양 검사 + 사본(모르는 칸은 버린다) — 깨졌으면 undefined */
export function parsePieceJSON(raw: unknown): IPiece | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as any;
  if (typeof r.name !== 'string' || typeof r.prompt !== 'string') return undefined;
  const out: IPiece = { name: r.name, prompt: r.prompt };
  if (typeof r.multi === 'boolean') out.multi = r.multi;
  return out;
}

/** 그룹 JSON 모양 검사 + 사본 — 깨진 조각은 빼고, pieces 가 배열이 아니면 undefined */
export function parseLibraryJSON(raw: unknown, fallbackName: string): IPieceLibrary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as any;
  if (!Array.isArray(r.pieces)) return undefined;
  const pieces: IPiece[] = [];
  for (const p of r.pieces) {
    const ok = parsePieceJSON(p);
    if (ok) pieces.push(ok);
  }
  // 칸 순서 = PieceLibrary.toJSON 과 같게(name·version·pieces)
  return {
    name: typeof r.name === 'string' ? r.name : fallbackName,
    version: typeof r.version === 'number' && Number.isFinite(r.version) ? r.version : 1,
    pieces,
  };
}

/**
 * 파일의 pieceTrash 칸 → 쓸 수 있는 항목(깊은 사본). 프로젝트 열기를 막지 않는다:
 *   · 칸이 없거나 배열이 아니면 빈 휴지통
 *   · id(비지 않은 글)·kind·group(글)·내용(piece / library)이 깨진 항목은 버린다. 같은 id 는 앞의 것만
 *   · index·groupIndex 가 0 이상 정수가 아니면 「끝」(Number.MAX_SAFE_INTEGER — 복원 때 끝으로 잘림), deletedAt 이 아니면 0
 */
export function parsePieceTrash(raw: unknown): PieceTrashItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PieceTrashItem[] = [];
  const seen = new Set<string>();
  for (const t of raw) {
    if (!t || typeof t !== 'object') continue;
    const r = t as any;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    if (r.kind !== 'piece' && r.kind !== 'group') continue;
    if (typeof r.group !== 'string') continue;
    // 칸 순서는 만들 때(pieceTrash.ts)와 같게 — 읽고 다시 써도 글자가 같다
    const index = isNonNegInt(r.index) ? r.index : Number.MAX_SAFE_INTEGER;
    const deletedAt =
      typeof r.deletedAt === 'number' && Number.isFinite(r.deletedAt) && r.deletedAt > 0 ? r.deletedAt : 0;
    let item: PieceTrashItem;
    if (r.kind === 'piece') {
      const piece = parsePieceJSON(r.piece);
      if (!piece) continue;
      const groupIndex =
        r.groupIndex === undefined ? undefined : isNonNegInt(r.groupIndex) ? r.groupIndex : Number.MAX_SAFE_INTEGER;
      item = {
        id: r.id,
        kind: 'piece',
        group: r.group,
        index,
        ...(groupIndex !== undefined ? { groupIndex } : {}),
        deletedAt,
        piece,
      };
    } else {
      const library = parseLibraryJSON(r.library, r.group);
      if (!library) continue;
      item = { id: r.id, kind: 'group', group: r.group, index, deletedAt, library };
    }
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** 저장용 — 비면 undefined(칸을 쓰지 않음), 아니면 깊은 사본 */
export function pieceTrashToJSON(items: readonly PieceTrashItem[]): PieceTrashItem[] | undefined {
  if (!items || items.length === 0) return undefined;
  return JSON.parse(JSON.stringify(items));
}
