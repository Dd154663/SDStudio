// 에이전트 도구 정의의 글자 예산(2026-12-04 사용자 지시 — 도구 설명 다이어트).
//
// 까닭: MCP 호스트는 도구 정의(tools/list) 전체와 서버 안내문을 대화마다 모델에게 싣는다. 도구 설명이 도구당 수백~천여 자로
//   불어나 tools/list 가 5만 자에 가까워졌다. 사용자 기준은 「도구 정의 전체가 10,000~15,000 안팎」이고, 이번 정리로
//   설명은 도구당 한두 문장(형제 도구와의 차이·스키마로 못 적는 입력 형식·되돌릴 수 없는 결과만), 공통 규칙(revision·권한 모드·
//   preview·되돌리기·쪽 나누기·사용자 데이터)은 서버 안내문에 한 번만 두었다. 입력 스키마의 뼈대(속성 이름·형·enum·상한)는
//   그대로라 tools/list 상한은 그 뼈대 위의 실측값에 여유를 둔 수다.
// 새 도구를 더할 때는 이 예산 안에서 쓴다 — 넘으면 기존 설명을 줄이거나 공통 규칙을 안내문으로 옮기고, 상한을 올리지 않는다.

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { endpointToolList } from '../agent/agentEndpoint';
import { AGENT_ACTIONS } from '../agent/agentReadTools';

/** 도구 설명 하나의 상한(글자) */
const TOOL_DESCRIPTION_MAX = 300;
/** 도구 설명 합의 상한(글자) */
const TOOL_DESCRIPTION_SUM_MAX = 5_000;
/** 입력 스키마 속성 설명 하나의 상한(글자 — 중첩 속성·items 까지) */
const PROPERTY_DESCRIPTION_MAX = 100;
/**
 * tools/list 결과 전체(JSON.stringify 길이)의 상한 — 2026-12-04 다이어트 뒤 실측 약 21,650(상한 22,000), 같은 날 통폐합 1군
 * (28 → 24개) 뒤 실측 19,972 × 1.05 를 500 단위로 올린 수로 내렸다(올리지 않는다).
 */
const TOOLS_LIST_MAX = 21_000;
/** 서버 안내문(이어 붙인 길이)의 상한 */
const INSTRUCTIONS_MAX = 5_000;

type Tool = { name: string; description: string; inputSchema: Record<string, unknown> };

const listed = endpointToolList(AGENT_ACTIONS, 'desktop');
const tools = listed.tools as Tool[];

/** 스키마 안의 속성 설명을 [경로, 글자 수] 로 모은다(properties·items 를 따라 재귀). */
function propertyDescriptions(schema: unknown, path: string, out: [string, number][] = []): [string, number][] {
  if (!schema || typeof schema !== 'object') return out;
  const node = schema as Record<string, unknown>;
  const props = node.properties;
  if (props && typeof props === 'object') {
    for (const [key, value] of Object.entries(props as Record<string, unknown>)) {
      const child = value as Record<string, unknown>;
      if (child && typeof child.description === 'string') out.push([`${path}.${key}`, child.description.length]);
      propertyDescriptions(child, `${path}.${key}`, out);
    }
  }
  if (node.items) propertyDescriptions(node.items, `${path}[]`, out);
  return out;
}

describe('에이전트 도구 정의의 글자 예산', () => {
  test('도구가 하나 이상 나온다(예산 검사가 빈 목록으로 통과하지 않게)', () => {
    expect(tools.length).toBeGreaterThan(0);
  });

  test(`도구 설명 하나 ≤ ${TOOL_DESCRIPTION_MAX}자`, () => {
    const over = tools
      .filter((t) => t.description.length > TOOL_DESCRIPTION_MAX)
      .map((t) => `${t.name}: ${t.description.length}자`);
    expect(over).toEqual([]);
  });

  test(`도구 설명 합 ≤ ${TOOL_DESCRIPTION_SUM_MAX}자`, () => {
    const sum = tools.reduce((n, t) => n + t.description.length, 0);
    const detail = tools.map((t) => `${t.name}: ${t.description.length}자`).join(', ');
    expect({ sum, ok: sum <= TOOL_DESCRIPTION_SUM_MAX, detail }).toEqual({ sum, ok: true, detail });
  });

  test(`스키마 속성 설명 하나 ≤ ${PROPERTY_DESCRIPTION_MAX}자(중첩 속성·items 포함)`, () => {
    const over = tools.flatMap((t) =>
      propertyDescriptions(t.inputSchema, t.name)
        .filter(([, n]) => n > PROPERTY_DESCRIPTION_MAX)
        .map(([p, n]) => `${p}: ${n}자`),
    );
    expect(over).toEqual([]);
  });

  test(`tools/list 전체 ≤ ${TOOLS_LIST_MAX}자`, () => {
    const total = JSON.stringify(listed).length;
    const detail = tools
      .map((t) => `${t.name}: 설명 ${t.description.length}·스키마 ${JSON.stringify(t.inputSchema).length}`)
      .join(', ');
    expect({ total, ok: total <= TOOLS_LIST_MAX, detail }).toEqual({ total, ok: true, detail });
  });

  test(`서버 안내문 ≤ ${INSTRUCTIONS_MAX}자`, () => {
    expect({ length: AGENT_SERVER_INSTRUCTIONS.length, ok: AGENT_SERVER_INSTRUCTIONS.length <= INSTRUCTIONS_MAX }).toEqual({
      length: AGENT_SERVER_INSTRUCTIONS.length,
      ok: true,
    });
  });
});
