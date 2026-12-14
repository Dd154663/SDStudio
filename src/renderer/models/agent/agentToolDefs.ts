// AI 에이전트 A0 — 읽기 도구의 정의(MCP tools/list 에 그대로 실린다). 순수 데이터.
// A0 의 넷(이름·제목·설명·스키마·순서 불변) 뒤에 A2 파트 2 의 셋(사전 세팅·조각·프롬프트 미리보기)을 이 순서로 더했다.
// 2026-12-04 통폐합 1군 — 옛 scene_detail·prompt_preview(와 trash_list)는 scene_read 의 인자(names·preview·trash)로 합쳤다.
//
// 호환(까다로운 호스트 대비): 입력 스키마는 평평하게 — $ref·oneOf·nullable 조합 없음, additionalProperties: false.
// 이름은 영문(MCP 권장 문자 집합), title·description 은 한국어. 모두 읽기 전용 표시(readOnlyHint — 호스트가 승인을 줄일 수 있게).

export const AGENT_TOOL_NAMES = [
  'project_overview',
  'scene_read',
  'tag_search',
  'preset_read',
  'piece_list',
] as const;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export const SCENE_LIST_DEFAULT_LIMIT = 30;
export const SCENE_LIST_MAX_LIMIT = 100;
export const TAG_SEARCH_DEFAULT_LIMIT = 15;
export const TAG_SEARCH_MAX_LIMIT = 30;
export const TAG_QUERY_MAX_LENGTH = 80;
/** tag_search 의 queries 한 번에 받는 낱말 수·낱말마다 싣는 비슷한 태그 수(2026-12-14 — 호출을 묶어 결과를 줄인다) */
export const TAG_QUERIES_MAX = 30;
export const TAG_QUERIES_SIMILAR_DEFAULT = 3;
export const SCENE_NAME_MAX_LENGTH = 300;
/** 그룹 시드의 범위(화면 그룹 시드 입력·sceneSeedGroups.MAX_NAI_SEED 와 같은 0~2^32−1 정수) */
export const GROUP_SEED_MAX = 4294967295;
/** scene_manage add 의 columns: 한 씬의 열 수 상한 */
export const ADD_COLUMNS_MAX = 20;
/** scene_manage add 의 columns: 한 열의 조각 수 상한 */
export const ADD_COLUMN_PIECES_MAX = 50;
export const WORKFLOW_TYPE_MAX_LENGTH = 100;
export const PRESET_NAME_MAX_LENGTH = 300;
export const PIECE_LIST_DEFAULT_LIMIT = 30;
export const PIECE_LIST_MAX_LIMIT = 100;
export const PIECE_QUERY_MAX_LENGTH = 100;
export const PIECE_GROUP_MAX_LENGTH = 300;
/**
 * 조각을 언제 새로 만드는가(2026-12-08 사용자 결정) — 개요의 pieceGroups.whenToCreate 와 piece_edit 설명이 같은 글을 쓴다.
 * 구조 안내일 뿐 내용에 관한 말이 아니다. 강제하지 않는다(권고 — 도구는 묻지 않고 실행된다).
 */
export const PIECE_WHEN_TO_CREATE =
  '조각은 여러 씬에서 대량으로 쓰이거나 되풀이해 재사용될 글에만 권함(한 곳에서만 쓰는 글은 그 자리에 바로). 새 그룹·조각을 만들기 전에 되도록 사용자에게 먼저 물어볼 것.';

/** 조각 이름 글자 수 상한(A4 파트 5 piece_edit — 그룹 이름과 같은 값) */
export const PIECE_NAME_MAX_LENGTH = 300;
/** scene_read 의 names(씬 상세 — 옛 scene_detail 의 names, A4 파트 7) 개수 상한 */
export const SCENE_DETAIL_NAMES_MAX = 40;
/** scene_read 의 preview(names 하나 + preview: true — 옛 prompt_preview)에서 limit = 만들 조합 수 */
export const PROMPT_PREVIEW_DEFAULT_LIMIT = 3;
export const PROMPT_PREVIEW_MAX_LIMIT = 10;

