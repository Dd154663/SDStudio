/**
 * 프로젝트 조각 휴지통(2026-12-08 — pieceTrash.ts·pieceTrashFormat.ts·pieceUndo.ts 의 deletePieceRecorded·deletePieceGroupRecorded).
 *  - 직렬화: 빈 휴지통은 키 없음, 깨진 항목은 버림, 왕복
 *  - 조각·그룹 삭제와 복원(원래 자리, 그룹 재생성)
 *  - 충돌: 정책 없으면 무변경 + 목록, rename·skip·overwrite, 빈 조각 채움(객체 유지), overwrite 때 있던 조각이 휴지통으로
 *  - 그룹 복원의 부분 건너뜀
 *  - 되돌리기·다시 실행(자기 항목만), 그사이 복원·영구 삭제면 실패+폐기
 *  - 영구 삭제·비우기·목록
 */
jest.mock('..', () => ({ workFlowService: {} }));

import { Piece, PieceLibrary, Session } from '../types';
import type { ISession } from '../types';
import { UndoService } from '../undoService';
import {
  emptyPieceTrash,
  getPieceTrashItem,
  isEmptyPiecePrompt,
  listPieceTrash,
  moveGroupToTrash,
  movePieceToTrash,
  planPieceTrashRestore,
  purgePieceTrashItem,
  restoreFromPieceTrash,
} from '../pieceTrash';
import { parsePieceTrash } from '../pieceTrashFormat';
import { configurePieceUndo, deletePieceGroupRecorded, deletePieceRecorded } from '../pieceUndo';

function baseJSON(): ISession {
  return {
    name: 'P',
    version: 1,
    presets: {},
    inpaints: {},
    scenes: {},
    library: {
      g1: { version: 1, name: 'g1', pieces: [{ name: 'a', prompt: 'A' }, { name: 'b', prompt: 'B', multi: true }, { name: 'c', prompt: 'C' }] },
      g2: { version: 1, name: 'g2', pieces: [{ name: 'x', prompt: 'X' }] },
      g3: { version: 1, name: 'g3', pieces: [] },
    },
    presetShareds: {},
  };
}

const mk = () => Session.fromJSON(baseJSON());
const names = (s: Session, g: string) => s.library.get(g)!.pieces.map((p) => p.name);
const groups = (s: Session) => Array.from(s.library.keys());

function harness() {
  const toast = jest.fn();
  const service = new UndoService({
    curSession: () => undefined,
    isMirror: () => false,
    toast,
    now: () => 1000,
    confirm: async () => true,
  });
  return { service, toast };
}

describe('직렬화', () => {
  test('빈 휴지통은 pieceTrash 키를 쓰지 않는다(종전 JSON 과 같음)', () => {
    const s = mk();
    const out = JSON.parse(JSON.stringify(s.toJSON()));
    expect('pieceTrash' in out).toBe(false);
    const before = JSON.stringify(Session.fromJSON(baseJSON()).toJSON());
    expect(JSON.stringify(s.toJSON())).toBe(before);
  });

  test('항목이 있으면 쓰고, 왕복해도 같다', () => {
    const s = mk();
    movePieceToTrash(s, 'g1', 'b', { now: 5 });
    moveGroupToTrash(s, 'g2', { now: 6 });
    const json = JSON.parse(JSON.stringify(s.toJSON()));
    expect(json.pieceTrash).toHaveLength(2);
    const back = Session.fromJSON(json);
    expect(back.pieceTrash).toEqual(s.pieceTrash);
    expect(JSON.stringify(back.toJSON())).toBe(JSON.stringify(s.toJSON()));
  });

  test('깨진 항목은 버리고 나머지만 읽는다(프로젝트 열기를 막지 않음)', () => {
    const json: any = baseJSON();
    json.pieceTrash = [
      null,
      'x',
      { id: '', kind: 'piece', group: 'g', index: 0, deletedAt: 1, piece: { name: 'n', prompt: 'p' } },
      { id: 'k', kind: 'what', group: 'g', index: 0, deletedAt: 1, piece: { name: 'n', prompt: 'p' } },
      { id: 'np', kind: 'piece', group: 'g', index: 0, deletedAt: 1 },
      { id: 'bad-lib', kind: 'group', group: 'g', index: 0, deletedAt: 1, library: { pieces: 'no' } },
      { id: 'ok1', kind: 'piece', group: 'g', index: 2, groupIndex: 1, deletedAt: 9, piece: { name: 'n', prompt: 'p', extra: 1 } },
      { id: 'ok1', kind: 'piece', group: 'dup', index: 0, deletedAt: 9, piece: { name: 'd', prompt: 'p' } },
      { id: 'ok2', kind: 'group', group: 'G', index: 'x', deletedAt: 'y', library: { pieces: [{ name: 'q', prompt: 'Q' }, { bad: 1 }] } },
    ];
    const s = Session.fromJSON(json);
    expect(s.pieceTrash.map((t) => t.id)).toEqual(['ok1', 'ok2']);
    expect(s.pieceTrash[0].piece).toEqual({ name: 'n', prompt: 'p' });
    expect(s.pieceTrash[1].index).toBe(Number.MAX_SAFE_INTEGER);
    expect(s.pieceTrash[1].deletedAt).toBe(0);
    expect(s.pieceTrash[1].library).toEqual({ version: 1, name: 'G', pieces: [{ name: 'q', prompt: 'Q' }] });
    expect(parsePieceTrash({ not: 'array' })).toEqual([]);
  });

  test('isValidSession 은 이 칸 때문에 거부하지 않는다', () => {
    const { isValidSession } = require('../types');
    expect(isValidSession({ ...baseJSON(), pieceTrash: 'garbage' })).toBe(true);
  });
});

