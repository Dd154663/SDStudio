// 프로젝트 조각 휴지통 — 사람 화면(2026-12-08, componenets/PieceTrashView.tsx · PieceEditor.tsx).
//  · 휴지통 보기: 줄(그룹.조각·종류·남은 일수·미리보기)·안내(14일 — 2026-12-12)·[복원]·[영구 삭제](permanent)·[휴지통 비우기]·선택 모드
//    창을 열 때 기한 정리 한 번(expireProjectJsonTrashOnOpen — 여기서는 모의, 실제 정리·미러는 trashDisplayUnify.test.tsx)
//  · 복원 흐름: 충돌 없음 → 바로 / 충돌 → 불러오기 공용 정책 선택지 → 적용 / 덮어쓰기 → 확인 1회(trashRestored) → 적용
//  · 조각 편집 창: 로컬 삭제 = 휴지통 갈래(14일 보관 문구) + deletePieceRecorded·deletePieceGroupRecorded, 전역 삭제 = 종전 그대로
//  · [휴지통 아이콘 + 개수 배지] 휴지통 단추: 로컬 범위에서만(PC 도구줄·모바일 단추 줄), 전역 범위에서는 숨김
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';

const mockEnv = { mobile: false };
const mockGlobalLibrary = new Map<string, any>();
const mockAppState: any = {
  curSession: undefined,
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  pushDialogAsync: jest.fn(),
  confirmAsync: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
const mockMirror = new Set<string>();
const mockExpire = jest.fn();
const mockUndo = {
  deletePieceRecorded: jest.fn(),
  deletePieceGroupRecorded: jest.fn(),
  editPieceLibrary: jest.fn(),
  editPieceGroups: jest.fn(),
};

jest.mock('@capacitor/app', () => ({ App: { addListener: jest.fn(), minimizeApp: jest.fn() } }));
jest.mock('../BackStackService', () => ({
  useBackLayer: () => {},
  backStackService: { push: () => ({ remove: () => {} }) },
}));
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  workFlowService: {},
  backend: { writeFile: jest.fn(), publishExport: jest.fn() },
  promptService: {},
  sessionService: {
    reloadPieceLibraryDB: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    isMirror: (n: string) => mockMirror.has(n),
  },
  globalPieceService: {
    get library() {
      return mockGlobalLibrary;
    },
    scheduleSave: jest.fn(),
    deleteLibrary: jest.fn(),
  },
}));
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../appStateRef', () => ({ getAppState: () => mockAppState }));
jest.mock('../pieceUndo', () => ({
  beginPieceDrag: jest.fn(),
  deletePieceRecorded: (...a: any[]) => mockUndo.deletePieceRecorded(...a),
  deletePieceGroupRecorded: (...a: any[]) => mockUndo.deletePieceGroupRecorded(...a),
  editPieceGroups: (...a: any[]) => mockUndo.editPieceGroups(...a),
  editPieceLibrary: (...a: any[]) => mockUndo.editPieceLibrary(...a),
  movePieceInLibrary: jest.fn(),
  pieceDragItem: jest.fn(),
  renamePieceRecorded: jest.fn(),
  touchPieceEdit: jest.fn(),
}));
jest.mock('../legacy', () => ({ migratePieceLibrary: (x: any) => x }));
jest.mock('../projectJsonTrashExpiry', () => ({ expireProjectJsonTrashOnOpen: (...a: any[]) => mockExpire(...a) }));
jest.mock('../../componenets/TrashViews', () => ({
  formatTrashDate: () => '어제',
  EMPTY_TRASH_EXTRA: '휴지통에 있는 항목 전부입니다.',
}));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));
jest.mock('../../componenets/PromptEditTextArea', () => () => null);
jest.mock('../../componenets/UtilComponents', () => ({ DropdownSelect: () => <select data-testid="dropdown" /> }));
jest.mock('react-dnd', () => ({
  useDrag: () => [{ isDragging: false }, jest.fn(), jest.fn()],
  useDrop: () => [{}, jest.fn()],
}));
jest.mock('react-dnd-html5-backend', () => ({ getEmptyImage: jest.fn() }));

