// AI 에이전트 A0 — 읽기 도구 넷의 정의(MCP tools/list 에 그대로 실린다). 순수 데이터.
//
// 호환(까다로운 호스트 대비): 입력 스키마는 평평하게 — $ref·oneOf·nullable 조합 없음, additionalProperties: false.
// 이름은 영문(MCP 권장 문자 집합), title·description 은 한국어. 모두 읽기 전용 표시(readOnlyHint — 호스트가 승인을 줄일 수 있게).

export const AGENT_TOOL_NAMES = ['project_overview', 'scene_list', 'scene_detail', 'tag_search'] as const;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export const SCENE_LIST_DEFAULT_LIMIT = 30;
export const SCENE_LIST_MAX_LIMIT = 100;
export const TAG_SEARCH_DEFAULT_LIMIT = 15;
export const TAG_SEARCH_MAX_LIMIT = 30;
export const TAG_QUERY_MAX_LENGTH = 80;
export const SCENE_NAME_MAX_LENGTH = 300;
/** 도구 결과 한 번의 크기 상한(바이트, UTF-8). 넘으면 자르지 않고 나눠 읽으라는 오류. */
export const AGENT_RESULT_MAX_BYTES = 40_000;

/** 태그 사전의 분류(Danbooru 분류 번호) — 사람이 읽을 이름 ↔ 번호. 자동완성 아이콘(PromptEditTextArea)과 같은 표. */
export const TAG_CATEGORY_BY_NAME = {
  general: 0,
  artist: 1,
  copyright: 3,
  character: 4,
  meta: 5,
} as const;
export type TagCategoryName = keyof typeof TAG_CATEGORY_BY_NAME;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export interface AgentToolDef {
  name: AgentToolName;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: typeof READ_ONLY_ANNOTATIONS & { title: string };
}

function def(
  name: AgentToolName,
  title: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): AgentToolDef {
  return {
    name,
    title,
    description,
    inputSchema: {
      type: 'object',
      properties,
      ...(required.length > 0 ? { required } : {}),
      additionalProperties: false,
    },
    annotations: { ...READ_ONLY_ANNOTATIONS, title },
  };
}

const SCENE_TYPE_PROP = {
  type: 'string',
  enum: ['scene', 'inpaint'],
  description: "'scene' = 이미지생성 씬, 'inpaint' = 이미지변형(I2I·인페인트·미러) 씬. 기본 'scene'.",
};

export const AGENT_TOOL_DEFS: readonly AgentToolDef[] = [
  def(
    'project_overview',
    '프로젝트 개요',
    '지금 초점이 있는 SDStudio 창에 열린 프로젝트의 요약: 이름, 생성 씬·변형 씬 수, 이미지·즐겨찾기 수, 예약(대기열) 상태, 고른 모델. 읽기만 합니다.',
    {},
  ),
  def(
    'scene_list',
    '씬 목록',
    `열린 프로젝트의 씬 요약 목록(이름·종류·해상도·이미지 수·즐겨찾기 수, 변형 씬은 워크플로 종류). 쪽을 나눠 읽습니다 — offset 부터 limit 개, 다음 쪽은 nextOffset(없으면 null). 결과가 약 ${Math.round(AGENT_RESULT_MAX_BYTES / 1000)}KB 를 넘으면 자르지 않고 limit 을 줄이라는 오류를 돌려줍니다.`,
    {
      type: SCENE_TYPE_PROP,
      offset: { type: 'integer', minimum: 0, description: '건너뛸 개수. 기본 0.' },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: SCENE_LIST_MAX_LIMIT,
        description: `가져올 개수. 기본 ${SCENE_LIST_DEFAULT_LIMIT}, 최대 ${SCENE_LIST_MAX_LIMIT}.`,
      },
      query: {
        type: 'string',
        maxLength: SCENE_NAME_MAX_LENGTH,
        description: '씬 이름 부분 일치(대소문자 무시). 선택.',
      },
    },
  ),
  def(
    'scene_detail',
    '씬 상세',
    '씬 하나의 편집 가능한 값(프롬프트 슬롯·네거티브·캐릭터 프롬프트·해상도, 변형 씬은 사전 세팅 값). 이미지 파일 목록·이미지 데이터는 싣지 않고 개수만 줍니다.',
    {
      type: SCENE_TYPE_PROP,
      name: {
        type: 'string',
        minLength: 1,
        maxLength: SCENE_NAME_MAX_LENGTH,
        description: '씬 이름(scene_list 의 name 그대로).',
      },
    },
    ['name'],
  ),
  def(
    'tag_search',
    '태그 찾기',
    '앱의 태그 사전(자동완성과 같은 사전 — 지금 고른 모델에 맞는 것)에서 태그를 찾습니다. 이름·분류·게시물 수, 별칭이면 대표 태그를 줍니다. 사전에 없는 태그 이름을 지어내지 말고 이것으로 확인하세요.',
    {
      query: {
        type: 'string',
        minLength: 1,
        maxLength: TAG_QUERY_MAX_LENGTH,
        description: "찾을 말(영문 태그·한글 등). 'artist:' 로 시작하면 작가 분류에서 찾습니다.",
      },
      category: {
        type: 'string',
        enum: Object.keys(TAG_CATEGORY_BY_NAME),
        description: 'general(일반)·artist(작가)·copyright(작품)·character(캐릭터)·meta(메타). 선택.',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: TAG_SEARCH_MAX_LIMIT,
        description: `가져올 개수. 기본 ${TAG_SEARCH_DEFAULT_LIMIT}, 최대 ${TAG_SEARCH_MAX_LIMIT}.`,
      },
    },
    ['query'],
  ),
];
