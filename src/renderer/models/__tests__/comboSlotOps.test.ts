// 조합(slots) 구조 계산 — models/comboSlotOps.ts(2026-11-30 A4 파트 2). 씬 편집 창의 조합 에디터(SceneEditor SlotEditor·SlotPiece)
// 에서 옮긴 규칙을 문장으로 고정하고, 옮기기 전의 화면 코드(아래 OLD_*)와 결과가 같은지 대조한다. 화면이 이 함수들을 부르는지도
// 소스로 확인한다(규칙이 두 벌이 되지 않게).
import fs from 'fs';
import path from 'path';
import {
  addPieceCharacterSlot,
  addSlotColumn,
  addSlotPiece,
  applyComboSlotOps,
  duplicateSlotPiece,
  generationFirstSlots,
  isEmptyCombo,
  isFirstSlotPiece,
  moveSlotPiece,
  newSlotPieceInit,
  normalizeSlotPieceName,
  removePieceCharacterSlot,
  removeSlotPiece,
  slotPiecePosition,
  slotPiecePositionById,
  variantFirstSlots,
} from '../comboSlotOps';
import type { SlotPieceInit, SlotPieceLike } from '../comboSlotOps';

type P = SlotPieceLike & { id: string };

let seq = 0;
const make = (init: SlotPieceInit): P => ({ ...init, characterPrompts: [...init.characterPrompts], id: `n${++seq}` });
const p = (id: string, extra: Partial<P> = {}): P => ({ prompt: id, characterPrompts: [], id, enabled: true, ...extra });
const ids = (slots: P[][]) => slots.map((c) => c.map((x) => x.id));

beforeEach(() => {
  seq = 0;
});

// 옮기기 전 SceneEditor.SlotEditor 의 코드(대조용 — 글자 그대로)
function OLD_movePieceById(scene: { slots: P[][] }, from: string, to: string) {
  const fromSlotIndex = scene.slots.findIndex((slot) => slot.some((piece) => piece.id === from));
  const fromPieceIndex = scene.slots[fromSlotIndex].findIndex((piece) => piece.id === from);
  const toSlotIndex = scene.slots.findIndex((slot) => slot.some((piece) => piece.id === to));
  const toPieceIndex = scene.slots[toSlotIndex].findIndex((piece) => piece.id === to);
  const piece = scene.slots[fromSlotIndex][fromPieceIndex];
  scene.slots[fromSlotIndex].splice(fromPieceIndex, 1);
  scene.slots[toSlotIndex].splice(toPieceIndex, 0, piece);
  if (scene.slots[fromSlotIndex].length === 0) {
    scene.slots.splice(fromSlotIndex, 1);
  }
}
function OLD_removePiece(scene: { slots: P[][] }, slot: P[], pieceIndex: number) {
  const slotIndex = scene.slots.indexOf(slot);
  if (slotIndex === 0 && pieceIndex === 0) return;
  slot.splice(pieceIndex, 1);
  if (slot.length === 0) {
    scene.slots.splice(slotIndex, 1);
  }
}
const grid = () => [[p('a'), p('b'), p('c')], [p('d')], [p('e'), p('f')]];