describe('삭제와 복원', () => {
  test('조각 삭제 → 원래 자리로 복원', () => {
    const s = mk();
    const item = movePieceToTrash(s, 'g1', 'b', { now: 7 })!;
    expect(names(s, 'g1')).toEqual(['a', 'c']);
    expect(item).toMatchObject({ kind: 'piece', group: 'g1', index: 1, groupIndex: 0, deletedAt: 7, piece: { name: 'b', prompt: 'B', multi: true } });
    const r = restoreFromPieceTrash(s, [item.id]);
    expect(r.applied).toBe(true);
    expect(r.restored).toEqual([{ itemId: item.id, group: 'g1', piece: 'b', as: 'b', how: 'added' }]);
    expect(r.removedItemIds).toEqual([item.id]);
    expect(names(s, 'g1')).toEqual(['a', 'b', 'c']);
    expect(s.library.get('g1')!.pieces[1].multi).toBe(true);
    expect(s.pieceTrash).toEqual([]);
  });

  test('조각 객체·그룹 객체로도 가리킨다, 없으면 undefined', () => {
    const s = mk();
    const lib = s.library.get('g1')!;
    expect(movePieceToTrash(s, lib, lib.pieces[2])!.piece!.name).toBe('c');
    expect(movePieceToTrash(s, 'nope', 'a')).toBeUndefined();
    expect(movePieceToTrash(s, 'g1', 'nope')).toBeUndefined();
    expect(movePieceToTrash(s, new PieceLibrary(), 'a')).toBeUndefined();
    expect(moveGroupToTrash(s, 'nope')).toBeUndefined();
  });

  test('그룹 삭제 → 원래 그룹 순서 자리로 복원', () => {
    const s = mk();
    const item = moveGroupToTrash(s, 'g2')!;
    expect(groups(s)).toEqual(['g1', 'g3']);
    expect(item).toMatchObject({ kind: 'group', group: 'g2', index: 1 });
    const r = restoreFromPieceTrash(s, [item.id]);
    expect(r.recreatedGroups).toEqual(['g2']);
    expect(groups(s)).toEqual(['g1', 'g2', 'g3']);
    expect(names(s, 'g2')).toEqual(['x']);
  });

  test('조각 복원 때 그룹이 없어졌으면 원래 그룹 자리에 다시 만든다(넘치면 끝)', () => {
    const s = mk();
    const item = movePieceToTrash(s, 'g2', 'x')!;
    s.library.delete('g2');
    const plan = planPieceTrashRestore(s, [item.id]);
    expect(plan.recreateGroups).toEqual(['g2']);
    restoreFromPieceTrash(s, [item.id]);
    expect(groups(s)).toEqual(['g1', 'g2', 'g3']);
    expect(names(s, 'g2')).toEqual(['x']);

    const s2 = mk();
    const it2 = movePieceToTrash(s2, 'g3' as any, 'none');
    expect(it2).toBeUndefined();
    s2.library.get('g3')!.pieces.push(Piece.fromJSON({ name: 'z', prompt: 'Z' }));
    const it3 = movePieceToTrash(s2, 'g3', 'z')!;
    s2.library.delete('g3');
    s2.library.delete('g2');
    restoreFromPieceTrash(s2, [it3.id]);
    expect(groups(s2)).toEqual(['g1', 'g3']);
  });

  test('휴지통에 없는 id 는 missing', () => {
    const s = mk();
    const r = restoreFromPieceTrash(s, ['ghost']);
    expect(r.applied).toBe(true);
    expect(r.missing).toEqual(['ghost']);
    expect(r.restored).toEqual([]);
  });
});

