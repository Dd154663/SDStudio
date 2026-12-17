// UI 정돈 시범(2026-11-19 — 사용자 고른 시안: ① 문법 설명 패널 ② 체크 줄 ③ 묶음·선택 칸·순서 목록 ④ 움직임).
// 문법 설명 패널 위치 계산, 패널 열고 닫기(버튼·바깥·닫기 관문),
// 체크 줄(글자를 눌러도 토글·id 유지·비활성), 퀵 메뉴 순서 목록 버튼 이름·동작, 선택 칸 이름.
import React, { act, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';

let mockMobile = false;
// 닫기 관문(BackStackService) — 올라온 겹을 기록해 Esc·뒤로 가기를 흉내 낸다.
const backLayers: { close: () => void; removed: boolean }[] = [];
jest.mock('../BackStackService', () => ({
  backStackService: {
    push: (close: () => void) => {
      const entry = { close, removed: false };
      backLayers.push(entry);
      return { remove: () => (entry.removed = true) };
    },
  },
}));
const mockAppState: Record<string, any> = { uiCompanionSlots: {}, pushDialog: jest.fn(), pushMessage: jest.fn() };
jest.mock('..', () => ({
  get isMobile() {
    return mockMobile;
  },
  backend: { getConfig: jest.fn(async () => ({})), setConfig: jest.fn(async () => {}) },
}));
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../undoService', () => ({ undoService: {}, UNDO_TEXT: {} }));
jest.mock('../../componenets/CompanionDnd', () => ({ applyCompanionSlots: jest.fn() }));
jest.mock('../../componenets/ToolbarLayoutEditor', () => () => null);

import {
  placeAnchoredPanel,
  PROMPT_SYNTAX_HELP_TEXT,
} from '../promptSyntaxHelp';
import { PromptSyntaxHelpButton } from '../../componenets/PromptSyntaxHelp';
import { SettingCheckRow } from '../../componenets/SettingControls';
import PersonalTab from '../../componenets/ConfigPersonalTab';
import LayoutTab from '../../componenets/ConfigLayoutTab';
import { DEFAULT_QUICK_MENU, expandQuickMenu, globalActionMeta } from '../globalActions';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  mockMobile = false;
  backLayers.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});
const render = (el: React.ReactElement) => act(async () => root.render(el));

describe('① 패널 위치', () => {
  const vp = { width: 1000, height: 800 };
  test('아래가 넉넉하면 버튼 아래 왼쪽 맞춤', () => {
    expect(placeAnchoredPanel({ left: 100, top: 100, bottom: 120 }, { width: 430, height: 300 }, vp)).toEqual({
      left: 100,
      top: 126,
      maxHeight: 800 - 8 - 126,
    });
  });
  test('아래가 모자라고 위가 더 넓으면 버튼 위로, 오른쪽이 넘치면 왼쪽으로 당긴다', () => {
    const p = placeAnchoredPanel({ left: 900, top: 600, bottom: 620 }, { width: 430, height: 300 }, vp);
    expect(p.left).toBe(1000 - 8 - 430);
    expect(p.top).toBe(600 - 6 - 300);
    expect(p.top + 300).toBeLessThanOrEqual(600);
  });
  test('양쪽 다 모자라면 넓은 쪽에 붙이고 maxHeight 로 줄인다(패널 안 스크롤)', () => {
    const p = placeAnchoredPanel({ left: 10, top: 300, bottom: 320 }, { width: 430, height: 900 }, { width: 360, height: 640 });
    expect(p.left).toBe(8);
    expect(p.top).toBe(326);
    expect(p.maxHeight).toBe(640 - 8 - 326);
  });
});

describe('① 패널 열고 닫기', () => {
  const button = () => container.querySelector<HTMLButtonElement>(`button[aria-label="${PROMPT_SYNTAX_HELP_TEXT.buttonLabel}"]`)!;
  const panel = () => document.body.querySelector<HTMLElement>('[data-prompt-syntax-panel]');
  const press = (el: EventTarget) =>
    act(async () => {
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });

  test('누르면 열리고 다시 누르면 닫힌다: aria-expanded·aria-controls·닫기 관문 한 겹', async () => {
    await render(<PromptSyntaxHelpButton mobile={false} />);
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(panel()).toBeNull();
    await act(async () => button().click());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    const p = panel()!;
    expect(p.getAttribute('role')).toBe('dialog');
    expect(button().getAttribute('aria-controls')).toBe(p.id);
    expect(backLayers).toHaveLength(1);
    await act(async () => button().click());
    expect(panel()).toBeNull();
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(backLayers[0].removed).toBe(true);
  });

  test('바깥을 누르면 닫히고, 패널 안을 누르면 그대로', async () => {
    await render(<PromptSyntaxHelpButton mobile={false} />);
    await act(async () => button().click());
    await press(panel()!.querySelector('h3')!);
    expect(panel()).not.toBeNull();
    await press(document.body);
    expect(panel()).toBeNull();
  });

  test('Esc·뒤로 가기(닫기 관문의 맨 위 겹)로 닫힌다', async () => {
    await render(<PromptSyntaxHelpButton mobile={false} />);
    await act(async () => button().click());
    await act(async () => backLayers[backLayers.length - 1].close());
    expect(panel()).toBeNull();
    expect(backLayers[backLayers.length - 1].removed).toBe(true);
  });
});

