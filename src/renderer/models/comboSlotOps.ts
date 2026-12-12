// 조합(slots) 구조를 바꾸는 계산의 단일 출처(2026-11-30 AI 에이전트 A4 파트 2) — 순수 TypeScript(서비스·backend·앱 상태 없음).
//
// 씬 편집 창의 조합 에디터(SceneEditor 의 SlotEditor·SlotPiece — 생성 씬·변형 씬 공용, PC·모바일 같은 컴포넌트)가 하던 계산을
// 규칙 그대로 옮겼다. 화면은 이 함수들을 부르고(되돌리기 감싸개 editSlots·이름표·확인 메시지는 화면에 그대로), 에이전트의
// scene_slots_edit 는 같은 함수를 ① 미리 계산 = 일반 객체 사본 ② 실제 대입 = 진짜 scene.slots(실행기)에 돌린다 — 규칙은 한 벌.
//
// 새 조각을 만드는 일(PromptPiece.fromJSON·uuid)은 부르는 쪽이 「조각 만드는 함수」(MakeSlotPiece)로 넘긴다. 이 모듈은
// 새 조각의 처음 값(SlotPieceInit — id 없음)만 정한다.
//
// 화면에서 옮긴 규칙(바꾸지 않음):
//   · 열 추가 = 맨 끝에 조각 하나짜리 열({prompt:'', characterPrompts:[], enabled:true}).
//   · 조각 추가(행 추가) = 그 열의 맨 끝에 같은 처음 값의 조각.
//   · 조각 복제 = 같은 열 바로 다음 자리, 같은 내용·「X 복사본」 이름(planSlotPieceDuplicate).
//   · 조각 이동 = 놓은 자리 조각의 (옮기기 전) 번호에 끼워 넣는다 — 빼낸 뒤 그 번호에 넣으므로 같은 열에서 뒤로 옮기면 놓은
//     조각 뒤, 앞으로 옮기면 놓은 조각 앞. 원래 열이 비면 그 열이 사라진다(열 번호가 당겨짐). 제자리면 아무것도 안 함(화면).
//   · 조각 이름 = 앞뒤 공백 제거, 빈 값은 이름 없음(undefined).
//   · 조각 삭제 = 첫 조각(1열 1행)은 금지(프롬프트 에디터와 연동), 열의 마지막 조각을 지우면 그 열도 사라진다.
//   · 조각의 캐릭터 칸 추가 = 끝에 빈 칸(''), 삭제 = 그 칸을 빼고 뒤 칸이 당겨진다.
//   · 첫 조각 만들기(빈 조합) = 생성 씬은 단순 씬 편집 창의 자동 보정과 같은 조각({prompt:'', characterPrompts:[]}),
//     변형 씬은 「조합 에디터」 탭의 ensureSlots 와 같은 조각({prompt: 사전 세팅 prompt, characterPrompts:[], enabled:true}).
//     (보정을 언제 하는지는 각 화면이 그대로 정한다 — 이 모듈은 만들 조각만.)
import { planSlotPieceDuplicate } from './comboPieceDuplicate';
import type { IPromptPiece } from './types';

/** 조합 조각의 모양(PromptPiece 와 일반 객체 사본 공용) */
export interface SlotPieceLike {
  prompt: string;
  characterPrompts: string[];
  id?: string;
  enabled?: boolean;
  name?: string;
  toJSON?: () => IPromptPiece;
}

/** 새 조각의 처음 값(id 는 만드는 쪽이 붙인다) */
export type SlotPieceInit = Omit<IPromptPiece, 'id'>;

/** 새 조각을 만드는 함수 — 화면·실행기 = PromptPiece.fromJSON + uuid, 미리 계산 = 일반 객체 */
export type MakeSlotPiece<P> = (init: SlotPieceInit) => P;

/** 조합 에디터의 열 추가·행 추가가 만드는 조각의 처음 값 */
export function newSlotPieceInit(prompt = ''): SlotPieceInit {
  return { prompt, characterPrompts: [], enabled: true };
}