describe('충돌', () => {
  function withConflict(prompt: string) {
    const s = mk();
    const item = movePieceToTrash(s, 'g1', 'b', { now: 1 })!;
    const live = Piece.fromJSON({ name: 'b', prompt });
    s.library.get('g1')!.pieces.push(live);
    return { s, item, live };
  }

  test('빈 조각(공백만 포함)이면 묻지 않고 그 객체에 채운다', () => {
    const { s, item, live } = withConflict('   \n ');
    expect(isEmptyPiecePrompt(live.prompt)).toBe(true);
    const plan = planPieceTrashRestore(s, [item.id]);
    expect(plan.conflicts).toEqual([]);
    expect(plan.fills).toEqual([{ itemId: item.id, group: 'g1', piece: 'b' }]);
    const r = restoreFromPieceTrash(s, [item.id]);
    expect(r.restored[0].how).toBe('filled');
    expect(s.library.get('g1')!.pieces.find((p) => p.name === 'b')).toBe(live);
    expect(live.prompt).toBe('B');
    expect(live.multi).toBe(true);
    expect(s.pieceTrash).toEqual([]);
  });

  test('정책 없이 글이 든 조각과 부딪치면 무변경 + 충돌 목록', () => {
    const { s, item, live } = withConflict('NOW');
    const before = JSON.stringify(s.toJSON());
    const r = restoreFromPieceTrash(s, [item.id]);
    expect(r.applied).toBe(false);
    expect(r.conflicts).toEqual([{ itemId: item.id, group: 'g1', piece: 'b', existingPrompt: 'NOW', trashedPrompt: 'B' }]);
    expect(JSON.stringify(s.toJSON())).toBe(before);
    expect(live.prompt).toBe('NOW');
  });

  test("'rename' = 「b (2)」 로 원래 자리에", () => {
    const { s, item } = withConflict('NOW');
    const r = restoreFromPieceTrash(s, [item.id], 'rename');
    expect(r.restored).toEqual([{ itemId: item.id, group: 'g1', piece: 'b', as: 'b (2)', how: 'renamed' }]);
    expect(names(s, 'g1')).toEqual(['a', 'b (2)', 'c', 'b']);
    expect(s.pieceTrash).toEqual([]);
  });

  test("'skip' = 복원하지 않고 휴지통에 남긴다", () => {
    const { s, item, live } = withConflict('NOW');
    const r = restoreFromPieceTrash(s, [item.id], 'skip');
    expect(r.skipped).toEqual([{ itemId: item.id, group: 'g1', piece: 'b' }]);
    expect(r.removedItemIds).toEqual([]);
    expect(s.pieceTrash.map((t) => t.id)).toEqual([item.id]);
    expect(live.prompt).toBe('NOW');
  });

  test("'overwrite' = 있던 조각을 휴지통 새 항목으로 옮긴 뒤 같은 객체의 글을 바꾼다", () => {
    const { s, item, live } = withConflict('NOW');
    const r = restoreFromPieceTrash(s, [item.id], 'overwrite', { now: 99 });
    expect(r.restored[0].how).toBe('overwritten');
    expect(live.prompt).toBe('B');
    expect(s.library.get('g1')!.pieces.find((p) => p.name === 'b')).toBe(live);
    expect(r.overwrittenTrashIds).toHaveLength(1);
    const saved = getPieceTrashItem(s, r.overwrittenTrashIds[0])!;
    expect(saved).toMatchObject({ kind: 'piece', group: 'g1', index: 2, deletedAt: 99, piece: { name: 'b', prompt: 'NOW' } });
    expect(s.pieceTrash.map((t) => t.id)).toEqual([r.overwrittenTrashIds[0]]);
  });

  test('그룹 복원 — 같은 이름 그룹이 있으면 조각마다 규칙, skip 남은 조각만 가진 채 항목이 남는다', () => {
    const s = mk();
    const item = moveGroupToTrash(s, 'g1')!;
    // 같은 이름 그룹을 새로 만듦: a = 글 있음(충돌), b = 빈 조각(채움), c 없음(추가)
    const fresh = PieceLibrary.fromJSON({ version: 1, name: 'g1', pieces: [{ name: 'a', prompt: 'NEW' }, { name: 'b', prompt: '' }] });
    s.library.set('g1', fresh);
    const plan = planPieceTrashRestore(s, [item.id]);
    expect(plan.conflicts.map((c) => c.piece)).toEqual(['a']);
    expect(plan.fills.map((f) => f.piece)).toEqual(['b']);
    expect(plan.recreateGroups).toEqual([]);
    expect(restoreFromPieceTrash(s, [item.id]).applied).toBe(false);
    const r = restoreFromPieceTrash(s, [item.id], 'skip');
    expect(r.restored.map((x) => [x.piece, x.how])).toEqual([
      ['b', 'filled'],
      ['c', 'added'],
    ]);
    expect(s.library.get('g1')).toBe(fresh);
    expect(names(s, 'g1')).toEqual(['a', 'b', 'c']);
    expect(fresh.pieces[0].prompt).toBe('NEW');
    expect(s.pieceTrash).toHaveLength(1);
    expect(s.pieceTrash[0].id).toBe(item.id);
    expect(s.pieceTrash[0].library!.pieces).toEqual([{ name: 'a', prompt: 'A' }]);
    // 남은 항목을 rename 으로 마저 복원
    const r2 = restoreFromPieceTrash(s, [item.id], 'rename');
    expect(r2.restored).toEqual([{ itemId: item.id, group: 'g1', piece: 'a', as: 'a (2)', how: 'renamed' }]);
    expect(s.pieceTrash).toEqual([]);
  });

  test('여러 항목을 한 번에 — 앞 항목이 되살린 조각도 있는 조각으로 센다', () => {
    const s = mk();
    const i1 = movePieceToTrash(s, 'g1', 'a')!;
    s.library.get('g1')!.pieces.push(Piece.fromJSON({ name: 'a', prompt: 'A2' }));
    const i2 = movePieceToTrash(s, 'g1', 'a')!; // A2 를 지움(앞의 a 는 이미 없음 — 뒤에 넣은 것)
    expect(i2.piece!.prompt).toBe('A2');
    const plan = planPieceTrashRestore(s, [i1.id, i2.id]);
    expect(plan.conflicts.map((c) => [c.itemId, c.piece])).toEqual([[i2.id, 'a']]);
  });
});