import { PieceLibrary, Session } from '../types';
import type { ISession } from '../types';
import { moveGroupToTrash, movePieceToTrash } from '../pieceTrash';
import { IMPORT_FLOW_TEXT } from '../importFlow';
import {
  PIECE_TRASH_VIEW_TEXT,
  PieceTrashButton,
  PieceTrashView,
  pieceTrashConflictText,
  pieceTrashPreview,
} from '../../componenets/PieceTrashView';
import PieceEditor from '../../componenets/PieceEditor';
import { globalPieceService } from '../index';

function baseJSON(): ISession {
  return {
    name: 'P',
    version: 1,
    presets: {},
    inpaints: {},
    scenes: {},
    library: {
      g1: { version: 1, name: 'g1', pieces: [{ name: 'a', prompt: 'A1\nA2\nA3' }, { name: 'b', prompt: 'B' }] },
      g2: { version: 1, name: 'g2', pieces: [{ name: 'x', prompt: 'X' }, { name: 'y', prompt: '' }] },
    },
    presetShareds: {},
  };
}
const mk = () => Session.fromJSON(baseJSON());
const names = (s: Session, g: string) => s.library.get(g)!.pieces.map((p) => p.name);

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockGlobalLibrary.clear();
  mockAppState.curSession = undefined;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (el: React.ReactElement) => act(() => root.render(el));
const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const buttons = () => Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
const byText = (t: string) => buttons().find((b) => (b.textContent ?? '').trim() === t);
const rowOf = (id: string) => q(`[data-piece-trash-row="${id}"]`)!;
const inRow = (id: string, t: string) =>
  Array.from(rowOf(id).querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === t) as HTMLButtonElement;
const lastDialog = () => mockAppState.pushDialog.mock.calls[mockAppState.pushDialog.mock.calls.length - 1][0];

