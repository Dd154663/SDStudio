// 앱 안 대화 — 도구 호출 한 줄을 화면에 보이기 위한 요약(순수 함수).
// 줄에는 한국어 이름과 대상이 보이고, 펼치면 원래 이름·보낸 값·결과가 보인다. 값은 길이를 잘라 기록 줄에 담는다
// (대화 저장 파일에 그대로 들어가므로 크게 두지 않는다 — 원본은 제공자 메시지 기록에 따로 있다).
import type { AgentToolResult } from '../agent/agentEndpoint';

/** 기록 줄에 담는 보낸 값·결과 글의 길이 상한(글자) */
export const AGENT_TOOL_DETAIL_MAX = 2000;
/** 대상 한 줄의 길이 상한(글자) */
export const AGENT_TOOL_TARGET_MAX = 80;
/** 호출 하나에 담는 작은 미리보기 그림 수의 상한 */
export const AGENT_TOOL_THUMB_MAX = 8;

/** 줄에 보이는 한국어 이름. 표에 없는 도구(새로 생긴 것)는 원래 이름이 그대로 보인다. */
export const AGENT_TOOL_LABELS: Record<string, string> = {
  project_overview: '프로젝트 살펴보기',
  project_list: '프로젝트 목록',
  project_open: '프로젝트 열기',
  project_create: '프로젝트 만들기',
  project_batch_create: '프로젝트 여러 개 만들기',
  project_manage: '프로젝트 관리',
  scene_read: '씬 읽기',
  scene_write: '씬 쓰기',
  scene_prompt_edit: '씬 프롬프트 편집',
  scene_slots_edit: '씬 조합 편집',
  scene_manage: '씬 관리',
  scene_rename: '씬 이름 바꾸기',
  preset_read: '프리셋 읽기',
  preset_edit: '프리셋 편집',
  preset_manage: '프리셋 관리',
  character_preset_write: '캐릭터 프리셋 쓰기',
  piece_list: '조각 목록',
  piece_edit: '조각 편집',
  prompt_search: '프롬프트 검색',
  prompt_insert: '프롬프트 삽입',
  prompt_replace: '프롬프트 바꾸기',
  tag_search: '태그 검색',
  image_view: '이미지 보기',
  image_mark: '이미지 표시',
  image_attach: '이미지 첨부',
  image_derive: '이미지로 씬 만들기',
  inpaint_image: '변형 이미지 편집',
  queue_edit: '예약',
  queue_run: '생성 대기열',
  job_status: '작업 상태',
  automation_generate: '자동 생성 및 대기',
  automation_wait: '자동화 대기',
  automation_next: '다음 시트 검수',
  job_cancel: '작업 취소',
  delete: '휴지통으로',
  trash_restore: '휴지통에서 복원',
};

export function agentToolLabel(name: string): string {
  return AGENT_TOOL_LABELS[name] ?? name;
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

/** 대상을 나타낼 만한 인자 — 앞에 있는 것부터 찾는다 */
const TARGET_KEYS = [
  'scene',
  'scenes',
  'names',
  'name',
  'preset',
  'presets',
  'project',
  'projects',
  'query',
  'search',
  'find',
  'tags',
  'folder',
  'target',
  'action',
  'op',
] as const;

function nameOf(v: unknown): string | null {
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    for (const k of ['name', 'scene', 'from', 'title', 'id']) {
      if (typeof o[k] === 'string' && (o[k] as string).trim()) return (o[k] as string).trim();
    }
  }
  return null;
}

function listText(items: unknown[]): string | null {
  if (!items.length) return null;
  const first = nameOf(items[0]);
  if (first === null) return `${items.length}건`;
  return items.length > 1 ? `${first} 외 ${items.length - 1}개` : first;
}

/**
 * 보낸 값에서 「무엇을 대상으로 했는지」 한 줄을 뽑는다(없으면 빈 글).
 * 이름처럼 보이는 인자를 정해진 순서로 찾고, 없으면 여러 건을 담는 배열(ops·items·edits)의 건수를 쓴다.
 */
export function agentToolTarget(args: Record<string, unknown> | undefined): string {
  if (!args || typeof args !== 'object') return '';
  for (const key of TARGET_KEYS) {
    const v = args[key];
    const text = Array.isArray(v) ? listText(v) : nameOf(v);
    if (text) return clip(text, AGENT_TOOL_TARGET_MAX);
  }
  for (const key of ['ops', 'items', 'edits', 'entries', 'images']) {
    const v = args[key];
    if (Array.isArray(v) && v.length) return clip(listText(v) ?? `${v.length}건`, AGENT_TOOL_TARGET_MAX);
  }
  return '';
}

/** 보낸 값을 읽기 좋은 JSON 글로(길이 제한). 빈 값이면 빈 글. */
export function agentToolArgsText(args: Record<string, unknown> | undefined): string {
  if (!args || typeof args !== 'object' || !Object.keys(args).length) return '';
  let text: string;
  try {
    text = JSON.stringify(args, null, 1);
  } catch {
    return '';
  }
  return clip(text, AGENT_TOOL_DETAIL_MAX);
}

/** 결과의 표시: preview = 미리보기만(바뀐 것 없음), held = 사용자의 승인을 기다리는 보류 */
export type AgentToolFlag = 'preview' | 'held';

export interface AgentToolResultSummary {
  /** 결과의 글(길이 제한) */
  text: string;
  flag?: AgentToolFlag;
  /** 결과에 든 그림 수 */
  imageCount: number;
}

/** 도구 결과 → 기록 줄에 담을 요약. 그림 자체는 담지 않는다(수만 센다). */
export function summarizeAgentToolResult(result: AgentToolResult | undefined): AgentToolResultSummary {
  if (!result || !Array.isArray(result.content)) return { text: '', imageCount: 0 };
  const texts: string[] = [];
  let imageCount = 0;
  for (const c of result.content) {
    if (c?.type === 'text' && typeof c.text === 'string') texts.push(c.text);
    else if (c?.type === 'image') imageCount += 1;
  }
  const s = result.structuredContent;
  const flag: AgentToolFlag | undefined =
    !result.isError && s && typeof s === 'object' ? (s.preview === true ? 'preview' : s.held === true ? 'held' : undefined) : undefined;
  // 편집 결과는 화면 전용 상세(전/후 글이 든 원래 결과)가 있으면 그것을 보인다 — 모델에게 간 글은 전/후 글을 뺀 모양
  const shown = typeof result.detail === 'string' && result.detail ? result.detail : texts.join('\n');
  return { text: clip(shown.trim(), AGENT_TOOL_DETAIL_MAX), ...(flag ? { flag } : {}), imageCount };
}
