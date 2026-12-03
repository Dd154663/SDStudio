// AI 에이전트 A0 — 읽기 도구의 정의(MCP tools/list 에 그대로 실린다). 순수 데이터.
// A0 의 넷(이름·제목·설명·스키마·순서 불변) 뒤에 A2 파트 2 의 셋(사전 세팅·조각·프롬프트 미리보기)을 이 순서로 더했다.
//
// 호환(까다로운 호스트 대비): 입력 스키마는 평평하게 — $ref·oneOf·nullable 조합 없음, additionalProperties: false.
// 이름은 영문(MCP 권장 문자 집합), title·description 은 한국어. 모두 읽기 전용 표시(readOnlyHint — 호스트가 승인을 줄일 수 있게).

import { AGENT_TRASH_RETENTION_DAYS } from '../agentTrashMark';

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

/** 삭제 도구의 설명 끝에 붙는 문장 — 권한 모드별 결과(편집 도구의 WRITE_TOOL_COMMON_NOTE 에 해당) */
const DELETE_MODE_NOTE =
  '사용자가 SDStudio 에서 고른 권한 모드에 따라 결과가 셋 중 하나입니다: 바로 실행(자동) / 실행하지 않고 무엇이 휴지통으로 갈지만 답함(계획 — 결과에 preview: true) / 실행하지 않고 사유를 답함(그 사유를 사용자에게 그대로 전하세요). preview: true 결과를 받으면 실제로는 아무것도 바뀌지 않았다고 사용자에게 말하세요. 권한 모드는 도구로 바꿀 수 없습니다.';

export const SCENE_DELETE_DESCRIPTION =
  `열린 프로젝트의 씬을 SDStudio 의 씬 휴지통으로 보냅니다(한 호출 = 한 종류 type, 이름으로 최대 ${SCENE_DELETE_MAX}개). 사용자가 씬을 지우거나 정리해 달라고 할 때 씁니다. 먼저 scene_list 로 그 종류의 목록을 읽어 listRevision 을 list_revision 에 넣으세요. ` +
  `지워 없애는 것이 아닙니다 — 씬과 그 이미지가 씬 휴지통으로 가고, trash_restore 나 SDStudio 의 되돌리기 한 번으로 돌아옵니다(되돌리기 한 번에 이 호출이 지운 씬 전부). 이 도구가 넣은 씬은 휴지통 자동 정리로 지워지지 않고, ${AGENT_TRASH_RETENTION_DAYS}일 뒤 SDStudio 가 사용자에게 묻습니다. ` +
  '준비 단계에서 모든 씬을 검사해 하나라도 걸리면 아무것도 지우지 않고 사유를 모두 답합니다: 없는 이름, 같은 이름 두 번, 대기 중이거나 진행 중인 예약이 있는 씬, 편집 창이 열렸거나 입력 중인 씬. ' +
  '그 뒤에는 씬을 하나씩 차례로 옮깁니다 — 중간에 하나가 실패하면 그 앞의 씬은 이미 휴지통에 있고(전부 아니면 전무가 아님), 결과의 results 에 씬별로 status 가 옵니다: trashed = 휴지통으로 감(trash_restore 에 넣을 휴지통 안 이름과 revision 이 함께 옴), failed = 실패(사유), skipped = 앞 씬 실패로 시작 안 함. 새 listRevision 도 옵니다.' +
  '삭제는 권한 모드가 「자동」일 때만 실행됩니다. 「계획」에서는 휴지통으로 갈 씬과 그 이미지 수, 거부될 씬만 답합니다. ' +
  DELETE_MODE_NOTE;

export const TRASH_LIST_DESCRIPTION =
  '열린 프로젝트의 씬 휴지통 목록을 읽습니다(읽기 전용). 휴지통의 씬마다 휴지통 안 이름(되살리면 이 이름이 됩니다)·원래 이름·종류·넣은 시각·에이전트가 넣었는지·trash_restore 에 넣을 revision 이 옵니다. 최근에 넣은 것부터입니다. ' +
  `쪽 나누기: offset·limit(기본 ${TRASH_LIST_DEFAULT_LIMIT}, 최대 ${TRASH_LIST_MAX_LIMIT}) — nextOffset 부터 이어서 읽습니다(끝이면 null). 결과가 약 ${Math.round(AGENT_RESULT_MAX_BYTES / 1000)}KB 를 넘으면 자르지 않고 limit 을 줄이라는 오류를 답합니다. 이미지 휴지통은 나오지 않습니다.`;

