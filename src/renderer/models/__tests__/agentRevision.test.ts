// AI 에이전트 A2 파트 2 — 개정 번호(agentRevision.ts): 정규화 직렬화의 안정성, 바뀌어야 할 때만 바뀌는지.
import { observable } from 'mobx';
import {
  canonicalString,
  cyrb53,
  presetRevision,
  projectPart,
  RevisionScene,
  sceneRevision,
} from '../agent/agentRevision';

const project = { id: 'uuid-1', name: '프로젝트' };

function scene(extra: Partial<RevisionScene> & Record<string, unknown> = {}): RevisionScene {
  return {
    type: 'scene',
    name: '씬',
    resolution: 'portrait',
    slots: [
      [
        { prompt: '1girl', characterPrompts: [], enabled: true, id: 'a' } as any,
        { prompt: 'smile', characterPrompts: ['boy'], id: 'b' } as any,
      ],
      [{ prompt: 'outdoors', characterPrompts: [], id: 'c' } as any],
    ],
    sceneCharacterPrompts: [{ id: 'c1', prompt: 'girl', uc: '', position: { x: 0.5, y: 0.5 }, enabled: true }],
    sceneUC: 'lowres',
    sceneCharacterUC: '',
    useSceneCharacterPrompts: false,
    ...extra,
  };
}

const rev = (s: RevisionScene, preset?: unknown) => sceneRevision(project, s, preset);

describe('정규화 직렬화', () => {
  test('키 순서가 달라도, Map·관찰 Map·일반 객체 사이에서도 같은 글', () => {
    const a = canonicalString({ b: 1, a: { y: [1, 2], x: 'x' } });
    const b = canonicalString({ a: { x: 'x', y: [1, 2] }, b: 1 });
    expect(a).toBe(b);
    expect(canonicalString(new Map<string, unknown>([['b', 1], ['a', { x: 'x', y: [1, 2] }]]))).toBe(a);
    expect(canonicalString(observable.map({ a: { y: [1, 2], x: 'x' }, b: 1 }))).toBe(a);
    expect(canonicalString(new Set([1, 2]))).toBe(canonicalString([1, 2]));
    expect(canonicalString(observable.set([1, 2]))).toBe(canonicalString([1, 2]));
  });

  test('undefined·함수 칸은 없는 칸, 배열 순서는 뜻이 있다', () => {
    expect(canonicalString({ a: 1, b: undefined, f: () => 1 })).toBe(canonicalString({ a: 1 }));
    expect(canonicalString([1, 2])).not.toBe(canonicalString([2, 1]));
    expect(canonicalString({ a: '1' })).not.toBe(canonicalString({ a: 1 }));
  });

  test('이미지 칸은 있음 여부만, 참조 이미지는 개수만, 이진처럼 보이는 글은 길이만', () => {
    expect(canonicalString({ image: 'vibes/a.png' })).toBe(canonicalString({ image: 'vibes/b.png' }));
    expect(canonicalString({ image: 'vibes/a.png' })).not.toBe(canonicalString({ image: '' }));
    expect(canonicalString({ vibes: [{ path: 'a', strength: 0.5 }] })).toBe(canonicalString({ vibes: [{ path: 'b' }] }));
    expect(canonicalString({ vibes: [1] })).not.toBe(canonicalString({ vibes: [1, 2] }));
    expect(canonicalString({ x: 'data:image/png;base64,AAAA' })).toBe(canonicalString({ x: 'data:image/png;base64,BBBB' }));
  });

  test('cyrb53 는 정해진 값(구현이 바뀌면 배포된 개정 번호와 어긋난다)', () => {
    expect(cyrb53('SDStudio')).toBe(658250039618329);
    expect(cyrb53('a')).toBe(7929297801672961);
    expect(cyrb53('a')).not.toBe(cyrb53('b'));
  });
});

