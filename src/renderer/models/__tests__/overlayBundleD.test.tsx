// 오버레이 묶음 D(2026-11-14) 직접 만든 창 3개를 공용 ModalOverlay 로 흡수한 결과의 렌더 검사.
// 그림체 프리셋 편집(미저장 가드) · 즐겨찾기 추가/편집([삭제] = onDelete·미저장 가드·빈 칸이면 확정 안 함)
// · 작업 로그(0개면 비활성·[초기화] = clearLogs·✕ aria-label).
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { Simulate } from 'react-dom/test-utils';

const mockLogs: { taskLogs: any[]; clearLogs: jest.Mock } = { taskLogs: [], clearLogs: jest.fn() };
// backStack 에 올라온 닫기 콜백(Esc·뒤로 가기 경로) — 맨 위 항목을 부르면 Esc 와 같다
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
  taskQueueService: mockLogs,
  appUpdateNoticeService: {},
  backend: {},
  sessionService: {},
}));
const mockAppState: any = {
  pushMessage: jest.fn(),
  confirmAsync: jest.fn(async () => true),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));
jest.mock('../platform', () => ({ platform: {} }));
jest.mock('../TaskQueueService', () => ({}));
jest.mock('../MigrationService', () => ({ migrationService: {} }));
jest.mock('../PersistenceService', () => ({ persistService: {} }));
jest.mock('../legacyCleanup', () => ({ scanLegacyRemnants: jest.fn(), deleteLegacyRemnants: jest.fn() }));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));
jest.mock('../../componenets/PromptEditTextArea', () => () => null);
jest.mock('../../componenets/UtilComponents', () => ({ FileUploadBase64: () => null }));
jest.mock('../../backends/imageGen', () => ({
  Sampling: { KEulerAncestral: 'k_euler_ancestral' },
  NoiseSchedule: { Karras: 'karras' },
}));

import { BookmarkDialog } from '../../componenets/EmbeddedBrowser';
import { PresetEditModal } from '../../componenets/PresetEditModal';
import { TaskLogSection } from '../../componenets/ConfigSystemTab';

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  mockAppState.pushMessage = jest.fn();
  mockAppState.confirmAsync = jest.fn(async () => true);
  mockLogs.taskLogs = [];
  mockLogs.clearLogs = jest.fn();
  mockStack.length = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const q = (sel: string) => container.querySelector(sel) as HTMLElement | null;
const button = (text: string) =>
  Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === text) as HTMLButtonElement;
const closeX = () => container.querySelector('button[aria-label="닫기"]') as HTMLButtonElement;
const flush = () => act(async () => {});

