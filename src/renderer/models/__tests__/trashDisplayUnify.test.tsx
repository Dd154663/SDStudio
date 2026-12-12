// 휴지통 표시 통일(2026-12-12 사용자 결정) — componenets/TrashCountBadge.tsx · PieceTrashView · PresetTrashView ·
// GlobalLibraryTrashView · PortableToolbarButtons(씬 휴지통) · 삭제 확인 문구.
//  · 배지: 0개면 없음·99 초과 「99+」·낭독 이름은 단추의 aria-label(「휴지통, N개」 — 실제 개수)·배지 자체는 aria-hidden
//  · 배지 색 = .count-badge + .count-badge-muted(토큰 --c-text-muted 바탕·--c-surface 글자, 새 토큰 없음)
//  · 창을 열 때 기한 정리 — 실제 expireProjectJsonTrashOnOpen: 미러가 아니면 14일 지난 항목을 빼고, 미러면 아무것도 안 함
//  · 씬 휴지통 아이콘: TrashService 메모리 기록(getDeletedScenes) 개수 배지 + 'trash-updated' 로 다시 셈, 툴팁에 개수
//  · 삭제 확인 문구: 프로젝트 조각·조각 그룹·사전 세팅·로컬 캐릭터 프리셋 = 「휴지통으로 이동되어 14일 동안 복원할 수 있습니다」
import React, { act } from 'react';
import fs from 'fs';
import path from 'path';
import { createRoot, Root } from 'react-dom/client';

const mockMirror = new Set<string>();
const mockAppState: any = {
  curSession: undefined,
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  pushDialogAsync: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
  openSceneTrash: jest.fn(),
  appliedCharacterPresetNames: [],
};
class MockTrashService extends EventTarget {
  scenes: Record<string, { name: string }[]> = {};
  loaded = true;
  getDeletedScenes(project: string) {
    if (!this.loaded) throw new Error('TrashService not loaded');
    return this.scenes[project] ?? [];
  }
}
const mockTrash = new MockTrashService();

jest.mock('@capacitor/app', () => ({ App: { addListener: jest.fn(), minimizeApp: jest.fn() } }));
jest.mock('../BackStackService', () => ({
  useBackLayer: () => {},
  backStackService: { push: () => ({ remove: () => {} }) },
}));
jest.mock('../index', () => ({
  isMobile: false,
  workFlowService: { presetFromJSON: () => null },
  sessionService: { isMirror: (n: string) => mockMirror.has(n) },
  get trashService() {
    return mockTrash;
  },
}));
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../appStateRef', () => ({ getAppState: () => mockAppState }));
jest.mock('../../componenets/TrashViews', () => ({
  formatTrashDate: () => '어제',
  EMPTY_TRASH_EXTRA: '휴지통에 있는 항목 전부입니다.',
  AGENT_TRASH_BADGE: '에이전트',
  TrashNameBadge: ({ text }: { text: string }) => <span>{text}</span>,
}));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => <svg data-icon="" /> }));
jest.mock('../../componenets/Tooltip', () => {
  const R = require('react');
  return {
    __esModule: true,
    default: ({ content, children }: any) => R.cloneElement(children, { 'aria-label': content }),
  };
});
jest.mock('../../componenets/CompanionDnd', () => ({ CompanionButtonSlot: ({ children }: any) => children }));

import { Session } from '../types';
import { movePieceToTrash } from '../pieceTrash';
import { deleteConfirmText } from '../deleteFlowRules';
import { PROJECT_JSON_TRASH_RETENTION_DAYS } from '../projectJsonTrashRetention';
import {
  TRASH_ENTRY_TEXT,
  TrashBadgeIcon,
  TrashCountBadge,
  TrashCountInline,
  trashBadgeText,
} from '../../componenets/TrashCountBadge';
import { PieceTrashView } from '../../componenets/PieceTrashView';
import { PresetTrashView } from '../../componenets/PresetTrashView';
import { portableToolbarButtons } from '../../componenets/PortableToolbarButtons';

