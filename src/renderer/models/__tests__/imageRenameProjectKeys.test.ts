// 프로젝트 이름 변경 뒤 메모리의 이미지 목록 키 이관(2026-12-12 실기 보고 — 열린 프로젝트의 이름을 바꾸면 이미지 수가 0 으로 보임).

jest.mock('..', () => ({
  backend: {},
  isMobile: false,
  gameService: {},
  imageService: {},
  taskQueueService: { addLog: jest.fn() },
}));

import { ImageService } from '../ImageService';

const scene: any = { type: 'scene', name: 's1' };
const inpaint: any = { type: 'inpaint', name: 'i1' };

describe('ImageService.onRenameProjectKeys', () => {
  test('옛 이름의 목록이 새 이름 아래로 옮겨지고 옛 이름에는 남지 않는다', () => {
    const svc = new ImageService();
    svc.images.old = { s1: ['a.png', 'b.png'] };
    svc.inpaints.old = { i1: ['c.png'] };
    svc.onRenameProjectKeys('old', 'new');
    expect(svc.getImages({ name: 'new' } as any, scene)).toEqual(['a.png', 'b.png']);
    expect(svc.getInPaints({ name: 'new' } as any, inpaint)).toEqual(['c.png']);
    expect(svc.getImages({ name: 'old' } as any, scene)).toEqual([]);
    expect('old' in svc.inpaints).toBe(false);
  });

  test('새 이름 아래에 남아 있던 목록은 덮고, 옛 이름의 목록이 없으면 아무것도 바꾸지 않는다', () => {
    const svc = new ImageService();
    svc.images.old = { s1: ['a.png'] };
    svc.images.new = { s1: ['stale.png'] };
    svc.inpaints.new = { i1: ['keep.png'] };
    svc.onRenameProjectKeys('old', 'new');
    expect(svc.images.new).toEqual({ s1: ['a.png'] });
    expect(svc.inpaints.new).toEqual({ i1: ['keep.png'] });
  });

  test('session 을 주면 그 프로젝트의 목록 갱신을 알리고, 주지 않으면 알리지 않는다', () => {
    const svc = new ImageService();
    const seen: any[] = [];
    svc.addEventListener('updated', (e: any) => seen.push(e.detail));
    svc.images.old = { s1: ['a.png'] };
    svc.onRenameProjectKeys('old', 'new');
    expect(seen).toEqual([]);
    const session: any = { name: 'old2' };
    svc.onRenameProjectKeys('new', 'old2', session);
    expect(seen).toEqual([{ batch: true, session }]);
    expect(svc.getImages(session, scene)).toEqual(['a.png']);
  });
});
