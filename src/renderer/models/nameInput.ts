// 이름 입력 규칙 — 단일 출처(2026-10-03 D2, SPEC_GUIDE §5 「이름 입력 규칙」, jest nameInput.test.ts).
//
// - 이름을 묻는 확인 창은 promptName 하나로 띄운다(type: 'input-confirm' 직접 호출 금지 — specGuard).
//   검증은 창 안에서 한다: 실패면 창을 닫지 않고 입력칸 아래에 오류를 보이며 입력을 보존한다(ConfirmWindow validate).
// - 규칙(validateName): 앞뒤 공백 제거 → 빈 값 거부 → 이름 변경에서 현재 이름과 같으면 통과(변경 없음) →
//   길이 상한(기존 규칙이 있는 곳만) → 경로 안전(pathSafe: 파일·폴더 이름으로 쓰이는 프로젝트·씬·폴더·템플릿) →
//   중복 거부. 문구는 이 파일 한 곳(본문은 순수 모듈 nameRules.ts — 이 파일이 다시 내보낸다).
// - 이름 변경 로직(서비스 호출·관문)은 옮기지 않는다 — 여기는 묻기와 검증만.
// - 서비스가 던지는 영문 오류('Resource already exists' 등)는 nameErrorMessage 로 한국어로 바꿔 보인다.
import { getAppState } from './appStateRef';

// 순수 규칙(종류 라벨·조사·문구·validateName·validateNameLines·splitNameLines)은 nameRules.ts 로 옮겼다(2026-11-30 A4 파트 3 —
// 앱 상태 참조 없이 에이전트 도구도 같은 함수를 쓰도록). 화면은 지금처럼 이 파일에서 불러온다(아래 다시 내보내기).
import { NAME_INPUT_TEXT, validateName } from './nameRules';
import type { NameKind, NameRules } from './nameRules';
export {
  NAME_KIND_LABEL,
  josaIGa,
  josaEulReul,
  NAME_INPUT_TEXT,
  validateName,
  validateNameLines,
  splitNameLines,
} from './nameRules';
export type { NameKind, NameRules } from './nameRules';

/**
 * 서비스 오류를 이름 입력 안내 문구로 — 영문 내부 오류는 한국어로, 그 밖은 원래 문구(없으면 fallback).
 */
export function nameErrorMessage(
  e: unknown,
  kind: NameKind,
  name?: string,
  fallback = '처리하지 못했습니다.',
): string {
  const msg =
    typeof e === 'string' ? e : e && typeof (e as any).message === 'string' ? (e as any).message : '';
  if (msg === 'Resource already exists') return NAME_INPUT_TEXT.duplicate(kind, name);
  if (msg === 'Resource not found') return NAME_INPUT_TEXT.notFound;
  return msg || fallback;
}

/** 복제 제안값 — 「이름 복사본」, 겹치면 「이름 복사본 (2)」·(3)… 중 빈 첫 이름(본문은 순수 모듈 copyName.ts). */
export { suggestFolderCopyName } from './copyName';

/**
 * 번호 접미 이름 — 「이름」이 비어 있으면 그대로, 겹치면 「이름 (2)」·(3)… 중 빈 첫 이름
 * (대량 작업 「I2I로 이미지생성 씬 복사」 — 원본 이름 그대로, 변형 탭에 있으면 접미, 2026-10-04 B1).
 * taken 은 같은 묶음에서 앞서 정한 이름도 함께 판정해야 한다(호출부가 집합을 넘긴다).
 */
export function numberedName(base: string, taken: (name: string) => boolean): string {
  if (!taken(base)) return base;
  for (let i = 2; i < 10000; i++) {
    const candidate = `${base} (${i})`;
    if (!taken(candidate)) return candidate;
  }
  return `${base} (${Date.now()})`;
}

/**
 * 꼬리표 접미 이름 — 「이름」이 비어 있으면 그대로, 겹치면 「이름 (꼬리표)」, 또 겹치면 「이름 (꼬리표 2)」·(꼬리표 3)…
 * (글로벌 캐릭터 → 프로젝트 사본 「X (글로벌)」→「X (글로벌 2)」, 2026-11-14 M2 K6 — 종전 「X (글로벌) (글로벌)」 반복 덧붙임).
 */
export function taggedName(base: string, tag: string, taken: (name: string) => boolean): string {
  if (!taken(base)) return base;
  const first = `${base} (${tag})`;
  if (!taken(first)) return first;
  for (let i = 2; i < 10000; i++) {
    const candidate = `${base} (${tag} ${i})`;
    if (!taken(candidate)) return candidate;
  }
  return `${base} (${tag} ${Date.now()})`;
}

/** 프로젝트 이름 규칙 —경로 안전 + 활성 프로젝트 이름 중복(어느 폴더에 있는지 함께). */
export function projectNameRules(svc: {
  list(): string[];
  getFolderOf(name: string): string | null | undefined;
}): Pick<NameRules, 'kind' | 'pathSafe' | 'existing' | 'where'> {
  return {
    kind: 'project',
    pathSafe: true,
    existing: (n) => svc.list().includes(n),
    where: (n) => {
      const folder = svc.getFolderOf(n);
      return folder ? `"${folder}" 폴더에 있음` : undefined;
    },
  };
}

export interface PromptNameOptions extends NameRules {
  /** 창 문구 */
  title: string;
  /** 처음 채울 값(제안값) — 없으면 current */
  initial?: string;
  /** 공통 규칙 뒤에 더 볼 검사(통과한 trim 값으로 호출) */
  validate?: (name: string) => string | null | Promise<string | null>;
}

/**
 * 이름 입력 창 — 확인하면 trim 한 이름, 취소·Esc·뒤로 가기·변경 없음(current 와 같음)은 undefined.
 * allowEmpty 면 빈 값은 ''.
 */
export async function promptName(opts: PromptNameOptions): Promise<string | undefined> {
  const value = await getAppState().pushDialogAsync({
    type: 'input-confirm',
    text: opts.title,
    inputValue: opts.initial ?? opts.current,
    validate: async (raw: string) => {
      const problem = validateName(raw, opts);
      if (problem) return problem;
      const name = (raw ?? '').trim();
      if (!name) return null; // allowEmpty
      if (opts.current !== undefined && name === opts.current) return null;
      return opts.validate ? await opts.validate(name) : null;
    },
  });
  if (value === undefined) return undefined;
  const name = value.trim();
  if (opts.current !== undefined && name === opts.current) return undefined;
  if (!name) return opts.allowEmpty ? '' : undefined;
  return name;
}