describe('그림체 프리셋 편집(PresetEditModal) — 미저장 가드', () => {
  const renderPreset = async (onClose: jest.Mock) => {
    const adapter = { fetchProfile: jest.fn(async () => null), save: jest.fn(async () => {}) };
    await act(async () =>
      root.render(
        <PresetEditModal title="프리셋 편집" initialName="이름A" preset={{}} adapter={adapter} onClose={onClose} />,
      ),
    );
    return adapter;
  };

  test('변경 없으면 ✕ 는 묻지 않고 닫는다', async () => {
    const onClose = jest.fn();
    await renderPreset(onClose);
    await act(async () => Simulate.click(closeX()));
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('이름을 바꾸면 ✕·[취소]·Esc 모두 확인을 묻고, 거절하면 닫지 않고 확인하면 닫는다(한 번만 묻는다)', async () => {
    const onClose = jest.fn();
    await renderPreset(onClose);
    act(() => Simulate.change(container.querySelector('input')!, { target: { value: '이름B' } } as any));

    mockAppState.confirmAsync = jest.fn(async () => false);
    await act(async () => Simulate.click(closeX()));
    await flush();
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    await act(async () => Simulate.click(button('취소')));
    await flush();
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();

    mockAppState.confirmAsync = jest.fn(async () => true);
    expect(mockStack.length).toBe(1); // backStack 은 ModalOverlay 한 겹뿐(자체 useBackLayer 없음)
    await act(async () => mockStack[mockStack.length - 1]());
    await flush();
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1); // 이중 확인 없음(dirty 미전달)
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('[저장] 성공 뒤 닫기는 가드를 거치지 않는다', async () => {
    const onClose = jest.fn();
    const adapter = await renderPreset(onClose);
    act(() => Simulate.change(container.querySelector('input')!, { target: { value: '이름B' } } as any));
    await act(async () => Simulate.click(button('저장')));
    await flush();
    expect(adapter.save).toHaveBeenCalledTimes(1);
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('즐겨찾기 추가/편집(BookmarkDialog) — 미저장 가드', () => {
  test('편집 모드: [삭제] 는 onDelete', async () => {
    const onDelete = jest.fn();
    await act(async () =>
      root.render(
        <BookmarkDialog
          mode="edit"
          initialLabel="A"
          initialUrl="https://a"
          onConfirm={jest.fn()}
          onDelete={onDelete}
          onClose={jest.fn()}
        />,
      ),
    );
    act(() => Simulate.click(button('삭제')));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  test('바꾼 게 없으면 [취소]·✕ 는 묻지 않고 닫는다', async () => {
    const onClose = jest.fn();
    await act(async () =>
      root.render(<BookmarkDialog mode="edit" initialLabel="A" initialUrl="https://a" onConfirm={jest.fn()} onClose={onClose} />),
    );
    await act(async () => Simulate.click(button('취소')));
    await act(async () => Simulate.click(closeX()));
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test('이름을 바꾸면 [취소]·Esc 가 확인을 묻고, 거절하면 유지·확인하면 닫는다', async () => {
    const onClose = jest.fn();
    await act(async () =>
      root.render(<BookmarkDialog mode="edit" initialLabel="A" initialUrl="https://a" onConfirm={jest.fn()} onClose={onClose} />),
    );
    act(() => Simulate.change(container.querySelector('input')!, { target: { value: 'B' } } as any));
    mockAppState.confirmAsync = jest.fn(async () => false);
    await act(async () => Simulate.click(button('취소')));
    await flush();
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    mockAppState.confirmAsync = jest.fn(async () => true);
    expect(mockStack.length).toBe(1);
    await act(async () => mockStack[0]());
    await flush();
    expect(mockAppState.confirmAsync).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('빈 칸이면 [추가] 는 오류만 알리고 확정·닫기 안 함(M1 유지)', async () => {
    const onConfirm = jest.fn();
    const onClose = jest.fn();
    await act(async () =>
      root.render(<BookmarkDialog mode="add" initialLabel="" initialUrl="" onConfirm={onConfirm} onClose={onClose} />),
    );
    act(() => Simulate.click(button('추가')));
    expect(mockAppState.pushMessage).toHaveBeenCalledWith(expect.anything(), 'error');
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    const [labelInput, urlInput] = Array.from(container.querySelectorAll('input'));
    act(() => Simulate.change(labelInput, { target: { value: ' 이름 ' } } as any));
    act(() => Simulate.change(urlInput, { target: { value: ' https://x ' } } as any));
    act(() => Simulate.click(button('추가')));
    expect(onConfirm).toHaveBeenCalledWith('이름', 'https://x');
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled();
  });
});

describe('작업 로그(TaskLogSection)', () => {
  const open = async () => {
    await act(async () => root.render(<TaskLogSection />));
    expect(q('[data-modal-size]')).toBeNull(); // 열기 전에는 창 없음
    await act(async () => Simulate.click(button('작업 로그 보기')));
  };

  test('로그 0개: [다운로드]·[초기화] 비활성, ✕ 에 aria-label', async () => {
    await open();
    expect(button('다운로드').disabled).toBe(true);
    expect(button('초기화').disabled).toBe(true);
    expect(button('닫기').disabled).toBe(false);
    expect(closeX().getAttribute('aria-label')).toBe('닫기');
  });

  test('로그가 있으면 버튼 활성, [초기화] = clearLogs, [닫기]·✕ 로 닫힌다', async () => {
    mockLogs.taskLogs = [
      { timestamp: Date.now() - 1000, level: 'info', scene: 's1', message: '첫째' },
      { timestamp: Date.now(), level: 'error', scene: 's2', message: '둘째' },
    ];
    await open();
    expect(button('다운로드').disabled).toBe(false);
    act(() => Simulate.click(button('초기화')));
    expect(mockLogs.clearLogs).toHaveBeenCalledTimes(1);
    expect(mockAppState.confirmAsync).not.toHaveBeenCalled(); // 초기화 확인 없음(종전 그대로)
    act(() => Simulate.click(button('닫기')));
    expect(q('[data-modal-size]')).toBeNull();
    await act(async () => Simulate.click(button('작업 로그 보기')));
    await act(async () => Simulate.click(closeX()));
    expect(q('[data-modal-size]')).toBeNull();
  });
});
