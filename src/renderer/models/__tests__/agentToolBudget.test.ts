// 에이전트 도구 정의의 글자 예산(2026-12-04 사용자 지시 — 도구 설명 다이어트, 2026-12-05 사용자 결정 — 상한 다시 보기).
//
// 까닭: 도구 정의가 모델에게 실리는 때가 호스트마다 다르다. Claude Code 는 기본값에서 세션을 열 때 도구 이름과 서버 안내문만
//   싣고, 설명·스키마는 그 도구를 찾을 때 싣는다(서버 안내문은 4,096자에서 뒤가 잘린다). 도구 정의 전체를 처음부터 싣는
//   호스트도 있다. 그래서 상한을 둘로 나눈다.
//   · 항상 실리는 것 = 서버 안내문: 4,000자(잘리는 자리 아래). 공통 규칙과 도구 이름 색인만 두고, 색인은 앞쪽에 둔다.
//   · 찾을 때 실리는 것 = 도구 설명: 하나 600자. 600자는 갈래·연산이 많은 복합 도구를 위한 수이고, 단순한 도구는 100~200자 안팎.
//   · 전부 싣는 호스트를 위한 안전판 = tools/list 전체 32,000자(2026-12-06 에 26,000 에서 — 찾을 때만 싣는 호스트에서는 비용이 없는 수). 설명 합의 상한은 이것이 대신한다.
//   입력 스키마는 실을 때 길이·범위 값을 골라 뺀다(agentEndpoint 의 slimInputSchema — 검사는 각 도구의 parse 가 한다).
// 새 도구를 더할 때는 이 예산 안에서 쓴다. 전체 상한은 사용자 결정으로만 올린다(작업 중에 맞추려고 올리지 않는다). 서버 안내문 4,000자와
// 설명 하나 600자는 올리지 않는다(앞은 호스트가 자르는 자리, 뒤는 짧게 쓰기 위한 수).

import { AGENT_SERVER_INSTRUCTIONS } from '../../../main/agent/mcpProtocol';
import { endpointToolList, slimInputSchema } from '../agent/agentEndpoint';
import { AGENT_ACTIONS } from '../agent/agentReadTools';

/** 도구 설명 하나의 상한(글자) — 갈래·연산이 많은 복합 도구용. 단순한 도구는 100~200자 안팎으로 쓴다. */
const TOOL_DESCRIPTION_MAX = 600;
/** 입력 스키마 속성 설명 하나의 상한(글자 — 중첩 속성·items 까지) */
const PROPERTY_DESCRIPTION_MAX = 100;
/**
 * tools/list 결과 전체(JSON.stringify 길이)의 상한 — 도구 정의를 처음부터 다 싣는 호스트를 위한 안전판.
 * 2026-12-05 에 21,000 에서 26,000 으로(설명 하나 600자 + 스키마 값 골라 빼기와 한 묶음으로 정함),
 * 2026-12-06 에 32,000 으로(사용자 결정 — 묶음 4 앞, 25,995 로 포화. 도구 하나 평균 960자쯤 = 여섯 개 분량),
 * 2026-12-08 에 36,000 으로(사용자 결정 — 묶음 5 의 이미지 보기·표시·휴지통이 32,000 을 넘김. 도구 추가가 안정되면
 * 교차 검토로 도구를 조정한 뒤 상한을 고정한다는 방침),
 * 2026-12-10 에 40,000 으로(사용자 결정 — 묶음 5 후속의 image_derive·image_attach 넓히기가 36,000 을 넘김). 전체 상한은 사용자 결정으로만 올린다.
 */
const TOOLS_LIST_MAX = 40_000;
/** 서버 안내문(이어 붙인 길이)의 상한 — Claude Code 가 4,096자에서 자르므로 그 아래. */
const INSTRUCTIONS_MAX = 4_000;
/** 도구 이름 색인이 다 들어가야 하는 앞부분의 길이 — 옛 판 Claude Code 는 2,048자에서 잘랐다. */
const INSTRUCTIONS_INDEX_WITHIN = 2_048;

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

  test(`서버 안내문 앞 ${INSTRUCTIONS_INDEX_WITHIN}자 안에 모든 도구 이름이 있다(설명을 나중에 싣는 호스트가 이름으로 찾는다)`, () => {
    const front = AGENT_SERVER_INSTRUCTIONS.slice(0, INSTRUCTIONS_INDEX_WITHIN);
    const missing = tools.map((t) => t.name).filter((name) => !new RegExp(`\\b${name}\\b`).test(front));
    expect(missing).toEqual([]);
  });
});