const DAY = 24 * 60 * 60 * 1000;
const ROOT = path.join(__dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');

function mkSession(name = 'P') {
  return Session.fromJSON({
    name,
    version: 1,
    presets: {},
    inpaints: {},
    scenes: {},
    library: {
      g1: { version: 1, name: 'g1', pieces: [{ name: 'a', prompt: 'A' }, { name: 'b', prompt: 'B' }] },
    },
    presetShareds: {},
  } as any);
}

let container: HTMLDivElement;
let root: Root;
beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockMirror.clear();
  mockTrash.scenes = {};
  mockTrash.loaded = true;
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

describe('배지', () => {
  test('0개(·음수·NaN)면 그리지 않는다, 99 까지 숫자, 넘으면 99+', () => {
    render(<TrashCountBadge count={0} />);
    expect(container.innerHTML).toBe('');
    render(<TrashCountBadge count={NaN} />);
    expect(container.innerHTML).toBe('');
    render(<TrashCountBadge count={7} />);
    expect(q('[data-trash-count-badge]')!.textContent).toBe('7');
    expect(trashBadgeText(99)).toBe('99');
    expect(trashBadgeText(100)).toBe('99+');
    render(<TrashCountBadge count={150} />);
    expect(q('[data-trash-count-badge]')!.textContent).toBe('99+');
  });

  test('공용 배지 클래스·낭독 숨김, 이름은 실제 개수(99+ 아님)', () => {
    render(<TrashCountBadge count={3} />);
    const b = q('[data-trash-count-badge]')!;
    expect(b.className.split(' ')).toEqual(expect.arrayContaining(['count-badge', 'count-badge-muted', 'absolute']));
    expect(b.getAttribute('aria-hidden')).toBe('true');
    expect(TRASH_ENTRY_TEXT.named('휴지통', 0)).toBe('휴지통');
    expect(TRASH_ENTRY_TEXT.named('휴지통', 150)).toBe('휴지통, 150개');
  });

  test('자리 비움(reserveClass)은 배지가 있을 때만', () => {
    render(<TrashBadgeIcon icon={<i />} count={0} reserveClass="mr-1" />);
    expect((container.firstElementChild as HTMLElement).className).not.toContain('mr-1');
    render(<TrashBadgeIcon icon={<i />} count={2} reserveClass="mr-1" />);
    expect((container.firstElementChild as HTMLElement).className).toContain('mr-1');
    expect((container.firstElementChild as HTMLElement).className).toContain('relative');
  });

  test('.count-badge-muted = 기존 토큰 바탕·글자 쌍 + 표면색 띠(새 토큰·강조색 없음)', () => {
    const css = read('componenets/App.css');
    const m = /\.count-badge-muted \{([^}]*)\}/.exec(css)!;
    expect(m).not.toBeNull();
    expect(m[1]).toContain('background-color: var(--c-text-muted)');
    expect(m[1]).toContain('color: var(--c-surface)');
    expect(m[1]).toContain('box-shadow: 0 0 0 1px var(--c-surface)');
    expect(m[1]).not.toMatch(/#[0-9a-f]{3,6}|rgb\(/i);
  });
});

describe('창 안 — 보관 안내·남은 일수, 열 때 기한 정리', () => {
  test('조각 휴지통: 14일 안내, 남은 일수 표기, 열 때 14일 지난 항목 정리(미러 아님)', () => {
    const s = mkSession();
    const now = Date.now();
    const old = movePieceToTrash(s, 'g1', 'a', { now: now - 15 * DAY })!;
    const fresh = movePieceToTrash(s, 'g1', 'b', { now: now - 2 * DAY })!;
    render(<PieceTrashView session={s} onClose={() => {}} />);
    expect(container.textContent).toContain(`휴지통의 항목은 ${PROJECT_JSON_TRASH_RETENTION_DAYS}일이 지나면 자동으로 영구 삭제됩니다.`);
    expect(s.pieceTrash!.map((t) => t.id)).toEqual([fresh.id]);
    expect(q(`[data-piece-trash-row="${old.id}"]`)).toBeNull();
    expect(q(`[data-piece-trash-row="${fresh.id}"]`)!.textContent).toContain('어제 · 12일 남음');
  });

  test('조각 휴지통: 미러로 연 프로젝트면 창을 열어도 정리하지 않는다', () => {
    const s = mkSession('M');
    mockMirror.add('M');
    const old = movePieceToTrash(s, 'g1', 'a', { now: Date.now() - 30 * DAY })!;
    render(<PieceTrashView session={s} onClose={() => {}} />);
    expect(s.pieceTrash!.map((t) => t.id)).toEqual([old.id]);
    expect(q(`[data-piece-trash-row="${old.id}"]`)!.textContent).toContain('곧 영구 삭제');
  });

  test('사전 세팅 휴지통 창도 같은 안내(+ 캐릭터 프리셋 「적용은 다시」)', () => {
    const s = mkSession();
    render(<PresetTrashView session={s} filter={{ kind: 'characterPreset' }} onClose={() => {}} />);
    const notice = q('[data-preset-trash-notice]')!.textContent!;
    expect(notice).toContain('휴지통의 항목은 14일이 지나면 자동으로 영구 삭제됩니다.');
    expect(notice).toContain('적용은 다시');
  });

  test('효과에서 부른다(렌더 중 아님) — 소스', () => {
    const src = read('componenets/PieceTrashView.tsx');
    const hook = src.slice(src.indexOf('export function useProjectJsonTrashExpiryOnOpen'));
    expect(hook).toMatch(/useEffect\(\(\) => \{\s*try \{\s*expireProjectJsonTrashOnOpen\(session, \{ isMirror: \(n\) => sessionService\.isMirror\(n\) \}\);/);
    expect(read('componenets/PresetTrashView.tsx')).toContain('useProjectJsonTrashExpiryOnOpen(session);');
  });
});

describe('씬 휴지통 아이콘 배지(portable 공유 JSX — 씬 툴바·⋯ 메뉴·프로젝트 바·모바일 칸 공통)', () => {
  const SceneTrash = ({ variant }: { variant: 'scene' | 'project' | 'companion' }) => (
    <>{portableToolbarButtons({ mobileIcon: false, variant })['scene-trash']}</>
  );

  test('0개 = 배지 없음·툴팁 「씬 휴지통」, 기록 = 배지·툴팁 「씬 휴지통, N개」, trash-updated 로 다시 셈', () => {
    const s = mkSession();
    mockAppState.curSession = s;
    render(<SceneTrash variant="scene" />);
    const btn = () => container.querySelector('button')!;
    expect(btn().querySelector('[data-trash-count-badge]')).toBeNull();
    expect(btn().getAttribute('aria-label')).toBe('씬 휴지통');
    expect(btn().className).toBe('round-button icon-only back-gray'); // 모양 그대로
    mockTrash.scenes.P = [{ name: 'a' }, { name: 'b' }, { name: 'c' }];
    act(() => {
      mockTrash.dispatchEvent(new CustomEvent('trash-updated'));
    });
    expect(btn().querySelector('[data-trash-count-badge]')!.textContent).toBe('3');
    expect(btn().getAttribute('aria-label')).toBe('씬 휴지통, 3개');
    act(() => btn().click());
    expect(mockAppState.openSceneTrash).toHaveBeenCalledTimes(1);
  });

  test('프로젝트 바(무배경)에서도 같은 배지, 휴지통을 못 읽은 상태·프로젝트 없음 = 배지 없음', () => {
    const s = mkSession();
    mockAppState.curSession = s;
    mockTrash.scenes.P = Array.from({ length: 120 }, (_, i) => ({ name: `s${i}` }));
    render(<SceneTrash variant="project" />);
    expect(q('[data-trash-count-badge]')!.textContent).toBe('99+');
    expect(container.querySelector('button')!.getAttribute('aria-label')).toBe('씬 휴지통, 120개');
    act(() => root.unmount());
    root = createRoot(container);
    mockTrash.loaded = false;
    render(<SceneTrash variant="project" />);
    expect(q('[data-trash-count-badge]')).toBeNull();
    act(() => root.unmount());
    root = createRoot(container);
    mockTrash.loaded = true;
    mockAppState.curSession = undefined;
    render(<SceneTrash variant="companion" />);
    expect(q('[data-trash-count-badge]')).toBeNull();
  });
});

describe('삭제 확인 문구 — 프로젝트 파일 안 휴지통은 씬·이미지와 같은 「N일 동안」 갈래', () => {
  test('문구', () => {
    expect(
      deleteConfirmText({ kind: 'piece', name: 'a', outcome: { trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS } }).text,
    ).toBe('조각 "a"을(를) 삭제할까요?\n휴지통으로 이동되어 14일 동안 복원할 수 있습니다.');
  });
  test('호출부 — 로컬 갈래는 trashDays, 전역 조각 갈래는 undoable 그대로, 남은 「기한 없음」 주석 없음', () => {
    const pe = read('componenets/PieceEditor.tsx');
    expect(pe).not.toContain("outcome: 'trash'");
    expect(pe.match(/outcome: \{ trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS \}/g)).toHaveLength(2);
    expect(pe.match(/outcome: 'undoable'/g)).toHaveLength(2);
    const cpe = read('componenets/CharacterPresetEditor.tsx');
    expect(cpe.match(/outcome: \{ trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS \}/g)).toHaveLength(2);
    expect(read('models/presetDeleteConfirm.ts')).toContain(
      "target.outcome === 'trash' ? { trashDays: PROJECT_JSON_TRASH_RETENTION_DAYS } : 'undoable'",
    );
    for (const f of [
      'componenets/PieceEditor.tsx',
      'componenets/CharacterPresetEditor.tsx',
      'componenets/PieceTrashView.tsx',
      'componenets/PresetTrashView.tsx',
      'models/importFlow.ts',
    ]) {
      expect(read(f)).not.toContain('기한 없음');
    }
  });
  test('세 글자 단추에 괄호 숫자 없음', () => {
    for (const f of ['componenets/PieceTrashView.tsx', 'componenets/PresetTrashView.tsx', 'componenets/GlobalLibraryTrashView.tsx']) {
      const src = read(f);
      expect(src).not.toMatch(/`휴지통 \(\$\{count\}\)`/);
      expect(src).not.toContain('.button(count)');
      // 글자가 보이는 단추의 배지는 글자 오른쪽 끝에 나란히(2026-12-12 사용자 실기)
      expect(src).toContain('<TrashCountInline');
    }
  });
  test('글자 옆 배지(TrashCountInline) = 같은 색 쌍, 겹치지 않음, 0개면 없음', () => {
    render(<TrashCountInline count={0} />);
    expect(q('[data-trash-count-badge]')).toBeNull();
    render(<TrashCountInline count={120} className="hidden md:inline-flex" />);
    const b = q('[data-trash-count-inline]')!;
    expect(b.textContent).toBe('99+');
    expect(b.className.split(' ')).toEqual(
      expect.arrayContaining(['count-badge', 'count-badge-muted', 'flex-none', 'hidden', 'md:inline-flex']),
    );
    expect(b.className).not.toContain('absolute');
    expect(b.getAttribute('aria-hidden')).toBe('true');
  });
});
