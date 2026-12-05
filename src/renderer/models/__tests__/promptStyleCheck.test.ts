import {
  DEFAULT_PROMPT_STYLE_MODE,
  PROMPT_STYLE_MODES,
  PromptStyleTagRow,
  checkPromptStyle,
  newPromptCheckTerms,
  normalizePromptStyleMode,
  promptCheckTerms,
  summarizePromptStyleCheck,
} from '../agent/promptStyleCheck';

// 실제 사전과 같은 모양: 키 = 소문자·공백, 넷째 칸 redirect(없으면 문자열 'null'), 한글 별칭 행은 분류 경로 키.
const DICT = new Map<string, PromptStyleTagRow>([
  ['1girl', { word: '1girl', category: 0, redirect: 'null' }],
  ['long hair', { word: 'long hair', category: 0, redirect: 'null' }],
  ['longhair', { word: 'longhair', category: 0, redirect: 'long hair' }],
  ['머리/길이/긴 머리', { word: '머리/길이/긴 머리', category: 0, redirect: 'long hair' }],
  ['smile', { word: 'smile', category: 0, redirect: 'null' }],
  ['red hair', { word: 'red hair', category: 0, redirect: 'null' }],
  ['blue hair', { word: 'blue hair', category: 0, redirect: 'null' }],
  ['jeans', { word: 'jeans', category: 0, redirect: 'null' }],
  ['looking at viewer', { word: 'looking at viewer', category: 0, redirect: 'null' }],
  ['wlop', { word: 'wlop', category: 1, redirect: 'null' }],
  ['old artist name', { word: 'old artist name', category: 1, redirect: 'wlop' }],
  ['highres', { word: 'highres', category: 5, redirect: 'null' }],
  ['>_<', { word: '>_<', category: 0, redirect: 'null' }],
]);

function makeLookup() {
  const calls: string[] = [];
  const lookup = jest.fn(async (w: string) => {
    calls.push(w);
    return DICT.get(w);
  });
  return { lookup, calls };
}

const one = (after: string, before = '', field = 'f') => [{ field, before, after }];

describe('작성 방식 단일 출처', () => {
  test('셋, 기본값 guided, 알 수 없는 값은 기본값', () => {
    expect(PROMPT_STYLE_MODES.map((m) => m.mode)).toEqual(['natural', 'guided', 'strict']);
    expect(PROMPT_STYLE_MODES.map((m) => m.label)).toEqual(['자연어 서술', '태그 가이드 서술', '엄격한 태그 서술']);
    expect(DEFAULT_PROMPT_STYLE_MODE).toBe('guided');
    expect(normalizePromptStyleMode('strict')).toBe('strict');
    expect(normalizePromptStyleMode('x')).toBe('guided');
    expect(normalizePromptStyleMode(undefined)).toBe('guided');
  });
});

