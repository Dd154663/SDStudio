// AI 에이전트 A0 — 읽기 도구의 정의(MCP tools/list 에 그대로 실린다). 순수 데이터.
// A0 의 넷(이름·제목·설명·스키마·순서 불변) 뒤에 A2 파트 2 의 셋(사전 세팅·조각·프롬프트 미리보기)을 이 순서로 더했다.
//
// 호환(까다로운 호스트 대비): 입력 스키마는 평평하게 — $ref·oneOf·nullable 조합 없음, additionalProperties: false.
// 이름은 영문(MCP 권장 문자 집합), title·description 은 한국어. 모두 읽기 전용 표시(readOnlyHint — 호스트가 승인을 줄일 수 있게).

export const AGENT_TOOL_NAMES = [
  'project_overview',
  'scene_list',
  'scene_detail',
  'tag_search',
  'preset_detail',
  'piece_list',
  'prompt_preview',
] as const;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export const SCENE_LIST_DEFAULT_LIMIT = 30;
export const SCENE_LIST_MAX_LIMIT = 100;
export const TAG_SEARCH_DEFAULT_LIMIT = 15;
export const TAG_SEARCH_MAX_LIMIT = 30;
export const TAG_QUERY_MAX_LENGTH = 80;
export const SCENE_NAME_MAX_LENGTH = 300;
export const WORKFLOW_TYPE_MAX_LENGTH = 100;
export const PRESET_NAME_MAX_LENGTH = 300;
export const PIECE_LIST_DEFAULT_LIMIT = 30;
export const PIECE_LIST_MAX_LIMIT = 100;
export const PIECE_QUERY_MAX_LENGTH = 100;
export const PIECE_GROUP_MAX_LENGTH = 300;
/** 조각 이름 글자 수 상한(A4 파트 5 piece_edit — 그룹 이름과 같은 값) */
export const PIECE_NAME_MAX_LENGTH = 300;
/** scene_detail 의 names(여러 씬 한 번에 — A4 파트 7) 개수 상한 */
export const SCENE_DETAIL_NAMES_MAX = 40;
export const PROMPT_PREVIEW_DEFAULT_LIMIT = 3;
export const PROMPT_PREVIEW_MAX_LIMIT = 10;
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
    `씬 하나의 편집 가능한 값(프롬프트 슬롯·네거티브·캐릭터 프롬프트·해상도, 변형 씬은 사전 세팅 값). 이미지 파일 목록·이미지 데이터는 싣지 않고 개수만 줍니다. 여러 씬을 한 번에 읽으려면 name 대신 names(씬 이름 목록, 최대 ${SCENE_DETAIL_NAMES_MAX}개)를 쓰세요 — 결과는 items(씬마다 name 하나로 읽은 것과 같은 모양)·notFound(없는 이름)·notIncluded(크기 상한 때문에 이번에 싣지 못한 이름 — 다시 부르세요).`,
    {
      type: SCENE_TYPE_PROP,
      name: {
        type: 'string',
        minLength: 1,
        maxLength: SCENE_NAME_MAX_LENGTH,
        description: '씬 이름(scene_list 의 name 그대로). names 와 함께 쓰지 않습니다.',
      },
      // A4 파트 7(2026-11-30 사용자 요청) — 선택 칸 하나를 더함(기존 칸·이름·순서는 그대로). name 과 둘 중 하나라 required 는 두지 않는다.
      names: {
        type: 'array',
        minItems: 1,
        maxItems: SCENE_DETAIL_NAMES_MAX,
        items: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
        description: `여러 씬을 한 번에 읽을 때의 씬 이름 목록(최대 ${SCENE_DETAIL_NAMES_MAX}개, 준 순서대로). name 과 함께 쓰지 않습니다.`,
      },
    },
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
  def(
    'preset_detail',
    '사전 세팅 상세',
    '열린 프로젝트의 사전 세팅 하나(그림체 프리셋 값·공용 값·추가 프롬프트). 프롬프트 칸(상위·하위·네거티브, 이지 모드의 캐릭터·배경·밴 리스트, 캐릭터 프롬프트, 추가 프롬프트)은 prompts 에 칸 이름·화면 이름·값·소속(preset·shared·session)으로 따로 모으고, 나머지 값(샘플링 등)은 values 에 줍니다. workflow·name 을 생략하면 지금 고른 것. 변형 씬의 사전 세팅은 씬마다 따로 있어 scene_detail 로 읽습니다. 이미지·참조 이미지는 싣지 않고 있음 여부·개수만 줍니다.',
    {
      workflow: {
        type: 'string',
        minLength: 1,
        maxLength: WORKFLOW_TYPE_MAX_LENGTH,
        description: '작업 종류(예: SDImageGen·SDImageGenEasy — 결과의 workflows 목록). 생략 = 지금 고른 것.',
      },
      name: {
        type: 'string',
        minLength: 1,
        maxLength: PRESET_NAME_MAX_LENGTH,
        description: '프리셋 이름(결과의 presetNames 목록). 생략 = 지금 고른 것.',
      },
    },
  ),
  def(
    'piece_list',
    '프롬프트 조각 목록',
    `프롬프트 조각(프롬프트에 <그룹.이름> 으로 넣는 글 묶음) 목록. scope = project(이 프로젝트)·global(전역)·all(기본, 프로젝트 먼저). 같은 <그룹.이름> 이 양쪽에 있으면 프로젝트 것이 쓰이고 가려진 쪽은 shadowed 가 true 입니다. multi 가 true 인 조각은 부를 때마다 줄 하나를 무작위로 고릅니다. 쪽을 나눠 읽습니다 — offset 부터 limit 개, 다음 쪽은 nextOffset(없으면 null). 결과가 약 ${Math.round(AGENT_RESULT_MAX_BYTES / 1000)}KB 를 넘으면 자르지 않고 limit 을 줄이라는 오류를 돌려줍니다.`,
    {
      scope: {
        type: 'string',
        enum: ['project', 'global', 'all'],
        description: "'project' = 이 프로젝트의 조각, 'global' = 전역 조각(모든 프로젝트 공용), 'all' = 둘 다. 기본 'all'.",
      },
      group: {
        type: 'string',
        minLength: 1,
        maxLength: PIECE_GROUP_MAX_LENGTH,
        description: '그룹 이름(정확히 일치). 선택.',
      },
      query: {
        type: 'string',
        maxLength: PIECE_QUERY_MAX_LENGTH,
        description: '조각 이름·내용 부분 일치(대소문자 무시). 선택.',
      },
      offset: { type: 'integer', minimum: 0, description: '건너뛸 개수. 기본 0.' },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: PIECE_LIST_MAX_LIMIT,
        description: `가져올 개수. 기본 ${PIECE_LIST_DEFAULT_LIMIT}, 최대 ${PIECE_LIST_MAX_LIMIT}.`,
      },
    },
  ),
  def(
    'prompt_preview',
    '프롬프트 미리보기',
    '생성 씬 하나가 실제로 보낼 프롬프트를 씬 편집 창의 미리보기와 같은 방법으로 만들어, 조합 앞에서부터 limit 개를 보여 줍니다(조각 참조를 펼친 최종 글자·캐릭터 프롬프트·네거티브). 품질 태그와 네거티브 프리셋은 전송 직전에 설정에 따라 더 붙으며 여기에는 없습니다. {a|b} 나 multi 조각 같은 무작위 요소는 부를 때마다 달라지는 표본입니다. 변형 씬은 아직 지원하지 않습니다.',
    {
      type: SCENE_TYPE_PROP,
      name: {
        type: 'string',
        minLength: 1,
        maxLength: SCENE_NAME_MAX_LENGTH,
        description: '씬 이름(scene_list 의 name 그대로).',
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: PROMPT_PREVIEW_MAX_LIMIT,
        description: `보여 줄 조합 수. 기본 ${PROMPT_PREVIEW_DEFAULT_LIMIT}, 최대 ${PROMPT_PREVIEW_MAX_LIMIT}.`,
      },
    },
    ['name'],
  ),
];