/** scene_read 설명 — 목록·상세(names)·프롬프트 미리보기(preview)·씬 휴지통(trash) 네 가지 부르는 법(2026-12-04 통폐합 1군), 이미지 목록(images — 묶음 5 파트 1), 이미지 휴지통(trash + names — 묶음 5 파트 2) */
export const SCENE_LIST_DESCRIPTION =
  `씬 읽기(다섯 방식 중 하나).\n목록(기본): 이름·해상도·이미지 수·씬별 revision·listRevision. query = 이름 부분 일치, offset·limit. cost: true = 씬별 예약 비용(queue_edit과 같은 판정, preset = 쓸 사전 세팅)\n상세(names): 그 씬들의 slots·네거티브·캐릭터 프롬프트, 변형 씬은 사전 세팅. 참조한 조각의 글은 referencedPieces. include = 읽을 칸만\n미리보기(names 하나 + preview: true): 실제로 보낼 프롬프트(생성 씬만, limit ≤ ${PROMPT_PREVIEW_MAX_LIMIT})\n휴지통(trash: true): 씬 휴지통(type 생략 = 두 종류). names를 더하면 그 씬들의 이미지 휴지통(파일 이름·trashedAt, offset·limit)\n이미지(names + images: true): 씬마다 이미지 파일(즐겨찾기·순위·이미지 북마크, offset·limit)과 폴더 경로(읽기 전용)\n그림 보기는 image_view.`;

/** 도구 결과 한 번의 크기 상한(바이트, UTF-8). 넘으면 자르지 않고 나눠 읽으라는 오류. */
export const AGENT_RESULT_MAX_BYTES = 40_000;
/**
 * 여러 항목을 한 답에 묶어 실을 때의 상한(씬 상세 여러 개·캐릭터 프리셋 여러 개 — 2026-12-14 토큰 줄이기).
 * 넘으면 자르지 않고 못 실은 이름을 알려 이어 읽게 한다. 항목 하나짜리의 상한은 AGENT_RESULT_MAX_BYTES * 4 그대로다
 * (낮추면 지금 읽히던 큰 씬·사전 세팅 하나가 읽히지 않는다).
 */
export const AGENT_BATCH_MAX_BYTES = 60_000;
/** scene_read 상세(names)의 include — 읽을 칸 묶음(생략 = 전부) */
/** preset_read 사전 세팅 하나의 include — 읽을 칸 묶음(생략 = 전부) */
export const PRESET_INCLUDE_KEYS = ['prompts', 'values', 'pieces'] as const;
export type PresetIncludeKey = (typeof PRESET_INCLUDE_KEYS)[number];
/** preset_read 의 character_names 한 번에 받는 이름 수 */
export const CHARACTER_NAMES_MAX = 40;
/** project_list 의 include — 읽을 목록(생략 = 전부) */
export const PROJECT_LIST_INCLUDE_KEYS = ['projects', 'folders', 'projectTemplates', 'characterPresets', 'stylePresets'] as const;
export type ProjectListIncludeKey = (typeof PROJECT_LIST_INCLUDE_KEYS)[number];
export const SCENE_INCLUDE_KEYS = ['slots', 'negative', 'characters', 'settings', 'stats', 'pieces'] as const;
export type SceneIncludeKey = (typeof SCENE_INCLUDE_KEYS)[number];

// ── 씬 휴지통 도구(덩어리 1 파트 1-3 — delete·trash_restore, 휴지통 목록은 scene_read 의 trash: true — 옛 trash_list).
// 정의는 agentSceneDelete.ts·agentSceneTrash.ts, 호스트 모델이 읽는 설명만 여기에 모은다(다른 도구와 같이 한국어). 상한도 여기에.