/** 단순 씬 편집 창이 빈 조합에 만드는 첫 조각(생성 씬) */
export function generationFirstSlots<P>(makePiece: MakeSlotPiece<P>): P[][] {
  return [[makePiece({ prompt: '', characterPrompts: [] })]];
}

/** 변형 씬 「조합 에디터」 탭이 빈 조합(slots `[]`)에 만드는 첫 조각 — 사전 세팅 prompt 를 담는다 */
export function variantFirstSlots<P>(presetPrompt: string | undefined, makePiece: MakeSlotPiece<P>): P[][] {
  return [[makePiece({ prompt: presetPrompt || '', characterPrompts: [], enabled: true })]];
}

/** 첫 조각(1열 1행) — 프롬프트 에디터(중간 프롬프트)와 연동되어 삭제할 수 없다 */
export function isFirstSlotPiece(column: number, row: number): boolean {
  return column === 0 && row === 0;
}

/** 조각 이름 정규화 — 앞뒤 공백 제거, 빈 값은 이름 없음 */
export function normalizeSlotPieceName(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed === '' ? undefined : trimmed;
}

export interface SlotPosition {
  column: number;
  row: number;
}

/** 조각 객체의 자리(첫 번째로 든 열) — 없으면 undefined */
export function slotPiecePosition<P>(slots: readonly (readonly P[])[], piece: P): SlotPosition | undefined {
  const column = slots.findIndex((slot) => slot.includes(piece));
  if (column < 0) return undefined;
  return { column, row: slots[column].indexOf(piece) };
}

/** 조각 id 의 자리(그 id 가 든 첫 열의 첫 조각) — 없으면 undefined */
export function slotPiecePositionById<P extends { id?: string }>(
  slots: readonly (readonly P[])[],
  id: string,
): SlotPosition | undefined {
  const column = slots.findIndex((slot) => slot.some((piece) => piece.id === id));
  if (column < 0) return undefined;
  return { column, row: slots[column].findIndex((piece) => piece.id === id) };
}

// ── 연산(제자리 변경 — 화면은 editSlots 안에서 부른다) ──

/** 맨 끝에 새 열(조각 하나) */
export function addSlotColumn<P>(slots: P[][], makePiece: MakeSlotPiece<P>, prompt = ''): void {
  slots.push([makePiece(newSlotPieceInit(prompt))]);
}

/** 그 열의 맨 끝에 새 조각 */
export function addSlotPiece<P>(slot: P[], makePiece: MakeSlotPiece<P>, prompt = ''): void {
  slot.push(makePiece(newSlotPieceInit(prompt)));
}

/** 같은 열 바로 다음 자리에 사본. 자리가 없으면 false(바꾸지 않음). */
export function duplicateSlotPiece<P extends SlotPieceLike>(
  slots: P[][],
  at: SlotPosition,
  makePiece: MakeSlotPiece<P>,
): boolean {
  const piece = slots[at.column]?.[at.row];
  if (!piece) return false;
  const plan = planSlotPieceDuplicate(slots, piece, '');
  if (!plan) return false;
  const { id: _id, ...init } = plan.json;
  slots[plan.slotIndex].splice(plan.insertAt, 0, makePiece(init));
  return true;
}

/**
 * from 의 조각을 to 조각의 자리로(화면의 끌어 놓기). to 의 번호는 빼내기 전 번호 — 빼낸 뒤 그 번호에 넣는다.
 * 원래 열이 비면 그 열을 지운다. 자리가 없으면 false(바꾸지 않음). 제자리는 부르는 쪽이 거른다(화면 = 아무것도 안 함).
 */
export function moveSlotPiece<P>(slots: P[][], from: SlotPosition, to: SlotPosition): boolean {
  const fromSlot = slots[from.column];
  const toSlot = slots[to.column];
  if (!fromSlot || !toSlot) return false;
  if (from.row < 0 || from.row >= fromSlot.length || to.row < 0 || to.row >= toSlot.length) return false;
  const piece = fromSlot[from.row];
  fromSlot.splice(from.row, 1);
  toSlot.splice(to.row, 0, piece);
  if (fromSlot.length === 0) {
    slots.splice(from.column, 1);
  }
  return true;
}

