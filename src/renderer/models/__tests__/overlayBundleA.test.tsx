// 오버레이 묶음 A(2026-11-12) 렌더 검사.
// 찾기 및 변환(씬 종류 거르기·결과 전 비활성·모두 변환 확인) · 환경설정 불러오기 미리보기(취소·불러오기 결과)
// · 템플릿 적용(고르기 전 비활성·취소 = 닫기).
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

const mockEnv = { mobile: false };
const mockTemplates: { globals: any[]; byId: Record<string, any> } = { globals: [], byId: {} };
const mockPreview: { req: any } = { req: null };

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  backend: { searchTags: jest.fn(async () => []) },
  loginService: {},
  sessionService: {
    getFolderOf: jest.fn(() => ''),
    applyProjectTemplateToSession: jest.fn(async () => undefined),
  },
  globalPresetService: { presets: [] },
  globalCharacterPresetService: { presets: [] },
  projectTemplateService: {
    ensureLoaded: jest.fn(async () => undefined),
    listGlobal: () => mockTemplates.globals,
    get: (id: string) => mockTemplates.byId[id],
  },
  templateService: {
    ensureLoaded: jest.fn(async () => undefined),
    resolveFolderTemplate: jest.fn(async () => null),
  },
}));
const mockAppState: any = {
  curSession: null,
  findReplaceOpen: true,
  closeFindReplace: jest.fn(),
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  confirmAsync: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../SessionService', () => ({ renameScene: jest.fn() }));
jest.mock('../types', () => ({}));
jest.mock('../comboMode', () => ({ variantComboMode: jest.fn(() => false) }));
jest.mock('../sceneFieldUndo', () => ({ editScenesFields: jest.fn() }));
jest.mock('../undoService', () => ({
  UNDO_TEXT: {
    findReplaceConfirm: jest.fn(() => '확인 문구'),
    findReplaceConfirmButton: '모두 변환',
    findReplaceNotUndone: jest.fn(() => ''),
    comboBatchInsert: jest.fn(() => ''),
  },
}));
jest.mock('../findReplaceUndo', () => ({
  replaceAllRecorded: jest.fn(),
  unrecordedScopesOf: jest.fn(() => []),
}));
jest.mock('../../componenets/TemplateManagerModal', () => ({ useTemplateWorkflowPanel: () => ({}) }));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));
jest.mock('../../componenets/HelpIcon', () => () => null);
jest.mock('../globalLibraryUndo', () => ({ setTemplateBadgeColorRecorded: jest.fn() }));
jest.mock('../exportUtil', () => ({ saveJsonFile: jest.fn() }));
jest.mock('../driveSync', () => ({
  chooseImportSource: jest.fn(),
  getSyncFolder: jest.fn(),
  isGoogleDriveConnectedHint: jest.fn(() => false),
  syncFileName: jest.fn(),
}));
jest.mock('../driveImport', () => ({ importFromDrive: jest.fn(), importTextWithSource: jest.fn() }));
jest.mock('../jsonExport', () => ({ stringifyExportJson: jest.fn() }));
jest.mock('../configSyncFlow', () => ({
  currentConfigPreviewRequest: () => mockPreview.req,
  importConfigText: jest.fn(),
  importTokenText: jest.fn(),
}));

import FindReplaceDialog from '../../componenets/FindReplaceDialog';
import { ConfigImportPreviewHost } from '../../componenets/ConfigSyncSection';
import { ReapplyTemplateModal } from '../../componenets/TemplateInheritModals';

let root: Root;
let container: HTMLDivElement;
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockTemplates.globals = [];
  mockTemplates.byId = {};
  mockPreview.req = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const slot = (name: string) => container.querySelector<HTMLElement>(`[data-modal-slot="${name}"]`);

