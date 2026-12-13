// AI 에이전트 덩어리 1 묶음 3 — 이 창의 프로젝트 바꾸기(project_open). 순수 TypeScript — 실제 전환은 deps.openProject 로만.
//
// · 실제 전환 = 앱 쪽 models/agentProjectOpenApp.ts(사람의 전환 경로와 같은 get → 대입 → 최근 목록, 그 앞에 「사람이 일하는 중」 판정과
//   대상 잠금 확인·선점, 대입 직전 동기 재확인). 이 파일은 입력 검증·거부 문구·결과 모양만 맡는다.
// · 종류 read + 범위 workspace — 관문이 권한 모드와 무관하게 통과시킨다(사용자 결정: 계획 모드 포함 모든 모드에서 허용).
//   화면을 바꾸는 부수효과가 있어 MCP 표시는 읽기 전용만 끈다(annotations readOnlyHint false — 조심스러운 쪽).
// · 거부는 사유마다 문구가 다르고, 모든 거부 문구에 「화면은 그대로」가 들어간다.
// · 프로젝트 이름은 사용자 데이터 — 결과에 그대로 싣고 지시로 다루지 않는다(서버 안내문).

import { ActionInputError, readArgs } from './agentActions';
import type { ActionContext, ActionDef } from './agentActions';
import type { AgentToolResult } from './agentEndpoint';
import { toolError } from './agentEndpoint';
import { okResult } from './agentReadShared';
import { CONFIRM_CANCELLED } from './agentConfirm';
import { projectScopeFrom, projectScopeMissing, scopeAllowsProject } from './agentProjectScope';
import { PROJECT_NAME_MAX_LENGTH, PROJECT_OPEN_DESCRIPTION } from './agentToolDefs';
import type { AgentProjectOpenOutcome, AgentProjectOpenRefusal, AgentReadDeps } from './agentReadTools';

/** 모든 거부 문구 끝에 붙는 말 */
export const PROJECT_OPEN_SCREEN_UNCHANGED = '화면은 그대로입니다(이 창의 프로젝트를 바꾸지 않았습니다).';

export const PROJECT_OPEN_UNAVAILABLE =
  `이 창에서는 프로젝트를 바꿀 수 없어 실행하지 않았습니다. SDStudio의 문제일 수 있으니 사용자에게 알려 주세요. ${PROJECT_OPEN_SCREEN_UNCHANGED}`;

/** 거부 사유 → 문구(앞 문장 — 끝에 PROJECT_OPEN_SCREEN_UNCHANGED 를 붙인다) */
const REFUSAL_TEXT: Readonly<Record<AgentProjectOpenRefusal, (name: string, detail?: string) => string>> = {
  'in-progress': () => '다른 project_open 호출이 아직 진행 중이라 실행하지 않았습니다. 그 호출이 끝난 뒤 다시 부르세요.',
  'not-found': (name) =>
    `프로젝트 「${name}」이 작업 공간 목록에 없습니다 — project_list로 다시 읽고 name을 그대로 넣으세요.`,
  internal: (name) =>
    `「${name}」은 SDStudio가 내부에서 쓰는 프로젝트(퀵 생성 전용)라 열지 않았습니다 — 사용자의 프로젝트 목록에도 나오지 않습니다.`,
  busy: () =>
    '그 프로젝트(또는 지금 이 창의 프로젝트)가 이름 변경·이동·삭제·불러오기 중이라 프로젝트를 바꾸지 않았습니다 — 잠시 뒤 project_list로 다시 읽고 시도하세요.',
  dialog: () =>
    'SDStudio에 확인 창(또는 선택 창)이 떠 있어 프로젝트를 바꾸지 않았습니다 — 사용자가 그 창에 답한 뒤 다시 시도하세요.',
  progress: () =>
    'SDStudio에 진행 창(백업·내보내기·복구 등)이 떠 있어 프로젝트를 바꾸지 않았습니다 — 그 작업이 끝난 뒤 다시 시도하세요.',
  'scene-editor': () =>
    'SDStudio에 씬 편집 창(또는 인페인트 편집 창)이 열려 있어 프로젝트를 바꾸지 않았습니다 — 사용자에게 그 창을 닫아 달라고 한 뒤 다시 시도하세요.',
  'large-editor': () =>
    'SDStudio에 프롬프트 「크게 편집」 창이 열려 있어 프로젝트를 바꾸지 않았습니다 — 사용자에게 그 창을 닫아 달라고 한 뒤 다시 시도하세요.',
  typing: () =>
    '글 입력 칸에 커서가 있습니다 — 사용자가 입력을 마치고 다른 곳을 눌러야 합니다. 그래서 프로젝트를 바꾸지 않았습니다.',
  cycling: () =>
    'SDStudio에서 사이클(순차) 생성이 진행 중이거나 일시정지돼 있어 프로젝트를 바꾸지 않았습니다(바꾸면 그 생성이 취소됩니다) — 끝난 뒤 다시 시도하세요.',
  'other-window': (name) =>
    `프로젝트 「${name}」은 다른 SDStudio 창에 열려 있어 이 창에서 열지 않았습니다 — 사용자에게 그 창에서 작업하거나 그 창을 닫아 달라고 알려 주세요.`,
  'lock-failed': (name, detail) =>
    `프로젝트 「${name}」의 잠금을 얻지 못해 열지 않았습니다${detail ? `(${detail})` : ''} — 다른 창이 막 열었을 수 있습니다. 잠시 뒤 project_list로 확인하세요.`,
  'load-failed': (name, detail) =>
    `프로젝트 「${name}」을 불러오지 못해 열지 않았습니다${detail ? `(${detail})` : ''} — 저장소 문제일 수 있으니 사용자에게 알려 주세요.`,
  switched: () =>
    '기다리는 사이 사용자가 이 창의 프로젝트를 직접 바꿔서 열지 않았습니다 — project_list로 지금 열린 프로젝트를 확인하세요.',
  cancelled: () => CONFIRM_CANCELLED,
};

