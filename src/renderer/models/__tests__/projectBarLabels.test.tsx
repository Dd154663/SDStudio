/** @jest-environment jsdom */
// PC 프로젝트 바 라벨 병행·반응형 3단계(2026-11-10 아이콘 직관화 묶음 1, SPEC_GUIDE §6 「프로젝트 바 라벨 병행」).
// ① 단계 판정(폭 → 단계, 히스테리시스) ② 측정(flex 항목 합·최소 폭·글자 폭)
// ③ 렌더(툴팁 이름 유지·아이콘 단계의 측정용 글자는 낭독 숨김).
import React from 'react';
import { render, screen } from '@testing-library/react';
import {
  PROJECT_BAR_HYSTERESIS_PX,
  PROJECT_BAR_LABEL_SPACING_PX,
  pickProjectBarStage,
  projectBarNeeds,
} from '../projectBarStage';

jest.mock('../AppService', () => ({
  appState: {
    appliedCharacterPresetNames: [] as string[],
    addSession: jest.fn(),
    deleteSession: jest.fn(),
    openProjectTrash: jest.fn(),
    openCharacterPresets: jest.fn(),
    openPieceEditor: jest.fn(),
    projectImportMenu: jest.fn(),
    projectExportMenu: jest.fn(),
    openNewWindow: jest.fn(),
  },
}));
// CompanionDnd 는 react-dnd(ESM)를 끌어와 jest 가 읽지 못한다 — 이 테스트는 동반 슬롯 감싸기를 쓰지 않는다.
// 씬 휴지통 배지(2026-12-12)가 models/index 의 trashService 를 읽는다 — 실제 index 는 backend 자산을 끌어와 jest 가 읽지 못한다.
// 휴지통이 없으면 배지는 숨는다(useSceneTrashCount 가 0).
jest.mock('../index', () => ({ trashService: undefined }));
jest.mock('../../componenets/CompanionDnd', () => ({
  CompanionButtonSlot: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// eslint-disable-next-line import/first
import { portableToolbarButtons } from '../../componenets/PortableToolbarButtons';
// eslint-disable-next-line import/first
import { measureProjectBar } from '../../componenets/useProjectBarStage';

describe('단계 판정 pickProjectBarStage', () => {
  const H = PROJECT_BAR_HYSTERESIS_PX;
  const needs = (available: number) => ({ available, labelNeed: 900, iconNeed: 600 });

  test('넓으면 글자, 중간이면 아이콘만, 좁으면 넘침', () => {
    expect(pickProjectBarStage(needs(1200), 'icon')).toBe('label');
    expect(pickProjectBarStage(needs(800), 'label')).toBe('icon');
    expect(pickProjectBarStage(needs(500), 'icon')).toBe('overflow');
    expect(pickProjectBarStage(needs(500), 'label')).toBe('overflow');
  });

  test('히스테리시스: 올라갈 때만 여유 폭이 필요하고, 이미 그 단계면 딱 맞아도 유지', () => {
    // 아이콘 → 글자: labelNeed + H 이상이어야
    expect(pickProjectBarStage(needs(900), 'icon')).toBe('icon');
    expect(pickProjectBarStage(needs(900 + H - 1), 'icon')).toBe('icon');
    expect(pickProjectBarStage(needs(900 + H), 'icon')).toBe('label');
    // 글자 유지: 딱 맞으면 그대로, 1px 모자라면 내려감
    expect(pickProjectBarStage(needs(900), 'label')).toBe('label');
    expect(pickProjectBarStage(needs(899), 'label')).toBe('icon');
    // 넘침 → 아이콘: iconNeed + H 이상이어야
    expect(pickProjectBarStage(needs(600), 'overflow')).toBe('overflow');
    expect(pickProjectBarStage(needs(600 + H), 'overflow')).toBe('icon');
    expect(pickProjectBarStage(needs(600), 'icon')).toBe('icon');
    // 넘침에서 한 번에 글자로(충분히 넓어지면)
    expect(pickProjectBarStage(needs(2000), 'overflow')).toBe('label');
  });

  test('경계 폭에서 왕복해도 깜빡이지 않는다(같은 폭이면 단계 고정)', () => {
    for (const w of [895, 900, 905, 910]) {
      const first = pickProjectBarStage(needs(w), 'label');
      expect(pickProjectBarStage(needs(w), first)).toBe(first);
      const fromIcon = pickProjectBarStage(needs(w), 'icon');
      expect(pickProjectBarStage(needs(w), fromIcon)).toBe(fromIcon);
    }
  });

  test('숨겨진 바(폭 0)는 판정하지 않고 이전 단계 유지', () => {
    expect(pickProjectBarStage({ available: 0, labelNeed: 1, iconNeed: 1 }, 'label')).toBe('label');
    expect(pickProjectBarStage({ available: 0, labelNeed: 1, iconNeed: 1 }, 'icon')).toBe('icon');
  });

  test('projectBarNeeds: 현재 단계 폭 + 글자 몫(글자 폭 + 간격)', () => {
    const S = PROJECT_BAR_LABEL_SPACING_PX;
    expect(projectBarNeeds(1000, 500, [30, 40], false)).toEqual({
      available: 1000,
      labelNeed: 500 + 70 + 2 * S,
      iconNeed: 500,
    });
    expect(projectBarNeeds(1000, 600, [30, 40], true)).toEqual({
      available: 1000,
      labelNeed: 600,
      iconNeed: 600 - 70 - 2 * S,
    });
  });
});

describe('측정 measureProjectBar', () => {
  const box = (el: HTMLElement, width: number) => {
    el.getBoundingClientRect = () => ({ width } as DOMRect);
  };
  test('flex 항목 폭 합 + 간격, contents 안으로 내려가고 absolute·숨김은 빼며 선택기는 최소 폭으로', () => {
    const row = document.createElement('div');
    row.style.columnGap = '8px';
    Object.defineProperty(row, 'clientWidth', { value: 1000 });
    const chip = document.createElement('div');
    box(chip, 100);
    const sel = document.createElement('div');
    sel.setAttribute('data-pb-flex', '');
    sel.style.minWidth = '208px';
    box(sel, 320);
    const contents = document.createElement('div');
    contents.style.display = 'contents';
    const b1 = document.createElement('button');
    box(b1, 30);
    const b2 = document.createElement('button');
    box(b2, 40);
    const label = document.createElement('span');
    label.setAttribute('data-pb-label', '');
    label.style.position = 'absolute';
    box(label, 25);
    b2.appendChild(label);
    contents.append(b1, b2);
    const fixedZone = document.createElement('div');
    fixedZone.style.position = 'fixed';
    box(fixedZone, 300);
    const hidden = document.createElement('div');
    hidden.style.display = 'none';
    box(hidden, 300);
    row.append(chip, sel, contents, fixedZone, hidden);
    // 항목 4개(칩 100 + 선택기 최소 208 + 버튼 30 + 40) + 간격 3 × 8
    const base = 100 + 208 + 30 + 40 + 24;
    expect(measureProjectBar(row, false)).toEqual({
      available: 1000,
      labelNeed: base + 25 + PROJECT_BAR_LABEL_SPACING_PX,
      iconNeed: base,
    });
  });
});

describe('렌더: 프로젝트 바 버튼 라벨', () => {
  const renderIds = (
    ids: string[],
    ctx: Parameters<typeof portableToolbarButtons>[0],
  ) => {
    const nodes = portableToolbarButtons(ctx);
    return render(
      <div>
        {ids.map((id) => (
          <React.Fragment key={id}>{nodes[id]}</React.Fragment>
        ))}
      </div>,
    );
  };
  const ids = [
    'project-browser',
    'add-session',
    'character-presets',
    'scene-template',
    'backup-import',
    'backup-export',
    'delete-session',
    'project-trash',
  ];

  test('글자 단계(show): 버튼 이름(aria-label)은 툴팁 전체 이름 그대로', () => {
    renderIds(ids, { mobileIcon: false, variant: 'project', labels: 'show' });
    expect(screen.getByRole('button', { name: '신규 프로젝트' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '프로젝트 휴지통' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '캐릭터 프리셋 관리' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '프로젝트 불러오기' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '프로젝트 내보내기' })).toBeTruthy();
  });

  test('아이콘 단계(measure): 글자는 측정용이라 낭독에서 숨긴다(aria-hidden)', () => {
    const { container } = renderIds(ids, { mobileIcon: false, variant: 'project', labels: 'measure' });
    const spans = Array.from(container.querySelectorAll('[data-pb-label]'));
    expect(spans.length).toBeGreaterThan(0);
    for (const span of spans) expect(span.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: '프로젝트 탐색' })).toBeTruthy();
  });

  test('불러오기·내보내기 버튼은 각자의 메뉴를 연다(프로젝트 바·씬 툴바 모두)', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { appState } = require('../AppService');
    for (const variant of ['project', 'scene'] as const) {
      const r = renderIds(['backup-import', 'backup-export'], { mobileIcon: false, variant });
      screen.getByRole('button', { name: '프로젝트 불러오기' }).click();
      screen.getByRole('button', { name: '프로젝트 내보내기' }).click();
      r.unmount();
    }
    expect(appState.projectImportMenu).toHaveBeenCalledTimes(2);
    expect(appState.projectExportMenu).toHaveBeenCalledTimes(2);
  });
});