describe('영구 삭제·비우기·목록', () => {
  test('항목 하나 영구 삭제, 비우기, 목록은 최근 삭제 순', () => {
    const s = mk();
    const a = movePieceToTrash(s, 'g1', 'a', { now: 10 })!;
    const g = moveGroupToTrash(s, 'g2', { now: 30 })!;
    const c = movePieceToTrash(s, 'g1', 'c', { now: 20 })!;
    const list = listPieceTrash(s);
    expect(list.map((x) => x.id)).toEqual([g.id, c.id, a.id]);
    expect(list[0]).toMatchObject({ kind: 'group', group: 'g2', name: 'g2', pieceCount: 1, pieceNames: ['x'] });
    expect(list[0].prompt).toBeUndefined();
    expect(list[1]).toMatchObject({ kind: 'piece', group: 'g1', name: 'c', pieceCount: 1, prompt: 'C', deletedAt: 20 });
    expect(purgePieceTrashItem(s, c.id)).toBe(true);
    expect(purgePieceTrashItem(s, c.id)).toBe(false);
    expect(s.pieceTrash.map((t) => t.id)).toEqual([a.id, g.id]);
    expect(emptyPieceTrash(s)).toBe(2);
    expect(emptyPieceTrash(s)).toBe(0);
    expect(s.pieceTrash).toEqual([]);
    expect('pieceTrash' in JSON.parse(JSON.stringify(s.toJSON()))).toBe(false);
  });

  test('getPieceTrashItem 은 사본(고쳐도 휴지통 무변경)', () => {
    const s = mk();
    const a = movePieceToTrash(s, 'g1', 'a')!;
    const copy = getPieceTrashItem(s, a.id)!;
    copy.piece!.prompt = 'hack';
    expect(s.pieceTrash[0].piece!.prompt).toBe('A');
    expect(getPieceTrashItem(s, 'none')).toBeUndefined();
  });

  test('id 는 겹치지 않는다', () => {
    const s = mk();
    const ids = new Set<string>();
    for (const n of ['a', 'b', 'c']) ids.add(movePieceToTrash(s, 'g1', n, { now: 1 })!.id);
    ids.add(moveGroupToTrash(s, 'g2', { now: 1 })!.id);
    expect(ids.size).toBe(4);
  });
});

