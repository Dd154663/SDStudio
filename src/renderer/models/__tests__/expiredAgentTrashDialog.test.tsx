// AI 에이전트 덩어리 1 파트 1-4 — 에이전트가 휴지통에 넣은 씬의 화면 표시와 30일 확인 창.
//  · 씬 휴지통: 에이전트 줄 = 회색 「에이전트」 이름표 + 아랫줄 끝 「 · 자동 정리 안 함(30일 뒤 확인)」, 사람 줄은 예전 글자 그대로
//  · 확인 창: 만료 프로젝트 목록이 있으면 그리지 않음(Esc 삼키기도 없음) → 비면 다시 읽고 그림 → 남은 것이 없으면 그리지 않음,
//    창 안 확인 뒤에만 영구 삭제, 미루기, 실패 안내, Esc 로 닫히지 않음, 이미지 항목은 무시
//  · 시작 때 채우는 자리(SessionService 사전 로드): 조회 실패 때 목록을 채우지 않음(소스 검사)
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import * as fs from 'fs';
import * as path from 'path';

const mockTrash: any = {
  scenes: [] as any[],
  getDeletedScenes: jest.fn((_p: string) => mockTrash.scenes),
  permanentlyDeleteScene: jest.fn(async () => undefined),
  getExpiredAgentTrash: jest.fn(async () => ({ scenes: [], images: [] })),
  deferAgentTrash: jest.fn(async () => 0),
  getDeletedProjects: jest.fn(async () => []),
  deferProjects: jest.fn(async () => undefined),
  permanentlyDeleteProject: jest.fn(async () => undefined),
};

jest.mock('@capacitor/app', () => ({
  App: { addListener: jest.fn(), minimizeApp: jest.fn() },
}));
jest.mock('../index', () => ({
  isMobile: false,
  get trashService() {
    return mockTrash;
  },
}));
jest.mock('../AppService', () => {
  const { observable } = require('mobx');
  return {
    appState: observable({
      curSession: { name: 'p' },
      pendingExpiredProjects: [],
      pendingExpiredAgentScenes: [],
      pushMessage() {},
      pushDialog() {},
      setProgressDialog() {},
      incrementModalOverlay() {},
      decrementModalOverlay() {},
    }),
  };
});
jest.mock('../TrashService', () => ({
  IMAGE_RETENTION_DAYS: 3,
  SCENE_RETENTION_DAYS: 14,
  PROJECT_RETENTION_DAYS: 30,
}));
jest.mock('../deleteUndo', () => ({ restoreSceneFromTrashRecorded: jest.fn() }));
jest.mock('../../componenets/ActionIcon', () => ({ ActionIcon: () => null }));

import { runInAction } from 'mobx';
import { appState } from '../AppService';
import { backStackService } from '../BackStackService';
import { deleteConfirmText } from '../deleteFlowRules';
import { AGENT_TRASH_RETENTION_DAYS } from '../agentTrashMark';
import { SceneTrashView, formatTrashDate } from '../../componenets/TrashViews';
import ExpiredProjectsDialog from '../../componenets/ExpiredProjectsDialog';
import ExpiredAgentTrashDialog from '../../componenets/ExpiredAgentTrashDialog';

const DAY = 24 * 60 * 60 * 1000;
const state = appState as any;

let root: Root;
let container: HTMLDivElement;
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockTrash.scenes = [];
  mockTrash.getExpiredAgentTrash.mockImplementation(async () => ({ scenes: [], images: [] }));
  mockTrash.permanentlyDeleteScene.mockImplementation(async () => undefined);
  mockTrash.deferAgentTrash.mockImplementation(async () => 0);
  runInAction(() => {
    state.pendingExpiredProjects = [];
    state.pendingExpiredAgentScenes = [];
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const buttonByText = (text: string) =>
  Array.from(container.querySelectorAll('button')).find(
    (b) => (b.textContent ?? '').trim() === text,
  ) as HTMLButtonElement | undefined;
const click = async (el: Element | undefined | null) => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};
const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};
const pressEsc = async () => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
};
const agentDialog = () => container.querySelector('[data-agent-trash-dialog]');
const rowsText = () =>
  Array.from(container.querySelectorAll('[data-agent-trash-row]')).map((r) => (r.textContent ?? '').trim());

const T0 = Date.now() - 31 * DAY;
const sceneA = { project: 'P', slot: 'A', type: 'scene' as const, at: T0, due: T0 + 30 * DAY };
const sceneB = { project: 'Q', slot: 'B', type: 'inpaint' as const, at: T0, due: T0 + 30 * DAY };
const imageX = { project: 'P', root: 'outs', scene: 'S', inTrashedScene: true, filename: 'x.png', at: T0, due: T0 + 30 * DAY };

