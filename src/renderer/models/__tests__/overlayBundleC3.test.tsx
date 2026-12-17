// 오버레이 묶음 C-3(2026-11-15) 캐릭터 프리셋 관리 렌더 검사.
// 로컬/글로벌 전환 때 검색 비움·폴더 거르기, 폴더 행 끌어 놓기 = 그 폴더로 이동(되돌리기 기록 경로),
// 순차 생성 시작 조건과 요약 수, 안쪽 편집의 취소·Esc = 목록으로, ✕ 미저장 확인 1회.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';

const mockEnv = { mobile: false };
const mockSession: any = { name: 'P' };
const mockGlobalChars: { entries: any[]; folders: string[] } = { entries: [], folders: [] };
const mockDrops: { el: Element; spec: any }[] = [];

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  backend: {},
  imageService: {},
  // 캐릭터 프리셋 편집기의 전역 모델 훅(useGlobalModelVersion)이 config-changed 를 구독한다
  sessionService: { addEventListener: jest.fn(), removeEventListener: jest.fn() },
  cyclingSessionService: { state: 'idle', start: jest.fn() },
  taskQueueService: { isGenerationHost: true },
  templateService: { importSceneTemplate: jest.fn(async () => null) },
  globalCharacterPresetService: {
    list: () => mockGlobalChars.entries,
    listFolders: () => mockGlobalChars.folders,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  },
}));
const mockAppState: any = {
  curSession: mockSession,
  appliedCharacterPresetNames: [],
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  confirmAsync: jest.fn(async () => true),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../../componenets/UtilComponents', () => ({ FileUploadBase64: () => null }));
jest.mock('../sceneImportUndo', () => ({ recordSceneTemplateImport: jest.fn() }));
jest.mock('../exportUtil', () => ({ saveJsonFile: jest.fn() }));
jest.mock('../driveImport', () => ({ interceptFileImportClick: jest.fn() }));
jest.mock('../driveSync', () => ({ syncFileName: jest.fn() }));
jest.mock('../characterPresetImport', () => ({ importGlobalCharacterPresetsText: jest.fn() }));
jest.mock('../projectTemplateBackup', () => ({
  imageFileExt: jest.fn(),
  imageTokenBase: jest.fn(),
  isSafeImageToken: jest.fn(),
}));
jest.mock('../presetUndo', () => ({
  addCharacterPresetRecorded: jest.fn(),
  editCharacterPresets: jest.fn(),
  instantiateGlobalCharacterPresetsRecorded: jest.fn(),
}));
jest.mock('../globalLibraryUndo', () => ({
  createGlobalCharacterFolderRecorded: jest.fn(),
  deleteGlobalCharacterFolderRecorded: jest.fn(),
  renameGlobalCharacterFolderRecorded: jest.fn(),
  renameGlobalCharacterRecorded: jest.fn(),
  reorderGlobalCharactersRecorded: jest.fn(),
  setGlobalCharacterFolderRecorded: jest.fn(async () => {}),
  setGlobalCharactersFolderRecorded: jest.fn(),
}));
jest.mock('../types', () => {
  class CharacterPreset {
    name = '';
    characterPrompt = '';
    characterUC = '';
    backgroundPrompt = '';
    vibes: any[] = [];
    characterReferences: any[] = [];
    representativeImage = '';
    filenamePrefix = '';
    filenameSuffix = '';
    static fromJSON(x: any) {
      return Object.assign(new CharacterPreset(), x);
    }
  }
  return {
    CharacterPreset,
    VibeItem: { fromJSON: (x: any) => x },
    ReferenceItem: { fromJSON: (x: any) => x },
  };
});
jest.mock('../../componenets/PromptEditTextArea', () => (props: any) => (
  <textarea data-prompt-area="" value={props.value} onChange={(e) => props.onChange(e.target.value)} />
));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));
jest.mock('../../componenets/CharacterReferenceEditor', () => ({
  getRefDefaults: () => ({ strength: 1, fidelity: 1, referenceType: 'character' }),
}));
jest.mock('../../componenets/VibeEditor', () => ({ EditableSliderValue: () => null }));
jest.mock('../../componenets/CharacterPresetCards', () => {
  const card = (kind: string) => (props: any) => (
    <div
      data-test-card={kind}
      data-name={props.preset?.name ?? props.entry?.name}
      data-index={props.index}
      data-locked={String(!!props.reorderLocked)}
    />
  );
  return {
    makeSessionImageBackend: () => ({ vibePath: () => '', referencePath: () => '' }),
    globalImageBackend: { vibePath: () => '', referencePath: () => '' },
    CharacterPresetCard: card('local'),
    GlobalCharacterPresetCard: card('global'),
    VibeImage: () => null,
  };
});
// 폴더 행의 끌어 놓기 대상 — 연결된 DOM 과 spec 을 기록해 「카드 → 폴더 행」 이동이 aside 안에서도 붙는지 본다
jest.mock('react-dnd', () => ({
  useDrag: () => [{ isDragging: false }, jest.fn(), jest.fn()],
  useDrop: (spec: any) => {
    const s = typeof spec === 'function' ? spec() : spec;
    return [
      { isOver: false },
      (el: Element | null) => {
        if (el) mockDrops.push({ el, spec: s });
      },
    ];
  },
}));
jest.mock('react-dnd-html5-backend', () => ({ getEmptyImage: jest.fn() }));