describe('조합 구조 계산 — 화면 규칙', () => {
  test('열 추가: 맨 끝에 조각 하나짜리 열, 처음 값 = 빈 글·캐릭터 칸 없음·켬', () => {
    const slots = grid();
    addSlotColumn(slots, make);
    expect(slots).toHaveLength(4);
    expect(slots[3]).toEqual([{ prompt: '', characterPrompts: [], enabled: true, id: 'n1' }]);
    expect(newSlotPieceInit()).toEqual({ prompt: '', characterPrompts: [], enabled: true });
    addSlotColumn(slots, make, 'smile');
    expect(slots[4][0].prompt).toBe('smile');
  });

  test('조각 추가(행 추가): 그 열의 맨 끝, 같은 처음 값', () => {
    const slots = grid();
    addSlotPiece(slots[1], make);
    expect(ids(slots)).toEqual([['a', 'b', 'c'], ['d', 'n1'], ['e', 'f']]);
    expect(slots[1][1]).toEqual({ prompt: '', characterPrompts: [], enabled: true, id: 'n1' });
  });

  test('조각 복제: 같은 열 바로 다음 자리, 같은 내용(캐릭터 칸은 사본), 이름이 있으면 「X 복사본」', () => {
    const slots = grid();
    slots[0][1] = p('b', { name: '머리', characterPrompts: ['x'], enabled: false });
    expect(duplicateSlotPiece(slots, { column: 0, row: 1 }, make)).toBe(true);
    expect(ids(slots)[0]).toEqual(['a', 'b', 'n1', 'c']);
    expect(slots[0][2]).toEqual({ prompt: 'b', characterPrompts: ['x'], enabled: false, name: '머리 복사본', id: 'n1' });
    expect(slots[0][2].characterPrompts).not.toBe(slots[0][1].characterPrompts);
    expect(duplicateSlotPiece(slots, { column: 0, row: 1 }, make)).toBe(true);
    expect(slots[0][2].name).toBe('머리 복사본 (2)');
    expect(duplicateSlotPiece(slots, { column: 9, row: 0 }, make)).toBe(false);
  });

  test('조각 이동: 놓은 조각의 (옮기기 전) 번호에 끼워 넣는다 — 같은 열 뒤로는 놓은 조각 뒤, 앞으로는 앞', () => {
    const back = grid();
    moveSlotPiece(back, { column: 0, row: 0 }, { column: 0, row: 2 });
    expect(ids(back)[0]).toEqual(['b', 'c', 'a']);
    const front = grid();
    moveSlotPiece(front, { column: 0, row: 2 }, { column: 0, row: 0 });
    expect(ids(front)[0]).toEqual(['c', 'a', 'b']);
    const other = grid();
    moveSlotPiece(other, { column: 0, row: 1 }, { column: 2, row: 1 });
    expect(ids(other)).toEqual([['a', 'c'], ['d'], ['e', 'b', 'f']]);
  });

  test('조각 이동: 원래 열이 비면 그 열이 사라진다(뒤 열 번호가 당겨짐), 없는 자리는 바꾸지 않음', () => {
    const slots = grid();
    expect(moveSlotPiece(slots, { column: 1, row: 0 }, { column: 2, row: 0 })).toBe(true);
    expect(ids(slots)).toEqual([['a', 'b', 'c'], ['d', 'e', 'f']]);
    const before = JSON.stringify(slots);
    expect(moveSlotPiece(slots, { column: 0, row: 5 }, { column: 1, row: 0 })).toBe(false);
    expect(moveSlotPiece(slots, { column: 0, row: 0 }, { column: 1, row: 3 })).toBe(false);
    expect(JSON.stringify(slots)).toBe(before);
  });

  test('조각 이동은 옮기기 전 화면 코드(movePieceById)와 모든 자리 쌍에서 결과가 같다', () => {
    const base = grid();
    const all = base.flatMap((c) => c.map((x) => x.id));
    for (const from of all) {
      for (const to of all) {
        if (from === to) continue; // 화면: 제자리면 아무것도 안 함(moveSlotPiece 감싸개)
        const a = { slots: grid() };
        const b = grid();
        OLD_movePieceById(a, from, to);
        moveSlotPiece(b, slotPiecePositionById(b, from)!, slotPiecePositionById(b, to)!);
        expect({ from, to, slots: ids(b) }).toEqual({ from, to, slots: ids(a.slots) });
      }
    }
  });

  test('조각 이름: 앞뒤 공백 제거, 빈 값은 이름 없음', () => {
    expect(normalizeSlotPieceName('  머리 ')).toBe('머리');
    expect(normalizeSlotPieceName('   ')).toBeUndefined();
    expect(normalizeSlotPieceName('')).toBeUndefined();
  });

  test('조각 삭제: 첫 조각(1열 1행)은 금지, 열의 마지막 조각을 지우면 그 열도 사라진다', () => {
    expect(isFirstSlotPiece(0, 0)).toBe(true);
    expect(isFirstSlotPiece(0, 1)).toBe(false);
    expect(isFirstSlotPiece(1, 0)).toBe(false);
    const slots = grid();
    expect(removeSlotPiece(slots, { column: 0, row: 0 })).toBe(false);
    expect(ids(slots)).toEqual(ids(grid()));
    expect(removeSlotPiece(slots, { column: 1, row: 0 })).toBe(true);
    expect(ids(slots)).toEqual([['a', 'b', 'c'], ['e', 'f']]);
    expect(removeSlotPiece(slots, { column: 0, row: 1 })).toBe(true);
    expect(ids(slots)).toEqual([['a', 'c'], ['e', 'f']]);
    expect(removeSlotPiece(slots, { column: 1, row: 7 })).toBe(false);
  });

  test('조각 삭제는 옮기기 전 화면 코드(removePiece)와 모든 자리에서 결과가 같다', () => {
    const base = grid();
    base.forEach((col, c) =>
      col.forEach((_x, r) => {
        const a = { slots: grid() };
        const b = grid();
        OLD_removePiece(a, a.slots[c], r);
        removeSlotPiece(b, { column: c, row: r });
        expect({ c, r, slots: ids(b) }).toEqual({ c, r, slots: ids(a.slots) });
      }),
    );
  });

  test('조각의 캐릭터 칸: 추가 = 끝에 빈 칸, 삭제 = 그 칸을 빼고 뒤가 당겨짐(없는 칸은 바꾸지 않음)', () => {
    const piece = p('a', { characterPrompts: ['x', 'y'] });
    addPieceCharacterSlot(piece);
    expect(piece.characterPrompts).toEqual(['x', 'y', '']);
    expect(removePieceCharacterSlot(piece, 0)).toBe(true);
    expect(piece.characterPrompts).toEqual(['y', '']);
    expect(removePieceCharacterSlot(piece, 5)).toBe(false);
    expect(piece.characterPrompts).toEqual(['y', '']);
  });

  test('빈 조합의 첫 조각: 생성 씬 = 단순 씬 편집 창의 보정(빈 글·enabled 없음), 변형 씬 = 조합 에디터 탭의 보정(사전 세팅 prompt·켬)', () => {
    expect(generationFirstSlots(make)).toEqual([[{ prompt: '', characterPrompts: [], id: 'n1' }]]);
    expect('enabled' in generationFirstSlots(make)[0][0]).toBe(false);
    expect(variantFirstSlots('mid', make)).toEqual([[{ prompt: 'mid', characterPrompts: [], enabled: true, id: 'n3' }]]);
    expect(variantFirstSlots(undefined, make)[0][0].prompt).toBe('');
    // 빈 조합의 판정 = 개정 번호의 정규화와 같은 모양
    expect(isEmptyCombo([], { kind: 'scene' })).toBe(true);
    expect(isEmptyCombo([[]], { kind: 'scene' })).toBe(true);
    expect(isEmptyCombo([[], [p('a')]], { kind: 'scene' })).toBe(false);
    expect(isEmptyCombo([], { kind: 'variant', presetPrompt: '' })).toBe(true);
    expect(isEmptyCombo([[]], { kind: 'variant', presetPrompt: '' })).toBe(false);
  });

  test('자리 찾기: 조각 객체·id 의 첫 자리', () => {
    const slots = grid();
    expect(slotPiecePosition(slots, slots[2][1])).toEqual({ column: 2, row: 1 });
    expect(slotPiecePosition(slots, p('zz'))).toBeUndefined();
    expect(slotPiecePositionById(slots, 'd')).toEqual({ column: 1, row: 0 });
    expect(slotPiecePositionById(slots, 'zz')).toBeUndefined();
  });
});

