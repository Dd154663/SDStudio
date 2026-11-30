// A4 파트 8(2026-11-30) — 「정확 일치」·「주석도 검색」의 순수 규칙(models/promptTagMatch + promptFind 의 선택 인자).
//   · 글자 찾기 대 정확 일치, 앞뒤 공백·줄바꿈·강조 괄호·가중치·artist:·밑줄과 공백·대소문자 스위치·주석 스위치·{a|b}·조각 참조
//   · 오프셋 범위가 원문과 맞는지(강조 표시용), 하나 바꾸기·모두 바꾸기(알맹이만, 다시 찾으면 0건)
//   · 처음 값(스위치 생략·처음 값을 그대로 넘김)이면 종전 결과와 같음
//   · 화면의 모두 바꾸기와 에이전트 tag 치환(fieldReplacerOf)이 같은 결과(깔끔하게 바꿀 수 있는 모양에서)
import {
  findPromptMatches,
  isBlockedExactReplacement,
  isDefaultPromptFindOptions,
  replaceAllPromptMatches,
  replacePromptMatchAt,
} from '../promptFind';
import type { PromptFindOptions } from '../promptFind';
import {
  parsePromptTagQuery,
  promptCheckTerms as movedTerms,
  promptTagHit,
  promptTagMatchRanges,
  replacePromptTagIn,
  rewritePromptTagCore,
} from '../promptTagMatch';
import { promptCheckTerms as styleTerms } from '../agent/promptStyleCheck';
import { fieldReplacerOf } from '../agent/agentPromptReplace';

const EXACT: PromptFindOptions = { exact: true, includeComments: true };
const EXACT_NO_COMMENTS: PromptFindOptions = { exact: true, includeComments: false };
const NO_COMMENTS: PromptFindOptions = { exact: false, includeComments: false };

const spans = (text: string, q: string, cs = false, opts?: PromptFindOptions) =>
  findPromptMatches(text, q, cs, opts).map((m) => text.slice(m.start, m.end));

