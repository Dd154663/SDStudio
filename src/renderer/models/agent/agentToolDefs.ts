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

// ── 씬 휴지통 도구 셋(덩어리 1 파트 1-3 — scene_delete·trash_list·trash_restore). 정의는 agentSceneDelete.ts·agentSceneTrash.ts,
// 호스트 모델이 읽는 설명만 여기에 모은다(다른 도구와 같이 한국어). 상한도 여기에.

/** scene_delete 한 호출의 씬 수 상한(scene_rename 과 같은 수준) */
export const SCENE_DELETE_MAX = 20;
/** trash_restore 한 호출의 씬 수 상한 */
export const TRASH_RESTORE_MAX = 20;
export const TRASH_LIST_DEFAULT_LIMIT = 30;
export const TRASH_LIST_MAX_LIMIT = 100;

export const SCENE_DELETE_DESCRIPTION =
  '씬을 이미지와 함께 씬 휴지통으로 보냅니다(한 종류, 하나씩 차례로 — 결과에 씬별 휴지통 안 이름·revision). trash_restore 나 SDStudio 되돌리기 한 번(이 호출 전부)으로 돌아옵니다. 권한 모드 「자동」에서만 실행.';

export const TRASH_LIST_DESCRIPTION =
  '씬 휴지통 목록을 최근 것부터 읽습니다: 휴지통 안 이름(되살리면 이 이름)·원래 이름·종류·넣은 시각·trash_restore 에 넣을 revision. 이미지 휴지통은 나오지 않습니다.';

export const TRASH_RESTORE_DESCRIPTION =
  '씬 휴지통의 씬을 이미지와 함께 되살립니다(하나씩 차례로, 휴지통 안 이름으로 그 종류 목록 맨 끝에). 이름과 revision 은 trash_list 나 scene_delete 결과에서. 같은 이름의 씬이 이미 있으면 그 씬 이름을 먼저 바꾸세요.';

// ── 작업 공간 읽기(묶음 3 — project_list). 정의는 agentProjectList.ts, 설명·상한만 여기에. ──

export const PROJECT_LIST_DEFAULT_LIMIT = 100;
export const PROJECT_LIST_MAX_LIMIT = 300;
/** folder 입력의 글자 수 상한(폴더 경로 — 「상위/하위」) */
export const PROJECT_FOLDER_MAX_LENGTH = 1000;

export const PROJECT_LIST_DESCRIPTION =
  '작업 공간의 프로젝트(폴더·즐겨찾기·sceneTemplate·숨김·열린 창)와 폴더(기본 템플릿·색) 목록, listRevision 을 읽습니다. projectTemplates·characterPresets 는 project_create·project_batch_create 입력용(characterPresetsLoaded 가 false 면 빌 수 있음).';

// ── 이 창의 프로젝트 바꾸기(묶음 3 — project_open). 정의는 agentProjectOpen.ts, 설명·상한만 여기에. ──

/** name 입력의 글자 수 상한(프로젝트 이름) */
export const PROJECT_NAME_MAX_LENGTH = 300;

export const PROJECT_OPEN_DESCRIPTION =
  '이 창에 열린 프로젝트를 다른 프로젝트로 바꿉니다(데이터는 바꾸지 않음). 사용자가 SDStudio 에서 작업 중이거나 그 프로젝트가 다른 창에 열려 있으면 거부합니다. 연 뒤에는 모든 도구가 새 프로젝트에 작용하니 다시 읽으세요.';

// ── 프로젝트 폴더 정리(묶음 3 — project_folder). 정의는 agentProjectFolder.ts, 설명·상한만 여기에. ──

/** 한 호출의 조작 수 상한 */
export const PROJECT_FOLDER_OPS_MAX = 20;
/** move 조작 하나의 프로젝트 수 상한 */
export const PROJECT_FOLDER_MOVE_MAX = 50;
/** order 조작의 폴더 수 상한(지금 폴더 전부를 넣는 순열) */
export const PROJECT_FOLDER_ORDER_MAX = 1000;