describe('② 체크 줄', () => {
  const Harness = ({ disabled }: { disabled?: boolean }) => {
    const [on, setOn] = useState(false);
    return (
      <SettingCheckRow
        id="cfgTestRow"
        checked={on}
        onChange={setOn}
        disabled={disabled}
        label="시험 항목"
        description="설명 글"
      />
    );
  };
  test('제목·설명 글자를 눌러도 토글, id·type 유지', async () => {
    await render(<Harness />);
    const cb = container.querySelector<HTMLInputElement>('#cfgTestRow')!;
    expect(cb.type).toBe('checkbox');
    const row = cb.closest('label')!;
    const title = Array.from(row.querySelectorAll('span')).find((s) => s.textContent === '시험 항목')!;
    await act(async () => title.click());
    expect(cb.checked).toBe(true);
    const desc = Array.from(row.querySelectorAll('span')).find((s) => s.textContent === '설명 글')!;
    await act(async () => desc.click());
    expect(cb.checked).toBe(false);
  });
  test('비활성이면 줄을 눌러도 바뀌지 않는다', async () => {
    await render(<Harness disabled />);
    const cb = container.querySelector<HTMLInputElement>('#cfgTestRow')!;
    const row = cb.closest('label')!;
    expect(row.hasAttribute('data-disabled')).toBe(true);
    await act(async () => row.click());
    expect(cb.checked).toBe(false);
  });
});

describe('③ 커스텀 탭 묶음', () => {
  const noop = () => {};
  const props = {
    classicSceneCard: false, setClassicSceneCard: noop,
    fullWordAc: false, setFullWordAc: noop,
    legacyProjectMode: false, setLegacyProjectMode: noop,
    legacySceneEditor: false, setLegacySceneEditor: noop,
    legacyWorkflowMode: false, setLegacyWorkflowMode: noop,
    sceneToolbarLegacyText: false, setSceneToolbarLegacyText: noop,
    uiFont: 'system', setUiFont: noop,
    uiClassicFinish: false, setUiClassicFinish: noop,
    uiPillButtons: false, setUiPillButtons: noop,
    allowDuplicateProjectOpen: false, setAllowDuplicateProjectOpen: noop,
    promptWeightSpacingFix: true, setPromptWeightSpacingFix: noop,
  };
  test('클래식 마감이면 알약형 버튼 줄은 켜짐 표시 + 비활성', async () => {
    await render(<PersonalTab {...props} uiClassicFinish />);
    const pill = container.querySelector<HTMLInputElement>('#cfgPillButtons')!;
    expect(pill.checked).toBe(true);
    expect(pill.disabled).toBe(true);
  });
});

describe('③ 레이아웃 탭 선택 칸·순서 목록', () => {
  const noop = () => {};
  const baseProps = (over: Record<string, any> = {}) => ({
    uiLayoutTemplate: 'classic', setUiLayoutTemplate: noop,
    uiMobileV2Parts: {}, setUiMobileV2Parts: noop, setModernExitReset: noop,
    uiPresetIconRow: false, setUiPresetIconRow: noop,
    uiToolbarButtonNames: true, setUiToolbarButtonNames: noop,
    uiZoomPercent: 100, setUiZoomPercent: noop,
    uiToolbar: {}, setUiToolbar: noop,
    quickMenu: undefined, setQuickMenu: noop,
    quickMenuButton: false, setQuickMenuButton: noop,
    uiFloatViewMode: 'cover', setUiFloatViewMode: noop,
    mobileMode: false, onClose: async () => true,
    ...over,
  });
  test('모바일: 위치 선택 칸마다 aria-label', async () => {
    mockMobile = true;
    await render(<LayoutTab {...baseProps({ mobileMode: true })} />);
    const selects = container.querySelectorAll<HTMLSelectElement>('select[aria-label$=" 위치"]');
    expect(selects.length).toBeGreaterThan(0);
  });
  test('순서 목록: 아래로·제거 버튼을 누르면 종전대로 순서·제거', async () => {
    const setQuickMenu = jest.fn();
    await render(<LayoutTab {...baseProps({ setQuickMenu })} />);
    const list = container.querySelector<HTMLElement>('[data-quick-menu-list]')!;
    const down = list.querySelectorAll<HTMLButtonElement>('button[aria-label="아래로"]');
    const remove = list.querySelectorAll<HTMLButtonElement>('button[aria-label="제거"]');
    const visible = expandQuickMenu(DEFAULT_QUICK_MENU).filter((id) => !id.startsWith('!') && globalActionMeta(id));
    await act(async () => down[0].click());
    const moved = setQuickMenu.mock.calls[0][0] as string[];
    expect(moved.filter((id) => !id.startsWith('!')).slice(0, 2)).toEqual([visible[1], visible[0]]);
    await act(async () => remove[0].click());
    const removed = setQuickMenu.mock.calls[1][0] as string[];
    expect(removed).not.toContain(visible[0]);
  });
});
