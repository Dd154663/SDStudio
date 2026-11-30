// 「찾기 및 변환」 창의 「정확 일치」·「주석도 검색」(2026-11-30 A4 파트 8) — componenets/FindReplaceDialog.tsx
//   · 「공백 검색」 옆 같은 모양의 체크 둘(처음 = 끔·켬, 설명 title), 좁은 폭에서 접히는 줄
//   · 처음 값이면 종전 그대로(부분 일치 includes·replaceAll), 프롬프트 글에만 적용(씬 이름·프로젝트 이름은 종전 부분 일치)
//   · 정확 일치의 「모두 변환」은 알맹이만 + 되돌리기 1항목, 빈 「변환할 텍스트」는 막고 상태 문구로 안내, 확인 창에 일치 방식 한 구절
jest.mock('..', () => ({
  isMobile: false,
  workFlowService: {},
  sessionService: { list: () => [], getLoaded: () => undefined },
  globalPresetService: { presets: [] },
  globalCharacterPresetService: { presets: [] },
}));
const mockAppState: any = {
  curSession: undefined,
  findReplaceOpen: true,
  confirmAsync: jest.fn(async () => true),
  closeFindReplace: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../SessionService', () => ({ renameScene: jest.fn(async () => {}) }));

import { act, fireEvent, render, waitFor } from '@testing-library/react';
import FindReplaceDialog, {
  FIND_EXACT_EMPTY_NOTICE,
  promptTextHas,
  promptTextModeNote,
  promptTextReplaceAll,
} from '../../componenets/FindReplaceDialog';
import { PromptPiece, Scene, Session } from '../types';
import { undoService } from '../undoService';
import { flushSceneFieldEdit } from '../sceneFieldUndo';

const piece = (prompt: string, id: string) => PromptPiece.fromJSON({ prompt, characterPrompts: [], enabled: true, id });

function world() {
  const session = new Session();
  session.name = 'proj';
  const a = new Scene();
  a.name = 'smile scene';
  a.slots = [[piece('{{smile}}, light smile, ##smile##', 'a1')]];
  session.addScene(a);
  const b = new Scene();
  b.name = 'B';
  b.slots = [[piece('smiley face', 'b1')]];
  session.addScene(b);
  mockAppState.curSession = session;
  return { session, a, b };
}

const q = (sel: string) => document.querySelector(sel) as HTMLElement;
const searchInput = () => document.querySelector('input[placeholder^="검색어 입력"]') as HTMLInputElement;
const searchButton = () => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '검색')!;
const replaceAllButton = () => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.trim() === '모두 변환') as HTMLButtonElement;
const resultCount = () => q('[data-find-results-head]').textContent;

function doSearch(text: string) {
  fireEvent.change(searchInput(), { target: { value: text } });
  fireEvent.click(searchButton());
}

afterEach(() => {
  flushSceneFieldEdit();
  mockAppState.confirmAsync.mockClear();
});