describe('정확 일치 — 찾기', () => {
  test('글자 찾기는 smile 이 든 태그 모두, 정확 일치는 태그 하나가 통째로 smile 인 것만', () => {
    const t = 'smile, light smile, seductive smile, smiley face, {{smile}}';
    expect(spans(t, 'smile')).toHaveLength(5);
    expect(spans(t, 'smile', false, EXACT)).toEqual(['smile', 'smile']);
    expect(findPromptMatches(t, 'smile', false, EXACT).map((m) => m.start)).toEqual([0, t.indexOf('{{smile}}') + 2]);
  });

  test('앞뒤 공백·줄바꿈 구분·강조 괄호·가중치는 무시, 범위는 알맹이', () => {
    const t = '1girl,   smile  \nsmile\n1.2::smile::, [[smile]], -1::smile, blue::';
    const found = findPromptMatches(t, 'smile', false, EXACT);
    expect(found.map((m) => t.slice(m.start, m.end))).toEqual(['smile', 'smile', 'smile', 'smile', 'smile']);
    // 찾는 말 쪽의 장식·공백도 벗긴다
    expect(spans(t, '  {smile} ', false, EXACT)).toHaveLength(5);
  });

  test('밑줄과 공백은 같게, 연속 공백은 하나로', () => {
    const t = 'long_hair, long  hair, longhair';
    expect(spans(t, 'long hair', false, EXACT)).toEqual(['long_hair', 'long  hair']);
    expect(spans(t, 'long_hair', false, EXACT)).toEqual(['long_hair', 'long  hair']);
  });

  test('대소문자 — 구분이 꺼져 있으면 무시, 켜져 있으면 가림(밑줄=공백은 항상)', () => {
    const t = 'Smile, smile, SMILE, Long_Hair';
    expect(spans(t, 'smile', false, EXACT)).toEqual(['Smile', 'smile', 'SMILE']);
    expect(spans(t, 'smile', true, EXACT)).toEqual(['smile']);
    expect(spans(t, 'Long Hair', true, EXACT)).toEqual(['Long_Hair']);
    expect(spans(t, 'Long hair', true, EXACT)).toEqual([]);
    expect(spans(t, 'long hair', true, EXACT)).toEqual([]);
  });

  test('artist: — 이름만 쓰면 접두와 무관, artist: 로 찾으면 접두가 있는 것만', () => {
    const t = 'wlop, artist:wlop, artist: wlop';
    expect(spans(t, 'wlop', false, EXACT)).toEqual(['wlop', 'artist:wlop', 'artist: wlop']);
    expect(spans(t, 'artist:wlop', false, EXACT)).toEqual(['artist:wlop', 'artist: wlop']);
  });

  test('{a|b} 무작위 묶음은 대안마다 — 대안 하나가 통째로 같은 것, 묶음 안팎에 걸친 말은 찾지 않음', () => {
    const t = '{smile|grin}, {a, smile|b}, {red|blue} hair';
    expect(spans(t, 'smile', false, EXACT)).toEqual(['smile', 'smile']);
    expect(spans(t, 'grin', false, EXACT)).toEqual(['grin']);
    expect(spans(t, 'red hair', false, EXACT)).toEqual([]);
  });

  test('조각 참조 <그룹.이름> 은 알맹이가 글자 그대로 같은 구획', () => {
    const t = '<옷.교복>, {<옷.교복>}, <옷.교복> extra, <옷.교복2>';
    expect(spans(t, '<옷.교복>', false, EXACT)).toEqual(['<옷.교복>', '<옷.교복>']);
  });

  test('쉼표가 든 말·태그로 읽히지 않는 말은 일치 없음', () => {
    expect(findPromptMatches('a, b', 'a, b', false, EXACT)).toEqual([]);
    expect(findPromptMatches('{a|b}', '{a|b}', false, EXACT)).toEqual([]);
  });

  test('오프셋은 원문과 맞는다(강조 표시용)', () => {
    const t = '##memo## {{ smile }}, 1.1::artist:wlop::';
    for (const q of ['smile', 'wlop']) {
      for (const m of findPromptMatches(t, q, false, EXACT)) {
        expect(t.slice(m.start, m.end).trim()).toBe(t.slice(m.start, m.end));
        expect(t.slice(m.start, m.end).length).toBeGreaterThan(0);
      }
    }
    expect(spans(t, 'smile', false, EXACT)).toEqual(['smile']);
    expect(spans(t, 'wlop', false, EXACT)).toEqual(['artist:wlop']);
  });
});

describe('주석도 검색', () => {
  const t = 'smile, ##smile, old note## grin ##x##, ##smile##';

  test('글자 찾기 — 켜짐(처음 값)이면 주석 안도, 꺼짐이면 주석 안의 일치를 뺌', () => {
    expect(spans(t, 'smile')).toHaveLength(3);
    expect(spans(t, 'smile', false, NO_COMMENTS)).toEqual(['smile']);
    // 주석에 걸치는 일치도 빠진다
    expect(findPromptMatches('a ##b## c', 'a ##', false, NO_COMMENTS)).toEqual([]);
    expect(findPromptMatches('a ##b## c', 'a ##', false)).toEqual([{ start: 0, end: 4 }]);
  });

  test('정확 일치 — 켜짐이면 주석 기호만 빼고 그 안의 글도 쉼표로 나눠 봄, 꺼짐이면 주석 밖만', () => {
    expect(spans(t, 'smile', false, EXACT)).toEqual(['smile', 'smile', 'smile']);
    expect(spans(t, 'smile', false, EXACT_NO_COMMENTS)).toEqual(['smile']);
    // 주석 기호 자체는 태그가 아님
    expect(spans('##smile##', '##smile##', false, EXACT)).toEqual([]);
    // 주석의 시작·끝은 구획 경계 — 같은 구획에 붙은 주석이 태그를 가리지 않는다
    expect(spans('smile ##메모##, ##메모## smile', 'smile', false, EXACT)).toEqual(['smile', 'smile']);
    expect(spans('smile ##메모##, ##메모## smile', 'smile', false, EXACT_NO_COMMENTS)).toEqual(['smile', 'smile']);
  });

  test('주석이 알맹이 안에 끼면 찾지 않음(바꾸면 주석이 사라지므로)', () => {
    expect(spans('smile ##x## face', 'smile face', false, EXACT_NO_COMMENTS)).toEqual([]);
  });
});