describe('방식 셋', () => {
  const after = '1girl, a girl standing in the rain, longhair';

  test('natural — 사전을 부르지 않고 ok', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one(after), 'natural', lookup);
    expect(lookup).not.toHaveBeenCalled();
    expect(r).toMatchObject({ mode: 'natural', ok: true, checked: 0, unknown: [], aliases: [] });
    expect(summarizePromptStyleCheck(r)).toContain('대조하지 않았습니다');
  });

  test('guided — 쓰기는 허용, 없는 것·별칭을 알림', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one(after), 'guided', lookup);
    expect(r.ok).toBe(true);
    expect(r.checked).toBe(3);
    expect(r.unknown).toEqual([{ field: 'f', text: 'a girl standing in the rain' }]);
    expect(r.aliases).toEqual([{ field: 'f', text: 'longhair', canonical: 'long hair' }]);
    const s = summarizePromptStyleCheck(r);
    expect(s).toContain('사전에 없는 태그 1개: a girl standing in the rain');
    expect(s).toContain('longhair → long hair');
  });

  test('strict — 하나라도 걸리면 거부 + 대표 태그', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one(after), 'strict', lookup);
    expect(r.ok).toBe(false);
    expect(r.aliases[0].canonical).toBe('long hair');
    expect(summarizePromptStyleCheck(r)).toContain('쓰지 않았습니다');
  });

  test('strict — 모두 사전에 있으면 ok', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('1girl, long hair, smile'), 'strict', lookup);
    expect(r.ok).toBe(true);
    expect(summarizePromptStyleCheck(r)).toContain('새로 쓴 구획 3개가 모두 사전에 있습니다');
  });

  test('NovelAI 캐릭터 프롬프트의 머리말 girl·boy·other 는 사전에 없어도 아는 말(사전을 부르지 않음), artist: 를 붙인 것은 아님', async () => {
    const { lookup, calls } = makeLookup();
    const r = await checkPromptStyle(one('girl, {{Boy}}, other, long hair'), 'strict', lookup);
    expect(r).toMatchObject({ ok: true, checked: 4, unknown: [], aliases: [] });
    expect(calls).toEqual(['long hair']);
    // 문장 안의 girl 은 그대로 모르는 말
    const sentence = await checkPromptStyle(one('a girl standing in the rain'), 'strict', lookup);
    expect(sentence.ok).toBe(false);
    const artist = await checkPromptStyle(one('artist:girl'), 'strict', lookup);
    expect(artist.ok).toBe(false);
  });

  test('미리보기(계획 모드) 문구 — 「썼습니다」·「쓴」이 아니라 「쓸」, 생략하면 종전 문구', async () => {
    const { lookup } = makeLookup();
    const notes = await checkPromptStyle(one(after), 'guided', lookup);
    expect(summarizePromptStyleCheck(notes)).toContain('— 썼습니다.');
    const p = summarizePromptStyleCheck(notes, 'preview');
    expect(p).not.toContain('썼습니다');
    expect(p).toContain('아직 쓰지 않았습니다');
    expect(p).toContain('사전에 없는 태그 1개: a girl standing in the rain');
    const clean = await checkPromptStyle(one('1girl, long hair, smile'), 'strict', lookup);
    expect(summarizePromptStyleCheck(clean, 'preview')).toContain('새로 쓸 구획 3개가 모두 사전에 있습니다');
    const none = await checkPromptStyle(one(''), 'guided', lookup);
    expect(summarizePromptStyleCheck(none, 'preview')).toContain('새로 쓸 태그가 없습니다');
    expect(summarizePromptStyleCheck(none)).toContain('새로 쓴 태그가 없습니다');
  });
});

describe('새로 생긴 구획만', () => {
  test('원래 있던 자연어는 통과, 새로 쓴 것만 대조', async () => {
    const { lookup, calls } = makeLookup();
    const before = 'she is walking home after school, 1girl';
    const r = await checkPromptStyle(one(before + ', smile', before), 'strict', lookup);
    expect(r.ok).toBe(true);
    expect(r.checked).toBe(1);
    expect(calls).toEqual(['smile']);
  });

  test('장식·대소문자·밑줄만 바뀐 구획은 새것이 아님', () => {
    expect(newPromptCheckTerms('my_Natural text', '{{My natural   TEXT}}')).toEqual([]);
  });

  test('개수 차이 — 원래 1번이면 두 번째부터 새것', () => {
    const fresh = newPromptCheckTerms('weird thing', 'weird thing, weird thing, weird thing');
    expect(fresh.map((t) => t.key)).toEqual(['weird thing', 'weird thing']);
    expect(newPromptCheckTerms('weird thing, weird thing', 'weird thing')).toEqual([]);
  });

  test('같은 새 구획이 여러 번이어도 목록에는 한 번, checked 는 개수대로, 사전 조회는 한 번', async () => {
    const { lookup, calls } = makeLookup();
    const r = await checkPromptStyle(one('zzz, zzz, ZZZ'), 'guided', lookup);
    expect(r.checked).toBe(3);
    expect(r.unknown).toEqual([{ field: 'f', text: 'zzz' }]);
    expect(calls.filter((c) => c === 'zzz')).toHaveLength(1);
  });
});

