// 사전 세팅(그림체)·로컬 캐릭터 프리셋 휴지통의 저장 모양(2026-12-12 사용자 결정 — 프로젝트 파일 안 칸 하나·두 종류 함께·기한 없음).
// 순수 모듈 — 형식(type-only)과 표시 정리 함수만 불러온다. types.ts(Session.fromJSON·toJSON)와 presetTrash.ts 가 함께 쓴다
// (순환 import 회피용 분리 — pieceTrashFormat.ts 와 같은 구성).
//
// 저장 형식: 프로젝트 파일(project.json)의 선택 칸 `presetTrash` — 항목 배열. 사전 세팅과 캐릭터 프리셋을 kind 로 나눠 함께 담는다.
//   · 비면 칸을 쓰지 않는다(지운 적 없는 프로젝트의 JSON 은 종전과 바이트까지 같음).
//   · 옛 버전이 저장하면 이 칸은 사라진다(받아들인 한계 — 조각 휴지통과 같음).
//   · 프로젝트 복제(얕은·깊은)·JSON 파일로 내보내기·씬 템플릿에는 싣지 않는다(SessionService 가 사본에서 뺀다).
//   · 보관 기한 14일(2026-12-12 — projectJsonTrashRetention.ts, 사람·에이전트 같음). 정리는 프로젝트를 쓰기 가능하게 열 때
//     (presetTrash.expirePresetTrash). 항목마다 넣은 시각(deletedAt)과 넣은 주체(agent — 에이전트가 넣었을 때만,
//     agentTrashMark.ts 의 씬 표시와 같은 모양)를 남긴다.
import { normalizeSceneAgentMark } from './agentTrashMark';
import type { TrashSceneAgentMark } from './agentTrashMark';

export type PresetTrashKind = 'preset' | 'characterPreset';

/** 휴지통 항목 하나 — 사전 세팅 하나 또는 캐릭터 프리셋 하나 */
export interface PresetTrashItem {
  /** 고유 글 — 화면·에이전트가 항목을 가리키는 값 */
  id: string;
  kind: PresetTrashKind;
  /** 지울 때의 이름 */
  name: string;
  /** kind 'preset' 만 — 작업 종류(session.presets 의 키) */
  workflowType?: string;
  /** 지울 때 목록 안 자리(0부터 — 사전 세팅 = 그 작업 종류 목록, 캐릭터 프리셋 = 프로젝트 목록 순서). 모르면 끝 */
  index: number;
  /** 휴지통으로 옮긴 시각(ms, 모르면 0) */
  deletedAt: number;
  /** 직렬화한 프리셋 JSON(사전 세팅 = preset.toJSON(), 캐릭터 프리셋 = CharacterPreset.toJSON()) */
  data: Record<string, unknown>;
  /** 에이전트가 넣었을 때만 — 씬 휴지통 표시와 같은 모양(`{ at, byAgent: true, tool? }`). 사람이 넣은 것은 칸 없음 */
  agent?: TrashSceneAgentMark;
}

const isNonNegInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * 파일의 presetTrash 칸 → 쓸 수 있는 항목(깊은 사본). 프로젝트 열기를 막지 않는다:
 *   · 칸이 없거나 배열이 아니면 빈 휴지통
 *   · id(비지 않은 글)·kind·name(글)·data(객체)가 깨졌거나, kind 'preset' 인데 workflowType 이 비었으면 버린다. 같은 id 는 앞의 것만
 *   · index 가 0 이상 정수가 아니면 「끝」(Number.MAX_SAFE_INTEGER — 복원 때 끝으로 잘림), deletedAt 이 아니면 0
 *   · agent 표시는 byAgent 가 있는 올바른 모양일 때만 남긴다(깨졌으면 사람이 넣은 것으로)
 */
export function parsePresetTrash(raw: unknown): PresetTrashItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PresetTrashItem[] = [];
  const seen = new Set<string>();
  for (const t of raw) {
    if (!isPlainObject(t)) continue;
    const r = t as any;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)) continue;
    if (r.kind !== 'preset' && r.kind !== 'characterPreset') continue;
    if (typeof r.name !== 'string') continue;
    if (!isPlainObject(r.data)) continue;
    if (r.kind === 'preset' && (typeof r.workflowType !== 'string' || !r.workflowType)) continue;
    const mark = normalizeSceneAgentMark(r.agent);
    // 칸 순서는 만들 때(presetTrash.ts)와 같게 — 읽고 다시 써도 글자가 같다
    const item: PresetTrashItem = {
      id: r.id,
      kind: r.kind,
      name: r.name,
      ...(r.kind === 'preset' ? { workflowType: r.workflowType as string } : {}),
      index: isNonNegInt(r.index) ? r.index : Number.MAX_SAFE_INTEGER,
      deletedAt: typeof r.deletedAt === 'number' && Number.isFinite(r.deletedAt) && r.deletedAt > 0 ? r.deletedAt : 0,
      data: JSON.parse(JSON.stringify(r.data)),
      ...(mark && mark.byAgent ? { agent: mark } : {}),
    };
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** 저장용 — 비면 undefined(칸을 쓰지 않음), 아니면 깊은 사본 */
export function presetTrashToJSON(items: readonly PresetTrashItem[]): PresetTrashItem[] | undefined {
  if (!items || items.length === 0) return undefined;
  return JSON.parse(JSON.stringify(items));
}