describe('정확 일치 — 바꾸기(알맹이만)', () => {
  test('모두 바꾸기 — 장식은 그대로, 다시 찾으면 0건', () => {
    const t = '{{smile}}, light smile, 1.2::smile::, Smile, smiley face';
    const r = replaceAllPromptMatches(t, 'smile', false, 'grin', EXACT)!;
    expect(r.text).toBe('{{grin}}, light smile, 1.2::grin::, grin, smiley face');
    expect(r.count).toBe(3);
    expect(findPromptMatches(r.text, 'smile', false, EXACT)).toEqual([]);
    expect(r.caret).toEqual([2, 6]);
  });

  test('하나 바꾸기 — 그 자리만, artist: 접두는 자리의 것을 둔다', () => {
    const t = 'artist:wlop, wlop';
    const [first, second] = findPromptMatches(t, 'wlop', false, EXACT);
    expect(replacePromptMatchAt(t, 'wlop', false, first.start, 'mika', EXACT)!.text).toBe('artist:mika, wlop');
    expect(replacePromptMatchAt(t, 'wlop', false, second.start, 'artist:mika', EXACT)!.text).toBe('artist:wlop, artist:mika');
    expect(replacePromptMatchAt(t, 'wlop', false, 3, 'mika', EXACT)).toBeNull();
  });

  test('빈 바꿀 말은 정확 일치에서 막음(null), 글자 찾기는 종전처럼 지우기', () => {
    expect(isBlockedExactReplacement('  ', EXACT)).toBe(true);
    expect(isBlockedExactReplacement('', undefined)).toBe(false);
    expect(replaceAllPromptMatches('a, smile', 'smile', false, '', EXACT)).toBeNull();
    expect(replaceAllPromptMatches('a, smile', 'smile', false, '')!.text).toBe('a, ');
  });

  test('주석 끔 — 주석 안은 그대로', () => {
    const t = 'smile, ##smile## grin';
    expect(replaceAllPromptMatches(t, 'smile', false, 'grin', EXACT_NO_COMMENTS)!.text).toBe('grin, ##smile## grin');
    expect(replaceAllPromptMatches(t, 'smile', false, 'X', NO_COMMENTS)!.text).toBe('X, ##smile## grin');
    expect(replaceAllPromptMatches(t, 'smile', false, 'grin', EXACT)!.text).toBe('grin, ##grin## grin');
  });

  test('rewritePromptTagCore — 조각 참조로 바꾸면 그대로, 접두 없는 자리는 바꿀 말 그대로(앞뒤 공백 제거)', () => {
    expect(rewritePromptTagCore('smile', ' <옷.교복> ')).toBe('<옷.교복>');
    expect(rewritePromptTagCore('smile', ' grin ')).toBe('grin');
    expect(rewritePromptTagCore('Artist: wlop', 'artist:mika')).toBe('Artist: mika');
  });
});

describe('처음 값에서는 종전과 같음', () => {
  const samples = ['cat, dog, CAT', '##cat memo## cat', 'aaaa', '', 'Blue hair, blue eyes'];
  const queries = ['cat', 'CAT', 'aa', 'blue', '##', 'cat memo##'];

  test('스위치 생략 = 처음 값을 넘김 = 대소문자 구분 여부만 보는 종전 계산', () => {
    expect(isDefaultPromptFindOptions(undefined)).toBe(true);
    expect(isDefaultPromptFindOptions({ exact: false, includeComments: true })).toBe(true);
    expect(isDefaultPromptFindOptions({})).toBe(true);
    expect(isDefaultPromptFindOptions(EXACT)).toBe(false);
    expect(isDefaultPromptFindOptions(NO_COMMENTS)).toBe(false);
    for (const t of samples) {
      for (const q of queries) {
        for (const cs of [false, true]) {
          const old = findPromptMatches(t, q, cs);
          expect(findPromptMatches(t, q, cs, { exact: false, includeComments: true })).toEqual(old);
          expect(replaceAllPromptMatches(t, q, cs, 'X', {})).toEqual(replaceAllPromptMatches(t, q, cs, 'X'));
          if (old[0]) {
            expect(replacePromptMatchAt(t, q, cs, old[0].start, 'Y', { includeComments: true })).toEqual(
              replacePromptMatchAt(t, q, cs, old[0].start, 'Y'),
            );
          }
        }
      }
    }
  });

  test('대소문자 구분 글자 찾기의 모두 바꾸기 = String.replaceAll(「찾기 및 변환」 창의 종전 식)', () => {
    for (const t of samples) {
      for (const q of queries) {
        const r = replaceAllPromptMatches(t, q, true, 'Z');
        expect(r ? r.text : t).toBe(t.replaceAll(q, 'Z'));
      }
    }
  });
});