export const PROJECT_FOLDER_DESCRIPTION =
  "작업 공간의 폴더를 정리합니다. revision = project_list 의 listRevision. ops: create(path, 'a/b' 면 상위도) / move(projects, folder) / color(folder, '#rrggbb' 또는 null) / order(folders = 지금 폴더 전부를 원하는 순서로) / favorite(project, on). 실패하면 뒤 조작은 건너뜁니다. 폴더 이름 변경·이동·삭제는 못 합니다.";

// ── 여러 개 만들기(묶음 3 파트 3-7 — project_batch_create). 정의는 agentProjectBatch.ts, 설명·상한만 여기에. ──

/** 한 호출에 만들 프로젝트(조합) 수 상한(사용자 결정). 되돌리기가 없어 사람이 하나씩 지워야 하고, 도구 호출 한 번 안에 끝나야 한다. */
export const PROJECT_BATCH_MAX = 20;
/** 축 배열 하나의 길이 상한(입력 검사용 — 실제 상한은 조합 수 PROJECT_BATCH_MAX) */
export const PROJECT_BATCH_AXIS_MAX = 100;
/** 전역 캐릭터 프리셋 id·프로젝트 템플릿 id 의 글자 수 상한 */
export const PROJECT_BATCH_ID_MAX_LENGTH = 200;

export const PROJECT_BATCH_CREATE_DESCRIPTION =
  `프로젝트 여러 개를 만듭니다(「일괄 생성」과 같음, 최대 ${PROJECT_BATCH_MAX}개, 열지 않음, 되돌리기 없음). 베이스 = 폴더 기본 템플릿, 축 = characterPresets(전역 캐릭터 프리셋 id) × sceneTemplates(sceneTemplate 프로젝트 이름)의 조합마다 하나 — 베이스의 캐릭터 프리셋·씬은 축으로 대신. 대상은 folder(자기 기본 템플릿이 있는 폴더) 또는 newFolder + template(새 폴더·전용 템플릿 사본을 만듦). stoppedForTime 이면 notStarted 로 다시.`;

// ── 긴 작업(묶음 3 파트 3-6 — job_status·job_cancel). 정의는 agentJobs.ts, 설명·상한만 여기에. ──

/** jobId 입력의 글자 수 상한 */
export const JOB_ID_MAX_LENGTH = 100;
/** job_status 한 번에 기다리는 최대 초 — 옛 확장 중계기가 한 호출을 40초에 끊으므로 그 안쪽(근거는 agentJobs.ts 머리 주석) */
export const JOB_WAIT_MAX_SECONDS = 30;

export const JOB_STATUS_DESCRIPTION =
  `긴 작업의 상태(running·done·failed·cancelled)·진행·결과·사유를 읽습니다. waitSeconds(최대 ${JOB_WAIT_MAX_SECONDS})를 주면 끝날 때까지 기다렸다가 답합니다. jobId 를 빼면 최근 작업 목록.`;

export const JOB_CANCEL_DESCRIPTION =
  '진행 중인 긴 작업에 중단을 요청합니다(이번에 만든 것은 되감음). 바로 멈추지 않으니 job_status 로 cancelled 가 됐는지 확인하세요.';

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
};

