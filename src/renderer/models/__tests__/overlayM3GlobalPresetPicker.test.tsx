// 오버레이 M3(2026-11-14) 글로벌 프리셋 고르기 2창(템플릿 관리 「글로벌 프리셋에서 복사」·사전 세팅
// 「글로벌에서 가져오기」)을 공용 GlobalPresetPicker 로 합친 결과의 검사.
// (a) 검색·정렬 단일 출처 filterSortGlobalPresets 단위 검사
// (b) GlobalPresetPicker 렌더: danger 면 확인 후에만 onPick·아니면 즉시·열릴 때 load()
// (c) GlobalPresetPickerOverlay: 고르면 onSelect, ✕ 는 closeGlobalPresetPicker
// (d) 소스 검사: 템플릿 관리의 옛 고르기 창이 남지 않는다
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';
import * as fs from 'fs';
import * as path from 'path';

const mockGps: { presets: any[]; loaded: boolean; load: jest.Mock; list: () => any[]; fetchProfileImage: jest.Mock } = {
  presets: [],
  loaded: true,
  load: jest.fn(async () => {}),
  list: () => mockGps.presets.slice(),
  fetchProfileImage: jest.fn(async () => null),
};
const mockStack: (() => void)[] = [];

jest.mock('../BackStackService', () => ({
  useBackLayer: () => {},
  backStackService: {
    push: (fn: () => void) => {
      mockStack.push(fn);
      return {
        remove: () => {
          const i = mockStack.indexOf(fn);
          if (i >= 0) mockStack.splice(i, 1);
        },
      };
    },
  },
}));
jest.mock('../index', () => ({
  isMobile: false,
  globalPresetService: mockGps,
  backend: {},
  imageService: {},
  sessionService: {},
}));
const mockAppState: any = {
  globalPresetPicker: undefined,
  closeGlobalPresetPicker: jest.fn(),
  pushMessage: jest.fn(),
  confirmAsync: jest.fn(async () => true),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../GlobalPresetService', () => ({ SUPPORTED_GLOBAL_PRESET_TYPES: ['SDImageGen', 'SDImageGenEasy'] }));
jest.mock('../PersistenceService', () => ({ persistService: {} }));
jest.mock('../presetUndo', () => ({ beginPresetListRecord: jest.fn() }));
jest.mock('../undoService', () => ({ UNDO_TEXT: {} }));
jest.mock('../globalLibraryUndo', () => ({
  renameGlobalPresetRecorded: jest.fn(),
  setGlobalPresetDefaultRecorded: jest.fn(),
  setGlobalPresetsDefaultRecorded: jest.fn(),
}));
jest.mock('../../componenets/PresetEditModal', () => ({ PresetEditModal: () => null }));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));

import { filterSortGlobalPresets } from '../globalPresetListView';
import { GlobalPresetPicker } from '../../componenets/GlobalPresetPicker';
import { GlobalPresetPickerOverlay } from '../../componenets/GlobalPresetTab';

const SAMPLE = [
  { id: 'a', name: 'Tree 10', workflowType: 'SDImageGen', isDefault: false, updatedAt: 300 },
  { id: 'b', name: 'tree 2', workflowType: 'SDImageGenEasy', isDefault: true, updatedAt: 100 },
  { id: 'c', name: 'Apple', workflowType: 'SDImageGen', isDefault: false, updatedAt: 200 },
];