/** delete 한 호출의 씬 수 상한(scene_rename 과 같은 수준) */
export const SCENE_DELETE_MAX = 20;
/** trash_restore 한 호출의 씬 수 상한 */
export const TRASH_RESTORE_MAX = 20;
export const TRASH_LIST_DEFAULT_LIMIT = 30;
export const TRASH_LIST_MAX_LIMIT = 100;

// 휴지통이 있는 삭제 1단계(2026-12-06): 두 도구에 target(생략 = 씬, project = 프로젝트·씬 템플릿 — 프로젝트 휴지통)을 더했다.
// 거부 조건(열린 프로젝트·예약·다른 창·저장소 배치)은 설명에 넣지 않고 실패 사유에서 알린다.
// 2026-12-08 조각 휴지통: 두 도구에 target: piece(이 프로젝트의 조각 — 조각 휴지통, 되살리기는 휴지통 항목 id·on_conflict)를 더했다.
// 2026-12-08 묶음 5 파트 2: 두 도구에 target: image(생성 이미지 — 이미지 휴지통, 되살리기는 scene·name·trashedAt)를 더했다.
// 2026-12-12 사전 세팅·캐릭터 프리셋 휴지통: 두 도구에 target: preset·character_preset 을 더했다(자리를 내려고 list_revision 출처를 한 문장으로 모음).
export const SCENE_DELETE_DESCRIPTION =
  '휴지통으로 보냄(한 호출 한 종류, 하나씩 차례로). 실제 삭제는 권한 모드 「전체 허용」에서만.\ntarget 생략 = 씬(names): 이미지와 함께 씬 휴지통으로. list_revision = scene_read의 listRevision\nproject(names): 프로젝트·씬 템플릿. project_list의 listRevision\npiece(group, names — 생략 = 그룹 통째): 이 프로젝트 조각. piece_list의 groups[].revision. 되돌리기는 항목마다\nimage: scene·names(즐겨찾기는 include_favorites: true일 때만) 또는 scenes = 그 씬들의 즐겨찾기 아닌 이미지 전부(즐겨찾기가 없는 씬은 건너뜀). list_revision 없음\npreset(workflow, names): 사전 세팅, 마지막 하나는 못 지움. preset_read의 listRevision\ncharacter_preset(names): 캐릭터 프리셋, 적용은 풀림. characterPresets: true의 revision\n복원은 결과의 이름·revision·id·trashedAt으로 trash_restore.';

export const TRASH_RESTORE_DESCRIPTION =
  '휴지통에서 복원(하나씩 차례로).\ntarget 생략 = 씬: 이미지와 함께, 휴지통 안 이름으로 그 종류 목록 맨 끝에. name·revision = scene_read의 trash: true나 delete 결과. 같은 이름의 씬이 있으면 그 씬 이름을 먼저 바꿀 것. 되돌리기는 씬마다\nproject: 열지 않음. name·revision = project_list의 trash: true나 delete 결과, 같은 이름이 있으면 newName\npiece·preset·character_preset: id = piece_list·preset_read의 trash: true나 delete 결과. 되돌리기 없음(다시 지우려면 delete), 같은 이름이 있으면 on_conflict(조각은 글이 든 것). 캐릭터 프리셋은 적용이 풀린 채로\nimage: 최상위 type과 items마다 scene·name·trashedAt. 값은 scene_read의 trash: true + names나 delete 결과. 같은 이름 파일이 있으면 복원하지 않음, 되돌리기는 씬마다 한 번';

// ── 작업 공간 읽기(묶음 3 — project_list). 정의는 agentProjectList.ts, 설명·상한만 여기에. ──

export const PROJECT_LIST_DEFAULT_LIMIT = 100;
export const PROJECT_LIST_MAX_LIMIT = 300;
/** folder 입력의 글자 수 상한(폴더 경로 — 「상위/하위」) */
export const PROJECT_FOLDER_MAX_LENGTH = 1000;