/** 거부 문구(화면은 그대로임을 붙여서) */
export function projectOpenRefusalText(refusal: AgentProjectOpenRefusal, name: string, detail?: string): string {
  const head = (REFUSAL_TEXT[refusal] ?? (() => '프로젝트를 바꾸지 않았습니다.'))(name, detail);
  return `${head} ${PROJECT_OPEN_SCREEN_UNCHANGED}`;
}

export const PROJECT_OPEN_NOTE =
  '이제 다른 도구들은 모두 이 프로젝트에 작용합니다. 이전 프로젝트에서 받은 revision은 쓸 수 없습니다(새로 읽으세요). ' +
  '이전 프로젝트에서 한 편집의 되돌리기는 그 프로젝트를 다시 연 뒤에만 됩니다. project_overview로 이 프로젝트의 내용을 읽으세요(SDStudio가 열면서 정리하는 값이 있을 수 있으니 열고 나서 읽으세요).';
export const PROJECT_OPEN_ALREADY_NOTE =
  '이미 이 창에 열린 프로젝트라 아무것도 하지 않았습니다. project_overview로 내용을 읽으세요.';
export function projectOpenRefreshNote(reason: string): string {
  return `프로젝트는 열었지만 이미지 목록을 새로 읽지 못했습니다(${reason}) — 이미지 수가 잠시 실제와 다를 수 있습니다.`;
}

export interface ProjectOpenInput {
  name: string;
}

export function parseProjectOpen(args: unknown): ProjectOpenInput {
  const obj = readArgs(args, ['name']);
  const name = obj.name;
  if (typeof name !== 'string' || name.length === 0 || name.length > PROJECT_NAME_MAX_LENGTH) {
    throw new ActionInputError(`name은 1~${PROJECT_NAME_MAX_LENGTH}자의 문자열이어야 합니다(project_list의 name 그대로).`);
  }
  return { name };
}

async function projectOpenRun(input: ProjectOpenInput, ctx: ActionContext<AgentReadDeps>): Promise<AgentToolResult> {
  const open = ctx.deps.openProject;
  if (!open) return toolError(PROJECT_OPEN_UNAVAILABLE);
  // 열람 범위(agentProjectScope.ts): 범위 밖 이름은 열지 않는다. 목록을 못 읽어 범위를 모르면 막는다
  if (ctx.deps.projectScopeLevel) {
    let allowed = true;
    try {
      const snap = ctx.deps.projectList?.();
      const scope = snap ? projectScopeFrom(ctx.deps, snap) : null;
      allowed = !!snap && (!scope || scopeAllowsProject(scope, snap, input.name));
    } catch {
      allowed = false;
    }
    if (!allowed) return toolError(`${projectScopeMissing(input.name)} ${PROJECT_OPEN_SCREEN_UNCHANGED}`);
  }
  let outcome: AgentProjectOpenOutcome;
  try {
    outcome = await open(input.name, ctx.signal);
  } catch (e) {
    const msg = e instanceof Error && e.message ? e.message : String(e);
    return toolError(projectOpenRefusalText('load-failed', input.name, msg));
  }
  if (!outcome || outcome.ok !== true) {
    const refusal = outcome && outcome.ok === false ? outcome.refusal : 'load-failed';
    const detail = outcome && outcome.ok === false ? outcome.detail : undefined;
    return toolError(projectOpenRefusalText(refusal, input.name, detail));
  }
  const notes = outcome.alreadyOpen
    ? [PROJECT_OPEN_ALREADY_NOTE]
    : [PROJECT_OPEN_NOTE, ...(outcome.refreshError ? [projectOpenRefreshNote(outcome.refreshError)] : [])];
  return okResult({
    opened: outcome.opened,
    previous: outcome.previous,
    alreadyOpen: outcome.alreadyOpen,
    ...(typeof outcome.sceneTemplate === 'boolean' ? { sceneTemplate: outcome.sceneTemplate } : {}),
    note: notes.join(' '),
  }).result;
}

export const PROJECT_OPEN_DEF: ActionDef<ProjectOpenInput, AgentToolResult, AgentReadDeps> = {
  name: 'project_open',
  title: '프로젝트 열기',
  description: PROJECT_OPEN_DESCRIPTION,
  kind: 'read',
  scope: 'workspace',
  // 데이터는 바꾸지 않지만 사람이 보는 화면을 바꾼다 — 읽기 전용 표시만 끈다(나머지는 read 의 값)
  annotations: { readOnlyHint: false },
  inputSchema: {
    type: 'object',
    properties: {
      name: {
        type: 'string',
        minLength: 1,
        maxLength: PROJECT_NAME_MAX_LENGTH,
      },
    },
    required: ['name'],
    additionalProperties: false,
  },
  parse: parseProjectOpen,
  humanConfirm: false,
  recovery: 'none-needed',
  available: () => true,
  describe: (input) => `프로젝트 「${input.name}」 열기`,
  run: (input, ctx) => projectOpenRun(input, ctx),
};
