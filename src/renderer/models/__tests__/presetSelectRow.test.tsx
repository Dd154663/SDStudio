/** @jest-environment jsdom */
// PC 사전세팅선택 행 개편(2026-11-22 사용자 결정): 칸의 접근성 이름,
// 프롬프트조각 기본 자리 = 이 행(동반 슬롯 'preset-select' 의 기본 배치, 저장된 배치 보존 규칙).
import React from 'react';
import { render } from '@testing-library/react';
import * as fs from 'fs';
import * as path from 'path';
import {
  COMPANION_KEPT_IN_TOOLBAR_KEY,
  CompanionDefaultContext,
  assignCompanion,
  companionAssignedIds,
  removeCompanion,
  resolveCompanionButtons,
  withCompanionDefaults,
} from '../companionSlots';
import { TOOLBAR_VIEW_MAIN, resolveToolbarView } from '../uiLayout';
import {
  PRESET_SELECT_ARIA_LABEL,
  PRESET_SELECT_EXTRA_BUTTON_PX,
  PRESET_SELECT_PIECE_LABEL_MIN_ROW_PX,
  presetSelectAriaLabel,
  presetSelectPieceLabeled,
} from '../presetSelectRow';

jest.mock('../AppService', () => ({
  appState: {
    appliedCharacterPresetNames: [] as string[],
    openPieceEditor: jest.fn(),
    openCharacterPresets: jest.fn(),
    openProjectTrash: jest.fn(),
  },
}));
// CompanionDnd 는 react-dnd(ESM)를 끌어와 jest 가 읽지 못한다 — 감싸기 없이 그대로.
// 씬 휴지통 배지(2026-12-12)가 models/index 의 trashService 를 읽는다 — 실제 index 는 backend 자산을 끌어와 jest 가 읽지 못한다.
// 휴지통이 없으면 배지는 숨는다(useSceneTrashCount 가 0).
jest.mock('../index', () => ({ trashService: undefined }));
jest.mock('../../componenets/CompanionDnd', () => ({
  CompanionButtonSlot: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// eslint-disable-next-line import/first
import { renderCompanionButtons } from '../../componenets/PortableToolbarButtons';

const PC: CompanionDefaultContext = { isMobile: false, template: 'classic', toolbar: {} };
const SRC = fs.readFileSync(
  path.join(__dirname, '../../componenets/PreSetEdtior.tsx'),
  'utf8',
);
const presetSelectSrc = SRC.slice(
  SRC.indexOf('const PreSetSelect = observer('),
  SRC.indexOf('{bulkOpen && ('),
);

describe('프롬프트조각 기본 자리 = 사전세팅선택 행(가상 적용)', () => {
  test('다른 버튼만 이 행에 옮겨 둔 저장 배치 → 프롬프트조각은 그 뒤(끝)에', () => {
    const saved = { 'preset-select': ['project-trash'] };
    const view = withCompanionDefaults(saved, PC)!;
    expect(resolveCompanionButtons('preset-select', view)).toEqual(['project-trash', 'piece-editor']);
    expect(saved).toEqual({ 'preset-select': ['project-trash'] }); // 원본 불변
  });

  test('툴바 다른 버튼을 옮긴 기록(areas 전개)만 있으면 → 프롬프트조각을 직접 옮긴 것이 아니므로 새 기본 자리', () => {
    const toolbar = {
      schema: 2 as const,
      areas: { project: { inline: ['add-session', 'piece-editor'], menu: [], hidden: [] } },
      buttons: { 'add-session': 'pinned' as const },
    };
    const view = withCompanionDefaults({}, { ...PC, toolbar });
    expect(resolveCompanionButtons('preset-select', view)).toEqual(['piece-editor']);
  });

  test('저장된 배치 보존: 다른 행에 있음·툴바 유지 표·툴바에서 직접 옮김이면 손대지 않음', () => {
    const elsewhere = { vibes: ['piece-editor'] };
    expect(withCompanionDefaults(elsewhere, PC)).toBe(elsewhere);
    const kept = { [COMPANION_KEPT_IN_TOOLBAR_KEY]: ['piece-editor'] };
    expect(withCompanionDefaults(kept, PC)).toBe(kept);
    for (const placement of ['pinned', 'menu', 'hidden'] as const) {
      const ctx = { ...PC, toolbar: { buttons: { 'piece-editor': placement } } };
      expect(withCompanionDefaults({}, ctx)).toEqual({});
    }
  });

  test('툴바로 되돌리면 툴바 유지 표에 적혀 다시 기본 자리로 돌아오지 않는다', () => {
    const view = withCompanionDefaults({}, PC);
    const next = removeCompanion(view, 'piece-editor');
    expect(next).toEqual({ [COMPANION_KEPT_IN_TOOLBAR_KEY]: ['piece-editor'] });
    const again = withCompanionDefaults(next, PC);
    expect(resolveCompanionButtons('preset-select', again)).toEqual([]);
    expect(companionAssignedIds(again).has('piece-editor')).toBe(false);
  });

  test('다른 버튼 편집(저장값 입력)은 기본 배치를 저장에 옮겨 적지 않고, 화면은 그대로', () => {
    const next = assignCompanion({}, 'characterPrompts', 'character-presets');
    expect(next).toEqual({ characterPrompts: ['character-presets'] });
    expect(resolveCompanionButtons('preset-select', withCompanionDefaults(next, PC))).toEqual(['piece-editor']);
    // 같은 행에 다른 버튼을 놓아도 프롬프트조각은 끝에 계속 보인다
    const same = assignCompanion({}, 'preset-select', 'project-trash');
    expect(resolveCompanionButtons('preset-select', withCompanionDefaults(same, PC))).toEqual([
      'project-trash',
      'piece-editor',
    ]);
  });

  test('프롬프트조각을 직접 다른 행으로 옮기면 저장에 적히고 기본 자리는 쉰다', () => {
    const next = assignCompanion({}, 'vibes', 'piece-editor');
    const view = withCompanionDefaults(next, PC);
    expect(resolveCompanionButtons('preset-select', view)).toEqual([]);
    expect(resolveCompanionButtons('vibes', view)).toEqual(['piece-editor']);
  });

  test('프리셋 패널을 접어 둔 동안은 툴바에 남는다(호스트 행이 없어 양쪽에서 사라지지 않게)', () => {
    const view = withCompanionDefaults({}, { ...PC, presetPanelHidden: true });
    expect(view).toEqual({});
    const project = resolveToolbarView(TOOLBAR_VIEW_MAIN, {}, false, companionAssignedIds(view)).find(
      (a) => a.area === 'project',
    )!;
    expect(project.inline).toContain('piece-editor');
  });

  test('「레이아웃 배치 초기화」(동반 슬롯 {}) 뒤에는 툴바 유지 표도 비워져 기본 자리로', () => {
    expect(resolveCompanionButtons('preset-select', withCompanionDefaults({}, PC))).toEqual(['piece-editor']);
  });
});

describe('프롬프트조각 모양 — 자리가 되면 아이콘+이름, 좁으면 아이콘+툴팁', () => {
  test('행 폭 판정', () => {
    const MIN = PRESET_SELECT_PIECE_LABEL_MIN_ROW_PX;
    expect(presetSelectPieceLabeled(null, 0)).toBe(true); // 첫 측정 전
    expect(presetSelectPieceLabeled(MIN, 0)).toBe(true);
    expect(presetSelectPieceLabeled(MIN - 1, 0)).toBe(false);
    expect(presetSelectPieceLabeled(MIN + PRESET_SELECT_EXTRA_BUTTON_PX - 1, 1)).toBe(false);
    expect(presetSelectPieceLabeled(MIN + PRESET_SELECT_EXTRA_BUTTON_PX, 1)).toBe(true);
  });

  test('labeled 글자 버튼도 접근성 이름은 전체 이름', () => {
    const { container } = render(
      <div>{renderCompanionButtons(['piece-editor'], 'preset-select', 'project', { labeled: true })}</div>,
    );
    const btn = container.querySelector('button')!;
    expect(btn.getAttribute('aria-label')).toBe('프롬프트조각');
  });
});

describe('PC 사전세팅선택 칸(PreSetEdtior.tsx PreSetSelect)', () => {
  test('접근성 이름 = 「사전 세팅 선택: 이름」', () => {
    expect(PRESET_SELECT_ARIA_LABEL).toBe('사전 세팅 선택');
    expect(presetSelectAriaLabel('작가한놈')).toBe('사전 세팅 선택: 작가한놈');
    expect(presetSelectAriaLabel(undefined)).toBe('사전 세팅 선택');
    expect(presetSelectSrc).toContain(
      'aria-label={presetSelectAriaLabel(curSession.selectedWorkflow?.presetName)}',
    );
  });
});