describe('씬 개정 번호', () => {
  test('모양 r1.<프로젝트>.<값>, 같은 값이면 같은 번호', () => {
    const r = rev(scene());
    expect(r).toMatch(/^r1\.[0-9a-z]+\.[0-9a-z]+$/);
    expect(rev(scene())).toBe(r);
  });

  test('프롬프트·조각 켬끔·순서·이름·씬 값이 바뀌면 달라진다', () => {
    const base = rev(scene());
    const s1 = scene();
    (s1.slots as any)[0][0].prompt = '2girls';
    expect(rev(s1)).not.toBe(base);
    const s2 = scene();
    (s2.slots as any)[0][1].enabled = false;
    expect(rev(s2)).not.toBe(base);
    const s3 = scene();
    (s3.slots as any)[0].reverse();
    expect(rev(s3)).not.toBe(base);
    const s4 = scene();
    (s4.slots as any)[0][0].characterPrompts = ['x'];
    expect(rev(s4)).not.toBe(base);
    expect(rev(scene({ name: '다른 씬' }))).not.toBe(base);
    expect(rev(scene({ sceneUC: '' }))).not.toBe(base);
    expect(rev(scene({ sceneSeed: 7 }))).not.toBe(base);
    expect(rev(scene({ resolution: 'landscape' }))).not.toBe(base);
    expect(rev(scene({ sceneCharacterPromptMode: 'mix' }))).not.toBe(base);
  });

  test('meta·이미지 필드·이미지 수·조각 id 는 지문에 들지 않는다', () => {
    const base = rev(scene());
    expect(
      rev(
        scene({
          meta: new Map([['SDImageGen', { x: 1 }]]),
          imageMap: ['a.png'],
          mains: ['a.png'],
          game: [{ rank: 1, path: 'a.png' }],
          round: { players: [] },
          imageAccounts: { 'a.png': 'acc' },
        } as any),
      ),
    ).toBe(base);
    const s = scene();
    (s.slots as any)[0][0].id = 'zzz';
    (s.slots as any)[1][0].id = '';
    expect(rev(s)).toBe(base);
  });

  test('enabled 없음과 true 는 같다(생성 규칙 — false 만 꺼짐)', () => {
    const a = scene();
    const b = scene();
    (b.slots as any)[0][1].enabled = true;
    expect(rev(a)).toBe(rev(b));
  });

  test('편집 창의 자동 보정(빈 조합을 빈 조각 하나로)으로 바뀌지 않는다', () => {
    const empty = rev(scene({ slots: [] }));
    expect(rev(scene({ slots: [[]] }))).toBe(empty);
    expect(rev(scene({ slots: [[{ prompt: '', characterPrompts: [], id: 'new' } as any]] }))).toBe(empty);
    // 변형 씬 「조합 에디터」 탭: [] → 프리셋 프롬프트를 담은 조각 하나
    const preset = { prompt: '1girl', strength: 0.7 };
    const inp = (slots: any) => sceneRevision(project, { type: 'inpaint', name: 'v', workflowType: 'SDI2I', slots }, preset);
    expect(inp([[{ prompt: '1girl', characterPrompts: [], enabled: true, id: 'n' }]])).toBe(inp([]));
  });

  test('변형 씬 사전 세팅: 값이 바뀌면 달라지고, 샘플링 프로필 자동 채움·이미지 경로는 무관', () => {
    const v = (preset: any) => sceneRevision(project, { type: 'inpaint', name: 'v', workflowType: 'SDInpaint', slots: [] }, preset);
    const base = v({ prompt: 'a', strength: 0.7, image: 'vibes/1.png', mask: 'vibes/m.png' });
    expect(v({ prompt: 'a', strength: 0.8, image: 'vibes/1.png', mask: 'vibes/m.png' })).not.toBe(base);
    expect(
      v({
        prompt: 'a',
        strength: 0.7,
        image: 'vibes/2.png',
        mask: 'vibes/m2.png',
        samplingProfiles: { v5: { steps: 28 } },
        samplingProfileFamily: 'v5',
      }),
    ).toBe(base);
    expect(v({ prompt: 'a', strength: 0.7, image: '', mask: 'vibes/m.png' })).not.toBe(base);
  });

  test('관찰 객체(MobX)여도 같은 번호', () => {
    const plain = scene();
    const obs = observable({
      ...scene(),
      slots: (plain.slots as any).map((slot: any[]) => slot.map((p) => ({ ...p }))),
    });
    expect(rev(obs as any)).toBe(rev(plain));
  });

  test('프로젝트가 다르면 프로젝트 부분이 다르고 값 부분은 같다, id 가 없으면 이름으로', () => {
    const a = sceneRevision({ id: 'uuid-1', name: 'A' }, scene()).split('.');
    const b = sceneRevision({ id: 'uuid-2', name: 'A' }, scene()).split('.');
    expect(a[1]).not.toBe(b[1]);
    expect(a[2]).toBe(b[2]);
    expect(projectPart({ name: 'A' })).not.toBe(projectPart({ name: 'B' }));
    expect(projectPart({ name: 'A' })).not.toBe(projectPart({ id: 'A', name: 'x' }));
    // id 가 있으면 이름이 바뀌어도 같은 프로젝트
    expect(projectPart({ id: 'u', name: 'A' })).toBe(projectPart({ id: 'u', name: 'B' }));
  });
});

describe('사전 세팅 개정 번호', () => {
  const input = {
    workflowType: 'SDImageGen',
    presetName: '기본',
    preset: { frontPrompt: '1girl', steps: 28, samplingProfiles: { v5: { steps: 28 } } },
    shared: { seed: null, vibes: [] },
    extraPrompt: '',
  };
  test('프리셋·공용 값·추가 프롬프트·종류·이름이 바뀌면 달라지고, 샘플링 프로필 자동 채움은 무관', () => {
    const base = presetRevision(project, input);
    expect(presetRevision(project, { ...input, preset: { ...input.preset, frontPrompt: '2girls' } })).not.toBe(base);
    expect(presetRevision(project, { ...input, shared: { seed: 3, vibes: [] } })).not.toBe(base);
    expect(presetRevision(project, { ...input, extraPrompt: 'night' })).not.toBe(base);
    expect(presetRevision(project, { ...input, presetName: '다른' })).not.toBe(base);
    expect(presetRevision(project, { ...input, workflowType: 'SDImageGenEasy' })).not.toBe(base);
    expect(
      presetRevision(project, { ...input, preset: { frontPrompt: '1girl', steps: 28, samplingProfileFamily: 'v5' } }),
    ).toBe(base);
    expect(presetRevision(project, { ...input, extraPrompt: undefined })).toBe(base);
  });
});