describe('휴지통 보기 — 줄·안내·비우기', () => {
  test('빈 휴지통 = 안내 + 비우기 비활성, 항목 = 최근 삭제 순·이름(그룹.조각 / 그룹)·종류·미리보기', () => {
    const s = mk();
    render(<PieceTrashView session={s} onClose={() => {}} />);
    expect(container.textContent).toContain(PIECE_TRASH_VIEW_TEXT.empty);
    expect((q('[data-piece-trash-empty]') as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).toContain('휴지통의 항목은 14일이 지나면 자동으로 영구 삭제됩니다.');
    expect(container.textContent).not.toMatch(/일 남음/);
    // 창을 열 때 기한 정리 한 번 — 이 세션, 미러 판정은 sessionService.isMirror
    expect(mockExpire).toHaveBeenCalledTimes(1);
    expect(mockExpire.mock.calls[0][0]).toBe(s);
    mockMirror.add('P');
    expect(mockExpire.mock.calls[0][1].isMirror('P')).toBe(true);
    expect(mockExpire.mock.calls[0][1].isMirror('Q')).toBe(false);
    mockMirror.clear();

    let pi: any, gi: any;
    act(() => {
      pi = movePieceToTrash(s, 'g1', 'a', { now: 1000 })!;
      gi = moveGroupToTrash(s, 'g2', { now: 2000 })!;
    });
    render(<PieceTrashView session={s} onClose={() => {}} />);
    const rows = Array.from(container.querySelectorAll('[data-piece-trash-row]'));
    expect(rows.map((r) => r.getAttribute('data-piece-trash-row'))).toEqual([gi.id, pi.id]);
    expect(rowOf(pi.id).textContent).toContain('g1.a');
    expect(rowOf(pi.id).textContent).toContain('조각 · 어제 · 곧 영구 삭제'); // 넣은 지 14일 넘음(정리는 모의라 남아 있음)
    expect(rowOf(pi.id).querySelector('[data-piece-trash-preview]')!.textContent).toBe('A1 / A2…');
    expect(rowOf(gi.id).textContent).toContain('조각그룹 · 조각 2개');
    expect(rowOf(gi.id).querySelector('[data-piece-trash-preview]')!.textContent).toBe('x, y');
  });

  test('pieceTrashPreview — 빈 글·긴 글 자름·그룹 이름 「외 N개」', () => {
    const base = { id: 'i', group: 'g', deletedAt: 0 } as const;
    expect(pieceTrashPreview({ ...base, kind: 'piece', name: 'a', pieceCount: 1, pieceNames: ['a'], prompt: '  ' })).toBe(
      PIECE_TRASH_VIEW_TEXT.emptyPrompt,
    );
    expect(
      pieceTrashPreview({ ...base, kind: 'piece', name: 'a', pieceCount: 1, pieceNames: ['a'], prompt: 'x'.repeat(150) }),
    ).toBe('x'.repeat(100) + '…');
    const many = Array.from({ length: 7 }, (_, i) => 'p' + i);
    expect(pieceTrashPreview({ ...base, kind: 'group', name: 'g', pieceCount: 7, pieceNames: many })).toBe(
      'p0, p1, p2, p3, p4 외 2개',
    );
  });

  test('[영구 삭제] = permanent 확인(Enter 무시) 뒤에만, [휴지통 비우기] 도 같음 — 되돌리기 기록 없음', () => {
    const s = mk();
    const pi = movePieceToTrash(s, 'g1', 'a')!;
    moveGroupToTrash(s, 'g2');
    render(<PieceTrashView session={s} onClose={() => {}} />);
    act(() => Simulate.click(inRow(pi.id, '영구 삭제')));
    let d = lastDialog();
    expect(d.danger).toBe('permanent');
    expect(d.confirmText).toBe('영구 삭제');
    expect(d.text).toContain('조각 "g1.a"을(를) 영구 삭제할까요?');
    expect(s.pieceTrash).toHaveLength(2);
    act(() => d.callback());
    expect(s.pieceTrash).toHaveLength(1);
    act(() => Simulate.click(q('[data-piece-trash-empty]')!));
    d = lastDialog();
    expect(d.danger).toBe('permanent');
    expect(d.text).toContain('휴지통에 있는 항목 전부입니다.');
    act(() => d.callback());
    expect(s.pieceTrash).toHaveLength(0);
    expect(mockAppState.pushMessage).toHaveBeenLastCalledWith(PIECE_TRASH_VIEW_TEXT.emptied(1));
    expect(mockUndo.deletePieceRecorded).not.toHaveBeenCalled();
  });

  test('선택 모드 — 섞인 선택의 영구 삭제는 그룹 포함 안내, 선택 복원은 한 번에', async () => {
    const s = mk();
    mockAppState.curSession = s;
    movePieceToTrash(s, 'g1', 'b');
    moveGroupToTrash(s, 'g2');
    const onRestored = jest.fn();
    render(<PieceTrashView session={s} onClose={() => {}} onRestored={onRestored} />);
    act(() => Simulate.click(byText('선택 모드')!));
    expect(byText('복원')).toBeUndefined(); // 줄 버튼은 숨김
    act(() => Simulate.click(byText('전체 선택')!));
    act(() => Simulate.click(byText('선택 영구 삭제')!));
    expect(lastDialog().text).toContain(PIECE_TRASH_VIEW_TEXT.groupIncluded(1));
    await act(async () => Simulate.click(byText('선택 복원')!));
    expect(s.pieceTrash).toHaveLength(0);
    expect(names(s, 'g1')).toEqual(['a', 'b']);
    expect(names(s, 'g2')).toEqual(['x', 'y']);
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(mockAppState.pushDialogAsync).not.toHaveBeenCalled();
  });

  test('모바일에서도 그려진다', () => {
    mockEnv.mobile = true;
    const s = mk();
    const pi = movePieceToTrash(s, 'g1', 'a')!;
    render(<PieceTrashView session={s} onClose={() => {}} />);
    expect(rowOf(pi.id).textContent).toContain('g1.a');
    expect(q('[data-piece-trash-empty]')).not.toBeNull();
  });
});

describe('복원 흐름', () => {
  test('충돌 없음 — 바로 복원(원래 자리), 사전 갱신, 알림 한 줄', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const pi = movePieceToTrash(s, 'g1', 'a')!;
    const onRestored = jest.fn();
    render(<PieceTrashView session={s} onClose={() => {}} onRestored={onRestored} />);
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    expect(names(s, 'g1')).toEqual(['a', 'b']);
    expect(s.pieceTrash).toHaveLength(0);
    expect(onRestored).toHaveBeenCalledTimes(1);
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(PIECE_TRASH_VIEW_TEXT.restored(1));
    expect(mockAppState.pushDialogAsync).not.toHaveBeenCalled();
  });

  test('그룹이 없어졌으면 다시 만든다 — 알림에 다시 만든 그룹', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const pi = movePieceToTrash(s, 'g2', 'x')!;
    s.library.delete('g2');
    render(<PieceTrashView session={s} onClose={() => {}} />);
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    expect(names(s, 'g2')).toEqual(['x']);
    const d = lastDialog();
    expect(d.type).toBe('yes-only');
    expect(d.text).toContain(PIECE_TRASH_VIEW_TEXT.recreated('「g2」'));
  });

  test('같은 이름의 빈 조각 = 묻지 않고 채움(알림에만)', async () => {
    const s = mk();
    mockAppState.curSession = s;
    s.library.get('g2')!.pieces.find((p) => p.name === 'y')!.prompt = 'Y';
    const pi = movePieceToTrash(s, 'g2', 'y')!;
    s.library.get('g2')!.pieces.push(PieceLibrary.fromJSON({ version: 1, name: 't', pieces: [{ name: 'y', prompt: '' }] }).pieces[0]);
    render(<PieceTrashView session={s} onClose={() => {}} />);
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    expect(mockAppState.pushDialogAsync).not.toHaveBeenCalled();
    expect(s.library.get('g2')!.pieces.find((p) => p.name === 'y')!.prompt).toBe('Y');
    expect(lastDialog().text).toContain(PIECE_TRASH_VIEW_TEXT.filled(1));
  });

  test('충돌 → 공용 정책 선택지(이름·순서 그대로) → 새 이름으로 추가', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const pi = movePieceToTrash(s, 'g1', 'a')!;
    s.library.get('g1')!.pieces.push(PieceLibrary.fromJSON({ version: 1, name: 't', pieces: [{ name: 'a', prompt: 'NEW' }] }).pieces[0]);
    mockAppState.pushDialogAsync.mockResolvedValueOnce('rename');
    const onRestored = jest.fn();
    render(<PieceTrashView session={s} onClose={() => {}} onRestored={onRestored} />);
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    const sel = mockAppState.pushDialogAsync.mock.calls[0][0];
    expect(sel.type).toBe('select');
    expect(sel.items).toEqual([
      { text: '새 이름으로 추가 (권장)', value: 'rename' },
      { text: '건너뛰기', value: 'skip' },
      { text: '덮어쓰기', value: 'overwrite' },
    ]);
    expect(sel.text).toBe(pieceTrashConflictText(['g1.a']));
    expect(sel.text).toContain('이름이 같은 항목이 1개 있습니다');
    expect(sel.text).toContain('「g1.a」');
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(names(s, 'g1')).toEqual(['a (2)', 'b', 'a']);
    expect(onRestored).toHaveBeenCalledTimes(1);
    const d = lastDialog();
    expect(d.text).toContain('「g1.a → g1.a (2)」');
    expect(d.text).toContain('씬의 <그룹.조각> 참조와는 이어지지 않습니다');
  });

  test('충돌 → 취소 = 아무것도 바뀌지 않음, 건너뛰기 = 휴지통에 남김', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const pi = movePieceToTrash(s, 'g1', 'a')!;
    s.library.get('g1')!.pieces.push(PieceLibrary.fromJSON({ version: 1, name: 't', pieces: [{ name: 'a', prompt: 'NEW' }] }).pieces[0]);
    render(<PieceTrashView session={s} onClose={() => {}} />);
    mockAppState.pushDialogAsync.mockResolvedValueOnce(undefined);
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    expect(s.pieceTrash).toHaveLength(1);
    expect(mockAppState.pushMessage).not.toHaveBeenCalled();
    mockAppState.pushDialogAsync.mockResolvedValueOnce('skip');
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    expect(s.pieceTrash).toHaveLength(1);
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(PIECE_TRASH_VIEW_TEXT.skipped(1));
  });

  test('충돌 → 덮어쓰기 = 확인 1회(trashRestored) 뒤 적용, 있던 조각은 휴지통으로 / 확인 거절 = 무변경', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const pi = movePieceToTrash(s, 'g1', 'a')!;
    s.library.get('g1')!.pieces.push(PieceLibrary.fromJSON({ version: 1, name: 't', pieces: [{ name: 'a', prompt: 'NEW' }] }).pieces[0]);
    render(<PieceTrashView session={s} onClose={() => {}} />);

    mockAppState.pushDialogAsync.mockResolvedValueOnce('overwrite');
    mockAppState.confirmAsync.mockResolvedValueOnce(false);
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    expect(s.library.get('g1')!.pieces.find((p) => p.name === 'a')!.prompt).toBe('NEW');
    expect(s.pieceTrash).toHaveLength(1);

    mockAppState.pushDialogAsync.mockResolvedValueOnce('overwrite');
    mockAppState.confirmAsync.mockResolvedValueOnce(true);
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    const c = mockAppState.confirmAsync.mock.calls[1][0];
    expect(c.text).toBe(IMPORT_FLOW_TEXT.overwriteConfirm('조각', 1, IMPORT_FLOW_TEXT.protection.trashRestored));
    expect(c.confirmText).toBe('덮어쓰기');
    expect(c.danger).toBe(true);
    expect(s.library.get('g1')!.pieces.find((p) => p.name === 'a')!.prompt).toBe('A1\nA2\nA3');
    expect(s.pieceTrash).toHaveLength(1);
    expect(s.pieceTrash[0].piece!.prompt).toBe('NEW');
    expect(lastDialog().text).toContain(PIECE_TRASH_VIEW_TEXT.overwritten(1));
  });

  test('묻는 동안 프로젝트가 바뀌면 적용하지 않는다', async () => {
    const s = mk();
    mockAppState.curSession = s;
    const pi = movePieceToTrash(s, 'g1', 'a')!;
    s.library.get('g1')!.pieces.push(PieceLibrary.fromJSON({ version: 1, name: 't', pieces: [{ name: 'a', prompt: 'NEW' }] }).pieces[0]);
    render(<PieceTrashView session={s} onClose={() => {}} />);
    mockAppState.pushDialogAsync.mockImplementationOnce(async () => {
      mockAppState.curSession = mk();
      return 'rename';
    });
    await act(async () => Simulate.click(inRow(pi.id, '복원')));
    expect(s.pieceTrash).toHaveLength(1);
    expect(names(s, 'g1')).toEqual(['b', 'a']);
  });
});

