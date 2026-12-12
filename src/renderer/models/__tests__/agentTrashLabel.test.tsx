// 휴지통의 「에이전트」 이름표(덩어리 1 파트 1-4·묶음 5 파트 3) — 2026-12-12 만료 규칙 통일 뒤의 화면 표시.
//  · 씬 휴지통: 에이전트 줄 = 회색 「에이전트」 이름표, 아랫줄은 사람 줄과 같은 형식(「자동 정리 안 함」 안내 없음)
//  · 이미지 휴지통: 썸네일 이름표는 그대로, 보존 안내는 에이전트 이미지가 있어도 보통 안내 하나
//  · 에이전트 전용 30일 확인 창은 앱에 마운트되지 않는다(소스 검사)
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import * as fs from 'fs';
import * as path from 'path';

const mockTrash: any = {
  scenes: [] as any[],
  getDeletedScenes: jest.fn((_p: string) => mockTrash.scenes),
  permanentlyDeleteScene: jest.fn(async () => undefined),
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

import { SceneTrashView, formatTrashDate, AgentTrashThumbBadge, trashNoticeText } from '../../componenets/TrashViews';

let root: Root;
let container: HTMLDivElement;
beforeAll(() => {
  (global as any).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  jest.clearAllMocks();
  mockTrash.scenes = [];
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const readComponent = (f: string) => fs.readFileSync(path.join(__dirname, '..', '..', 'componenets', f), 'utf8');

describe('씬 휴지통 — 에이전트가 넣은 씬의 표시', () => {
  test('에이전트 줄 = 회색 이름표, 아랫줄은 사람 줄과 같은 형식, 겹침 이름표와 나란히', async () => {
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

    expect(title(human).textContent).toBe('🖼️ A');
    expect(human.querySelector('.back-gray')).toBeNull();
    expect(sub(human)).toBe(`일반 씬 · ${formatTrashDate(3)} · 곧 영구 삭제`);

    expect(title(agent).querySelector('.back-gray')!.textContent).toBe('에이전트');
    expect(title(agent).textContent).toBe('🖼️ B에이전트');
    expect(sub(agent)).toBe(`일반 씬 · ${formatTrashDate(2)} · 곧 영구 삭제`);

    const badges = Array.from(title(both).querySelectorAll('span')).map((s) => [s.className.split(' ')[0], s.textContent]);
    expect(badges).toEqual([
      ['back-sky', '(삭제 2)'],
      ['back-gray', '에이전트'],
    ]);
    expect(sub(both)).toBe(`인페인트 씬 · ${formatTrashDate(1)} · 곧 영구 삭제 · 복원하면 「C (삭제 2)」 이름으로 돌아옵니다`);
    expect(container.textContent).not.toContain('자동 정리 안 함');
    expect(container.textContent).not.toContain('30일');
  });
});

describe('이미지 휴지통 — 에이전트가 넣은 이미지의 표시', () => {
  test('썸네일 이름표 = 회색 「에이전트」(불투명 바탕 위), 누르는 것이 아님', async () => {
    await act(async () => root.render(<div className="relative"><AgentTrashThumbBadge /></div>));
    const badge = container.querySelector('[data-agent-trash-badge]')!;
    expect(badge.className).toContain('bg-[var(--c-surface)]');
    expect(badge.className).toContain('pointer-events-none');
    expect(badge.className).toContain('left-1 top-1');
    expect(badge.querySelector('.back-gray')!.textContent).toBe('에이전트');
    expect(container.querySelector('button')).toBeNull();
  });

  test('결과 보기 휴지통 탭·검수 휴지통 — byAgent 로 이름표, 안내는 보통 안내 하나(소스 검사)', () => {
    const rv = readComponent('ResultViewer.tsx');
    expect(rv).toContain('{item.byAgent && <AgentTrashThumbBadge />}');
    expect(rv).not.toContain('imageTrashNoticeText');
    const ir = readComponent('ImageReview.tsx');
    expect(ir).toContain('{entry.byAgent && <AgentTrashThumbBadge />}');
    expect(ir).toContain("{trashNoticeText('image')}");
    expect(ir).not.toContain('imageTrashNoticeText');
    expect(trashNoticeText('image')).not.toContain('에이전트');
  });
});

describe('에이전트 전용 30일 확인 창은 걷어 냄(2026-12-12)', () => {
  test('App 이 마운트하지 않는다(소스 검사)', () => {
    expect(readComponent('App.tsx')).not.toContain('ExpiredAgentTrashDialog');
  });
});
