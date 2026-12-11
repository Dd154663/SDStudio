// 붙인 이미지의 원래 이름(srcName) — 이름 만들기, 항목 저장·복원(없으면 종전 JSON 과 같음), 에이전트 읽기의 source.
jest.mock('..', () => ({ backend: {}, imageService: {}, workFlowService: {} }));

import {
  ATTACHED_NAME_MAX_LENGTH,
  attachedNameOfFile,
  attachedNameOfOutput,
  cleanAttachedName,
} from '../attachedImageName';
import { ReferenceItem, VibeItem } from '../types';
import { referenceViewsOf, vibeViewsOf } from '../agent/agentReadShared';
import { restoreWorkflowValue } from '../presetUndo';

describe('attachedImageName', () => {
  test('이름 다듬기 — 문자열만, 빈 값은 없음, 길면 자름', () => {
    expect(cleanAttachedName(undefined)).toBeUndefined();
    expect(cleanAttachedName(3)).toBeUndefined();
    expect(cleanAttachedName('   ')).toBeUndefined();
    expect(cleanAttachedName('  a.png ')).toBe('a.png');
    expect(cleanAttachedName('a\tb')).toBe('a b');
    expect(cleanAttachedName('x'.repeat(ATTACHED_NAME_MAX_LENGTH + 50))).toHaveLength(ATTACHED_NAME_MAX_LENGTH);
  });

  test('PC 파일은 파일 이름만(폴더 경로는 적지 않음), 생성 이미지는 씬 이름/파일 이름', () => {
    expect(attachedNameOfFile(['C:', 'pics', 'face.png'].join('\\'))).toBe('face.png');
    expect(attachedNameOfFile('/home/u/face.webp')).toBe('face.webp');
    expect(attachedNameOfFile('face.png')).toBe('face.png');
    expect(attachedNameOfFile(undefined)).toBeUndefined();
    expect(attachedNameOfOutput('default', '1796813194940.webp')).toBe('default/1796813194940.webp');
    expect(attachedNameOfOutput('default', 'projects/p/outs/default/1.png')).toBe('default/1.png');
    expect(attachedNameOfOutput(undefined, 'outs/default/1.png')).toBe('1.png');
    expect(attachedNameOfOutput('default', '')).toBeUndefined();
  });

  test('항목 — 이름이 없으면 JSON 에 키가 없고(종전과 같음), 있으면 저장·복원', () => {
    const plainRef = ReferenceItem.fromJSON({ path: 'r.png', info: 1, strength: 0.6, fidelity: 1, referenceType: 'character' });
    expect('srcName' in plainRef.toJSON()).toBe(false);
    const ref = ReferenceItem.fromJSON({ path: 'r.png', info: 1, strength: 0.6, fidelity: 1, referenceType: 'character', srcName: 'default/1.png' });
    expect(ref.toJSON().srcName).toBe('default/1.png');
    expect(ReferenceItem.fromJSON(ref.toJSON()).srcName).toBe('default/1.png');
    expect(ReferenceItem.fromJSON({ ...ref.toJSON(), srcName: 5 as any }).srcName).toBeUndefined();

    const plainVibe = VibeItem.fromJSON({ path: 'v.png', info: 1, strength: 0.6 });
    expect('srcName' in plainVibe.toJSON()).toBe(false);
    const vibe = VibeItem.fromJSON({ path: 'v.png', info: 1, strength: 0.6, srcName: 'face.png' });
    expect(vibe.toJSON().srcName).toBe('face.png');
    expect(VibeItem.fromJSON(vibe.toJSON()).srcName).toBe('face.png');
  });

  test('되돌리기 복원이 이름을 지킨다(같은 경로의 항목 객체를 다시 쓸 때도)', () => {
    const live = [ReferenceItem.fromJSON({ path: 'r.png', info: 1, strength: 0.6, fidelity: 1, referenceType: 'character' })];
    const plain = [{ path: 'r.png', info: 1, strength: 0.6, fidelity: 1, referenceType: 'character', srcName: 'default/1.png' }];
    const back = restoreWorkflowValue('characterReferences', plain, live) as ReferenceItem[];
    expect(back[0]).toBe(live[0]);
    expect(back[0].srcName).toBe('default/1.png');
    const vibes = restoreWorkflowValue('vibes', [{ path: 'v.png', info: 1, strength: 0.6, srcName: 'face.png' }], []) as VibeItem[];
    expect(vibes[0].srcName).toBe('face.png');
  });

  test('에이전트 읽기 — 이름이 있는 항목만 source 칸, 저장 파일 경로는 내보내지 않음', () => {
    const refs = referenceViewsOf([
      { path: 'r1.png', referenceType: 'character', strength: 1, srcName: 'default/1.png' },
      { path: 'r2.png', referenceType: 'style', strength: 0.5 },
    ]);
    expect(refs[0]).toEqual({ index: 0, referenceType: 'character', strength: 1, enabled: true, source: 'default/1.png' });
    expect(refs[1]).toEqual({ index: 1, referenceType: 'style', strength: 0.5, enabled: true });
    const vibes = vibeViewsOf([{ path: 'v.png', info: 1, strength: 0.6, srcName: 'face.png' }, { path: 'w.png', info: 1, strength: 0.6 }]);
    expect(vibes[0]).toEqual({ index: 0, info: 1, strength: 0.6, source: 'face.png' });
    expect(vibes[1]).toEqual({ index: 1, info: 1, strength: 0.6 });
    expect(JSON.stringify([refs, vibes])).not.toContain('r1.png');
  });
});
