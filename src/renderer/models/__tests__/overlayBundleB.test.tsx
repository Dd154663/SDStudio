// 오버레이 묶음 B(2026-11-14) 렌더 검사.
// 씬 휴지통(비우기 확인 창) · 프로젝트 저장 공간 관리(중단·행 계산 단추 aria-label) ·
// 직접 내보내기 설정(빠진 칸이 있으면 내보내지 않음·취소).
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';

const mockEnv = { mobile: false };
const mockTrash: { scenes: any[] } = { scenes: [] };
const mockSize: any = {
  entries: {},
  bulkProgress: undefined,
  calculating: [],
  ensureLoaded: jest.fn(),
  calculate: jest.fn(),
  calculateAll: jest.fn(),
  cancelBulk: jest.fn(),
};

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  backend: { selectDir: jest.fn(async () => '/chosen') },
  trashService: {
    getDeletedScenes: jest.fn(async () => mockTrash.scenes),
    permanentlyDeleteScene: jest.fn(async () => undefined),
  },
  projectSizeService: mockSize,
  sessionService: { list: jest.fn(() => ['프로젝트A', '프로젝트B']) },
  templateService: { filterVisibleProjects: (names: string[]) => names },
}));
const mockAppState: any = {
  curSession: { name: 'p' },
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  setProgressDialog: jest.fn(),
  openProjectWebpOptimize: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
  directExportRequest: undefined,
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../platform', () => ({
  platform: { supportsWebpConvert: false },
  buildImageOptimizeOptions: () => [
    { text: '원본', value: 'original' },
    { text: 'WebP', value: 'lossy' },
    { text: 'AVIF', value: 'avif' },
  ],
}));
jest.mock('../TrashService', () => ({
  IMAGE_RETENTION_DAYS: 7,
  SCENE_RETENTION_DAYS: 14,
  PROJECT_RETENTION_DAYS: 30,
}));
jest.mock('../deleteUndo', () => ({ restoreSceneFromTrashRecorded: jest.fn() }));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));
jest.mock('../../componenets/UtilComponents', () => ({
  DropdownSelect: ({ selectedOption, options, onSelect }: any) => (
    <select value={selectedOption} onChange={(e) => onSelect({ value: e.target.value })}>
      {options.map((o: any) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));

import { SceneTrashView } from '../../componenets/TrashViews';
import StorageManageModal from '../../componenets/StorageManageModal';
import DirectExportDialog from '../../componenets/DirectExportDialog';

let root: Root;
let container: HTMLDivElement;
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockTrash.scenes = [];
  mockSize.entries = {};
  mockSize.bulkProgress = undefined;
  mockSize.calculating = [];
  mockAppState.directExportRequest = undefined;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const slot = (name: string) => container.querySelector<HTMLElement>(`[data-modal-slot="${name}"]`);
const buttonByText = (el: Element | null | undefined, text: string) =>
  Array.from(el?.querySelectorAll('button') ?? []).find(
    (b) => (b.textContent ?? '').trim() === text,
  ) as HTMLButtonElement | undefined;

describe('씬 휴지통', () => {
  const renderTrash = async () => {
    await act(async () => root.render(<SceneTrashView projectName="p" onClose={jest.fn()} />));
  };

  test('항목이 있을 때 [휴지통 비우기]는 활성이고, 누르면 확인 창을 먼저 띄운다', async () => {
    mockTrash.scenes = [
      { name: 'A', type: 'scene', deletedAt: 1 },
      { name: 'B', type: 'inpaint', deletedAt: 2 },
    ];
    await renderTrash();
    const empty = buttonByText(slot('toolbar'), '휴지통 비우기')!;
    expect(empty.disabled).toBe(false);
    act(() => empty.click());
    expect(mockAppState.pushDialog).toHaveBeenCalledTimes(1);
  });
});

describe('프로젝트 저장 공간 관리', () => {
  const renderStorage = async () => {
    await act(async () =>
      root.render(<StorageManageModal isOpen onClose={jest.fn()} onJump={jest.fn()} />),
    );
  };

  test('계산 중이면 [중단]이 cancelBulk 를 부른다', async () => {
    mockSize.bulkProgress = { done: 1, total: 2 };
    await renderStorage();
    act(() => buttonByText(slot('toolbar'), '중단')!.click());
    expect(mockSize.cancelBulk).toHaveBeenCalled();
  });

  test('행 계산 단추에 aria-label(계산 안 됨 = 「계산」, 계산됨 = 「다시 계산」), 누르면 그 프로젝트를 계산', async () => {
    mockSize.entries = { 프로젝트A: { bytes: 10, at: Date.now() } };
    await renderStorage();
    expect(container.querySelector('button[aria-label="다시 계산"]')).not.toBeNull();
    const calc = container.querySelector<HTMLButtonElement>('button[aria-label="계산"]')!;
    act(() => calc.click());
    expect(mockSize.calculate).toHaveBeenCalledWith('프로젝트B');
  });
});

describe('직접 내보내기 설정', () => {
  let resolve: jest.Mock;
  beforeEach(() => {
    resolve = jest.fn();
    mockAppState.directExportRequest = { projectName: 'proj', sceneNames: ['a'], resolve };
  });

  test('빠진 칸이 있으면 [내보내기]는 aria-disabled 이고 누르면 오류만 알린다', async () => {
    await act(async () => root.render(<DirectExportDialog />));
    const optSelect = Array.from(container.querySelectorAll('select')).find((s) =>
      s.querySelector('option[value="avif"]'),
    )!;
    act(() => Simulate.change(optSelect, { target: { value: 'avif' } } as any));
    const quality = container.querySelector('input[placeholder="50"]') as HTMLInputElement;
    act(() => Simulate.change(quality, { target: { value: '101' } } as any));
    const exportButton = buttonByText(slot('footer'), '내보내기')!;
    expect(exportButton.disabled).toBe(false);
    expect(exportButton.getAttribute('aria-disabled')).toBe('true');
    act(() => exportButton.click());
    expect(resolve).not.toHaveBeenCalled();
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(expect.anything(), 'error');
  });

  test('[취소] = resolve(undefined)', async () => {
    await act(async () => root.render(<DirectExportDialog />));
    act(() => buttonByText(slot('footer'), '취소')!.click());
    expect(resolve).toHaveBeenCalledWith();
  });
});
