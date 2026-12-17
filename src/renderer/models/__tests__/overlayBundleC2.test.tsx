// 오버레이 묶음 C-2(2026-11-15) 템플릿 관리·폴더 기본 템플릿 렌더 검사.
// [저장] = 명시 저장, 일괄 생성 실행 중 취소·닫기 차단·목록 잠금, 본문 재마운트·언마운트 때 프롬프트 커밋,
// [지정 해제] 전 확인 창.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

const mockEnv = { mobile: false };

// ----- 템플릿 저장소 가짜 -----
const mockTemplates: any[] = [];
const mockTpl = {
  ensureLoaded: jest.fn(async () => {}),
  listGlobal: jest.fn(() => mockTemplates.filter((t) => !t.folderLocal)),
  get: jest.fn((id: string) => mockTemplates.find((t) => t.id === id)),
  getByName: jest.fn(() => undefined),
  create: jest.fn(async (name: string, opts?: any) => {
    const t = mkTpl('new-' + mockTemplates.length, name, opts?.folderLocal);
    mockTemplates.push(t);
    return t;
  }),
  duplicate: jest.fn(),
  delete: jest.fn(async () => {}),
  flushSave: jest.fn(async () => {}),
  patchPreset: jest.fn(async () => {}),
  isEmptyTemplate: jest.fn(() => false),
  overwriteFromTemplate: jest.fn(async () => {}),
  storeImageForEditor: jest.fn(),
  getImagePath: jest.fn(),
};
function mkTpl(id: string, name: string, folderLocal = false): any {
  return {
    id,
    name,
    folderLocal,
    preset: { frontPrompt: 'front-' + id, backPrompt: '', uc: '' },
    characterPresets: [],
    scenes: [],
    vibes: [],
    characterReferences: [],
    updatedAt: 1,
    badgeColor: null,
  };
}

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  projectTemplateService: mockTpl,
  templateService: {
    ensureLoaded: jest.fn(async () => {}),
    listSceneTemplates: jest.fn(() => []),
    getFolderTemplate: jest.fn(() => ({ templateId: 'fl' })),
    setFolderTemplate: jest.fn(async () => {}),
    hasApplications: jest.fn(() => false),
    listInheritedChildren: jest.fn(() => []),
  },
  globalPresetService: { loaded: true, presets: [], load: jest.fn() },
  globalCharacterPresetService: { loaded: true, list: () => [], load: jest.fn() },
  sessionService: {
    applyProjectTemplateToSession: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  },
  backend: { getConfig: jest.fn(async () => ({})) },
}));
const mockAppState: any = {
  curSession: null,
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  pushDialogAsync: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
  projectTemplateBackupExport: jest.fn(async () => {}),
  projectTemplateBackupImport: jest.fn(async () => {}),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../types', () => ({
  CharacterPreset: class {
    name = '';
    static fromJSON(x: any) {
      return x;
    }
  },
}));
// 실물 열거형(모델 계열 알약이 naiModelCapabilities 의 모델 표를 읽는다, 2026-11-15 B안)
jest.mock('../../backends/imageGen', () => jest.requireActual('../../backends/imageGen'));
// 사전 세팅 편집기(무거운 모듈)는 V5M 네거티브 안내만 쓴다
jest.mock('../../componenets/PreSetEdtior', () => ({
  V5MediumNegativeNotice: () => <div data-v5m-negative-notice="" />,
}));
jest.mock('../nameInput', () => ({ promptName: jest.fn(), nameErrorMessage: jest.fn() }));
jest.mock('../deleteFlowRules', () => ({
  attachmentRemoveConfirmText: jest.fn(() => ({ text: '' })),
  deleteConfirmText: jest.fn(() => ({ text: '' })),
}));
jest.mock('../globalLibraryUndo', () => ({
  renameTemplateRecorded: jest.fn(),
  setTemplateBadgeColorRecorded: jest.fn(async () => {}),
}));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));
jest.mock('../../componenets/Tooltip', () => ({ children }: any) => children);
jest.mock('../../componenets/HelpIcon', () => () => null);
jest.mock('../../componenets/PromptEditTextArea', () => (props: any) => (
  <textarea data-prompt-area="" value={props.value} onChange={(e) => props.onChange(e.target.value)} />
));
jest.mock('../../componenets/CharacterPresetInnerEditor', () => ({ CharacterPresetInnerEditor: () => null }));
jest.mock('../../componenets/CharacterPresetCards', () => ({ VibeImage: () => null }));
jest.mock('../../componenets/GlobalPresetPicker', () => ({ GlobalPresetPicker: () => null }));
jest.mock('../../componenets/VibeEditor', () => ({ EditableSliderValue: () => null }));
jest.mock('../../componenets/UtilComponents', () => ({ FileUploadBase64: () => null }));