// 찾기 및 변환용 가짜 세션 — 이미지생성 씬 2개 + 변형 씬 1개
const makeFindSession = () => {
  const scene = (name: string, prompt: string) => ({
    name,
    slots: [[{ prompt, characterPrompts: [] as string[] }]],
    sceneCharacterPrompts: [] as any[],
  });
  return {
    name: 'P',
    scenes: new Map([
      ['가', scene('가', 'cat, dog')],
      ['나', scene('나', 'cat')],
    ]),
    inpaints: new Map([['변', { name: '변', slots: [], preset: {}, workflowType: 'SDInpaint' }]]),
    characterPresets: new Map(),
  };
};
const sceneCheckbox = (label: string) => {
  const row = Array.from(container.querySelectorAll('[data-find-scene-list] label')).find(
    (l) => l.textContent?.trim() === label,
  );
  return row?.querySelector('input') as HTMLInputElement;
};
const typeInto = async (input: HTMLInputElement, value: string) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

describe('찾기 및 변환', () => {
  beforeEach(() => {
    mockAppState.curSession = makeFindSession();
  });
  afterEach(() => {
    mockAppState.curSession = null;
  });

  test('씬 종류 칩: 변형을 끄면 목록·선택에서 빠지고, 다시 켜면 돌아온다(찾기 = 처음 전체 선택)', async () => {
    await act(async () => root.render(<FindReplaceDialog />));
    const chip = (k: string) => container.querySelector<HTMLElement>(`[data-scene-kind-chip="${k}"]`)!;
    await act(async () => chip('variant').querySelector('input')!.click());
    expect(sceneCheckbox('[변형] 변')).toBeUndefined();
    await act(async () => chip('variant').querySelector('input')!.click());
    expect(sceneCheckbox('[변형] 변').checked).toBe(true);
  });

  test('[모두 변환]은 결과 전 비활성, [닫기] = closeFindReplace', async () => {
    await act(async () => root.render(<FindReplaceDialog />));
    const [replaceAll, close] = Array.from(slot('footer')!.querySelectorAll('button'));
    expect(replaceAll.disabled).toBe(true);
    await act(async () => close.click());
    expect(mockAppState.closeFindReplace).toHaveBeenCalledTimes(1);
  });

  test('검색 → [모두 변환] = 확인 1회', async () => {
    mockAppState.confirmAsync.mockResolvedValue(false);
    await act(async () => root.render(<FindReplaceDialog />));
    const search = slot('body')!.querySelector<HTMLInputElement>('input[placeholder="검색어 입력..."]')!;
    await typeInto(search, 'cat');
    const searchBtn = Array.from(slot('body')!.querySelectorAll('button')).find(
      (b) => b.textContent === '검색',
    ) as HTMLButtonElement;
    await act(async () => searchBtn.click());
    const [replaceAll] = Array.from(slot('footer')!.querySelectorAll('button'));
    expect(replaceAll.disabled).toBe(false);
    await act(async () => replaceAll.click());
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
  });
});

describe('환경설정 불러오기 미리보기', () => {
  const makeReq = (changed: string[]) => ({
    id: 1,
    preview: {
      enabled: { generation: true },
      diff: [{ group: 'generation', changed }],
      parsed: { platform: 'win32', appVersion: '5.6.0', createdAt: '' },
    },
    resolve: jest.fn(),
    confirm: jest.fn(async () => true),
  });

  test('[취소] = resolve(null), [불러오기] = confirm 뒤 resolve(선택)', async () => {
    const req = makeReq(['steps']);
    mockPreview.req = req;
    await act(async () => root.render(<ConfigImportPreviewHost />));
    const [apply, cancel] = Array.from(slot('footer')!.querySelectorAll('button'));
    await act(async () => cancel.click());
    expect(req.resolve).toHaveBeenCalledWith(null);
    req.resolve.mockClear();
    await act(async () => apply.click());
    expect(req.confirm).toHaveBeenCalledTimes(1);
    expect(req.resolve).toHaveBeenCalledWith({ generation: true });
  });
});

describe('템플릿 적용', () => {
  test('[취소] = onClose, 고르기 전 [적용] 비활성', async () => {
    mockTemplates.globals = [{ id: 't1', name: '기본' }];
    mockTemplates.byId = { t1: { id: 't1', name: '기본', characterPresets: [] } };
    const onClose = jest.fn();
    await act(async () => root.render(<ReapplyTemplateModal target="P" isOpen onClose={onClose} />));
    const [apply, cancel] = Array.from(slot('footer')!.querySelectorAll('button'));
    expect(apply.disabled).toBe(true);
    await act(async () => cancel.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