describe('찾기 및 변환 — 정확 일치·주석도 검색', () => {
  test('「공백 검색」 옆에 같은 모양의 체크 둘(처음 = 끔·켬), 설명은 마우스를 올리면, 줄은 접힘', () => {
    world();
    render(<FindReplaceDialog />);
    const exact = q('[data-find-exact]') as HTMLInputElement;
    const comments = q('[data-find-comments]') as HTMLInputElement;
    const row = exact.closest('div')!;
    expect(row.className).toContain('flex-wrap');
    const labels = Array.from(row.querySelectorAll('label')).map((l) => l.textContent);
    expect(labels).toEqual(['공백 검색', '정확 일치', '주석도 검색']);
    const ws = row.querySelector('label input') as HTMLInputElement;
    expect(exact.className).toBe(ws.className);
    expect(comments.className).toBe('setting-check');
    expect(exact.checked).toBe(false);
    expect(comments.checked).toBe(true);
    expect(exact.closest('label')!.title).toContain('쉼표로 나눈 태그 하나가 통째로 같을 때만 찾습니다');
    expect(exact.closest('label')!.title).toContain('프롬프트 글에 적용됩니다');
    expect(comments.closest('label')!.title).toContain('주석(##…##) 안도 찾습니다');
  });

  test('처음 값 = 종전 부분 일치, 정확 일치·주석 끔은 프롬프트 글에만(씬 이름은 그대로 부분 일치)', () => {
    world();
    render(<FindReplaceDialog />);
    // 씬 이름 범위 켜기
    const sceneNames = Array.from(document.querySelectorAll('label')).find((l) => l.textContent === '씬 이름')!.querySelector('input')!;
    fireEvent.click(sceneNames);
    doSearch('smile');
    expect(resultCount()).toContain('3'); // A 조각·B 조각(smiley)·씬 이름
    fireEvent.click(q('[data-find-exact]'));
    doSearch('smile');
    expect(resultCount()).toContain('2'); // A 조각({{smile}}·##smile##)·씬 이름(부분 일치 그대로)
    fireEvent.click(q('[data-find-comments]'));
    doSearch('smile');
    expect(resultCount()).toContain('2'); // A 조각({{smile}})·씬 이름
    // 결과 표시의 강조는 알맹이
    const marks = Array.from(document.querySelectorAll('[data-find-results] .font-semibold')).map((e) => e.textContent);
    expect(marks).toEqual(['smile', 'smile']);
  });

  test('정확 일치의 「모두 변환」 — 알맹이만, 되돌리기 1항목, 확인 창에 일치 방식 한 구절', async () => {
    const { session, a, b } = world();
    render(<FindReplaceDialog />);
    fireEvent.click(q('[data-find-exact]'));
    doSearch('smile');
    const rep = document.querySelector('input[placeholder^="변환할 텍스트"]') as HTMLInputElement;
    fireEvent.change(rep, { target: { value: 'grin' } });
    await act(async () => {
      fireEvent.click(replaceAllButton());
    });
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(mockAppState.confirmAsync.mock.calls[0][0].text).toContain('\n프롬프트 글: 정확 일치');
    await waitFor(() => expect(a.slots[0][0].prompt).toBe('{{grin}}, light smile, ##grin##'));
    expect(b.slots[0][0].prompt).toBe('smiley face');
    expect(undoService.entries(session).past).toHaveLength(1);
    expect(await undoService.undo(session)).toBe(true);
    expect(a.slots[0][0].prompt).toBe('{{smile}}, light smile, ##smile##');
  });

  test('정확 일치에서 빈 「변환할 텍스트」는 막고 상태 문구로 안내(확인 창 없음)', () => {
    world();
    render(<FindReplaceDialog />);
    fireEvent.click(q('[data-find-exact]'));
    doSearch('smile');
    expect(replaceAllButton().disabled).toBe(true);
    expect(q('[data-find-exact-empty]').textContent).toBe(FIND_EXACT_EMPTY_NOTICE);
    const rep = document.querySelector('input[placeholder^="변환할 텍스트"]') as HTMLInputElement;
    fireEvent.keyDown(rep, { key: 'Enter' });
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    // 정확 일치를 끄면 종전처럼 빈 값 = 삭제(막지 않음)
    fireEvent.click(q('[data-find-exact]'));
    doSearch('smile');
    expect(replaceAllButton().disabled).toBe(false);
    expect(document.querySelector('[data-find-exact-empty]')).toBeNull();
  });
});

describe('창의 일치 함수', () => {
  const DEF = { exact: false, includeComments: true };
  test('처음 값 = includes·replaceAll 그대로(대소문자 구분)', () => {
    const cases = ['Cat, cat ##cat##', 'aaaa', ''];
    for (const t of cases) {
      for (const s of ['cat', 'Cat', 'aa', '##']) {
        expect(promptTextHas(t, s, DEF)).toBe(t.includes(s));
        expect(promptTextReplaceAll(t, s, 'X', DEF)).toBe(t.replaceAll(s, 'X'));
      }
    }
    expect(promptTextModeNote(DEF)).toBe('');
  });

  test('정확 일치는 대소문자를 무시(2026-11-30 사용자 결정 — Smile 과 smile 은 같은 태그), 주석 끔이면 주석 안은 빠짐, 확인 창 구절', () => {
    const mode = { exact: true, includeComments: false };
    expect(promptTextHas('Smile, ##smile##', 'smile', mode)).toBe(true);
    expect(promptTextHas('##Smile, smile##', 'smile', mode)).toBe(false);
    expect(promptTextHas('light Smile, smiley face', 'smile', mode)).toBe(false);
    expect(promptTextReplaceAll('Smile, {{smile}}, light smile, ##smile##', 'smile', 'grin', mode)).toBe(
      'grin, {{grin}}, light smile, ##smile##',
    );
    // 글자 찾기(정확 일치 끔)는 이 창의 종전대로 대소문자를 가린다 — 주석만 끈 경우
    const plain = { exact: false, includeComments: false };
    expect(promptTextHas('Smile', 'smile', plain)).toBe(false);
    expect(promptTextReplaceAll('Smile, smile, ##smile##', 'smile', 'grin', plain)).toBe('Smile, grin, ##smile##');
    expect(promptTextModeNote(mode)).toBe('\n프롬프트 글: 정확 일치·주석 제외');
    expect(promptTextModeNote({ exact: false, includeComments: false })).toBe('\n프롬프트 글: 주석 제외');
  });
});