// 일괄 생성 패널 가짜 — 컨트롤러를 바닥줄로 알리고, 테스트가 실행 중 상태를 바꿀 수 있다
const mockBatch = {
  state: { count: 3, canRun: true, running: false, progress: null as any, result: null as any },
  execute: jest.fn(),
  cancel: jest.fn(),
  setRunning: null as null | ((r: boolean) => void),
};
jest.mock('../../componenets/BatchCreateModal', () => {
  const R = require('react');
  return {
    BatchCreatePanel: (props: any) => {
      const [running, setRunning] = R.useState(mockBatch.state.running);
      mockBatch.setRunning = (r: boolean) => {
        setRunning(r);
        props.onRunningChange?.(r);
      };
      R.useEffect(() => {
        props.onControllerChange?.({
          ...mockBatch.state,
          running,
          canRun: mockBatch.state.canRun && !running,
          progress: running ? { done: 1, total: 3, current: 'x' } : null,
          execute: mockBatch.execute,
          cancel: mockBatch.cancel,
        });
      }, [running]);
      R.useEffect(() => () => props.onControllerChange?.(null), []);
      return R.createElement('div', { 'data-batch-panel': '' });
    },
  };
});

import { TemplateManagerModal } from '../../componenets/TemplateManagerModal';
import { FolderTemplateModal } from '../../componenets/TemplateInheritModals';

let root: Root;
let container: HTMLDivElement;
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockTemplates.length = 0;
  mockTemplates.push(mkTpl('t1', '첫 템플릿'), mkTpl('t2', '둘째 템플릿'));
  mockBatch.state = { count: 3, canRun: true, running: false, progress: null, result: null };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const q = (sel: string) => container.querySelector<HTMLElement>(sel);
const slot = (name: string) => q(`[data-modal-slot="${name}"]`);
const click = async (el: Element | null) => {
  expect(el).not.toBeNull();
  await act(async () => {
    (el as HTMLElement).click();
  });
};
const tabButton = (label: string) =>
  Array.from(container.querySelectorAll('[data-template-tabs] button')).find(
    (b) => b.textContent === label,
  ) as HTMLElement | undefined;

const renderManager = async (onClose = jest.fn()) => {
  await act(async () => root.render(<TemplateManagerModal isOpen onClose={onClose} />));
  return onClose;
};