import { CharacterPresetModalEditor } from '../../componenets/CharacterPresetEditor';
import { setGlobalCharacterFolderRecorded } from '../globalLibraryUndo';

let root: Root;
let container: HTMLDivElement;
const onClose = jest.fn();
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockAppState.confirmAsync = jest.fn(async () => true);
  mockGlobalChars.entries = [
    { id: 'g1', name: 'Alice', folder: 'F', preset: {} },
    { id: 'g2', name: 'Bob', folder: null, preset: {} },
    { id: 'g3', name: 'alicia', folder: 'F', preset: {} },
  ];
  mockGlobalChars.folders = ['F'];
  const locals = [{ name: 'Red' }, { name: 'Blue' }, { name: 'Navy blue' }];
  mockSession.getCharacterPresets = () => locals;
  mockSession.selectedWorkflow = { workflowType: 'SDImageGen' };
  mockSession.scenes = new Map([
    ['s1', { name: 's1' }],
    ['s2', { name: 's2' }],
  ]);
  mockDrops.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const q = (sel: string, scope: ParentNode = container) => scope.querySelector<HTMLElement>(sel);
const qa = (sel: string, scope: ParentNode = container) =>
  Array.from(scope.querySelectorAll<HTMLElement>(sel));
const slot = (name: string) => q(`[data-modal-slot="${name}"]`);
const buttonByText = (text: string, scope: ParentNode = container) =>
  Array.from(scope.querySelectorAll('button')).find((b) => (b.textContent ?? '').trim() === text)!;