describe('장식 벗기기', () => {
  test('{{tag}}·[tag]·1.5::tag::·.6:: 와 묶음 안 쉼표', () => {
    expect(promptCheckTerms('{{long hair}}, [[smile]], 1.5::1girl::, .6::red hair, blue hair::, -1::jeans::').map((t) => t.text)).toEqual([
      'long hair',
      'smile',
      '1girl',
      'red hair',
      'blue hair',
      'jeans',
    ]);
  });

  test('강조 괄호가 쉼표를 건넘 {a, b}', () => {
    expect(promptCheckTerms('{long hair, smile}').map((t) => t.text)).toEqual(['long hair', 'smile']);
  });

  test('장식을 벗기면 사전에 있음', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('{{long hair}}, [smile], 1.5::1girl, red hair::'), 'strict', lookup);
    expect(r).toMatchObject({ ok: true, checked: 4 });
  });
});

describe('건너뛰는 것', () => {
  test('조각 참조·단독 |·빈 구획·| 가 든 구획', async () => {
    const { lookup, calls } = makeLookup();
    const r = await checkPromptStyle(one('<인물.소녀>, {<배경.방>}, |, , \n\n,  , a|b, smile'), 'strict', lookup);
    expect(r.ok).toBe(true);
    expect(r.checked).toBe(1);
    expect(calls).toEqual(['smile']);
  });

  test('<…> 로 시작하지 않는 이모티콘은 검사', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('>_<'), 'strict', lookup);
    expect(r).toMatchObject({ ok: true, checked: 1 });
  });
});

describe('인라인 무작위 {a|b}', () => {
  test('대안 각각을 검사', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('{jeans|black pantz}'), 'guided', lookup);
    expect(r.checked).toBe(2);
    expect(r.unknown).toEqual([{ field: 'f', text: 'black pantz' }]);
  });

  test('구획 안의 무작위는 조합으로 — {red|blue} hair', () => {
    expect(promptCheckTerms('{red|blue} hair').map((t) => t.text)).toEqual(['red hair', 'blue hair']);
  });

  test('중첩·강조 안 무작위·대안 안 쉼표', () => {
    expect(promptCheckTerms('{a|{b|c}}').map((t) => t.text)).toEqual(['a', 'b', 'c']);
    expect(promptCheckTerms('{{smile|jeans}}').map((t) => t.text)).toEqual(['smile', 'jeans']);
    expect(promptCheckTerms('{1girl, smile|jeans}, highres').map((t) => t.text)).toEqual(['1girl', 'smile', 'jeans', 'highres']);
  });

  test('| 없는 {} 는 강조, 닫히지 않은 { 는 글자 그대로', () => {
    expect(promptCheckTerms('{artist:wlop}').map((t) => t.text)).toEqual(['artist:wlop']);
    expect(promptCheckTerms('{smile|jeans')).toEqual([]); // 글자 그대로 남은 | 때문에 건너뜀
  });

  test('조합이 많으면 대안마다 한 번씩만(빠짐없이)', () => {
    const big = Array.from({ length: 4 }, (_, i) => `{a${i}|b${i}|c${i}}`).join(' '); // 81 조합 > 64
    const texts = promptCheckTerms(big).map((t) => t.text);
    for (let i = 0; i < 4; i++) {
      for (const p of ['a', 'b', 'c']) expect(texts.some((t) => t.split(' ').includes(`${p}${i}`))).toBe(true);
    }
    expect(texts.length).toBeLessThan(81);
  });
});

describe('정규화', () => {
  test('밑줄·대소문자·연속 공백', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('Long_Hair, LOOKING   at_viewer, 1GIRL'), 'strict', lookup);
    expect(r).toMatchObject({ ok: true, checked: 3 });
  });
});

