// 기능 안의 「AI에게 맡기기」 — 화면과 실행기가 함께 쓰는 형식.
//
// 맡기기 = 보이는 대화와 따로 도는 짧은 턴 하나. 대상(지금은 씬 하나)과 지시 글을 받아, 그 대상만 고칠 수 있는 도구 몇 개로 돌린다.
// 대상의 종류는 늘릴 수 있게 kind 로 가른다(뒤에 올 후보: 프롬프트 조각, 스타일 프리셋의 프롬프트, 캐릭터 프리셋).

/** 맡기는 대상. sceneType 은 도구의 type 값과 같다('scene' = 생성 씬, 'inpaint' = 변형 씬). */
export type DelegateTarget = { kind: 'scene'; sceneType: 'scene' | 'inpaint'; name: string };

/** 바뀐 자리 하나(결과 창의 전후 글) */
export interface DelegateChange {
  /** 화면에 보일 자리 이름(예: 「조각 1열 1행」, 「씬 네거티브」) */
  label: string;
  before: string;
  after: string;
}

/**
 * applied = 고쳤다 / preview = 권한 모드가 「계획」이라 미리보기만 / no-change = 모델이 고치지 않고 끝냄 /
 * failed = 실패(요청 오류, 거절 등) / cancelled = 사람이 취소
 */
export type DelegateStatus = 'applied' | 'preview' | 'no-change' | 'failed' | 'cancelled';

export interface DelegateResult {
  status: DelegateStatus;
  /** 사람에게 보일 글 — 모델의 마지막 말, 또는 실패한 까닭 */
  message: string;
  changes: DelegateChange[];
  /** 태그 점검에서 나온 알림(없으면 빈 배열) */
  notes: string[];
  /** 사용량 한 줄(요청 횟수와 비용 — 없으면 빈 글) */
  usageText: string;
  /** 되돌릴 수 있는가(고쳤고 되돌리기 항목이 남아 있음) */
  canUndo: boolean;
}

export type DelegateAvailability = { ok: true } | { ok: false; reason: string };

export interface AgentDelegateApi {
  /** 이 실행에 기능이 있는가(앱 안 대화를 쓸 수 있는 환경) — 메뉴를 보일지 정한다. MobX 관찰 값. */
  readonly supported: boolean;
  /** supported 를 다시 조회한다(앱 시작 때, 환경설정을 닫은 뒤) */
  refresh(): Promise<void>;
  /** 지금 맡길 수 있는가 — 안 되면 사람에게 보일 까닭(프로필 없음, 대화가 답하는 중 등) */
  availability(): Promise<DelegateAvailability>;
  /** 맡긴다. 던지지 않고 결과로 답한다. signal 로 취소한다. */
  run(target: DelegateTarget, instruction: string, signal?: AbortSignal): Promise<DelegateResult>;
  /** 그 결과의 편집을 되돌린다 */
  undo(result: DelegateResult): Promise<{ ok: boolean; message: string }>;
}