export const TRASH_RESTORE_DESCRIPTION =
  `열린 프로젝트의 씬 휴지통에서 씬을 되살립니다(한 호출 최대 ${TRASH_RESTORE_MAX}개 — SDStudio 휴지통 화면의 복원과 같은 동작). trash_list 나 scene_delete 결과에서 받은 휴지통 안 이름과 revision 을 넣으세요. ` +
  '되살린 씬은 휴지통 안 이름으로 그 종류의 씬 목록 맨 끝에 들어가고 이미지도 함께 돌아옵니다. 그 종류에 같은 이름의 씬이 이미 있으면 되살리지 않습니다 — 그 씬의 이름을 먼저 바꾸세요. ' +
  '준비 단계에서 모든 항목을 검사해 하나라도 걸리면 아무것도 되살리지 않고 사유를 모두 답합니다(휴지통에 없음, 휴지통의 그 자리가 다른 씬으로 바뀌어 revision 이 다름, 같은 이름의 씬이 있음, 같은 항목 두 번). 그 뒤에는 하나씩 차례로 되살립니다 — 전부 아니면 전무가 아니어서, 결과의 results 에 항목별로 restored·failed·skipped 와 되살린 씬의 새 revision, 그 종류의 새 listRevision 이 옵니다. ' +
  '되살리기마다 SDStudio 의 되돌리기 한 번으로 다시 휴지통으로 돌아갑니다. 이것은 편집입니다 — 권한 모드 「편집 자동」과 「자동」에서 실행되고, 「계획」에서는 무엇을 되살릴지만 답합니다(결과에 preview: true — 그때는 아무것도 바뀌지 않았다고 사용자에게 말하세요). 권한 모드는 도구로 바꿀 수 없습니다.';

// ── 작업 공간 읽기(묶음 3 — project_list). 정의는 agentProjectList.ts, 설명·상한만 여기에. ──

export const PROJECT_LIST_DEFAULT_LIMIT = 100;
export const PROJECT_LIST_MAX_LIMIT = 300;
/** folder 입력의 글자 수 상한(폴더 경로 — 「상위/하위」) */
export const PROJECT_FOLDER_MAX_LENGTH = 1000;

export const PROJECT_LIST_DESCRIPTION =
  '이 SDStudio 작업 공간의 프로젝트 목록과 폴더 목록을 읽습니다(읽기 전용 — 프로젝트를 열거나 바꾸지 않고, 열린 프로젝트가 없어도 됩니다). ' +
  '프로젝트마다 이름·폴더(최상위면 빈 글자)·즐겨찾기·씬 템플릿인지·숨김(사람의 프로젝트 선택 화면에 안 보임)인지·이 창에 열렸는지·다른 SDStudio 창에 열렸는지(모르면 null)·최근에 연 순서가 옵니다. ' +
  '폴더마다 경로·기본 템플릿 지정 여부·색이 오고, current 는 이 창에 열린 프로젝트 이름입니다. folder 를 주면 그 폴더 바로 아래 프로젝트만(includeSubfolders 가 true 면 하위 폴더까지, 빈 글자 = 최상위) 나옵니다. ' +
  `쪽 나누기: offset·limit(기본 ${PROJECT_LIST_DEFAULT_LIMIT}, 최대 ${PROJECT_LIST_MAX_LIMIT}) — 이름순이고 nextOffset 부터 이어서 읽습니다(끝이면 null). 결과가 약 ${Math.round(AGENT_RESULT_MAX_BYTES / 1000)}KB 를 넘으면 자르지 않고 limit 을 줄이라는 오류를 답합니다. ` +
  'listRevision 은 프로젝트 이름·폴더 배치·즐겨찾기와 폴더 목록·폴더 순서·폴더 색의 지문입니다(쪽·folder 와 무관하게 전체 기준). 휴지통에 있는 프로젝트는 나오지 않습니다.';