describe('artist:', () => {
  test('작가 분류에서 찾음 — 다른 분류의 같은 이름은 없는 것', async () => {
    const { lookup } = makeLookup();
    const ok = await checkPromptStyle(one('artist:WLOP, 1.2::artist: wlop::'), 'strict', lookup);
    expect(ok.ok).toBe(true);
    const bad = await checkPromptStyle(one('artist:smile'), 'guided', lookup);
    expect(bad.unknown).toEqual([{ field: 'f', text: 'artist:smile' }]);
  });

  test('작가 별칭은 artist: 를 붙인 대표 이름', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('artist:old_artist_name'), 'strict', lookup);
    expect(r.ok).toBe(false);
    expect(r.aliases).toEqual([{ field: 'f', text: 'artist:old_artist_name', canonical: 'artist:wlop' }]);
  });

  test('접두 없는 작가 이름은 일반 태그로 대조(분류 무관)', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('wlop'), 'strict', lookup);
    expect(r.ok).toBe(true);
  });
});

describe('한글 별칭', () => {
  // 실제 사전(db_v5.csv)의 한글 행 키는 분류 경로(머리/길이/긴 머리)다 — 경로 그대로 쓰면 별칭, 끝 이름만 쓰면 사전에 없음.
  test('guided 는 알림, strict 는 거부 + 대표 태그', async () => {
    const { lookup } = makeLookup();
    const g = await checkPromptStyle(one('머리/길이/긴 머리, 긴 머리'), 'guided', lookup);
    expect(g.ok).toBe(true);
    expect(g.aliases).toEqual([{ field: 'f', text: '머리/길이/긴 머리', canonical: 'long hair' }]);
    expect(g.unknown).toEqual([{ field: 'f', text: '긴 머리' }]);
    expect(summarizePromptStyleCheck(g)).toContain('머리/길이/긴 머리 → long hair');
    const s = await checkPromptStyle(one('머리/길이/긴 머리'), 'strict', lookup);
    expect(s.ok).toBe(false);
    expect(s.aliases[0].canonical).toBe('long hair');
  });
});

describe('주석', () => {
  test('주석 안의 글은 검사하지 않음(쉼표·줄바꿈·괄호 포함)', async () => {
    const { lookup, calls } = makeLookup();
    const r = await checkPromptStyle(one('smile, ##메모: 나중에, 고칠 것\n(tag:1.2) {##, 1girl'), 'strict', lookup);
    expect(r.ok).toBe(true);
    expect(calls).toEqual(['smile', '1girl']);
    expect(r.syntaxNotes).toEqual([]);
  });
});