/** 조각 삭제 — 열이 비면 그 열도 지운다. 첫 조각·없는 자리는 false(바꾸지 않음 — 첫 조각 안내는 화면이 띄운다). */
export function removeSlotPiece<P>(slots: P[][], at: SlotPosition): boolean {
  if (isFirstSlotPiece(at.column, at.row)) return false;
  const slot = slots[at.column];
  if (!slot || at.row < 0 || at.row >= slot.length) return false;
  slot.splice(at.row, 1);
  if (slot.length === 0) {
    slots.splice(at.column, 1);
  }
  return true;
}

/** 조각의 캐릭터 칸 추가(끝에 빈 칸) */
export function addPieceCharacterSlot(piece: SlotPieceLike): void {
  piece.characterPrompts.push('');
}

/** 조각의 캐릭터 칸 삭제. 없는 칸이면 false(바꾸지 않음). */
export function removePieceCharacterSlot(piece: SlotPieceLike, index: number): boolean {
  if (index < 0 || index >= piece.characterPrompts.length) return false;
  piece.characterPrompts.splice(index, 1);
  return true;
}

// ── 연산 목록(에이전트 scene_slots_edit — 사본과 실제에 같은 함수) ──

export const COMBO_SLOT_OP_NAMES = [
  'create_first_piece',
  'add_column',
  'add_piece',
  'duplicate_piece',
  'move_piece',
  'remove_piece',
  'rename_piece',
  'add_character_slot',
  'remove_character_slot',
] as const;
export type ComboSlotOpName = (typeof COMBO_SLOT_OP_NAMES)[number];

export type ComboSlotOp =
  | { op: 'create_first_piece' }
  | { op: 'add_column'; text: string }
  | { op: 'add_piece'; column: number; text: string }
  | { op: 'duplicate_piece'; column: number; row: number }
  | { op: 'move_piece'; column: number; row: number; toColumn: number; toRow: number }
  | { op: 'remove_piece'; column: number; row: number }
  | { op: 'rename_piece'; column: number; row: number; name: string }
  | { op: 'add_character_slot'; column: number; row: number }
  | { op: 'remove_character_slot'; column: number; row: number; index: number };

/** 연산이 안 되는 이유 */
export type ComboSlotOpProblem =
  | { code: 'no-column'; column: number; columns: number }
  | { code: 'no-row'; column: number; row: number; rows: number }
  | { code: 'first-piece' }
  | { code: 'same-place' }
  | { code: 'no-character'; index: number; count: number };

/** 빈 조합의 첫 조각을 어떻게 만드는가 — 생성 씬 / 변형 씬(사전 세팅 prompt) */
export type ComboFirstPieceRule = { kind: 'scene' } | { kind: 'variant'; presetPrompt: string | undefined };

/**
 * 빈 조합인가 — 생성 씬은 `[]`·`[[]]`(단순 씬 편집 창이 빈 조각 하나로 채우는 모양 중 개정 번호가 같게 보는 것),
 * 변형 씬은 `[]`(조합 에디터 탭이 사전 세팅 prompt 조각으로 채우는 모양).
 */
export function isEmptyCombo(slots: readonly (readonly unknown[])[], rule: ComboFirstPieceRule): boolean {
  if (rule.kind === 'variant') return slots.length === 0;
  return slots.length === 0 || (slots.length === 1 && slots[0].length === 0);
}

function columnProblem(slots: readonly (readonly unknown[])[], column: number): ComboSlotOpProblem | null {
  return column >= 0 && column < slots.length ? null : { code: 'no-column', column, columns: slots.length };
}

function pieceProblem(slots: readonly (readonly unknown[])[], column: number, row: number): ComboSlotOpProblem | null {
  const c = columnProblem(slots, column);
  if (c) return c;
  return row >= 0 && row < slots[column].length ? null : { code: 'no-row', column, row, rows: slots[column].length };
}