// ── 이 창의 프로젝트 바꾸기(묶음 3 — project_open). 정의는 agentProjectOpen.ts, 설명·상한만 여기에. ──

/** name 입력의 글자 수 상한(프로젝트 이름) */
export const PROJECT_NAME_MAX_LENGTH = 300;

export const PROJECT_OPEN_DESCRIPTION =
  '이 SDStudio 창에 열린 프로젝트를 다른 프로젝트로 바꿉니다(사람이 프로젝트 목록에서 다른 프로젝트를 고르는 것과 같음 — 데이터는 바꾸지 않습니다). name 은 project_list 의 name 그대로 넣으세요(씬 템플릿도 열 수 있습니다). ' +
  '사용자가 SDStudio 에서 일하는 중이면(확인·선택 창이나 진행 창이 떠 있음, 씬 편집 창·인페인트 편집 창·「크게 편집」 창이 열려 있음, 글 입력 칸에 커서가 있음, 사이클 생성이 진행 중) 또는 그 프로젝트가 다른 SDStudio 창에 열려 있으면 바꾸지 않고 사유를 답합니다 — 그때 화면은 그대로입니다. 예약 생성(큐)이 도는 중에는 바꿀 수 있고 예약된 이미지는 원래 프로젝트에 들어갑니다. ' +
  '이미 이 창의 프로젝트면 아무것도 하지 않고 alreadyOpen: true 로 답합니다. 연 뒤에는 다른 도구들이 모두 새 프로젝트에 작용하고, 이전 프로젝트에서 받은 revision 은 쓸 수 없습니다 — project_overview 등으로 새로 읽으세요. ' +
  '권한 모드와 관계없이(계획 모드 포함) 실행되며, 열 때 사용자에게 SDStudio 알림이 하나 뜹니다.';

// ── 프로젝트 폴더 정리(묶음 3 — project_folder). 정의는 agentProjectFolder.ts, 설명·상한만 여기에. ──

/** 한 호출의 조작 수 상한 */
export const PROJECT_FOLDER_OPS_MAX = 20;
/** move 조작 하나의 프로젝트 수 상한 */
export const PROJECT_FOLDER_MOVE_MAX = 50;
/** order 조작의 폴더 수 상한(지금 폴더 전부를 넣는 순열) */
export const PROJECT_FOLDER_ORDER_MAX = 1000;

export const PROJECT_FOLDER_DESCRIPTION =
  `작업 공간의 프로젝트 폴더를 정리합니다(사람의 프로젝트 서랍·탐색 창에서 하는 것과 같은 동작) — 폴더 만들기, 프로젝트를 폴더로 옮기기, 폴더 색, 폴더 순서, 프로젝트 즐겨찾기. 먼저 project_list 로 읽어 listRevision 을 revision 에 넣으세요. ops 는 적힌 순서대로 하는 조작 목록입니다(최대 ${PROJECT_FOLDER_OPS_MAX}개): ` +
  "create(path — 새 폴더, '상위/하위' 면 없는 상위 폴더도 함께 만듦) / " +
  `move(projects — 프로젝트 이름 목록 최대 ${PROJECT_FOLDER_MOVE_MAX}개, folder — 넣을 폴더, 빈 글자 = 최상위로 꺼내기. 지금 있는 폴더나 같은 호출의 앞선 create 가 만드는 폴더) / ` +
  "color(folder, color — '#rrggbb' 소문자 6자리, null = 지정 해제) / " +
  'order(folders — 지금 폴더 전부를 원하는 순서로, 같은 호출에서 앞서 만든 폴더 포함. 빠지거나 모르는 경로가 있으면 거부) / ' +
  'favorite(project, on — true 켬·false 끔, 이미 그 값이면 변화 없음). ' +
  '폴더 이름 규칙은 사람보다 엄격합니다: 파일 이름에 못 쓰는 글자 <>:"/\\|?*·점으로 시작·빈 단계는 거부, 마디의 앞뒤 공백이나 끝의 점도 거부(잘라 내지 않음), 이미 있는 폴더와 대소문자만 달라도 거부, 같은 이름(대소문자 무시)의 프로젝트가 있는 마디도 거부. ' +
  '폴더 이름 바꾸기·폴더를 다른 폴더로 옮기기·폴더 지우기·폴더 기본 템플릿 지정은 이 도구로 못 합니다. 숨김 프로젝트(숨김 씬 템플릿·퀵 생성 전용)·다른 SDStudio 창에 열린 프로젝트·이름 변경이나 이동 중인 프로젝트는 옮기지 않습니다. ' +
  '준비 단계에서 모든 조작을 검사해 하나라도 걸리면(revision 이 다름 포함) 아무것도 바꾸지 않고 사유를 모두 답합니다. 모두 이미 그 값이면 실행하지 않고 그렇게 답합니다. ' +
  '그 뒤에는 조작을 하나씩 차례로 합니다 — 중간에 하나가 실패하면 그 앞의 조작은 이미 바뀌어 있고 뒤의 조작은 하지 않습니다(전부 아니면 전무가 아님). 결과의 results 에 조작별 status(applied·unchanged·failed·skipped)와 새 listRevision 이 옵니다. ' +
  'SDStudio 의 되돌리기 한 번으로 이 호출이 바꾼 것 전부가 함께 돌아갑니다(폴더 만들기의 되돌리기는 그 폴더가 비어 있고 폴더 기본 템플릿이 없을 때만 폴더를 지움). ' +
  '권한 모드 「편집 자동」과 「자동」에서 실행되고, 「계획」에서는 무엇이 바뀔지만 답합니다(결과에 preview: true — 그때는 아무것도 바뀌지 않았다고 사용자에게 말하세요). 권한 모드는 도구로 바꿀 수 없습니다.';

