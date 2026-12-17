// 오버레이 A2(2026-11-12) 아티스트 태깅 창 — 렌더 검사.
// 분석 결과가 각 칸에 들어가는지, 「모두 복사」·[전체 복사]의 복사 형식, 모델 전환.
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

const mockEnv = { mobile: false };
const mockResults: { artists: any[]; wd: any } = { artists: [], wd: null };

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
const mockService: any = {
  installed: { kaloscope: true, 'wd-swinv2': true, 'wd-eva02': true },
  wdModel: 'wd-swinv2',
  downloading: null,
  downloadPercent: 0,
  statsModels: jest.fn(),
  setWdModel: jest.fn(async (m: string) => {
    mockService.wdModel = m;
  }),
  analyzeArtists: jest.fn(async () => mockResults.artists),
  analyzeWd: jest.fn(async () => mockResults.wd),
  download: jest.fn(async () => undefined),
};
jest.mock('../index', () => ({
  get isMobile() {
    return mockEnv.mobile;
  },
  artistTagService: mockService,
}));
jest.mock('../ArtistTagService', () => ({
  ARTIST_MODELS: {
    kaloscope: { sizeText: '1MB' },
    'wd-swinv2': { sizeText: '1MB' },
    'wd-eva02': { sizeText: '1MB' },
  },
}));
const mockAppState: any = {
  pushMessage: jest.fn(),
  pushDialog: jest.fn(),
  confirmAsync: jest.fn(),
  incrementModalOverlay: jest.fn(),
  decrementModalOverlay: jest.fn(),
};
jest.mock('../AppService', () => ({ appState: mockAppState }));

import ArtistTagModal from '../../componenets/ArtistTagModal';

let root: Root;
let container: HTMLDivElement;
const writeText = jest.fn(async () => undefined);
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
beforeEach(() => {
  jest.clearAllMocks();
  mockEnv.mobile = false;
  mockService.wdModel = 'wd-swinv2';
  mockResults.artists = [
    { tag: 'artist_a', score: 0.9 },
    { tag: 'artist_b', score: 0.05 },
  ];
  mockResults.wd = {
    rating: [],
    character: [{ tag: 'hatsune_miku', score: 0.95 }],
    general: [
      { tag: '1girl', score: 0.99 },
      { tag: 'long_hair', score: 0.8 },
      { tag: 'smile', score: 0.4 },
    ],
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const q = <T extends Element = HTMLElement>(sel: string) => container.querySelector<T>(sel);
const buttonByText = (text: string, scope: Element | null = container) =>
  Array.from(scope?.querySelectorAll('button') ?? []).find(
    (b) => (b.textContent ?? '').trim() === text,
  ) as HTMLButtonElement | undefined;

const renderModal = async () => {
  await act(async () => root.render(<ArtistTagModal isOpen onClose={jest.fn()} />));
};

// 클립보드 붙여넣기로 이미지를 넣는다(FileReader 비동기 완료까지 기다림)
const pasteImage = async () => {
  const file = new File([new Uint8Array([1, 2, 3])], 'a.png', { type: 'image/png' });
  const ev: any = new Event('paste');
  ev.clipboardData = { items: [{ type: 'image/png', getAsFile: () => file }] };
  await act(async () => {
    window.dispatchEvent(ev);
    await new Promise((r) => setTimeout(r, 30));
  });
};

const analyzeNow = async () => {
  await pasteImage();
  const btn = buttonByText('분석');
  expect(btn?.disabled).toBe(false);
  await act(async () => {
    btn!.click();
    await new Promise((r) => setTimeout(r, 0));
  });
};

describe('PC — 왼쪽 결과 열', () => {
  test('분석 뒤 결과가 각 칸에 들어간다', async () => {
    await renderModal();
    await analyzeNow();
    const areas = Array.from(container.querySelectorAll('textarea'));
    expect(areas).toHaveLength(2);
    expect(areas[0].value).toBe('artist:artist a, artist:artist b');
    expect(areas[1].value).toBe('1girl, long hair, smile');
  });

  test('「모두 복사」는 카드 머리(제목 옆)에 있고 종전 형식으로 복사', async () => {
    await renderModal();
    await analyzeNow();
    const head = q('[data-artist-tag-card="artist"]')?.firstElementChild ?? null;
    const copy = buttonByText('모두 복사', head);
    expect(copy).toBeTruthy();
    await act(async () => copy!.click());
    expect(writeText).toHaveBeenCalledWith('artist:artist a, artist:artist b');
  });
});

describe('PC — 오른쪽 열 = 입력 → 설정 → 실행 → 요약', () => {
  test('모델 전환은 종전 동작(setWdModel + WD 결과 비움)', async () => {
    await renderModal();
    await analyzeNow();
    await act(async () => buttonByText('EVA02 (정밀)')!.click());
    expect(mockService.setWdModel).toHaveBeenCalledWith('wd-eva02');
    expect(q('[data-artist-tag-card="general"]')?.querySelector('textarea')).toBeNull();
  });

  test('결과 없으면 요약 숨김, 분석 뒤 [전체 복사]', async () => {
    await renderModal();
    expect(q('[data-artist-tag-summary]')).toBeNull();
    await analyzeNow();
    const sum = q('[data-artist-tag-summary]');
    await act(async () => buttonByText('전체 복사', sum)!.click());
    expect(writeText).toHaveBeenCalledWith(
      'artist:artist a, artist:artist b, hatsune miku, 1girl, long hair, smile',
    );
  });

  test('전체 복사는 빈 결과를 건너뛴다(캐릭터 없음)', async () => {
    mockResults.wd.character = [];
    await renderModal();
    await analyzeNow();
    await act(async () => buttonByText('전체 복사', q('[data-artist-tag-summary]'))!.click());
    expect(writeText).toHaveBeenCalledWith('artist:artist a, artist:artist b, 1girl, long hair, smile');
  });
});