/** 연산 하나를 제자리에 적용. 안 되면 이유(바꾸지 않음). create_first_piece 는 여기서는 아무것도 하지 않는다(applyComboSlotOps 가 맡음). */
export function applyComboSlotOp<P extends SlotPieceLike>(
  slots: P[][],
  op: ComboSlotOp,
  makePiece: MakeSlotPiece<P>,
): ComboSlotOpProblem | null {
  switch (op.op) {
    case 'create_first_piece':
      return null;
    case 'add_column':
      addSlotColumn(slots, makePiece, op.text);
      return null;
    case 'add_piece': {
      const bad = columnProblem(slots, op.column);
      if (bad) return bad;
      addSlotPiece(slots[op.column], makePiece, op.text);
      return null;
    }
    case 'duplicate_piece': {
      const bad = pieceProblem(slots, op.column, op.row);
      if (bad) return bad;
      duplicateSlotPiece(slots, op, makePiece);
      return null;
    }
    case 'move_piece': {
      const bad = pieceProblem(slots, op.column, op.row) ?? pieceProblem(slots, op.toColumn, op.toRow);
      if (bad) return bad;
      if (op.column === op.toColumn && op.row === op.toRow) return { code: 'same-place' };
      moveSlotPiece(slots, op, { column: op.toColumn, row: op.toRow });
      return null;
    }
    case 'remove_piece': {
      const bad = pieceProblem(slots, op.column, op.row);
      if (bad) return bad;
      if (isFirstSlotPiece(op.column, op.row)) return { code: 'first-piece' };
      removeSlotPiece(slots, op);
      return null;
    }
    case 'rename_piece': {
      const bad = pieceProblem(slots, op.column, op.row);
      if (bad) return bad;
      const piece = slots[op.column][op.row];
      const next = normalizeSlotPieceName(op.name);
      if (piece.name !== next) piece.name = next;
      return null;
    }
    case 'add_character_slot': {
      const bad = pieceProblem(slots, op.column, op.row);
      if (bad) return bad;
      addPieceCharacterSlot(slots[op.column][op.row]);
      return null;
    }
    case 'remove_character_slot': {
      const bad = pieceProblem(slots, op.column, op.row);
      if (bad) return bad;
      const piece = slots[op.column][op.row];
      if (!removePieceCharacterSlot(piece, op.index)) {
        return { code: 'no-character', index: op.index, count: piece.characterPrompts.length };
      }
      return null;
    }
    default:
      return null;
  }
}

export type ComboSlotEditOutcome =
  | { ok: true; firstPieceCreated: boolean }
  | { ok: false; at: number; problem: ComboSlotOpProblem };

/**
 * 연산 목록을 적힌 순서대로 적용한다(뒤 연산의 자리는 앞 연산이 끝난 뒤의 상태). 빈 조합이면 먼저 화면과 같은 첫 조각을 만든다
 * (holder.slots 를 새 배열로 — 화면의 보정과 같은 대입). 하나라도 안 되면 그 자리에서 멈추고 이유를 돌려준다 —
 * **부르는 쪽은 먼저 사본에 돌려 본 뒤 실제에 돌린다**(전부 아니면 전무는 사본 단계가 지킨다).
 */
export function applyComboSlotOps<P extends SlotPieceLike>(
  holder: { slots: P[][] },
  ops: readonly ComboSlotOp[],
  rule: ComboFirstPieceRule,
  makePiece: MakeSlotPiece<P>,
  /** 연산마다 직전·직후의 조합을 볼 때(미리 계산의 전/후 기록 — 바꾸지 않는다) */
  hooks: {
    before?: (at: number, slots: readonly (readonly P[])[]) => void;
    after?: (at: number, slots: readonly (readonly P[])[]) => void;
  } = {},
): ComboSlotEditOutcome {
  let firstPieceCreated = false;
  if (isEmptyCombo(holder.slots, rule)) {
    holder.slots =
      rule.kind === 'variant' ? variantFirstSlots(rule.presetPrompt, makePiece) : generationFirstSlots(makePiece);
    firstPieceCreated = true;
  }
  for (let at = 0; at < ops.length; at++) {
    hooks.before?.(at, holder.slots);
    const problem = applyComboSlotOp(holder.slots, ops[at], makePiece);
    if (problem) return { ok: false, at, problem };
    hooks.after?.(at, holder.slots);
  }
  return { ok: true, firstPieceCreated };
}