// ── 긴 작업(묶음 3 파트 3-6 — job_status·job_cancel). 정의는 agentJobs.ts, 설명·상한만 여기에. ──

/** jobId 입력의 글자 수 상한 */
export const JOB_ID_MAX_LENGTH = 100;
/** job_status 한 번에 기다리는 최대 초 — 옛 확장 중계기가 한 호출을 40초에 끊으므로 그 안쪽(근거는 agentJobs.ts 머리 주석) */
export const JOB_WAIT_MAX_SECONDS = 30;

export const JOB_STATUS_DESCRIPTION =
  '긴 작업(한 번의 호출로 끝나지 않는 일 — 지금은 project_duplicate 의 includeImages: true)의 상태를 읽습니다(읽기 전용). 긴 작업을 시작한 도구는 바로 job.id 를 답하고 일은 SDStudio 안에서 이어집니다 — 이 도구에 그 jobId 를 넣어 끝날 때까지 되풀이해 부르세요. ' +
  `waitSeconds(0~${JOB_WAIT_MAX_SECONDS}, 기본 0)를 주면 진행 중일 때 끝나거나 그 시간이 지날 때까지 기다렸다가 답합니다(결과에 waited = 기다린 초, timedOut). ` +
  'job 에는 id·kind(시작한 도구)·status(running = 진행 중, done = 끝남, failed = 실패, cancelled = 중단)·시작/끝 시각·progress(done/total/unit)·result(끝난 뒤의 결과)·error(실패·중단 사유)가 옵니다. ' +
  'jobId 를 빼면 이 창의 최근 작업 목록(진행 중 먼저)을 답합니다. 작업 기록은 SDStudio 를 다시 켜면 사라지고 끝난 작업은 최근 20건만 남습니다. 권한 모드와 관계없이(계획 모드 포함) 실행됩니다.';

export const JOB_CANCEL_DESCRIPTION =
  '진행 중인 긴 작업에 중단을 요청합니다(사용자가 SDStudio 진행 창의 「중단」을 누르는 것과 같음). 작업은 파일과 파일 사이에서 멈추고 이번에 만든 것을 되감습니다 — 결과의 cancelRequested 가 true 여도 바로 멈춘 것은 아니니 job_status 로 status 가 cancelled 가 됐는지 확인하세요(중단 직전에 끝났으면 done). ' +
  '이미 끝난 작업이면 아무것도 하지 않고 cancelRequested: false 와 그 기록을 답합니다. 멈추는 쪽이라 권한 모드와 관계없이(계획 모드 포함) 실행됩니다.';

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