describe('진입 단추', () => {
  test('글자는 늘 「휴지통」, 개수는 아이콘 배지(0개면 없음)·aria-label 「휴지통, N개」, 누르면 보기', () => {
    const s = mk();
    render(<PieceTrashButton session={s} className="x" />);
    expect(q('[data-piece-trash-open]')!.textContent).toBe(' 휴지통');
    expect(q('[data-piece-trash-open] [data-trash-count-badge]')).toBeNull();
    expect(q('[data-piece-trash-open]')!.getAttribute('aria-label')).toBe('휴지통');
    act(() => root.unmount());
    root = createRoot(container);
    movePieceToTrash(s, 'g1', 'a');
    movePieceToTrash(s, 'g1', 'b');
    render(<PieceTrashButton session={s} className="x" />);
    const btn = q('[data-piece-trash-open]')!;
    expect(btn.getAttribute('aria-label')).toBe('휴지통, 2개');
    expect(btn.getAttribute('title')).toBe('휴지통, 2개');
    const badge = btn.querySelector('[data-trash-count-badge]')!;
    expect(badge.textContent).toBe('2');
    expect(badge.className).toContain('count-badge-muted');
    expect(badge.getAttribute('aria-hidden')).toBe('true');
    // 글자가 보이는 단추 = 배지는 글자 오른쪽 끝에 나란히(아이콘 위가 아님)
    expect(badge.hasAttribute('data-trash-count-inline')).toBe(true);
    expect(badge.className).not.toContain('absolute');
    expect(btn.querySelectorAll('[data-trash-count-badge]').length).toBe(1);
    expect(btn.textContent).toBe(' 휴지통2');
    expect(btn.textContent).not.toContain('(');
    act(() => Simulate.click(btn));
    expect(q('[data-piece-trash-list]')).not.toBeNull();
  });
  test('라벨을 좁은 폭에서 숨기는 줄이면 좁은 폭 = 아이콘 위 배지, 라벨이 보이는 폭 = 글자 옆 배지', () => {
    const s = mk();
    movePieceToTrash(s, 'g1', 'a');
    render(<PieceTrashButton session={s} className="x" labelClass="text-sm hidden md:inline" />);
    const badges = Array.from(container.querySelectorAll('[data-piece-trash-open] [data-trash-count-badge]')) as HTMLElement[];
    expect(badges.map((b) => b.textContent)).toEqual(['1', '1']);
    const onIcon = badges.find((b) => !b.hasAttribute('data-trash-count-inline'))!;
    const inline = badges.find((b) => b.hasAttribute('data-trash-count-inline'))!;
    expect(onIcon.className).toContain('absolute');
    expect(onIcon.className).toContain('md:hidden');
    expect(inline.className).toContain('hidden');
    expect(inline.className).toContain('md:inline-flex');
    expect(q('[data-piece-trash-open] .tabular-nums')).toBeNull();
  });
});