export const PROJECT_LIST_DESCRIPTION =
  '작업 공간의 프로젝트(폴더·즐겨찾기·sceneTemplate·숨김·열린 창)와 폴더(기본 템플릿·색) 목록, listRevision. folder 생략 = 전체, \'\' = 최상위만. projectTemplates·characterPresets·stylePresets = 다른 도구에 넣는 id. include = 읽을 목록만. trash: true = 프로젝트 휴지통 목록.';

// ── 이 창의 프로젝트 바꾸기(묶음 3 — project_open). 정의는 agentProjectOpen.ts, 설명·상한만 여기에. ──

/** name 입력의 글자 수 상한(프로젝트 이름) */
export const PROJECT_NAME_MAX_LENGTH = 300;

export const PROJECT_OPEN_DESCRIPTION =
  '이 창에 열린 프로젝트를 다른 프로젝트로 바꿈(데이터는 바꾸지 않음). 사용자가 SDStudio에서 작업 중이거나 그 프로젝트가 다른 창에 열려 있으면 거부. 연 뒤에는 모든 도구가 새 프로젝트에 작용하니 다시 읽을 것.';

// ── 프로젝트 폴더 정리(묶음 3 — project_manage). 정의는 agentProjectFolder.ts, 설명·상한만 여기에. ──

/** 한 호출의 조작 수 상한 */
export const PROJECT_FOLDER_OPS_MAX = 20;
/** move 조작 하나의 프로젝트 수 상한 */
export const PROJECT_FOLDER_MOVE_MAX = 50;
/** order 조작의 폴더 수 상한(지금 폴더 전부를 넣는 순열) */
export const PROJECT_FOLDER_ORDER_MAX = 1000;

export const PROJECT_FOLDER_DESCRIPTION =
  '작업 공간의 폴더·프로젝트 배치 정리(ops를 하나씩 차례로 적용). revision = project_list의 listRevision.\ncreate(path): \'a/b\'면 상위도\nmove(projects, folder): 최상위는 \'\'\ncolor(folder, color = \'#rrggbb\' 또는 null)\norder(folders): 앞의 create 분까지 폴더 전부를 원하는 순서로\nfavorite(project, on): 프로젝트 즐겨찾기\nrename(project 또는 folder, name): 숨김 씬 템플릿도, 폴더는 마지막 마디만\ndelete — folder 하나, 빈 폴더만(프로젝트(숨김 포함)·하위 폴더·폴더 기본 템플릿 지정이 없을 때, 앞 op의 move로 비워도 됨)\nduplicate(folder, name?): 폴더와 그 안의 프로젝트를 같은 부모 아래 이미지 없이 복제. 되돌리기 없음, 이 op 하나만. 이미지까지는 project_create의 source·includeImages로 프로젝트마다\n폴더 옮기기는 불가.';

// ── 여러 개 만들기(묶음 3 파트 3-7 — project_batch_create). 정의는 agentProjectBatch.ts, 설명·상한만 여기에. ──

/** 한 호출에 만들 프로젝트(조합) 수 상한(사용자 결정). 되돌리기가 없어 사람이 하나씩 지워야 하고, 도구 호출 한 번 안에 끝나야 한다. */
export const PROJECT_BATCH_MAX = 20;
/** 축 배열 하나의 길이 상한(입력 검사용 — 실제 상한은 조합 수 PROJECT_BATCH_MAX) */
export const PROJECT_BATCH_AXIS_MAX = 100;
/** 전역 캐릭터 프리셋 id·프로젝트 템플릿 id 의 글자 수 상한 */
export const PROJECT_BATCH_ID_MAX_LENGTH = 200;

