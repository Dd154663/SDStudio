// 오버레이 묶음 1(2026-11-11) 렌더 검사.
// 씬 템플릿 관리의 행 「프로젝트로 복사」 · 내보내기 프리셋 관리의 빠진 칸 저장 거부.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

const mockEnv = { mobile: false };
const mockTemplates: { list: string[] } = { list: [] };
const mockSession: any = { name: 'P', library: new Map() };

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  backend: { selectDir: jest.fn(), writeFile: jest.fn(), publishExport: jest.fn() },
  promptService: {},
  sessionService: {
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    get: jest.fn(),
    reloadPieceLibraryDB: jest.fn(),
  },
  templateService: {
    listSceneTemplates: () => mockTemplates.list,
    importSceneTemplate: jest.fn(async () => null),
    createSceneTemplate: jest.fn(),
    createEmptySceneTemplate: jest.fn(),
  },
}));
const mockAppState: any = {
  curSession: mockSession,
  exportPresetManagerOpen: true,
  loadExportPresets: () => [],
  saveExportPresets: jest.fn(),
  subscribeExportPresets: () => () => {},
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  confirmAsync: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
  closeExportPresetManager: jest.fn(),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../platform', () => ({
  buildImageOptimizeOptions: () => [{ text: '원본', value: 'original' }],
}));
jest.mock('../../componenets/UtilComponents', () => ({
  DropdownSelect: ({ options }: any) => (
    <select data-testid="dropdown">
      {options.map((o: any) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
}));
jest.mock('../projectDeleteUndo', () => ({ deleteProjectRecorded: jest.fn() }));
jest.mock('../sceneImportUndo', () => ({ recordSceneTemplateImport: jest.fn() }));
jest.mock('../TrashService', () => ({ PROJECT_RETENTION_DAYS: 30 }));
jest.mock('../exportUtil', () => ({ saveJsonFile: jest.fn() }));
jest.mock('../driveImport', () => ({ interceptFileImportClick: jest.fn() }));
jest.mock('../globalLibraryUndo', () => ({ saveExportPresetsRecorded: jest.fn() }));

import SceneTemplateManager from '../../componenets/SceneTemplateManager';
import ExportPresetManager from '../../componenets/ExportPresetManager';
import { templateService } from '../index';

let root: Root;
let container: HTMLDivElement;
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockTemplates.list = [];
  mockSession.name = 'P';
  mockSession.library = new Map();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const slot = (name: string) => container.querySelector<HTMLElement>(`[data-modal-slot="${name}"]`);

describe('씬 템플릿 관리 — 행 「프로젝트로 복사」', () => {
  test('행 「프로젝트로 복사」는 선택 창 없이 그 템플릿 이름을 넘기고, 열려 있는 템플릿 자신은 막는다', async () => {
    mockTemplates.list = ['T1', 'P'];
    await act(async () => root.render(<SceneTemplateManager onClose={jest.fn()} />));
    const rowButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button[aria-label="프로젝트로 복사"]'),
    );
    expect(rowButtons).toHaveLength(2);
    await act(async () => rowButtons[0].click());
    expect(templateService.importSceneTemplate).toHaveBeenCalledWith(mockSession, 'T1');
    // 현재 프로젝트(P) 자신 — aria-disabled, 눌러도 호출 없음(행 열기로도 새지 않음)
    expect(rowButtons[1].getAttribute('aria-disabled')).toBe('true');
    await act(async () => rowButtons[1].click());
    expect(templateService.importSceneTemplate).toHaveBeenCalledTimes(1);
  });
});

describe('내보내기 프리셋 관리', () => {
  test('PC: 이름이 비면 저장을 눌러도 오류만 알리고 저장하지 않는다', async () => {
    await act(async () => root.render(<ExportPresetManager />));
    const save = Array.from(slot('footer')!.querySelectorAll('button'))[0];
    await act(async () => save.click());
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(expect.anything(), 'error');
    expect(mockAppState.saveExportPresets).not.toHaveBeenCalled();
  });
});