describe('템플릿 관리', () => {
  test('[저장] = 명시 저장(커밋 + flushSave)', async () => {
    await renderManager();
    const save = slot('footer')!.querySelector('[data-template-save]') as HTMLElement;
    // 프롬프트를 고친 뒤 [저장] → patchPreset + flushSave
    const area = slot('body')!.querySelector('[data-prompt-area]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(area, 'edited');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(save);
    expect(mockTpl.patchPreset).toHaveBeenCalledWith('t1', expect.objectContaining({ frontPrompt: 'edited' }));
    expect(mockTpl.flushSave).toHaveBeenCalled();
  });

  test('일괄 생성 탭: [생성] → execute, 실행 중 [취소]·닫기 차단·목록 잠금', async () => {
    const onClose = await renderManager();
    await click(tabButton('일괄 생성')!);
    expect(slot('body')!.querySelector('[data-batch-panel]')).not.toBeNull();
    const run = slot('footer')!.querySelector('[data-batch-run]') as HTMLButtonElement;
    await click(run);
    expect(mockBatch.execute).toHaveBeenCalledTimes(1);

    await act(async () => mockBatch.setRunning!(true));
    await click(q('[data-batch-cancel]'));
    expect(mockBatch.cancel).toHaveBeenCalledTimes(1);
    expect((slot('footer')!.querySelector('[data-batch-run]') as HTMLButtonElement).disabled).toBe(true);
    // 닫기 차단(✕)
    await click(container.querySelector('[aria-label="닫기"]'));
    expect(onClose).not.toHaveBeenCalled();
    // 목록 잠금 — 다른 템플릿을 눌러도 바뀌지 않는다
    const aside = slot('aside')!.querySelector('[data-template-aside]')!;
    expect(aside.getAttribute('aria-disabled')).toBe('true');
    await click(slot('aside')!.querySelector('[data-template-row="t2"]'));
    expect(slot('aside')!.querySelector('[data-template-row="t1"]')!.getAttribute('aria-selected')).toBe('true');
    // 탭 전환도 막힌다
    await click(tabButton('템플릿')!);
    expect(slot('body')!.querySelector('[data-batch-panel]')).not.toBeNull();

    await act(async () => mockBatch.setRunning!(false));
    await click(container.querySelector('[aria-label="닫기"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('템플릿 전환 = 본문 재마운트 → 이전 템플릿 프롬프트 언마운트 커밋 + flushSave, 탭은 「템플릿」으로', async () => {
    await renderManager();
    const area = slot('body')!.querySelector('[data-prompt-area]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(area, 'typed-not-saved');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(mockTpl.patchPreset).not.toHaveBeenCalled();
    await click(tabButton('일괄 생성')!);
    await click(slot('aside')!.querySelector('[data-template-row="t2"]'));
    expect(mockTpl.patchPreset).toHaveBeenCalledWith('t1', expect.objectContaining({ frontPrompt: 'typed-not-saved' }));
    expect(mockTpl.flushSave).toHaveBeenCalled();
    // 새 템플릿은 템플릿 탭부터(일괄 생성 패널이 마운트되지 않음)
    expect(slot('body')!.querySelector('[data-batch-panel]')).toBeNull();
    expect((slot('body')!.querySelector('[data-prompt-area]') as HTMLTextAreaElement).value).toBe('front-t2');
    expect(slot('footer')!.querySelector('[data-template-save]')).not.toBeNull();
  });

  test('창 닫기(언마운트)도 프롬프트를 커밋한다', async () => {
    const onClose = jest.fn();
    await act(async () => root.render(<TemplateManagerModal isOpen onClose={onClose} />));
    const area = slot('body')!.querySelector('[data-prompt-area]') as HTMLTextAreaElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(area, 'close-commit');
      area.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => root.render(<TemplateManagerModal isOpen={false} onClose={onClose} />));
    expect(mockTpl.patchPreset).toHaveBeenCalledWith('t1', expect.objectContaining({ frontPrompt: 'close-commit' }));
  });
});

describe('폴더 기본 템플릿', () => {
  beforeEach(() => {
    mockTemplates.push(mkTpl('fl', '폴더 기본 (A)', true));
  });
  const renderFolder = async (onClose = jest.fn()) => {
    await act(async () => root.render(<FolderTemplateModal folder="A" isOpen onClose={onClose} />));
    return onClose;
  };

  test('[지정 해제]는 확인 창을 먼저 띄운다', async () => {
    await renderFolder();
    await click(q('[data-folder-template-clear]'));
    expect(mockAppState.pushDialog).toHaveBeenCalledTimes(1);
  });

  test('일괄 생성 실행 중에는 닫기를 막는다', async () => {
    const onClose = await renderFolder();
    await click(tabButton('일괄 생성')!);
    await act(async () => mockBatch.setRunning!(true));
    await click(container.querySelector('[aria-label="닫기"]'));
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => mockBatch.setRunning!(false));
    await click(container.querySelector('[aria-label="닫기"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