describe('씬 휴지통 — 에이전트가 넣은 씬의 표시', () => {
  test('에이전트 줄 = 회색 이름표 + 아랫줄 끝 안내, 사람 줄은 예전 글자 그대로, 겹침 이름표와 나란히', async () => {
    mockTrash.scenes = [
      { name: 'A', type: 'scene', deletedAt: 3 },
      { name: 'B', type: 'scene', deletedAt: 2, byAgent: true },
      { name: 'C (삭제 2)', type: 'inpaint', deletedAt: 1, originalName: 'C', byAgent: true },
    ];
    await act(async () => root.render(<SceneTrashView projectName="p" onClose={jest.fn()} />));
    const rows = Array.from(container.querySelectorAll('[data-trash-list] > div'));
    expect(rows).toHaveLength(3);
    const [human, agent, both] = rows;
    const title = (r: Element) => r.querySelector('.font-bold')!;
    const sub = (r: Element) => r.querySelector('.text-sm.text-faint')!.textContent;

    // 사람 줄 — 이름표 없음, 아랫줄은 예전 그대로
    expect(title(human).textContent).toBe('🖼️ A');
    expect(human.querySelector('.back-gray')).toBeNull();
    expect(sub(human)).toBe(`일반 씬 · ${formatTrashDate(3)}`);

    // 에이전트 줄
    const gray = title(agent).querySelector('.back-gray')!;
    expect(gray.textContent).toBe('에이전트');
    expect(title(agent).textContent).toBe('🖼️ B에이전트');
    expect(sub(agent)).toBe(`일반 씬 · ${formatTrashDate(2)} · 자동 정리 안 함(${AGENT_TRASH_RETENTION_DAYS}일 뒤 확인)`);
    expect(AGENT_TRASH_RETENTION_DAYS).toBe(30);

    // 같은 이름 겹침(sky) + 에이전트(gray) — 원래 이름 뒤에 sky, 그다음 gray
    const badges = Array.from(title(both).querySelectorAll('span')).map((s) => [s.className.split(' ')[0], s.textContent]);
    expect(badges).toEqual([
      ['back-sky', '(삭제 2)'],
      ['back-gray', '에이전트'],
    ]);
    expect(sub(both)).toBe(
      `인페인트 씬 · ${formatTrashDate(1)} · 복원하면 「C (삭제 2)」 이름으로 돌아옵니다 · 자동 정리 안 함(30일 뒤 확인)`,
    );
  });
});

describe('30일 확인 창 — 프로젝트 만료 창과 겹치지 않게', () => {
  const renderBoth = async () => {
    await act(async () =>
      root.render(
        <>
          <ExpiredProjectsDialog />
          <ExpiredAgentTrashDialog />
        </>,
      ),
    );
    await flush();
  };

  test('프로젝트 목록이 있으면 그리지 않고 Esc 삼키기도 하나뿐 → 비면 다시 읽어 남은 것만 그림', async () => {
    runInAction(() => {
      state.pendingExpiredProjects = [{ name: 'Old', deletedAt: T0 }];
      state.pendingExpiredAgentScenes = [sceneA, sceneB];
    });
    // 프로젝트를 영구 삭제하면 그 안의 씬 기록도 사라지므로, 다시 읽은 목록에는 Q 의 씬만 남는다
    mockTrash.getExpiredAgentTrash.mockImplementation(async () => ({ scenes: [sceneB], images: [] }));
    await renderBoth();
    expect(container.textContent).toContain('만료된 프로젝트 정리');
    expect(agentDialog()).toBeNull();
    expect(mockTrash.getExpiredAgentTrash).not.toHaveBeenCalled();
    expect(backStackService.size).toBe(1); // 프로젝트 창의 것만

    await click(buttonByText('모두 미루기')); // 프로젝트 창의 [모두 미루기]
    await flush();
    expect(state.pendingExpiredProjects).toHaveLength(0);
    expect(mockTrash.getExpiredAgentTrash).toHaveBeenCalledTimes(1);
    expect(agentDialog()).not.toBeNull();
    expect(container.textContent).not.toContain('만료된 프로젝트 정리');
    expect(rowsText()).toHaveLength(1);
    expect(rowsText()[0]).toContain('Q / B');
    expect(backStackService.size).toBe(1); // 에이전트 창의 것만
  });

  test('다시 읽어 남은 것이 없으면 그리지 않고 목록을 비운다', async () => {
    runInAction(() => {
      state.pendingExpiredProjects = [{ name: 'Old', deletedAt: T0 }];
      state.pendingExpiredAgentScenes = [sceneA];
    });
    await renderBoth();
    await click(buttonByText('모두 미루기'));
    await flush();
    expect(mockTrash.getExpiredAgentTrash).toHaveBeenCalledTimes(1);
    expect(agentDialog()).toBeNull();
    expect(state.pendingExpiredAgentScenes).toHaveLength(0);
    expect(backStackService.size).toBe(0);
  });

  test('에이전트 것만 있으면 바로 — 다시 읽는 동안은 아무것도 그리지 않음(번쩍임 없음), 이미지 항목은 무시', async () => {
    let resolve!: (v: any) => void;
    mockTrash.getExpiredAgentTrash.mockImplementation(() => new Promise((r) => (resolve = r)));
    runInAction(() => {
      state.pendingExpiredAgentScenes = [sceneA];
    });
    await act(async () => root.render(<ExpiredAgentTrashDialog />));
    expect(mockTrash.getExpiredAgentTrash).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe('');
    expect(backStackService.size).toBe(0);
    await act(async () => resolve({ scenes: [sceneA], images: [imageX] }));
    expect(agentDialog()).not.toBeNull();
    expect(container.textContent).toContain('에이전트가 휴지통에 넣은 씬 정리');
    expect(container.textContent).toContain('에이전트가 휴지통에 넣은 지 30일이 지난 씬입니다.');
    expect(container.textContent).toContain('영구 삭제하거나 30일 미룰 수 있습니다.');
    expect(rowsText()).toHaveLength(1);
    expect(rowsText()[0]).toContain('P / A');
    expect(rowsText()[0]).toMatch(/\(31일 경과\)$/);
    expect(container.textContent).not.toContain('x.png');
    expect(backStackService.size).toBe(1);
  });

  test('다시 읽기가 실패하면 그리지 않는다', async () => {
    mockTrash.getExpiredAgentTrash.mockImplementation(async () => {
      throw new Error('io');
    });
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    runInAction(() => {
      state.pendingExpiredAgentScenes = [sceneA];
    });
    await act(async () => root.render(<ExpiredAgentTrashDialog />));
    await flush();
    expect(agentDialog()).toBeNull();
    expect(state.pendingExpiredAgentScenes).toHaveLength(0);
    err.mockRestore();
  });
});