describe('문법 알림', () => {
  test('SD 식 가중치 — 방식과 무관, 거부 사유 아님', async () => {
    const { lookup } = makeLookup();
    const n = await checkPromptStyle(one('(smile:1.2), (long hair: .8)'), 'natural', lookup);
    expect(n.ok).toBe(true);
    expect(n.syntaxNotes).toEqual([
      { field: 'f', kind: 'sd-weight', text: '(smile:1.2)' },
      { field: 'f', kind: 'sd-weight', text: '(long hair: .8)' },
    ]);
    expect(summarizePromptStyleCheck(n)).toContain('1.2::tag::');
  });

  test('NAI 식 이름 괄호 (genshin impact) 는 알림 없음', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('ganyu (genshin impact)'), 'natural', lookup);
    expect(r.syntaxNotes).toEqual([]);
  });

  test('괄호 짝 — 닫히지 않음·남는 닫기·종류 어긋남', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('{smile, 1girl\nred hair], (jeans'), 'natural', lookup);
    // A4 파트 7 — 한 칸의 괄호 알림은 한 건(걸린 구획을 모아서). 종전에는 구획마다 한 건씩 셋
    expect(r.syntaxNotes.map((x) => [x.kind, x.text])).toEqual([['unbalanced-bracket', '{smile, red hair], (jeans']]);
    expect(summarizePromptStyleCheck(r)).toContain('괄호 짝이 맞지 않는 칸 1개: {smile, red hair], (jeans');
  });

  test('이모티콘 태그의 괄호는 짝 검사에서 뺌(다른 괄호의 짝도 흐트러뜨리지 않음)', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('{smile, :(, >:), 1girl}, ;), {{ :) }}'), 'natural', lookup);
    expect(r.syntaxNotes).toEqual([]);
    const bad = await checkPromptStyle(one(':(, (jeans'), 'natural', lookup);
    expect(bad.syntaxNotes.map((x) => x.text)).toEqual(['(jeans']);
  });

  test('원래 있던 문법 문제는 다시 알리지 않음', async () => {
    const { lookup } = makeLookup();
    const before = '(smile:1.2), {oops';
    const r = await checkPromptStyle(one(before + ', smile', before), 'natural', lookup);
    expect(r.syntaxNotes).toEqual([]);
  });

  test('A4 파트 7 — 강조 괄호가 이모티콘 구획을 건너 짝을 이루면 오탐 없음(실기 모양)', async () => {
    const { lookup } = makeLookup();
    for (const text of [
      '{{{grin, :>}}}',
      '{{happy, smile}}, {{{closed eyes, {{^ ^, hand over own mouth}}}}}',
      '{{{{{{{> <}}}}}}}',
      '[[[[[comic]]]]]',
      '1girl, {{{grin, :>}}}, {{{{{{{> <}}}}}}}, [[[[[comic]]]]], {{happy, smile}}',
      '[[:<]], {{ ;) }}, [:(, sad]',
    ]) {
      const r = await checkPromptStyle(one(text), 'natural', lookup);
      expect({ text, notes: r.syntaxNotes }).toEqual({ text, notes: [] });
    }
  });

  test('A4 파트 7 — 진짜 짝이 안 맞는 글은 계속 잡고, 이모티콘 단독은 계속 면제', async () => {
    const { lookup } = makeLookup();
    const bad = async (text: string) => (await checkPromptStyle(one(text), 'natural', lookup)).syntaxNotes.map((x) => x.text);
    expect(await bad('{{{grin, :>}}')).toEqual(['{{{grin']);
    expect(await bad('{{smile}, :)')).toEqual(['{{smile}']);
    expect(await bad('smile]], :<')).toEqual(['smile]]']);
    expect(await bad('{smile, (jeans')).toEqual(['{smile, (jeans']);
    // 이모티콘 단독
    expect(await bad(':(')).toEqual([]);
    expect(await bad('>:)')).toEqual([]);
    expect(await bad(':}, :{, ;]')).toEqual([]);
    // 이모티콘 구획의 여는 괄호가 글자 괄호 사이에 끼어도 글자 괄호를 오류로 만들지 않음
    expect(await bad('{smile, {{:<, grin}')).toEqual([]);
    expect(await bad('{smile, :{, grin}')).toEqual([]);
    expect(await bad('[smile, :[, grin], {{x}')).toEqual(['{{x}']);
  });

  test('A4 파트 7 — 한 칸의 같은 종류 괄호 알림은 한 번만(구획이 많으면 「외 N곳」)', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('{a, {b, {c, {d, {e'), 'natural', lookup);
    expect(r.syntaxNotes).toEqual([{ field: 'f', kind: 'unbalanced-bracket', text: '{a, {b, {c 외 2곳' }]);
    const same = await checkPromptStyle(one('{{{{{{{{smile'), 'natural', lookup);
    expect(same.syntaxNotes).toEqual([{ field: 'f', kind: 'unbalanced-bracket', text: '{{{{{{{{smile' }]);
    // 칸이 둘이면 칸마다 한 건
    const two = await checkPromptStyle(
      [
        { field: 'a', before: '', after: '{x' },
        { field: 'b', before: '', after: 'y]' },
      ],
      'natural',
      lookup,
    );
    expect(two.syntaxNotes.map((n) => n.field)).toEqual(['a', 'b']);
    // SD 식 가중치도 같은 글자는 한 번만
    const sd = await checkPromptStyle(one('(smile:1.2), (smile:1.2)'), 'natural', lookup);
    expect(sd.syntaxNotes).toEqual([{ field: 'f', kind: 'sd-weight', text: '(smile:1.2)' }]);
  });

  test('A4 파트 7 — 고치기 전에 이미 괄호 문제가 있던 칸은 태그를 바꿔도 새 알림으로 치지 않음', async () => {
    const { lookup } = makeLookup();
    const before = '{{{smile, 1girl, {oops';
    const after = '{{{grin, 1girl, {oops';
    const r = await checkPromptStyle(one(after, before), 'natural', lookup);
    expect(r.syntaxNotes).toEqual([]);
    // 고치기 전에 없던 문제는 알림
    const fresh = await checkPromptStyle(one('{{grin, 1girl', '{{smile}}, 1girl'), 'natural', lookup);
    expect(fresh.syntaxNotes.map((n) => n.kind)).toEqual(['unbalanced-bracket']);
  });

  test('strict 에서도 문법 알림만으로는 거부하지 않음', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(one('{{smile}, 1girl'), 'strict', lookup);
    expect(r.ok).toBe(true);
    expect(r.syntaxNotes).toHaveLength(1);
  });
});