describe('연산 목록(applyComboSlotOps)', () => {
  test('적힌 순서대로, 뒤 연산의 자리는 앞 연산이 끝난 뒤의 조합', () => {
    const holder = { slots: grid() };
    const out = applyComboSlotOps(
      holder,
      [
        { op: 'remove_piece', column: 1, row: 0 }, // 열 1(d) 이 사라져 e·f 열이 1번
        { op: 'add_piece', column: 1, text: 'g' }, // e·f 뒤에
        { op: 'move_piece', column: 1, row: 2, toColumn: 0, toRow: 0 },
      ],
      { kind: 'scene' },
      make,
    );
    expect(out).toEqual({ ok: true, firstPieceCreated: false });
    expect(holder.slots.map((c) => c.map((x) => x.prompt))).toEqual([['g', 'a', 'b', 'c'], ['e', 'f']]);
  });

  test('안 되는 연산에서 멈추고 몇 번째·왜를 답한다(부르는 쪽이 사본에 먼저 돌린다)', () => {
    const holder = { slots: grid() };
    expect(applyComboSlotOps(holder, [{ op: 'add_column', text: '' }, { op: 'remove_piece', column: 0, row: 0 }], { kind: 'scene' }, make)).toEqual({
      ok: false,
      at: 1,
      problem: { code: 'first-piece' },
    });
    expect(applyComboSlotOps({ slots: grid() }, [{ op: 'add_piece', column: 3, text: '' }], { kind: 'scene' }, make)).toEqual({
      ok: false,
      at: 0,
      problem: { code: 'no-column', column: 3, columns: 3 },
    });
    expect(
      applyComboSlotOps({ slots: grid() }, [{ op: 'move_piece', column: 0, row: 1, toColumn: 0, toRow: 1 }], { kind: 'scene' }, make),
    ).toEqual({ ok: false, at: 0, problem: { code: 'same-place' } });
    expect(
      applyComboSlotOps({ slots: grid() }, [{ op: 'remove_character_slot', column: 0, row: 0, index: 0 }], { kind: 'scene' }, make),
    ).toEqual({ ok: false, at: 0, problem: { code: 'no-character', index: 0, count: 0 } });
  });

  test('빈 조합이면 연산 전에 첫 조각을 만든다(생성 [] · [[]] / 변형 [])', () => {
    const gen = { slots: [] as P[][] };
    expect(applyComboSlotOps(gen, [{ op: 'add_column', text: 'x' }], { kind: 'scene' }, make)).toEqual({ ok: true, firstPieceCreated: true });
    expect(gen.slots.map((c) => c.map((x) => x.prompt))).toEqual([[''], ['x']]);
    const genEmptyCol = { slots: [[]] as P[][] };
    applyComboSlotOps(genEmptyCol, [{ op: 'create_first_piece' }], { kind: 'scene' }, make);
    expect(genEmptyCol.slots.map((c) => c.map((x) => x.prompt))).toEqual([['']]);
    const variant = { slots: [] as P[][] };
    applyComboSlotOps(variant, [{ op: 'add_piece', column: 0, text: 'y' }], { kind: 'variant', presetPrompt: 'mid' }, make);
    expect(variant.slots.map((c) => c.map((x) => x.prompt))).toEqual([['mid', 'y']]);
    // 조각이 있으면 첫 조각 만들기는 아무것도 하지 않는다
    const full = { slots: grid() };
    expect(applyComboSlotOps(full, [{ op: 'create_first_piece' }], { kind: 'scene' }, make)).toEqual({ ok: true, firstPieceCreated: false });
    expect(ids(full.slots)).toEqual(ids(grid()));
  });

  test('이름 연산: 정규화, 같은 이름이면 바꾸지 않음', () => {
    const holder = { slots: grid() };
    applyComboSlotOps(holder, [{ op: 'rename_piece', column: 0, row: 1, name: ' 머리 ' }], { kind: 'scene' }, make);
    expect(holder.slots[0][1].name).toBe('머리');
    applyComboSlotOps(holder, [{ op: 'rename_piece', column: 0, row: 1, name: '' }], { kind: 'scene' }, make);
    expect(holder.slots[0][1].name).toBeUndefined();
  });
});