describe('되돌리기 — deletePieceRecorded·deletePieceGroupRecorded', () => {
  const onRestored = jest.fn();
  beforeAll(() => configurePieceUndo({ onRestored }));
  beforeEach(() => onRestored.mockClear());

  test('조각 삭제 1항목: 되돌리기 = 그 항목만 빼서 원래 자리, 다시 실행 = 같은 id 로 다시 휴지통', async () => {
    const { service } = harness();
    const s = mk();
    const item = deletePieceRecorded(s, 'g1', 'b', { service })!;
    expect(service.peekLabel(s, 'undo')).toBe('조각 삭제: g1.b');
    // 기록 없이 들어온 다른 항목
    const other = movePieceToTrash(s, 'g2', 'x')!;
    expect(await service.undo(s)).toBe(true);
    expect(names(s, 'g1')).toEqual(['a', 'b', 'c']);
    expect(s.pieceTrash.map((t) => t.id)).toEqual([other.id]);
    expect(onRestored).toHaveBeenCalledWith(s);
    expect(await service.redo(s)).toBe(true);
    expect(names(s, 'g1')).toEqual(['a', 'c']);
    expect(s.pieceTrash.map((t) => t.id).sort()).toEqual([other.id, item.id].sort());
    expect(await service.undo(s)).toBe(true);
    expect(names(s, 'g1')).toEqual(['a', 'b', 'c']);
    expect(s.pieceTrash.map((t) => t.id)).toEqual([other.id]);
  });

  test('그룹 삭제 1항목: 되돌리기·다시 실행', async () => {
    const { service } = harness();
    const s = mk();
    const item = deletePieceGroupRecorded(s, 'g2', { service })!;
    expect(service.peekLabel(s, 'undo')).toBe('조각그룹 삭제: g2');
    expect(groups(s)).toEqual(['g1', 'g3']);
    expect(await service.undo(s)).toBe(true);
    expect(groups(s)).toEqual(['g1', 'g2', 'g3']);
    expect(s.pieceTrash).toEqual([]);
    expect(await service.redo(s)).toBe(true);
    expect(groups(s)).toEqual(['g1', 'g3']);
    expect(s.pieceTrash.map((t) => t.id)).toEqual([item.id]);
  });

  test('그사이 화면에서 복원했으면 되돌리기는 실패하고 그 항목을 버린다', async () => {
    const { service, toast } = harness();
    const s = mk();
    const item = deletePieceRecorded(s, 'g1', 'b', { service })!;
    restoreFromPieceTrash(s, [item.id]);
    expect(await service.undo(s)).toBe(false);
    expect(toast).toHaveBeenLastCalledWith(expect.stringContaining('휴지통에 없는 항목'), 'error');
    expect(service.peekLabel(s, 'undo')).toBeUndefined();
    expect(names(s, 'g1')).toEqual(['a', 'b', 'c']);
  });

  test('그사이 영구 삭제했으면 실패+폐기(조각을 만들어 내지 않음)', async () => {
    const { service } = harness();
    const s = mk();
    const item = deletePieceGroupRecorded(s, 'g1', { service })!;
    purgePieceTrashItem(s, item.id);
    expect(await service.undo(s)).toBe(false);
    expect(s.library.has('g1')).toBe(false);
    expect(service.peekLabel(s, 'undo')).toBeUndefined();
  });

  test('같은 이름의 글이 든 조각이 생겼으면 덮어쓰지 않고 실패+폐기(항목은 휴지통에 남음)', async () => {
    const { service } = harness();
    const s = mk();
    const item = deletePieceRecorded(s, 'g1', 'b', { service })!;
    s.library.get('g1')!.pieces.push(Piece.fromJSON({ name: 'b', prompt: 'NEW' }));
    expect(await service.undo(s)).toBe(false);
    expect(s.pieceTrash.map((t) => t.id)).toEqual([item.id]);
    expect(s.library.get('g1')!.pieces.find((p) => p.name === 'b')!.prompt).toBe('NEW');
  });

  test('다시 실행 때 조각이 없으면 실패+폐기', async () => {
    const { service } = harness();
    const s = mk();
    deletePieceRecorded(s, 'g1', 'b', { service });
    expect(await service.undo(s)).toBe(true);
    const lib = s.library.get('g1')!;
    lib.pieces.splice(1, 1);
    expect(await service.redo(s)).toBe(false);
    expect(service.peekLabel(s, 'redo')).toBeUndefined();
  });

  test('없는 대상이면 기록도 이동도 없다', () => {
    const { service } = harness();
    const s = mk();
    expect(deletePieceRecorded(s, 'g1', 'zz', { service })).toBeUndefined();
    expect(deletePieceGroupRecorded(s, 'zz', { service })).toBeUndefined();
    expect(service.peekLabel(s, 'undo')).toBeUndefined();
  });
});