describe('목록 상한', () => {
  test('각 목록 상한, 넘는 개수는 omitted·「그 밖 N개」, strict 판정은 전체로', async () => {
    const { lookup } = makeLookup();
    const after = Array.from({ length: 60 }, (_, i) => `nope${i}`).join(', ');
    const r = await checkPromptStyle(one(after), 'strict', lookup);
    expect(r.unknown).toHaveLength(50);
    expect(r.omitted.unknown).toBe(10);
    expect(r.checked).toBe(60);
    expect(summarizePromptStyleCheck(r)).toContain('사전에 없는 태그 60개');
    expect(summarizePromptStyleCheck(r)).toContain('(그 밖 10개)');

    const small = await checkPromptStyle(one('nope1, nope2, nope3'), 'strict', lookup, { listLimit: 0 });
    expect(small).toMatchObject({ ok: false, unknown: [], omitted: { unknown: 3 } });
  });
});

describe('여러 필드', () => {
  test('필드마다 따로 비교하고 결과에 필드 이름', async () => {
    const { lookup } = makeLookup();
    const r = await checkPromptStyle(
      [
        { field: 'front', before: 'free text here', after: 'free text here, smile' },
        { field: 'back', before: '', after: 'free text here, longhair' },
        { field: 'uc', before: 'bad', after: 'bad' },
      ],
      'guided',
      lookup,
    );
    expect(r.checked).toBe(3);
    expect(r.unknown).toEqual([{ field: 'back', text: 'free text here' }]);
    expect(r.aliases).toEqual([{ field: 'back', text: 'longhair', canonical: 'long hair' }]);
    // 걸린 필드가 하나뿐이면 필드 이름을 붙이지 않는다
    expect(summarizePromptStyleCheck(r)).toContain('사전에 없는 태그 1개: free text here');

    const two = await checkPromptStyle(
      [
        { field: 'front', before: '', after: 'qqq' },
        { field: 'back', before: '', after: 'qqq' },
      ],
      'guided',
      lookup,
    );
    expect(two.unknown).toEqual([
      { field: 'front', text: 'qqq' },
      { field: 'back', text: 'qqq' },
    ]);
    expect(summarizePromptStyleCheck(two)).toContain('[front] qqq, [back] qqq');
  });

  test('사전 조회 실패는 그 후보가 없는 것으로', async () => {
    const lookup = jest.fn(async () => {
      throw new Error('db');
    });
    const r = await checkPromptStyle(one('smile'), 'guided', lookup);
    expect(r.unknown).toEqual([{ field: 'f', text: 'smile' }]);
  });
});
