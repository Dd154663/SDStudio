// 앱 안 대화 — 답변 글의 마크다운 해석(models/agentChat/markdown). 구조만 뽑고 HTML 은 만들지 않는다.
import { parseAgentChatMarkdown, parseMdInline } from '../agentChat/markdown';

const text = (v: string) => ({ t: 'text', v });

describe('줄 안 조각', () => {
  test('굵게, 기울임, 취소선, 코드, 링크', () => {
    expect(parseMdInline('**굵게**는 되고 *기울임*과 ~~취소~~, `code`')).toEqual([
      { t: 'bold', c: [text('굵게')] },
      text('는 되고 '),
      { t: 'italic', c: [text('기울임')] },
      text('과 '),
      { t: 'strike', c: [text('취소')] },
      text(', '),
      { t: 'code', v: 'code' },
    ]);
    expect(parseMdInline('[문서](https://example.com/a)')).toEqual([{ t: 'link', c: [text('문서')], href: 'https://example.com/a' }]);
    expect(parseMdInline('**굵은 `코드`와 *겹침***')).toEqual([
      { t: 'bold', c: [text('굵은 '), { t: 'code', v: '코드' }, text('와 '), { t: 'italic', c: [text('겹침')] }] },
    ]);
  });

  test('표시가 아닌 것은 글자 그대로: 태그 이름의 밑줄, 곱셈표, 닫히지 않은 표시, 코드 안의 표시', () => {
    expect(parseMdInline('clenched_teeth, anger_vein')).toEqual([text('clenched_teeth, anger_vein')]);
    expect(parseMdInline('2 * 3 * 4')).toEqual([text('2 * 3 * 4')]);
    expect(parseMdInline('***둘 다***')).toEqual([{ t: 'bold', c: [{ t: 'italic', c: [text('둘 다')] }] }]);
    expect(parseMdInline('**닫히지 않음')).toEqual([text('**닫히지 않음')]);
    expect(parseMdInline('`**그대로**`')).toEqual([{ t: 'code', v: '**그대로**' }]);
    expect(parseMdInline('``a ` b``')).toEqual([{ t: 'code', v: 'a ` b' }]);
    expect(parseMdInline('<script>alert(1)</script>')).toEqual([text('<script>alert(1)</script>')]);
  });
});

describe('블록', () => {
  test('제목, 문단(줄바꿈 유지), 구분선', () => {
    expect(parseAgentChatMarkdown('# 큰 제목\n###### 작은 제목\n\n첫 줄\n둘째 줄\n\n---\n끝')).toEqual([
      { t: 'h', level: 1, c: [text('큰 제목')] },
      { t: 'h', level: 4, c: [text('작은 제목')] },
      { t: 'p', c: [text('첫 줄\n둘째 줄')] },
      { t: 'hr' },
      { t: 'p', c: [text('끝')] },
    ]);
    // # 뒤에 띄어쓰기가 없으면 제목이 아니다
    expect(parseAgentChatMarkdown('#태그')).toEqual([{ t: 'p', c: [text('#태그')] }]);
  });

  test('목록: 순서 없음과 있음, 겹침, 이어지는 줄, 항목 사이의 빈 줄', () => {
    expect(parseAgentChatMarkdown('- 하나\n- 둘\n  - 둘의 하나\n  - 둘의 둘\n- 셋')).toEqual([
      {
        t: 'list',
        ordered: false,
        start: 1,
        items: [
          { c: [text('하나')] },
          {
            c: [text('둘')],
            sub: { t: 'list', ordered: false, start: 1, items: [{ c: [text('둘의 하나')] }, { c: [text('둘의 둘')] }] },
          },
          { c: [text('셋')] },
        ],
      },
    ]);
    expect(parseAgentChatMarkdown('3. 셋째\n   이어지는 줄\n\n4. 넷째\n\n문단')).toEqual([
      { t: 'list', ordered: true, start: 3, items: [{ c: [text('셋째\n이어지는 줄')] }, { c: [text('넷째')] }] },
      { t: 'p', c: [text('문단')] },
    ]);
    // 문단 바로 뒤에 붙은 목록
    expect(parseAgentChatMarkdown('바꾼 것:\n* a\n* b').map((b) => b.t)).toEqual(['p', 'list']);
  });

  test('코드 블록: 안의 표시는 그대로, 닫히지 않았으면(받는 중) 끝까지 코드', () => {
    expect(parseAgentChatMarkdown('```json\n{ "a": "**b**" }\n```\n뒤')).toEqual([
      { t: 'code', lang: 'json', v: '{ "a": "**b**" }' },
      { t: 'p', c: [text('뒤')] },
    ]);
    expect(parseAgentChatMarkdown('앞\n```\n- 목록 아님\n# 제목 아님')).toEqual([
      { t: 'p', c: [text('앞')] },
      { t: 'code', lang: '', v: '- 목록 아님\n# 제목 아님' },
    ]);
  });

  test('표: 머리와 줄, 모자란 칸은 채우고 남는 칸은 버린다. 구분 줄이 없으면 표가 아니다', () => {
    expect(parseAgentChatMarkdown('| 씬 | 장수 |\n|---|---:|\n| angry | 4 |\n| curious |\n| a | b | c |\n\n끝')).toEqual([
      {
        t: 'table',
        head: [[text('씬')], [text('장수')]],
        rows: [
          [[text('angry')], [text('4')]],
          [[text('curious')], []],
          [[text('a')], [text('b')]],
        ],
      },
      { t: 'p', c: [text('끝')] },
    ]);
    expect(parseAgentChatMarkdown('a | b\nc | d')).toEqual([{ t: 'p', c: [text('a | b\nc | d')] }]);
  });

  test('인용은 안쪽을 다시 읽는다. 줄바꿈 종류가 달라도 같다', () => {
    expect(parseAgentChatMarkdown('> 인용\r\n> - 항목\r\n\r\n밖')).toEqual([
      { t: 'quote', c: [{ t: 'p', c: [text('인용')] }, { t: 'list', ordered: false, start: 1, items: [{ c: [text('항목')] }] }] },
      { t: 'p', c: [text('밖')] },
    ]);
    expect(parseAgentChatMarkdown('')).toEqual([]);
    expect(parseAgentChatMarkdown('\n\n  \n')).toEqual([]);
  });
});
