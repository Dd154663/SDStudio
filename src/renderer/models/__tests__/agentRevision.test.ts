// AI 에이전트 A2 파트 2 — 개정 번호(agentRevision.ts): 정규화 직렬화의 안정성, 바뀌어야 할 때만 바뀌는지.
import { observable } from 'mobx';
import {
  canonicalString,
  cyrb53,
  effectivePresetSelection,
  GLOBAL_PIECES_REVISION_PROJECT,
  pieceGroupRevision,
  pieceLibraryRevision,
  presetListRevision,
  presetRevision,
  projectPart,
  sceneListRevision,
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
    // 바이브는 경로를 넣지 않고 개수 + 항목별 정보 추출·세기(2026-12-10 — image_attach 의 edit_vibes 가 고치는 값)
    expect(canonicalString({ vibes: [{ path: 'a', strength: 0.5, info: 1 }] })).toBe(canonicalString({ vibes: [{ path: 'b', strength: 0.5, info: 1 }] }));
    expect(canonicalString({ vibes: [{ path: 'a', strength: 0.5, info: 1 }] })).not.toBe(canonicalString({ vibes: [{ path: 'a', strength: 0.6, info: 1 }] }));
    expect(canonicalString({ vibes: [{ path: 'a', strength: 0.5, info: 1 }] })).not.toBe(canonicalString({ vibes: [{ path: 'a', strength: 0.5, info: 0.9 }] }));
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

describe('목록 단위 개정 번호(A4 파트 1)', () => {
  test('씬 목록 — 이름 순서가 재료, 종류·프로젝트가 다르면 다른 값', () => {
    const a = sceneListRevision(project, 'scene', ['a', 'b']);
    expect(a).toMatch(/^r1\.[0-9a-z]+\.[0-9a-z]+$/);
    expect(sceneListRevision(project, 'scene', ['a', 'b'])).toBe(a);
    expect(sceneListRevision(project, 'scene', ['b', 'a'])).not.toBe(a);
    expect(sceneListRevision(project, 'inpaint', ['a', 'b'])).not.toBe(a);
    expect(sceneListRevision({ id: 'uuid-2', name: '프로젝트' }, 'scene', ['a', 'b']).split('.')[1]).not.toBe(a.split('.')[1]);
    expect(a.split('.')[1]).toBe(projectPart(project));
  });

  test('사전 세팅 목록 — 고른 것의 정규화(편집기의 렌더 중 보정과 같은 모양)', () => {
    const lists = [['SDImageGen', ['기본', '두번째']] as const, ['SDImageGenEasy', ['이지']] as const];
    expect(effectivePresetSelection({ lists, selected: { workflowType: 'SDImageGen' } }).selected).toEqual({
      workflowType: 'SDImageGen',
      presetName: '기본',
    });
    expect(effectivePresetSelection({ lists, selected: { workflowType: 'SDImageGen', presetName: '없음' } }).selected?.presetName).toBe('기본');
    // 고른 종류의 목록이 없으면 편집기가 만드는 default 하나
    const none = effectivePresetSelection({ lists: [], selected: { workflowType: 'SDImageGen' } });
    expect(none).toEqual({ lists: { SDImageGen: ['default'] }, selected: { workflowType: 'SDImageGen', presetName: 'default' } });
    expect(presetListRevision(project, { lists: [], selected: { workflowType: 'SDImageGen' } })).toBe(
      presetListRevision(project, { lists: [['SDImageGen', ['default']]], selected: { workflowType: 'SDImageGen', presetName: 'default' } }),
    );
    const base = presetListRevision(project, { lists, selected: { workflowType: 'SDImageGen', presetName: '기본' } });
    // 작업 종류의 나열 순서는 뜻이 없다, 같은 종류 안의 순서·고른 것은 뜻이 있다
    expect(presetListRevision(project, { lists: [lists[1], lists[0]], selected: { workflowType: 'SDImageGen', presetName: '기본' } })).toBe(base);
    expect(presetListRevision(project, { lists, selected: { workflowType: 'SDImageGen', presetName: '두번째' } })).not.toBe(base);
    expect(
      presetListRevision(project, { lists: [['SDImageGen', ['두번째', '기본']], lists[1]], selected: { workflowType: 'SDImageGen', presetName: '기본' } }),
    ).not.toBe(base);
    expect(presetListRevision(project, { lists, selected: undefined })).not.toBe(base);
  });

  test('조각 그룹 — 이름·글·multi 의 순서, multi 는 undefined = false, 전역은 고정 프로젝트 부분, 라이브러리는 그룹 이름 목록', () => {
    const lib = { pieces: [{ name: 'a', prompt: 'x' }, { name: 'b', prompt: 'y', multi: true }] };
    const r = pieceGroupRevision(project, 'project', 'g', lib);
    expect(pieceGroupRevision(project, 'project', 'g', { pieces: [{ name: 'a', prompt: 'x', multi: false }, lib.pieces[1]] })).toBe(r);
    expect(pieceGroupRevision(project, 'project', 'g', { pieces: [lib.pieces[1], lib.pieces[0]] })).not.toBe(r);
    expect(pieceGroupRevision(project, 'project', 'g2', lib)).not.toBe(r);
    expect(pieceGroupRevision(project, 'global', 'g', lib)).not.toBe(r);
    expect(pieceGroupRevision(project, 'global', 'g', lib)).toBe(pieceGroupRevision({ name: '다른 프로젝트' }, 'global', 'g', lib));
    expect(pieceGroupRevision(project, 'global', 'g', lib).split('.')[1]).toBe(projectPart(GLOBAL_PIECES_REVISION_PROJECT));
    expect(pieceGroupRevision(project, 'project', 'g', undefined)).toBe(pieceGroupRevision(project, 'project', 'g', { pieces: [] }));
    const libRev = pieceLibraryRevision(project, ['a', 'b']);
    expect(pieceLibraryRevision(project, ['b', 'a'])).not.toBe(libRev);
    expect(pieceLibraryRevision(project, ['a', 'b', 'c'])).not.toBe(libRev);
  });
});