export const PROJECT_BATCH_CREATE_DESCRIPTION =
  `프로젝트를 한 번에 최대 ${PROJECT_BATCH_MAX}개 만듦(이 호출에서 끝남, 열지 않음, 되돌리기 없음, 하나씩 차례로). 대상 = folder(기본 템플릿이 있는 폴더, template 없이) 또는 newFolder + template(project_list의 projectTemplates[].id — 새 폴더·전용 템플릿 사본을 만듦) 중 하나. characterPresets(id)·sceneTemplates(sceneTemplate 프로젝트 이름)는 하나 이상: 둘 다 주면 모든 짝마다(이름 「캐릭터_씬」), 하나만 주면 항목마다 하나. 템플릿에 든 캐릭터 프리셋·씬은 쓰지 않음.`;

// ── 긴 작업(묶음 3 파트 3-6 — job_status·job_cancel). 정의는 agentJobs.ts, 설명·상한만 여기에. ──

/** jobId 입력의 글자 수 상한 */
export const JOB_ID_MAX_LENGTH = 100;
/** job_status 한 번에 기다리는 최대 초 — 옛 확장 중계기가 한 호출을 40초에 끊으므로 그 안쪽(근거는 agentJobs.ts 머리 주석) */
export const JOB_WAIT_MAX_SECONDS = 30;

export const JOB_STATUS_DESCRIPTION =
  `긴 작업의 상태(running·done·failed·cancelled)·진행·결과·사유 읽기. jobId = 긴 호출(project_create의 includeImages: true)이 바로 돌려준 job.id, 생략 = 최근 작업 목록. waitSeconds(최대 ${JOB_WAIT_MAX_SECONDS})를 주면 끝날 때까지 기다렸다가 답하니, done·failed·cancelled가 될 때까지 다시 부를 것. 작업이 도는 동안 SDStudio에 진행 창이 떠 있어 project_open은 거부됨. 작업 기록은 SDStudio를 끄면 사라짐.`;