export const AGENT_TOOL_DEFS: readonly AgentToolDef[] = [
  def(
    'project_overview',
    '프로젝트 개요',
    '열린 프로젝트의 요약: 이름, 생성·변형 씬 수, 이미지·즐겨찾기 수, 예약(대기열) 상태, 고른 모델.',
    {},
  ),
  def(
    'scene_list',
    '씬 목록',
    '열린 프로젝트의 씬 요약 목록(이름·해상도·이미지 수·즐겨찾기 수, 씬별 revision, 목록의 listRevision). query = 이름 부분 일치.',
    {
      type: SCENE_TYPE_PROP,
      offset: { type: 'integer', minimum: 0 },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: SCENE_LIST_MAX_LIMIT,
      },
      query: {
        type: 'string',
        maxLength: SCENE_NAME_MAX_LENGTH,
      },
    },
  ),
  def(
    'scene_detail',
    '씬 상세',
    '씬 하나의 편집 가능한 값(프롬프트 슬롯·네거티브·캐릭터 프롬프트·해상도, 변형 씬은 사전 세팅)과 revision. 이미지는 개수만. 여러 씬은 name 대신 names 로 읽고, notIncluded 의 이름은 다시 부르세요.',
    {
      type: SCENE_TYPE_PROP,
      name: {
        type: 'string',
        minLength: 1,
        maxLength: SCENE_NAME_MAX_LENGTH,
      },
      // A4 파트 7(2026-11-30 사용자 요청) — 선택 칸 하나를 더함(기존 칸·이름·순서는 그대로). name 과 둘 중 하나라 required 는 두지 않는다.
      names: {
        type: 'array',
        minItems: 1,
        maxItems: SCENE_DETAIL_NAMES_MAX,
        items: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      },
    },
  ),
  def(
    'tag_search',
    '태그 찾기',
    "태그 사전(자동완성과 같은 것)에서 태그를 찾습니다: 이름·분류·게시물 수, 별칭이면 대표 태그. 태그 이름을 지어내지 말고 이것으로 확인하세요. query 가 'artist:' 로 시작하면 작가 분류에서 찾습니다.",
    {
      query: {
        type: 'string',
        minLength: 1,
        maxLength: TAG_QUERY_MAX_LENGTH,
      },
      category: {
        type: 'string',
        enum: Object.keys(TAG_CATEGORY_BY_NAME),
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: TAG_SEARCH_MAX_LIMIT,
      },
    },
    ['query'],
  ),
  def(
    'preset_detail',
    '사전 세팅 상세',
    '열린 프로젝트의 사전 세팅 하나(그림체 프리셋·공용 값·추가 프롬프트): prompts(프롬프트 칸 — preset_edit 대상)·values(샘플링 등)·revision·listRevision. 변형 씬의 사전 세팅은 scene_detail 로 읽습니다.',
    {
      workflow: {
        type: 'string',
        minLength: 1,
        maxLength: WORKFLOW_TYPE_MAX_LENGTH,
      },
      name: {
        type: 'string',
        minLength: 1,
        maxLength: PRESET_NAME_MAX_LENGTH,
      },
    },
  ),
  def(
    'piece_list',
    '프롬프트 조각 목록',
    '프롬프트 조각(프롬프트에 <그룹.이름> 으로 넣는 글 묶음) 목록과 그룹별 revision·libraryRevision. scope 기본 all. 같은 참조가 양쪽에 있으면 프로젝트 것이 쓰이고 가려진 쪽은 shadowed. multi 조각은 줄 하나를 무작위로 씁니다.',
    {
      scope: {
        type: 'string',
        enum: ['project', 'global', 'all'],
      },
      group: {
        type: 'string',
        minLength: 1,
        maxLength: PIECE_GROUP_MAX_LENGTH,
      },
      query: {
        type: 'string',
        maxLength: PIECE_QUERY_MAX_LENGTH,
      },
      offset: { type: 'integer', minimum: 0 },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: PIECE_LIST_MAX_LIMIT,
      },
    },
  ),
  def(
    'prompt_preview',
    '프롬프트 미리보기',
    '생성 씬이 실제로 보낼 프롬프트(조각을 펼친 글·캐릭터·네거티브)를 조합 앞에서 limit 개 만듭니다. 품질 태그·네거티브 프리셋은 빠져 있고 무작위 요소는 표본입니다. 변형 씬은 지원하지 않습니다.',
    {
      type: SCENE_TYPE_PROP,
      name: {
        type: 'string',
        minLength: 1,
        maxLength: SCENE_NAME_MAX_LENGTH,
      },
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: PROMPT_PREVIEW_MAX_LIMIT,
      },
    },
    ['name'],
  ),
];