describe('tools/list에 싣는 입력 스키마(길이·범위 값을 골라 뺌)', () => {
  const schema = {
    type: 'object',
    additionalProperties: false,
    required: ['names'],
    properties: {
      names: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', minLength: 1, maxLength: 200 } },
      limit: { type: 'integer', minimum: 1, maximum: 100, description: '쪽 크기' },
      column: { type: 'integer', minimum: 0, maximum: 999 },
      waitSeconds: { type: 'integer', minimum: 0, maximum: 30 },
      // 속성 이름이 키워드와 같아도 속성으로 본다
      maximum: { type: 'string', enum: ['a', 'b'], maxLength: 5 },
      ops: {
        type: 'array',
        maxItems: 50,
        items: {
          type: 'object',
          properties: { index: { type: 'integer', minimum: 0, maximum: 19 }, row: { type: 'integer', minimum: 0, maximum: 999 } },
        },
      },
    },
  };

  test('minLength·maxLength·minimum·minItems·additionalProperties는 빼고, maximum은 limit·waitSeconds·index에만 남기고, maxItems는 남긴다', () => {
    expect(slimInputSchema(schema)).toEqual({
      type: 'object',
      required: ['names'],
      properties: {
        names: { type: 'array', maxItems: 20, items: { type: 'string' } },
        limit: { type: 'integer', maximum: 100, description: '쪽 크기' },
        column: { type: 'integer' },
        waitSeconds: { type: 'integer', maximum: 30 },
        maximum: { type: 'string', enum: ['a', 'b'] },
        ops: {
          type: 'array',
          maxItems: 50,
          items: { type: 'object', properties: { index: { type: 'integer', maximum: 19 }, row: { type: 'integer' } } },
        },
      },
    });
  });

  test('정의의 스키마는 바꾸지 않는다(실을 때만 뺀다)', () => {
    const before = JSON.stringify(schema);
    slimInputSchema(schema);
    expect(JSON.stringify(schema)).toBe(before);
    const def = AGENT_ACTIONS.defs.find((d) => d.name === 'scene_read')!;
    expect((def.inputSchema as any).properties.limit.minimum).toBeDefined();
  });

  test('실린 스키마에 뺀 키워드가 남지 않고, 속성 이름·required·설명은 정의와 같다', () => {
    const strip = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(strip);
      if (!node || typeof node !== 'object') return node;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        if (k === 'properties') {
          out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([n, c]) => [n, strip(c)]));
        } else if (!['minLength', 'maxLength', 'minimum', 'maximum', 'minItems', 'additionalProperties'].includes(k)) {
          out[k] = strip(v);
        }
      }
      return out;
    };
    for (const t of tools) {
      const def = AGENT_ACTIONS.defs.find((d) => d.name === t.name)!;
      expect(JSON.stringify(t.inputSchema)).not.toMatch(/"(minLength|maxLength|minimum|minItems|additionalProperties)":/);
      expect(strip(t.inputSchema)).toEqual(strip(def.inputSchema));
    }
  });
});

// 2026-12-12 도구 구조 정리 2 — 설명 문체 규칙(SPEC 「도구 설명 문체」)
describe('도구 설명 문체', () => {
  const tools = endpointToolList(AGENT_ACTIONS as any, 'desktop').tools as any[];
  const propTexts = (node: any, out: string[] = []): string[] => {
    if (!node || typeof node !== 'object') return out;
    if (typeof node.description === 'string') out.push(node.description);
    for (const v of Object.values(node.properties ?? {})) propTexts(v, out);
    if (node.items) propTexts(node.items, out);
    return out;
  };
  const texts = tools.flatMap((t) => [t.description as string].concat(propTexts(t.inputSchema)));

  test('하는 일은 명사형, 지킬 것은 「~할 것」 — 「~니다」·「~세요」로 끝내지 않는다', () => {
    for (const text of texts) expect(text).not.toMatch(/(니다|세요)(?=[.,)\s]|$)/);
  });

  test('영문·숫자·닫는 괄호 뒤의 조사는 붙여 쓴다', () => {
    for (const text of texts) expect(text).not.toMatch(/[A-Za-z0-9_)\]」] (은|는|이|가|을|를|의|에|로|으로|와|과)(?=[ ,.)]|$)/);
  });

  test('줄을 나누는 것은 연산·갈래가 넷 이상인 도구뿐이고, 다른 도구는 한 단락', () => {
    const lined = tools.filter((t) => (t.description as string).includes('\n')).map((t) => t.name);
    expect(lined.sort()).toEqual(
      ['delete', 'image_view', 'piece_edit', 'preset_manage', 'preset_read', 'project_manage', 'scene_manage', 'scene_read', 'scene_slots_edit', 'trash_restore'].sort(),
    );
  });

  test('결정 L — 설명에서 빠져 있던 다섯 가지', () => {
    const d = (name: string) => tools.find((t) => t.name === name).description as string;
    for (const name of ['prompt_search', 'prompt_replace']) {
      expect(d(name)).toContain('scope 생략 = 전부');
      expect(d(name)).toContain('type 생략 = 생성·변형 씬 모두');
    }
    expect(d('prompt_replace')).toContain('scenes를 주면 그 씬들만');
    expect(d('inpaint_image')).toContain('0~1 비율(왼쪽 위 기준)');
    expect(d('preset_edit')).toContain('글 = scene_prompt_edit, 강도·시드 = scene_write');
    expect(d('trash_restore')).toContain('target 생략 = 씬');
    expect(d('project_create')).toContain('씬 템플릿은 ②의 source로 쓸 수 없음');
    expect(d('project_create')).toContain('scene_manage의 add_from');
  });

  test('안내문에 있어도 설명에 남기는 것 — 통째 교체·하나씩 차례로·다시 읽기·「전체 허용」', () => {
    const d = (name: string) => tools.find((t) => t.name === name).description as string;
    for (const name of ['scene_prompt_edit', 'preset_edit']) expect(d(name)).toContain('새 글 전체(덧붙이기 아님');
    for (const name of ['scene_rename', 'delete', 'trash_restore', 'project_manage', 'project_batch_create']) expect(d(name)).toContain('하나씩 차례로');
    expect(d('project_open')).toContain('다시 읽을 것');
    for (const name of ['delete', 'queue_run']) expect(d(name)).toContain('「전체 허용」');
  });

  test('전후 대조에서 고친 것 — type은 최상위·시트 4장·빼기의 all 범위·되돌리기 예외', () => {
    const d = (name: string) => tools.find((t) => t.name === name).description as string;
    expect(d('trash_restore')).toContain('image: 최상위 type과 items마다 scene·name·trashedAt');
    expect(d('image_view')).toContain('한 호출에 시트 4장까지');
    expect(d('queue_edit')).toContain('scenes 또는 all: true(그 type의 전부)');
    expect(d('scene_rename')).toContain('되돌리기는 이름마다');
    expect(d('trash_restore')).toContain('되돌리기는 씬마다');
  });
});