describe('화면이 이 모듈을 부른다(규칙 한 벌)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../componenets/SceneEditor.tsx'), 'utf8').replace(/\r\n/g, '\n');
  const slotEditor = src.slice(src.indexOf('export const SlotEditor'), src.indexOf('// 우측 패널: 데스크톱 전용 상시 배치'));
  const slotPiece = src.slice(src.indexOf('export const SlotPiece'), src.indexOf('// 씬별 캐릭터 프롬프트 에디터'));
  const charEditor = src.slice(src.indexOf('const CharacterPromptsEditor'), src.indexOf('export const SlotPiece'));

  test('열·행 추가(PC·모바일)·삭제·이동은 comboSlotOps 함수, 되돌리기 이름표는 그대로', () => {
    expect(slotEditor.match(/addSlotColumn\(scene\.slots, makeSlotPiece\)/g)).toHaveLength(2);
    expect(slotEditor.match(/addSlotPiece\(slot, makeSlotPiece\)/g)).toHaveLength(2);
    expect(slotEditor).toMatch(/if \(isFirstSlotPiece\(slotIndex, pieceIndex\)\) \{\s*appState\.pushMessage\('첫 번째 슬롯\(1열 1행\)은 프롬프트 에디터와 연동되어 삭제할 수 없습니다'\);/);
    expect(slotEditor).toMatch(/editSlots\(scene, UNDO_TEXT\.comboRemovePiece\(slotsSceneName\(scene\)\), \(\) => \{\s*removeSlotPiece\(scene\.slots, \{ column: slotIndex, row: pieceIndex \}\);/);
    expect(slotEditor).toMatch(/if \(from === to\) return;\s*editSlots\(scene, UNDO_TEXT\.comboMovePiece\(slotsSceneName\(scene\)\), \(\) => movePieceById\(from, to\)\);/);
    expect(slotEditor).toContain('moveSlotPieceAt(scene.slots, fromAt, toAt);');
    expect(slotEditor.match(/UNDO_TEXT\.comboAddColumn\(slotsSceneName\(scene\)\)/g)).toHaveLength(2);
    expect(slotEditor.match(/UNDO_TEXT\.comboAddRow\(slotsSceneName\(scene\)\)/g)).toHaveLength(2);
    // 화면 안에 조각을 직접 끼우고 빼는 계산이 남아 있지 않다
    expect(slotEditor).not.toMatch(/\.splice\(|slots\.push\(|slot\.push\(/);
  });

  test('조각 이름·복제·캐릭터 칸도 comboSlotOps 함수', () => {
    expect(slotPiece).toContain('const next = normalizeSlotPieceName(nameDraft);');
    expect(slotPiece).toContain('duplicateSlotPiece(scene.slots, at, makeSlotPiece);');
    expect(charEditor).toContain('addPieceCharacterSlot(piece);');
    expect(charEditor).toContain('removePieceCharacterSlot(piece, index);');
    expect(slotPiece + charEditor).not.toMatch(/\.splice\(|characterPrompts\.push\(/);
  });

  test('새 조각 = 처음 값은 이 모듈, id·클래스만 화면(makeSlotPiece), 렌더 중 첫 조각 보정은 같은 자리(useEffect)에서 이 모듈', () => {
    expect(src).toContain('const makeSlotPiece = (init: SlotPieceInit) => PromptPiece.fromJSON({ ...init, id: uuidv4() });');
    expect(src).toMatch(/useEffect\(\(\) => \{\s*if \(\s*!legacyScene &&\s*\(scene\.slots\.length === 0 \|\| scene\.slots\[0\]\.length === 0\)\s*\) \{\s*scene\.slots = generationFirstSlots\(makeSlotPiece\);\s*\}\s*\}, \[scene, legacyScene\]\);/);
    const inpaint = fs.readFileSync(path.join(__dirname, '../../componenets/InPaintEditor.tsx'), 'utf8');
    expect(inpaint).toMatch(/if \(editingScene\.slots\.length === 0\) \{[\s\S]*?editingScene\.slots = variantFirstSlots\(editingScene\.preset\.prompt,/);
  });
});
