// 설정 창(ConfigScreen) 테스트가 함께 쓰는 준비 코드. 가짜 모듈과 화면 조작 도우미를 여기 한 곳에 둔다.
// 이 파일을 불러오면 가짜 모듈이 먼저 걸리고 beforeEach/afterEach 가 등록된다(테스트 파일이 아니라 jest 가 직접 돌리지 않는다).
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

let mockMobile = false;
// 「사용자 지정」 이미지 편집기(Windows 전용, 2026-11-22) — 기본 false(종전 테스트는 Windows 가 아닌 것으로 본다)
let mockWindows = false;
const setWindows = (v: boolean) => {
  mockWindows = v;
};

// 가짜 config 저장소 — getConfig/setConfig 는 깊은 복사로 주고받아 실제 파일처럼 동작한다.
const store: { config: Record<string, any> } = { config: {} };
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const backend = {
  getConfig: jest.fn(async () => clone(store.config)),
  setConfig: jest.fn(async (c: Record<string, any>) => {
    store.config = clone(c);
  }),
  getDataRoot: jest.fn(async () => '/data-root'),
  selectDir: jest.fn(async (): Promise<string | undefined> => undefined),
  selectFile: jest.fn(async (_o?: any): Promise<string | undefined> => undefined),
  checkWritable: jest.fn(async (_folder: string) => ({ ok: true as boolean, code: undefined as string | undefined })),
  listFilesWithStats: jest.fn(async () => []),
  getRuntimeDiag: jest.fn(async () => ({ cpus: 8, uvThreadpool: 8 })),
  openWebPage: jest.fn(),
  deleteDir: jest.fn(async () => {}),
};

const PROFILES = [
  { id: 'p1', name: '주 계정' },
  { id: 'p2', name: '보조 계정' },
];
const login = Object.assign(new EventTarget(), {
  loggedIn: true,
  activeProfileId: 'p1',
  boostWarningAccepted: false,
  listTokenProfiles: jest.fn(() => PROFILES.map((p) => ({ ...p }))),
  loadTokenProfiles: jest.fn(async () => {}),
  getBoostParticipantPreview: jest.fn(async () => ({ activeName: '주 계정', names: ['보조 계정'] })),
  accountSwitchBlockedReason: jest.fn((): string | undefined => undefined),
  loginWithToken: jest.fn(async () => {}),
  saveToken: jest.fn(async () => {}),
  activateTokenProfile: jest.fn(async () => 'valid'),
  renameTokenProfile: jest.fn(async () => {}),
  deleteTokenProfile: jest.fn(async () => {}),
  checkTokenProfileUsages: jest.fn(async () => []),
});
const queue = Object.assign(new EventTarget(), {
  taskLogs: [] as any[],
  isRunning: jest.fn(() => false),
  clearLogs: jest.fn(),
});
const localAI = Object.assign(new EventTarget(), {
  ready: false,
  downloading: false,
  download: jest.fn(),
  modelChanged: jest.fn(),
});
const session = { configChanged: jest.fn() };
// 「할당량 경고 끄기」은 실제 OpusUsageService(setQuiet = 최신 config 를 읽어 합쳐 즉시 저장)를 가짜 backend 로 쓴다.
const { OpusUsageService } = jest.requireActual('../../OpusUsageService');
const usage = new OpusUsageService({ getOpusUsageStatus: async () => undefined, getConfig: backend.getConfig, setConfig: backend.setConfig });

jest.mock('../..', () => ({
  get isMobile() {
    return mockMobile;
  },
  backend,
  loginService: login,
  taskQueueService: queue,
  localAIService: localAI,
  sessionService: session,
  opusUsageService: usage,
  imageService: { cache: { cache: new Map() }, refreshBatch: jest.fn(async () => {}), getImageDir: () => '/img' },
  appUpdateNoticeService: { checkForUpdate: jest.fn(), dismissVersion: jest.fn(), current: '0.0.0' },
  // 저장 경로 탭 「이미지 다운로드」 구획(2026-11-19) — 값은 서비스가 즉시 저장, 여기서는 표시만 본다
  imageDownloadService: {
    settings: { autoNumbering: true, overwriteExisting: false, includeTimestamp: false, lastSavePath: 'D:/Dl' },
    changeSavePath: jest.fn(async () => undefined),
    updateSettings: jest.fn(async () => {}),
  },
}));