describe('조각 편집 창 — 로컬 삭제는 휴지통, 전역 삭제는 종전 그대로', () => {
  const findToolbarBtn = (t: string) =>
    buttons().find((b) => (b.textContent ?? '').trim() === t) as HTMLButtonElement | undefined;
  const pickGroup = async (name: string) => {
    const aside = q('[data-piece-group-list]')!;
    const btn = Array.from(aside.querySelectorAll('button')).find((b) => (b.textContent ?? '').startsWith(name))!;
    await act(async () => Simulate.click(btn));
  };
  const toGlobal = async () => {
    const btn = Array.from(q('[data-piece-group-list]')!.querySelectorAll('button')).find(
      (b) => b.textContent === '전역 조각',
    )!;
    await act(async () => Simulate.click(btn));
  };

  test('로컬: 휴지통 단추가 보이고, 그룹 삭제·조각 삭제 = 휴지통 갈래(14일 보관 문구) + 휴지통 함수', async () => {
    const s = mk();
    mockAppState.curSession = s;
    await act(async () => root.render(<PieceEditor onClose={jest.fn()} />));
    expect(q('[data-piece-trash-open]')).not.toBeNull();
    await pickGroup('g1');
    // 조각 삭제
    const pieceDel = container.querySelectorAll('button[aria-label="조각 삭제"]')[0] as HTMLButtonElement;
    act(() => Simulate.click(pieceDel));
    let d = lastDialog();
    expect(d.text).toBe('조각 "a"을(를) 삭제할까요?\n휴지통으로 이동되어 14일 동안 복원할 수 있습니다.');
    expect(d.danger).toBe(true);
    expect(d.confirmText).toBe('삭제');
    mockUndo.deletePieceRecorded.mockReturnValueOnce({ id: 'x' });
    act(() => d.callback());
    expect(mockUndo.deletePieceRecorded).toHaveBeenCalledWith(s, s.library.get('g1'), s.library.get('g1')!.pieces[0]);
    expect(mockUndo.editPieceLibrary).not.toHaveBeenCalled();
    // 그룹 삭제
    act(() => Simulate.click(findToolbarBtn('그룹 삭제')!));
    d = lastDialog();
    expect(d.text).toBe('조각그룹 "g1"을(를) 삭제할까요?\n휴지통으로 이동되어 14일 동안 복원할 수 있습니다.');
    expect(d.danger).toBe(true);
    mockUndo.deletePieceGroupRecorded.mockReturnValueOnce({ id: 'y' });
    await act(async () => d.callback());
    expect(mockUndo.deletePieceGroupRecorded).toHaveBeenCalledWith(s, 'g1');
    expect(mockUndo.editPieceGroups).not.toHaveBeenCalled();
  });

  test('전역: 휴지통 단추 숨김, 삭제 = 종전 undoable 갈래 + editPieceLibrary·editPieceGroups', async () => {
    const s = mk();
    mockAppState.curSession = s;
    mockGlobalLibrary.set(
      'G',
      PieceLibrary.fromJSON({ version: 1, name: 'G', pieces: [{ name: 'p', prompt: 'P' }] }),
    );
    await act(async () => root.render(<PieceEditor onClose={jest.fn()} />));
    await toGlobal();
    expect(q('[data-piece-trash-open]')).toBeNull();
    await pickGroup('G');
    act(() => Simulate.click(container.querySelector('button[aria-label="조각 삭제"]') as HTMLButtonElement));
    let d = lastDialog();
    expect(d.text).toBe('조각 "p"을(를) 삭제할까요?\n되돌리기(Ctrl+Z)로 되살릴 수 있습니다.');
    expect(d.danger).toBe('permanent');
    act(() => d.callback());
    expect(mockUndo.editPieceLibrary).toHaveBeenCalledTimes(1);
    act(() => Simulate.click(findToolbarBtn('그룹 삭제')!));
    d = lastDialog();
    expect(d.text).toBe('조각그룹 "G"을(를) 삭제할까요?\n되돌리기(Ctrl+Z)로 되살릴 수 있습니다.');
    expect(d.danger).toBe('permanent');
    await act(async () => d.callback());
    expect(mockUndo.editPieceGroups).toHaveBeenCalledWith(s, globalPieceService.library, ['G'], expect.any(String), expect.any(Function));
    // 기록 함수 안의 변경 = globalPieceService.deleteLibrary
    mockUndo.editPieceGroups.mock.calls[0][4]();
    expect(globalPieceService.deleteLibrary).toHaveBeenCalledWith('G');
    expect(mockUndo.deletePieceRecorded).not.toHaveBeenCalled();
    expect(mockUndo.deletePieceGroupRecorded).not.toHaveBeenCalled();
  });

  test('모바일: 같은 단추 줄에 휴지통 단추', async () => {
    mockEnv.mobile = true;
    mockAppState.curSession = mk();
    await act(async () => root.render(<PieceEditor onClose={jest.fn()} />));
    expect(q('[data-piece-trash-open]')).not.toBeNull();
  });
});