const typeIn = async (input: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  await act(async () => {
    input.value = text;
    Simulate.change(input);
  });
};
const click = async (el: Element) => {
  await act(async () => Simulate.click(el));
};
const openWindow = async () => {
  await act(async () => root.render(<CharacterPresetModalEditor onClose={onClose} />));
};
const enterNewGlobal = async () => {
  const addCard = Array.from(container.querySelectorAll('div')).find(
    (d) => (d.textContent ?? '').trim() === '새 글로벌 프리셋' && d.className.includes('border-dashed'),
  )!;
  await click(addCard);
};
const pressEscape = async () => {
  await act(async () => {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
};

describe('C-3 캐릭터 프리셋 관리(PC)', () => {
  test('aside = [로컬 | 글로벌] + 폴더 행, 전환 때 검색 비움', async () => {
    await openWindow();
    const aside = slot('aside')!;
    const toggle = q('[data-character-view-toggle]', aside)!;
    expect(buttonByText('로컬', toggle).getAttribute('aria-pressed')).toBe('false');
    expect(buttonByText('글로벌', toggle).getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-character-aside-list]', aside)!.getAttribute('data-character-aside-list')).toBe('global');
    // 검색은 도구줄 안
    const search = q('[data-list-search]', slot('toolbar')!) as HTMLInputElement;
    expect(search).not.toBeNull();
    await typeIn(search, 'ali');
    expect(qa('[data-test-card]').map((c) => c.getAttribute('data-name'))).toEqual(['Alice', 'alicia']);
    // 같은 보기 버튼은 무동작(검색 유지)
    await click(buttonByText('글로벌', toggle));
    expect((q('[data-list-search]') as HTMLInputElement).value).toBe('ali');
    await click(buttonByText('로컬', q('[data-character-view-toggle]')!));
    expect((q('[data-list-search]') as HTMLInputElement).value).toBe('');
    expect(q('[data-character-aside-list]')!.getAttribute('data-character-aside-list')).toBe('local');
    expect(qa('[data-test-card]').every((c) => c.getAttribute('data-test-card') === 'local')).toBe(true);
    // 폴더 선택은 aside 행에서
    await click(buttonByText('글로벌', q('[data-character-view-toggle]')!));
    const folderBtn = qa('button', slot('aside')!).find((b) => (b.textContent ?? '').startsWith('F'))!;
    await click(folderBtn);
    expect(qa('[data-test-card]').map((c) => c.getAttribute('data-name'))).toEqual(['Alice', 'alicia']);
  });

  test('폴더 행은 aside 안에서 카드 끌어 놓기 대상 — 놓으면 그 폴더로 이동(되돌리기 기록 경로)', async () => {
    await openWindow();
    const aside = slot('aside')!;
    const inAside = mockDrops.filter((d) => aside.contains(d.el));
    // 미분류 + 폴더 F = 2곳(전체 행은 대상 아님)
    expect(inAside.length).toBeGreaterThanOrEqual(2);
    expect(inAside.every((d) => d.spec.accept === 'global-character-preset-card')).toBe(true);
    const fDrop = inAside.find((d) => (d.el.textContent ?? '').startsWith('F'))!;
    fDrop.spec.drop({ index: 1 });
    expect(setGlobalCharacterFolderRecorded).toHaveBeenCalledWith('g2', 'F');
    // 본문에는 폴더 열이 없다
    expect(mockDrops.some((d) => slot('body')!.contains(d.el))).toBe(false);
  });

  test('순차 생성 모드: 씬 0개면 시작 비활성, 요약은 고른 프리셋 수를 따라간다', async () => {
    await openWindow();
    await click(buttonByText('순차 생성 모드', slot('toolbar')!));
    const start = q('[data-cycling-start]') as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    expect(q('[data-cycling-summary]')!.textContent).not.toContain('3');
    await click(buttonByText('전체 선택', q('[data-cycling-cards]')!));
    expect(q('[data-cycling-summary]')!.textContent).toContain('3');
    expect((q('[data-cycling-start]') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('C-3 안쪽 편집 — layout="frame"(PC)', () => {
  test('[취소] = 목록으로(변경 없으면 묻지 않음)', async () => {
    await openWindow();
    await enterNewGlobal();
    await click(buttonByText('취소', q('[data-overlay-footer-bar]')!));
    expect(q('[data-preset-editor-layout]')).toBeNull();
    expect(slot('aside')).not.toBeNull();
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('Esc = 목록으로(창은 닫지 않음)', async () => {
    await openWindow();
    await enterNewGlobal();
    await pressEscape();
    expect(q('[data-preset-editor-layout]')).toBeNull();
    expect(slot('toolbar')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  test('변경 뒤 ✕ = 미저장 확인 1회 → 확인하면 창 닫기', async () => {
    await openWindow();
    await enterNewGlobal();
    const nameInput = q('[data-preset-editor-col="left"] input[type="text"]') as HTMLInputElement;
    await typeIn(nameInput, '바뀐 이름');
    mockAppState.confirmAsync = jest.fn(async () => false);
    await click(q('button[aria-label="닫기"]')!);
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(q('[data-preset-editor-layout="frame"]')).not.toBeNull();
    mockAppState.confirmAsync = jest.fn(async () => true);
    await click(q('button[aria-label="닫기"]')!);
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