const dialogs: any[] = [];
const appState: Record<string, any> = {};
const resetAppState = () => {
  for (const k of Object.keys(appState)) delete appState[k];
  Object.assign(appState, {
    curSession: undefined,
    fullWordAutoComplete: false,
    saveLocationFallback: false,
    uiLayoutTemplate: 'classic',
    uiCompanionSlots: {},
    dialogs: [],
    pushMessage: jest.fn(),
    pushDialog: jest.fn((d: any) => {
      dialogs.push(d);
    }),
    pushDialogAsync: jest.fn(async () => undefined),
    // 부스트 켜기 경고 창: 「다시 보지 않음」을 체크하고 확인한 것으로 처리
    confirmAsync: jest.fn(async (opts: any) => {
      opts?.confirmCheck?.onChange(true);
      return true;
    }),
    recoverProjectImages: jest.fn(),
    incrementModalOverlay: jest.fn(),
    decrementModalOverlay: jest.fn(),
  });
};
resetAppState();
jest.mock('../../AppService', () => ({ appState }));
jest.mock('@capacitor/app', () => ({ App: { addListener: jest.fn(), minimizeApp: jest.fn() } }));
// platform 은 window.electron 유무로 모듈 평가 때 고정된다 — 테스트별 PC/모바일 전환에 맞춰 필요한 값만 덮는다.
jest.mock('../../platform', () => {
  const actual = jest.requireActual('../../platform');
  const platform = new Proxy(actual.platform, {
    get(target: any, key: string) {
      if (key === 'isMobile') return mockMobile;
      if (key === 'isLinux') return false;
      if (key === 'supportsRemoveBg') return !mockMobile;
      if (key === 'maxImageConcurrency') return mockMobile ? 2 : 8;
      if (key === 'supportsCustomImageEditor') return mockWindows && !mockMobile;
      return target[key];
    },
  });
  return { ...actual, platform };
});
jest.mock('../../MigrationService', () => ({ migrationService: { readDiagStatus: jest.fn(async () => null) } }));
jest.mock('../../PersistenceService', () => ({ persistService: {} }));
jest.mock('../../legacyCleanup', () => ({ scanLegacyRemnants: jest.fn(), deleteLegacyRemnants: jest.fn() }));
// 실제 단축키 서비스(localStorage 저장)를 쓰되, 모듈 평가 때 설치되는 전역 keydown 처리기는 뗀다.
jest.mock('../../KeyboardShortcutService', () => {
  const actual = jest.requireActual('../../KeyboardShortcutService');
  actual.keyboardShortcutService?.uninstall();
  return actual;
});
const driveProps: { current: any } = { current: undefined };
jest.mock('../../../componenets/DriveSettingsTab', () => (props: any) => {
  driveProps.current = props;
  return (
    <div>
      <span>드라이브 탭(모킹)</span>
      <button onClick={() => props.setSyncFolder('/sync-folder')}>동기화 폴더 지정(모킹)</button>
    </div>
  );
});
// CompanionDnd 는 react-dnd(ESM)를 끌어와 jest 가 읽지 못한다 — ConfigScreen 이 쓰는 applyCompanionSlots 만
// 실제와 같은 본문(appState 반영 + 최신 config 병합 즉시 저장)으로 대신한다.
jest.mock('../../../componenets/CompanionDnd', () => ({
  applyCompanionSlots: async (next: Record<string, string[]>) => {
    appState.uiCompanionSlots = next;
    const config = await backend.getConfig();
    await backend.setConfig({ ...config, uiCompanionSlots: next });
  },
}));
jest.mock('../../../componenets/StorageDiagnostics', () => ({
  StorageDiagnosticsSection: () => <div>저장소 진단(모킹)</div>,
}));

import ConfigScreen from '../../../componenets/ConfigScreen';
import { keyboardShortcutService } from '../../KeyboardShortcutService';
import { normalizeV2Parts } from '../../mobileV2';
import { withRequestDelaySettings } from '../../requestTiming';
import { backStackService } from '../../BackStackService';