export const JOB_CANCEL_DESCRIPTION =
  '진행 중인 긴 작업에 중단 요청(이번에 만든 것은 되감음). 바로 멈추지 않으니 job_status로 cancelled가 됐는지 확인할 것.';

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
    '열린 프로젝트의 요약: 이름, 생성·변형 씬 수, 이미지·즐겨찾기 수, 예약(대기열) 상태와 에이전트 몫, 선택한 모델, 마지막으로 받아 둔 할당량·Anlas(표시용), 사전 세팅·캐릭터 프리셋·프롬프트 조각 그룹의 이름 목록, createRevision(읽지 않고 새로 만들 때 번호 자리에 넣는 값). 내용은 preset_read·piece_list.',
    {},
  ),
  def(
    'scene_read',
    '씬·이미지 조회',
    SCENE_LIST_DESCRIPTION,
    {
      type: SCENE_TYPE_PROP,
      query: {
        type: 'string',
        maxLength: SCENE_NAME_MAX_LENGTH,
      },
      offset: { type: 'integer', minimum: 0 },
      // 목록·휴지통의 상한(100). preview 의 상한(PROMPT_PREVIEW_MAX_LIMIT)은 parse 가 본다(스키마는 평평하게 하나만)
      limit: {
        type: 'integer',
        minimum: 1,
        maximum: SCENE_LIST_MAX_LIMIT,
      },
      // 2026-12-04 통폐합 1군 — 옛 scene_detail(names)·prompt_preview(preview)·trash_list(trash)를 이 도구의 인자로
      names: {
        type: 'array',
        minItems: 1,
        maxItems: SCENE_DETAIL_NAMES_MAX,
        items: { type: 'string', minLength: 1, maxLength: SCENE_NAME_MAX_LENGTH },
      },
      // 2026-12-14 골라 읽기 — 상세(names)에서 읽을 칸 묶음
      include: {
        type: 'array',
        minItems: 1,
        items: { type: 'string', enum: [...SCENE_INCLUDE_KEYS] },
        description: 'negative = 네거티브, settings = 해상도·시드·meta(변형 씬은 사전 세팅), stats = 이미지 수·조합 수, pieces = 참조 조각 글',
      },
      preview: { type: 'boolean' },
      trash: { type: 'boolean' },
      // 묶음 5 파트 1 — names 의 씬들의 이미지 파일 목록(agentImageView.sceneImageList)
      images: { type: 'boolean' },
      // 묶음 4 — 목록의 씬별 예약 비용(queue_edit 의 넣기와 같은 판정)과 그때 쓸 사전 세팅
      cost: { type: 'boolean' },
      preset: { type: 'string', minLength: 1, maxLength: PRESET_NAME_MAX_LENGTH },
    },
  ),
  def(
    'tag_search',
    '태그 찾기',
    '태그 사전(자동완성과 같은 것)에서 태그 찾기: 이름·분류·게시물 수, 별칭이면 대표 태그. queries = 여러 낱말을 한 번에(낱말마다 정확히 맞는 태그 exact와 비슷한 태그 몇 개). 확신 없는 이름만 묶어서 확인할 것(편집 결과도 사전에 없는 말·별칭을 알려 줌). \'artist:\'로 시작하면 작가 분류에서 찾음.',
    {
      query: {
        type: 'string',
        minLength: 1,
        maxLength: TAG_QUERY_MAX_LENGTH,
      },
      queries: {
        type: 'array',
        items: { type: 'string', minLength: 1, maxLength: TAG_QUERY_MAX_LENGTH },
        minItems: 1,
        maxItems: TAG_QUERIES_MAX,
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
    [],
  ),
  def(
    'preset_read',
    '프리셋 조회',
    '열린 프로젝트의 사전 세팅·캐릭터 프리셋 읽기.\n사전 세팅 하나(workflow·name 생략 = 지금 선택한 것, 목록도 함께): prompts(프롬프트 칸, preset_edit 대상)·values(샘플링 등)·revision·listRevision. 참조한 조각의 글은 referencedPieces. include = 읽을 칸만\ncharacterPresets: true(workflow·name 없이): 캐릭터 프리셋 목록(character_preset_write의 revision). character_names = 그 프리셋만, names_only: true = 이름만\ntrash: true: 사전 세팅 휴지통(workflow로 좁힘)\ntrash: true + characterPresets: true: 캐릭터 프리셋 휴지통\n변형 씬의 사전 세팅은 scene_read의 names.',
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
      characterPresets: { type: 'boolean' },
      // 2026-12-14 골라 읽기 — 사전 세팅의 칸 묶음, 캐릭터 프리셋의 이름 지정·이름만
      include: { type: 'array', minItems: 1, items: { type: 'string', enum: [...PRESET_INCLUDE_KEYS] } },
      character_names: {
        type: 'array',
        minItems: 1,
        maxItems: CHARACTER_NAMES_MAX,
        items: { type: 'string', minLength: 1, maxLength: PRESET_NAME_MAX_LENGTH },
      },
      names_only: { type: 'boolean' },
      // 2026-12-12 사전 세팅·캐릭터 프리셋 휴지통 — trash: true 와 쪽 나누기(다른 휴지통 목록과 같은 상한)
      trash: { type: 'boolean' },
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: TRASH_LIST_MAX_LIMIT },
    },
  ),
  def(
    'piece_list',
    '프롬프트 조각 목록',
    '프롬프트 조각(프롬프트에 <그룹.이름>으로 넣는 글 묶음) 목록과 그룹별 revision·libraryRevision. scope 생략 = all. 같은 참조가 프로젝트와 전역 양쪽에 있으면 프로젝트 것이 쓰이고 가려진 쪽은 shadowed. multi 조각은 줄 하나를 무작위로 사용. names_only: true = 글 없이 이름만. trash: true = 이 프로젝트의 조각 휴지통(항목 id·담긴 조각, group으로 좁힘).',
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
      names_only: { type: 'boolean' },
      trash: { type: 'boolean' },
    },
  ),
];