describe('filterSortGlobalPresets — 글로벌 프리셋 탭과 같은 검색·정렬', () => {
  const ids = (l: { id: string }[]) => l.map((p) => p.id);
  test('recent = 수정 시각 최신순', () => {
    expect(ids(filterSortGlobalPresets(SAMPLE, '', 'recent'))).toEqual(['a', 'c', 'b']);
  });
  test('name = 숫자 자연 정렬·대소문자 무시', () => {
    expect(ids(filterSortGlobalPresets(SAMPLE, '', 'name'))).toEqual(['c', 'b', 'a']);
  });
  test('default = 기본 먼저, 그 안은 최신순', () => {
    expect(ids(filterSortGlobalPresets(SAMPLE, '', 'default'))).toEqual(['b', 'a', 'c']);
  });
  test('검색 = 앞뒤 공백 제거·대소문자 무시 부분 일치, 원본 불변', () => {
    expect(ids(filterSortGlobalPresets(SAMPLE, '  APP ', 'recent'))).toEqual(['c']);
    expect(ids(filterSortGlobalPresets(SAMPLE, 'TREE', 'name'))).toEqual(['b', 'a']);
    expect(filterSortGlobalPresets(SAMPLE, '없음', 'recent')).toEqual([]);
    expect(ids(SAMPLE)).toEqual(['a', 'b', 'c']);
  });
  test('updatedAt·isDefault 없는 항목도 0·거짓으로 다룬다', () => {
    const l = [{ name: 'x' }, { name: 'y', updatedAt: 5 }];
    expect(filterSortGlobalPresets(l, '', 'default').map((p) => p.name)).toEqual(['y', 'x']);
  });
});

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  mockGps.presets = SAMPLE.map((p) => ({ ...p }));
  mockGps.loaded = true;
  mockGps.load = jest.fn(async () => {});
  mockAppState.globalPresetPicker = undefined;
  mockAppState.closeGlobalPresetPicker = jest.fn();
  mockAppState.confirmAsync = jest.fn(async () => true);
  mockStack.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const cards = () => Array.from(container.querySelectorAll('[data-global-picker-card]')) as HTMLElement[];
const flush = () => act(async () => {});

const renderPicker = async (props: Partial<React.ComponentProps<typeof GlobalPresetPicker>> = {}) => {
  const onPick = jest.fn();
  const onClose = jest.fn();
  await act(async () =>
    root.render(<GlobalPresetPicker isOpen onClose={onClose} onPick={onPick} title="고르기" {...props} />),
  );
  return { onPick, onClose };
};

describe('GlobalPresetPicker — 공용 글로벌 프리셋 고르기 창', () => {
  test('danger 가 아니면 고르는 즉시 onPick', async () => {
    const { onPick } = await renderPicker();
    await act(async () => Simulate.click(cards()[1]));
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(onPick).toHaveBeenCalledWith('a');
  });

  test('danger 면 덮어쓰기 확인 — [취소]면 onPick 없음, [확인]이면 onPick', async () => {
    mockAppState.confirmAsync = jest.fn(async () => false);
    const { onPick } = await renderPicker({ danger: true, description: '덮어씁니다.' });
    await act(async () => Simulate.click(cards()[0]));
    await flush();
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(mockAppState.confirmAsync.mock.calls[0][0].danger).toBe(true);
    expect(onPick).not.toHaveBeenCalled();

    mockAppState.confirmAsync = jest.fn(async () => true);
    await act(async () => Simulate.click(cards()[0]));
    await flush();
    expect(onPick).toHaveBeenCalledWith('b');
  });

  test('열릴 때 아직 안 불러왔으면 load(), 불러왔으면 부르지 않는다', async () => {
    mockGps.loaded = false;
    await renderPicker();
    expect(mockGps.load).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    root = createRoot(container);
    mockGps.loaded = true;
    mockGps.load = jest.fn(async () => {});
    await renderPicker();
    expect(mockGps.load).not.toHaveBeenCalled();
  });
});

describe('GlobalPresetPickerOverlay — appState.globalPresetPicker 호스트', () => {
  test('picker 가 있으면 고르면 onSelect, ✕ 는 closeGlobalPresetPicker', async () => {
    const onSelect = jest.fn();
    mockAppState.globalPresetPicker = { workflowType: 'SDImageGenEasy', onSelect };
    await act(async () => root.render(<GlobalPresetPickerOverlay />));
    await act(async () => Simulate.click(cards()[0]));
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledWith('b');
    await act(async () => Simulate.click(container.querySelector('button[aria-label="닫기"]')!));
    expect(mockAppState.closeGlobalPresetPicker).toHaveBeenCalled();
  });
});

describe('소스 검사 — 옛 고르기 창이 남지 않는다', () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
  test('템플릿 관리: GlobalPresetPickerModal 없음, 공용 창을 danger 로 쓴다', () => {
    const src = read('componenets/TemplateManagerModal.tsx');
    expect(src).not.toContain('GlobalPresetPickerModal');
    expect(src).toMatch(/<GlobalPresetPicker[\s\S]*?danger[\s\S]*?\/>/);
  });
});