describe('규칙 한 벌 — 화면과 에이전트', () => {
  test('작성 방식 검사의 promptCheckTerms 는 옮긴 함수 그대로(다시 내보냄)', () => {
    expect(styleTerms).toBe(movedTerms);
  });

  test('찾는 말 읽기 — 쉼표·태그 아님을 가른다', () => {
    expect(parsePromptTagQuery('a, b')).toEqual({ ok: false, reason: 'segments' });
    expect(parsePromptTagQuery('{a|b}')).toEqual({ ok: false, reason: 'not-tag' });
    const r = parsePromptTagQuery('{{Smile}}');
    expect(r.ok && r.query.kind === 'term' && r.query.term.key).toBe('smile');
    const ref = parsePromptTagQuery(' <옷.교복> ');
    expect(ref.ok && ref.query.kind === 'ref' && ref.query.ref).toBe('<옷.교복>');
  });

  test('화면의 모두 바꾸기(정확 일치·주석 끔·대소문자 무시) = 에이전트 tag 치환(주석 제외 처음 값)', () => {
    const texts = [
      '{{smile}}, light smile, 1.2::Smile::, smile_, smiley face',
      'artist:wlop, wlop, {wlop|mika}, ##wlop##',
      '1girl\nsmile\n[[smile]], {smile|grin}, ##smile## a',
      '<옷.교복>, {<옷.교복>}, ##<옷.교복>##',
    ];
    const cases: [string, string][] = [
      ['smile', 'grin'],
      ['wlop', 'mika'],
      ['<옷.교복>', '<옷.사복>'],
    ];
    for (const t of texts) {
      for (const [q, rep] of cases) {
        const agent = fieldReplacerOf(q, 'tag', rep)(t);
        const screen = replaceAllPromptMatches(t, q, false, rep, EXACT_NO_COMMENTS);
        expect(agent.problem).toBeUndefined();
        expect(screen ? screen.text : t).toBe(agent.text);
        // 주석도 보면(에이전트 comments: true) 역시 같다
        const agentC = fieldReplacerOf(q, 'tag', rep, true)(t);
        const screenC = replaceAllPromptMatches(t, q, false, rep, EXACT);
        expect(agentC.problem).toBeUndefined();
        expect(screenC ? screenC.text : t).toBe(agentC.text);
      }
    }
  });

  test('에이전트 셈(promptTagHit) — 주석 스위치', () => {
    const r = parsePromptTagQuery('smile');
    if (!r.ok) throw new Error('읽기 실패');
    const t = 'smile, ##smile, smile## grin';
    expect(promptTagHit(t, r.query)?.count).toBe(1);
    expect(promptTagHit(t, r.query, true)?.count).toBe(3);
    expect(promptTagMatchRanges(t, r.query, true)).toHaveLength(3);
    // 주석을 보면 주석 안의 태그도 알맹이만 바꾼다(주석 기호는 그대로)
    expect(replacePromptTagIn(t, r.query, 'grin', false, true).text).toBe('grin, ##grin, grin## grin');
    expect(replacePromptTagIn(t, r.query, 'grin', false).text).toBe('grin, ##smile, smile## grin');
  });
});