const INITIAL_CONFIG = {
  saveLocation: '/data',
  imageEditor: 'gimp',
  useCUDA: false,
  removeBgQuality: 'normal',
  refreshImage: false,
  autoConvertWebp: false,
  autoConvertWebpQuality: 80,
  whiteMode: false,
  useLocalBgRemoval: false,
  requestDelayMs: 2000,
  requestDelayJitterMs: 500,
  classicSceneCard: false,
  legacyProjectMode: false,
  legacySceneEditor: false,
  legacyWorkflowMode: false,
  sceneToolbarLegacyText: false,
  storageWriteGuard: true,
  exportConcurrency: 3,
  trueDark: false,
  uiTheme: {},
  uiToolbar: {},
  quickMenuButton: false,
  uiLayoutTemplate: 'classic',
  uiPresetIconRow: false,
  uiFloatViewMode: 'cover',
  uiFont: 'system',
  uiClassicFinish: false,
  uiPillButtons: false,
  allowDuplicateProjectOpen: false,
  promptWeightSpacingFix: true,
  multiTokenAutoRotate: false,
  multiTokenRotateWarningPercent: 10,
  multiTokenRotateTargetPercent: 25,
  multiTokenBalanceRotate: false,
  multiTokenRotateBalancePercent: 80,
  boostMode: 'off',
  boostAccountScope: 'free',
  boostVariantTasks: false,
  opusUsageQuiet: false,
  // 화면이 다루지 않는 키 — 저장 때 ...old 로 그대로 이어져야 한다
  uiLayoutSlots: { history: 'left' },
  genWidget: { x: 10 },
  uiCompanionSlots: { 'preset-row': ['vibe'] },
  modelVersion: 'v5',
  unrelatedKey: 'keep-me',
  // 이미지 다운로드 설정(2026-11-19 저장 경로 탭으로 이전, 서비스가 즉시 저장) — 「저장」이 덮어쓰거나 지우지 않는다
  downloadSettings: { autoNumbering: true, overwriteExisting: false, includeTimestamp: false, lastSavePath: 'D:/Dl', defaultPrefix: 'p' },
};

// 아무것도 바꾸지 않고 「저장」했을 때 setConfig 인자(현재 HEAD 동작 그대로).
const BASE_SAVE = {
  ...INITIAL_CONFIG,
  modelType: 'quality',
  ...withRequestDelaySettings({}, 2000, 500),
  requestDelayWarningDismissed: undefined,
  defaultExportFolder: undefined,
  syncFolder: undefined,
  uiThemePresets: undefined,
  quickMenu: undefined,
  uiMobileV2Parts: normalizeV2Parts(undefined),
  // 버튼 이름 표시(2026-11-18) — 저장값이 없으면 켬으로 읽어 그대로 저장한다
  uiToolbarButtonNames: true,
};

// ConfigScreen 은 8개 탭을 늘 함께 렌더해 한 번 그리는 데 수백 ms 가 든다 — 전체 병렬 실행 중 기본 5초 제한에
// 걸리지 않도록 여유를 둔다(실제 소요는 케이스당 0.2~1.2초).
jest.setTimeout(20000);

// PC 는 왼쪽 세로 탭(2026-11-11 오버레이 묶음 1) — 「저장경로」 축약을 「저장 경로」로 풀었고 2026-11-22 「저장·이미지」로 바꿨다(모바일엔 이 탭 없음).
const PC_TABS = ['로그인', '테마', '레이아웃', '저장·이미지', '드라이브', '시스템', '커스텀', '단축키'];
const DIRTY_BADGE = '저장 안 된 변경';

let root: Root;
let container: HTMLDivElement;
let onSave: jest.Mock;
let onClose: jest.Mock;

beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => {
  jest.clearAllMocks();
  mockMobile = false;
  mockWindows = false;
  store.config = clone(INITIAL_CONFIG);
  dialogs.length = 0;
  driveProps.current = undefined;
  resetAppState();
  login.boostWarningAccepted = false;
  usage.quiet = false;
  usage.quietLoaded = false;
  localStorage.clear();
  keyboardShortcutService.resetToDefaults();
  onSave = jest.fn();
  onClose = jest.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
async function open(mobile = false) {
  mockMobile = mobile;
  await act(async () => root.render(<ConfigScreen onSave={onSave} onClose={onClose} />));
  await flush();
  await flush();
}
// 탭 본문 칸 — 모든 탭이 같은 grid 칸에 늘 마운트되고 visibility 로만 전환된다(부모 골격, 분리 후에도 불변).
const panels = () =>
  Array.from(container.querySelectorAll<HTMLElement>('div')).filter(
    (d) => d.style.gridRow === '1' && d.style.gridColumn === '1',
  );
const outsidePanels = (el: Element) => !panels().some((p) => p.contains(el));
const tabButtons = () =>
  Array.from(container.querySelectorAll('button')).filter(
    // ✕(aria-label 닫기)·바닥줄 [저장][닫기](PC 2026-11-11) 는 탭이 아니다
    (b) => outsidePanels(b) && b.getAttribute('aria-label') !== '닫기' && b.textContent !== '저장' && b.textContent !== '닫기',
  );
const tabLabels = () => tabButtons().map((b) => b.textContent);
const saveButton = () =>
  Array.from(container.querySelectorAll('button')).find((b) => outsidePanels(b) && b.textContent === '저장')!;
const dirty = () => (container.textContent ?? '').includes(DIRTY_BADGE);
async function selectTab(label: string) {
  const button = tabButtons().find((b) => b.textContent === label);
  if (!button) throw new Error(`탭 없음: ${label}`);
  await act(async () => button.click());
  const idx = tabLabels().indexOf(label);
  return panels()[idx];
}
const input = (id: string) => {
  const el = container.querySelector<HTMLInputElement>(`#${id}`);
  if (!el) throw new Error(`입력 없음: #${id}`);
  return el;
};
async function click(el: HTMLElement) {
  await act(async () => el.click());
  await flush();
}
const buttonByText = (scope: HTMLElement, text: string) => {
  const b = Array.from(scope.querySelectorAll('button')).find((x) => (x.textContent ?? '').trim() === text);
  if (!b) throw new Error(`버튼 없음: ${text}`);
  return b as HTMLButtonElement;
};
const radioByLabel = (scope: HTMLElement, text: string) => {
  const span = Array.from(scope.querySelectorAll('label span')).find((s) => s.textContent === text);
  const radio = span?.closest('label')?.querySelector<HTMLInputElement>('input[type="radio"]');
  if (!radio) throw new Error(`라디오 없음: ${text}`);
  return radio;
};
async function pickZoom(value: string) {
  const select = input('cfgUiZoom') as unknown as HTMLSelectElement;
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
}
async function save() {
  const before = backend.setConfig.mock.calls.length;
  await click(saveButton());
  expect(backend.setConfig.mock.calls.length).toBe(before + 1);
  return backend.setConfig.mock.calls[backend.setConfig.mock.calls.length - 1][0];
}

// ─── 1-c. 미저장 가드(2026-11-12 H3 A안): ✕·바닥 [닫기]·바깥 클릭·뒤로 가기 = 같은 닫기 요청, [저장] 뒤엔 묻지 않음 ───

const closeX = () => container.querySelector<HTMLButtonElement>('button[aria-label="닫기"]')!;
const pcFooterClose = () =>
  buttonByText(container.querySelector('[data-modal-slot="footer"]') as HTMLElement, '닫기');
// 변경 하나 만들기(커스텀 탭 「클래식 씬 카드」 토글 — PC·모바일 공통)
async function makeDirty() {
  await click(input('cfgClassicScene'));
  expect(dirty()).toBe(true);
}
const backPress = () => act(async () => backStackService.handleBack());

export {
  backend,
  store,
  clone,
  login,
  queue,
  localAI,
  session,
  usage,
  dialogs,
  appState,
  driveProps,
  INITIAL_CONFIG,
  BASE_SAVE,
  PC_TABS,
  root,
  container,
  onSave,
  onClose,
  flush,
  open,
  panels,
  tabButtons,
  tabLabels,
  saveButton,
  dirty,
  selectTab,
  input,
  click,
  buttonByText,
  radioByLabel,
  pickZoom,
  save,
  closeX,
  pcFooterClose,
  makeDirty,
  backPress,
  setWindows,
  keyboardShortcutService,
};
