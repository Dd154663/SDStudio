// AI 에이전트 A0 — 읽기 도구의 정의(MCP tools/list 에 그대로 실린다). 순수 데이터.
// A0 의 넷(이름·제목·설명·스키마·순서 불변) 뒤에 A2 파트 2 의 셋(사전 세팅·조각·프롬프트 미리보기)을 이 순서로 더했다.
// 2026-12-04 통폐합 1군 — 옛 scene_detail·prompt_preview(와 trash_list)는 scene_list 의 인자(names·preview·trash)로 합쳤다.
//
// 호환(까다로운 호스트 대비): 입력 스키마는 평평하게 — $ref·oneOf·nullable 조합 없음, additionalProperties: false.
// 이름은 영문(MCP 권장 문자 집합), title·description 은 한국어. 모두 읽기 전용 표시(readOnlyHint — 호스트가 승인을 줄일 수 있게).

export const AGENT_TOOL_NAMES = [
  'project_overview',
  'scene_list',
  'tag_search',
  'preset_detail',
  'piece_list',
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
/**
 * 조각을 언제 새로 만드는가(2026-12-08 사용자 결정) — 개요의 pieceGroups.whenToCreate 와 piece_edit 설명이 같은 글을 쓴다.
 * 구조 안내일 뿐 내용에 관한 말이 아니다. 강제하지 않는다(권고 — 도구는 묻지 않고 실행된다).
 */
export const PIECE_WHEN_TO_CREATE =
  '조각은 여러 씬에서 대량으로 쓰이거나 되풀이해 재사용될 글에만 권합니다(한 곳에서만 쓰는 글은 그 자리에 바로). 새 그룹·조각을 만들기 전에 되도록 사용자에게 먼저 물어보세요.';

/** 조각 이름 글자 수 상한(A4 파트 5 piece_edit — 그룹 이름과 같은 값) */
export const PIECE_NAME_MAX_LENGTH = 300;
/** scene_list 의 names(씬 상세 — 옛 scene_detail 의 names, A4 파트 7) 개수 상한 */
export const SCENE_DETAIL_NAMES_MAX = 40;
/** scene_list 의 preview(names 하나 + preview: true — 옛 prompt_preview)에서 limit = 만들 조합 수 */
export const PROMPT_PREVIEW_DEFAULT_LIMIT = 3;
export const PROMPT_PREVIEW_MAX_LIMIT = 10;

/** scene_list 설명 — 목록·상세(names)·프롬프트 미리보기(preview)·씬 휴지통(trash) 네 가지 부르는 법(2026-12-04 통폐합 1군), 이미지 목록(images — 묶음 5 파트 1), 이미지 휴지통(trash + names — 묶음 5 파트 2) */
export const SCENE_LIST_DESCRIPTION =
  `씬을 읽습니다(다섯 방식 중 하나). ① 목록(기본): 이름·해상도·이미지 수·씬별 revision·listRevision(query = 이름 부분 일치, offset·limit). ② 상세: names = 그 씬들의 slots·네거티브·캐릭터 프롬프트, 변형 씬은 사전 세팅(참조한 조각의 글은 referencedPieces). ③ 미리보기: names 하나 + preview: true = 실제로 보낼 프롬프트(생성 씬만, limit ≤ ${PROMPT_PREVIEW_MAX_LIMIT}). ④ 휴지통: trash: true = 씬 휴지통(type 생략 = 두 종류), names 를 더하면 그 씬들의 이미지 휴지통(파일 이름·trashedAt, offset·limit). ⑤ 이미지: names + images: true = 씬마다 이미지 파일(즐겨찾기·순위·이미지 북마크, offset·limit)과 폴더 경로(읽기만 — 그림은 image_view). 목록에 cost: true = 씬별 예약 비용(queue_edit 과 같은 판정, preset = 쓸 사전 세팅).`;

/** 도구 결과 한 번의 크기 상한(바이트, UTF-8). 넘으면 자르지 않고 나눠 읽으라는 오류. */
export const AGENT_RESULT_MAX_BYTES = 40_000;

// ── 씬 휴지통 도구(덩어리 1 파트 1-3 — delete·trash_restore, 휴지통 목록은 scene_list 의 trash: true — 옛 trash_list).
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
  '휴지통으로 보냅니다(한 호출 한 종류, 하나씩 차례로). target 생략 = 씬(이미지와 함께 씬 휴지통으로), project = 프로젝트·씬 템플릿, piece = 이 프로젝트 조각(group·names — 생략 = 그룹 통째), image = 이미지(scene·names, 즐겨찾기는 include_favorites: true 일 때만 / scenes = 그 씬들의 즐겨찾기 아닌 이미지 전부, 즐겨찾기가 없는 씬은 건너뜀), preset = 사전 세팅(workflow·names, 마지막 하나는 못 지움), character_preset = 캐릭터 프리셋(names, 적용은 풀림). list_revision = 씬·프로젝트는 scene_list·project_list 의 listRevision, 조각은 piece_list 의 groups[].revision, 사전 세팅은 preset_detail 의 listRevision, 캐릭터 프리셋은 characterPresets: true 의 revision, 이미지는 없음. 결과의 이름·revision·id·trashedAt 으로 trash_restore, 또는 되돌리기 한 번. 실제 삭제는 「전체 허용」에서만.';

export const TRASH_RESTORE_DESCRIPTION =
  '휴지통에서 되살립니다(하나씩 차례로). 씬 = 이미지와 함께, 휴지통 안 이름으로 그 종류 목록 맨 끝에(name·revision = scene_list 의 trash: true 나 delete 결과, 같은 이름의 씬이 있으면 그 씬 이름을 먼저 바꾸세요). target: project = 프로젝트(열지 않음, name·revision = project_list 의 trash: true 나 삭제 결과, 같은 이름이 있으면 newName). piece·preset·character_preset = 조각·사전 세팅·캐릭터 프리셋(id = piece_list·preset_detail 의 trash: true 나 delete 결과). image = 이미지(items 마다 scene·name·trashedAt = scene_list 의 trash: true + names 나 delete 결과, type, 같은 이름 파일이 있으면 되살리지 않음, 씬마다 되돌리기 한 번). 조각·프리셋은 되돌리기가 없고(다시 지우려면 delete) 같은 이름이 있으면 on_conflict(조각은 글이 든 것), 캐릭터 프리셋은 적용이 풀린 채로.';

// ── 작업 공간 읽기(묶음 3 — project_list). 정의는 agentProjectList.ts, 설명·상한만 여기에. ──

export const PROJECT_LIST_DEFAULT_LIMIT = 100;
export const PROJECT_LIST_MAX_LIMIT = 300;
/** folder 입력의 글자 수 상한(폴더 경로 — 「상위/하위」) */
export const PROJECT_FOLDER_MAX_LENGTH = 1000;

export const PROJECT_LIST_DESCRIPTION =
  '작업 공간의 프로젝트(폴더·즐겨찾기·sceneTemplate·숨김·열린 창)와 폴더(기본 템플릿·색) 목록, listRevision 을 읽습니다(folder 생략 = 전체, \'\' = 최상위만). projectTemplates·characterPresets·stylePresets = 다른 도구에 넣는 id. trash: true = 프로젝트 휴지통 목록.';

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
  "작업 공간의 폴더와 프로젝트 배치를 정리합니다(revision = project_list 의 listRevision; 폴더 옮기기는 못 함). ops: create(path — 'a/b' 면 상위도) / move(projects, folder — 최상위는 '') / color(folder, color = '#rrggbb' 또는 null) / order(folders — 앞의 create 분까지 폴더 전부를 원하는 순서로) / favorite(project, on — 프로젝트 즐겨찾기) / rename(project 또는 folder, name — 숨김 씬 템플릿도, 폴더는 마지막 마디만) / delete — folder 하나, 빈 폴더만(프로젝트(숨김 포함)·하위 폴더·폴더 기본 템플릿 지정이 없을 때 — 앞 op 의 move 로 비워도 됨) / duplicate(folder, name? — 같은 부모 아래 이미지 없이, 되돌리기 없음, 이 op 하나만 — 이미지까지는 project_create 의 source·includeImages 로 하나씩).";

// ── 여러 개 만들기(묶음 3 파트 3-7 — project_batch_create). 정의는 agentProjectBatch.ts, 설명·상한만 여기에. ──

/** 한 호출에 만들 프로젝트(조합) 수 상한(사용자 결정). 되돌리기가 없어 사람이 하나씩 지워야 하고, 도구 호출 한 번 안에 끝나야 한다. */
export const PROJECT_BATCH_MAX = 20;
/** 축 배열 하나의 길이 상한(입력 검사용 — 실제 상한은 조합 수 PROJECT_BATCH_MAX) */
export const PROJECT_BATCH_AXIS_MAX = 100;
/** 전역 캐릭터 프리셋 id·프로젝트 템플릿 id 의 글자 수 상한 */
export const PROJECT_BATCH_ID_MAX_LENGTH = 200;

export const PROJECT_BATCH_CREATE_DESCRIPTION =
  `프로젝트를 한 번에 최대 ${PROJECT_BATCH_MAX}개 만듭니다(이 호출에서 끝남, 열지 않음, 되돌리기 없음). 대상은 folder(기본 템플릿이 있는 폴더, template 없이) 또는 newFolder + template(projectTemplates[].id — 새 폴더·전용 템플릿 사본을 만듦) 중 하나. characterPresets(id)·sceneTemplates(sceneTemplate 프로젝트 이름)는 하나 이상: 둘 다 주면 모든 짝마다(이름 「캐릭터_씬」), 하나만 주면 항목마다 하나. 템플릿에 든 캐릭터 프리셋·씬은 쓰지 않습니다.`;

// ── 긴 작업(묶음 3 파트 3-6 — job_status·job_cancel). 정의는 agentJobs.ts, 설명·상한만 여기에. ──

/** jobId 입력의 글자 수 상한 */
export const JOB_ID_MAX_LENGTH = 100;
/** job_status 한 번에 기다리는 최대 초 — 옛 확장 중계기가 한 호출을 40초에 끊으므로 그 안쪽(근거는 agentJobs.ts 머리 주석) */
export const JOB_WAIT_MAX_SECONDS = 30;

export const JOB_STATUS_DESCRIPTION =
  `긴 작업의 상태(running·done·failed·cancelled)·진행·결과·사유를 읽습니다(jobId = 긴 호출이 바로 돌려준 job.id — project_create 의 includeImages: true; 빼면 최근 작업 목록). waitSeconds(최대 ${JOB_WAIT_MAX_SECONDS})를 주면 끝날 때까지 기다렸다가 답하니, done·failed·cancelled 가 될 때까지 다시 부르세요. 작업이 도는 동안 SDStudio 에 진행 창이 떠 있어 project_open 은 거부됩니다. 작업 기록은 SDStudio 를 끄면 사라집니다.`;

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
    '열린 프로젝트의 요약: 이름, 생성·변형 씬 수, 이미지·즐겨찾기 수, 예약(대기열) 상태와 에이전트 몫, 고른 모델, 마지막으로 받아 둔 할당량·Anlas(표시용). 사전 세팅·캐릭터 프리셋·프롬프트 조각 그룹의 이름 목록도 줍니다(내용은 preset_detail·piece_list).',
    {},
  ),
  def(
    'scene_list',
    '씬 목록',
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
    '열린 프로젝트의 사전 세팅 하나(workflow·name 생략 = 지금 고른 것, 목록도 줌): prompts(프롬프트 칸 — preset_edit 대상)·values(샘플링 등)·revision·listRevision, 참조한 조각의 글은 referencedPieces. 변형 씬의 사전 세팅은 scene_list 의 names 로 읽습니다. characterPresets: true(workflow·name 없이) = 캐릭터 프리셋 목록(character_preset_write 의 revision). trash: true = 사전 세팅 휴지통(workflow 로 좁힘, characterPresets: true 와 함께면 캐릭터 프리셋 휴지통).',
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
      // 2026-12-12 사전 세팅·캐릭터 프리셋 휴지통 — trash: true 와 쪽 나누기(다른 휴지통 목록과 같은 상한)
      trash: { type: 'boolean' },
      offset: { type: 'integer', minimum: 0 },
      limit: { type: 'integer', minimum: 1, maximum: TRASH_LIST_MAX_LIMIT },
    },
  ),
  def(
    'piece_list',
    '프롬프트 조각 목록',
    '프롬프트 조각(프롬프트에 <그룹.이름> 으로 넣는 글 묶음) 목록과 그룹별 revision·libraryRevision. scope 기본 all. 같은 참조가 양쪽에 있으면 프로젝트 것이 쓰이고 가려진 쪽은 shadowed. multi 조각은 줄 하나를 무작위로 씁니다. trash: true = 이 프로젝트의 조각 휴지통(항목 id·담긴 조각, group 으로 좁힘).',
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
      trash: { type: 'boolean' },
    },
  ),
];