describe('30일 확인 창 — 단추', () => {
  const renderAgent = async (scenes: any[]) => {
    mockTrash.getExpiredAgentTrash.mockImplementation(async () => ({ scenes, images: [] }));
    runInAction(() => {
      state.pendingExpiredAgentScenes = scenes;
    });
    await act(async () => root.render(<ExpiredAgentTrashDialog />));
    await flush();
  };

  test('단추 넷, 원래 이름은 씬 휴지통처럼(원래 이름 + 보조 표기)', async () => {
    mockTrash.scenes = [{ name: 'C (삭제 2)', type: 'scene', deletedAt: T0, originalName: 'C', byAgent: true }];
    await renderAgent([{ ...sceneA, slot: 'C (삭제 2)' }]);
    expect(Array.from(container.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      '선택 영구 삭제',
      '모두 영구 삭제',
      '선택 미루기',
      '모두 미루기',
    ]);
    const row = container.querySelector('[data-agent-trash-row]')!;
    expect(row.querySelector('.back-sky')!.textContent).toBe('(삭제 2)');
    expect(row.textContent).toContain('P / C(삭제 2)');
  });

  test('전체 선택 → 선택 영구 삭제: 창 안 확인 뒤에만 permanentlyDeleteScene, 확인 중 Esc 는 확인만 취소', async () => {
    await renderAgent([sceneA, sceneB]);
    expect(buttonByText('선택 영구 삭제')!.disabled).toBe(true);
    const all = container.querySelector<HTMLInputElement>('label input[type="checkbox"]')!;
    await click(all);
    expect(container.textContent).toContain('전체 선택 (2/2)');
    await click(buttonByText('선택 영구 삭제'));
    const confirm = container.querySelector('[data-agent-trash-confirm]')!;
    const expected = deleteConfirmText({ kind: 'scene', count: 2, outcome: 'permanent' });
    expect(confirm.textContent).toContain(expected.text.split('\n')[0]);
    expect(mockTrash.permanentlyDeleteScene).not.toHaveBeenCalled();

    // 확인 줄이 떠 있을 때 Esc = 확인만 취소, 창은 그대로
    await pressEsc();
    expect(container.querySelector('[data-agent-trash-confirm]')).toBeNull();
    expect(agentDialog()).not.toBeNull();

    await click(buttonByText('선택 영구 삭제'));
    await click(buttonByText(expected.confirmText));
    expect(mockTrash.permanentlyDeleteScene.mock.calls).toEqual([
      ['P', 'A', 'scene'],
      ['Q', 'B', 'inpaint'],
    ]);
    expect(agentDialog()).toBeNull();
    expect(state.pendingExpiredAgentScenes).toHaveLength(0);
  });

  test('지우기 직전에 다시 확인 — 그사이 없어졌거나 다른 기록으로 바뀐 것은 지우지 않고 목록에서만 뺀다', async () => {
    await renderAgent([sceneA, sceneB]);
    // 목록을 읽은 뒤: A 는 다른 창에서 정리되고 같은 이름의 다른 기록(넣은 시각이 다름)이 들어옴, B 는 그대로
    mockTrash.getExpiredAgentTrash.mockImplementation(async () => ({
      scenes: [{ ...sceneA, at: sceneA.at + 1 }, sceneB],
      images: [],
    }));
    const expected = deleteConfirmText({ kind: 'scene', count: 2, outcome: 'permanent' });
    await click(buttonByText('모두 영구 삭제'));
    await click(buttonByText(expected.confirmText));
    expect(mockTrash.permanentlyDeleteScene.mock.calls).toEqual([['Q', 'B', 'inpaint']]);
    expect(state.pendingExpiredAgentScenes).toHaveLength(0);
  });

  test('지우기 직전 확인을 못 하면 하나도 지우지 않고 창 안에 알린다', async () => {
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderAgent([sceneA]);
    mockTrash.getExpiredAgentTrash.mockImplementation(async () => {
      throw new Error('읽기 실패');
    });
    const expected = deleteConfirmText({ kind: 'scene', count: 1, outcome: 'permanent' });
    await click(buttonByText('모두 영구 삭제'));
    await click(buttonByText(expected.confirmText));
    expect(mockTrash.permanentlyDeleteScene).not.toHaveBeenCalled();
    expect(container.textContent).toContain('다시 확인하지 못해 지우지 않았습니다');
    expect(state.pendingExpiredAgentScenes).toHaveLength(1);
    err.mockRestore();
  });

  test('모두 미루기 = deferAgentTrash(씬만), 창이 닫힌다', async () => {
    await renderAgent([sceneA, sceneB]);
    await click(buttonByText('모두 미루기'));
    expect(mockTrash.deferAgentTrash).toHaveBeenCalledWith({
      scenes: [
        { project: 'P', slot: 'A' },
        { project: 'Q', slot: 'B' },
      ],
    });
    expect(mockTrash.permanentlyDeleteScene).not.toHaveBeenCalled();
    expect(agentDialog()).toBeNull();
  });

  test('영구 삭제 실패는 창 안에 안내, 실패한 줄은 남는다', async () => {
    mockTrash.permanentlyDeleteScene.mockImplementation(async (_p: string, slot: string) => {
      if (slot === 'B') throw new Error('잠김');
    });
    await renderAgent([sceneA, sceneB]);
    await click(buttonByText('모두 영구 삭제'));
    await click(buttonByText('영구 삭제'));
    const alert = container.querySelector('[data-agent-trash-failures]')!;
    expect(alert.textContent).toBe('「Q / B」 영구 삭제에 실패했습니다: 잠김');
    expect(rowsText()).toHaveLength(1);
    expect(rowsText()[0]).toContain('Q / B');
  });

  test('Esc 로 닫히지 않는다', async () => {
    await renderAgent([sceneA]);
    await pressEsc();
    expect(agentDialog()).not.toBeNull();
    expect(state.pendingExpiredAgentScenes).toHaveLength(1);
  });
});

describe('시작 때 채우는 자리(SessionService 사전 로드)', () => {
  const src = fs
    .readFileSync(path.join(__dirname, '..', 'SessionService.ts'), 'utf8')
    .replace(/\r\n/g, '\n');

  test('만료 프로젝트 목록 다음에, 따로 잡은 try 안에서 씬만 채운다(실패하면 채우지 않음 — 창이 뜨지 않음)', () => {
    const proj = src.indexOf('getAppState().pendingExpiredProjects = expired;');
    const agent = src.indexOf('await trashService.getExpiredAgentTrash()');
    const fill = src.indexOf('getAppState().pendingExpiredAgentScenes = agentExpired.scenes;');
    const cleanup = src.indexOf('trashService.autoCleanup()');
    expect(proj).toBeGreaterThan(-1);
    expect(agent).toBeGreaterThan(proj);
    expect(fill).toBeGreaterThan(agent);
    expect(cleanup).toBeGreaterThan(fill);
    const block = src.slice(src.lastIndexOf('try {', agent), cleanup);
    expect(block).toMatch(/\} catch \(e\) \{\n\s*console\.error\('에이전트 휴지통 확인 목록 조회 실패/);
    expect(block).not.toContain('pendingExpiredAgentScenes = [');
  });
});
