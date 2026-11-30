// 프롬프트 조각 라이브러리 구조 계산의 순수 부분 — 불러오는 것은 형식뿐(nameRules 의 NameRules 형식).
// 2026-11-30 AI 에이전트 A4 파트 5: 조각 편집 창(PieceEditor.tsx)의 「조각그룹 추가」·「조각 추가」 콜백 안에 있던 처음 값·자리·이름 규칙을
// 옮겼다. 화면과 에이전트(agent/agentPieceEdit.ts piece_edit)가 같은 함수를 부른다 — 규칙을 두 벌로 두지 않는다.
//   · 새 그룹 = newPieceGroupJSON(형식 번호 1·빈 조각 목록) — 부르는 쪽이 PieceLibrary.fromJSON 으로 객체를 만든다(화면·실행기).
//     자리 = 라이브러리 Map 의 맨 끝(addPieceGroupTo — Map 에 넣은 순서 = 화면 순서). 전역 그룹은 화면이 globalPieceService.addLibrary
//     로 넣는다(여기서 다루지 않음 — 에이전트는 전역 조각을 고치지 않는다).
//   · 새 조각 = newPieceJSON(빈 글·랜덤 줄 선택 끔) — 부르는 쪽이 Piece.fromJSON. 자리 = 그룹의 맨 끝(appendPieceTo).
//   · 이름 검사 규칙 = nameRules.validateName·promptName 에 넘길 규칙(종류 라벨 + 같은 이름 판정 — 그룹은 라이브러리에 같은 키,
//     조각은 같은 그룹에 같은 이름). 앞뒤 공백 제거·빈 값 거부는 validateName 이 한다.
//   · 참조 문법 검사(pieceReferenceNameProblem)는 화면이 하지 않는 검사다 — 에이전트만 부른다(화면 동작은 바꾸지 않음). 조각은
//     프롬프트에서 <그룹.이름> 으로 쓰이는데(PromptService.tryExpandPiece — 점으로 나눠 정확히 두 부분), 화면의 이름 검사는 점·꺾쇠·
//     쉼표 등을 막지 않아 그런 이름의 조각은 프롬프트에서 가리킬 수 없다.

import type { NameRules } from './nameRules';

/** PieceLibrary.fromJSON 에 넘기는 모양(IPieceLibrary 와 같은 칸) */
export interface PieceGroupInit {
  version: number;
  name: string;
  pieces: PieceInit[];
}

/** Piece.fromJSON 에 넘기는 모양(IPiece 와 같은 칸) */
export interface PieceInit {
  name: string;
  prompt: string;
  multi: boolean;
}

/** 화면 「조각그룹 추가」의 처음 값 — 빈 그룹. piece_edit 의 add_group 도 같은 값. */
export function newPieceGroupJSON(name: string): PieceGroupInit {
  return {
    version: 1,
    pieces: [],
    name,
  };
}

/** 화면 「조각 추가」의 처음 값 — 빈 글, 랜덤 줄 선택 끔. piece_edit 의 add_piece 는 이 값에 글·multi 를 덮는다. */
export function newPieceJSON(name: string): PieceInit {
  return {
    name,
    prompt: '',
    multi: false,
  };
}

/** 그룹 이름 검사 규칙 — has = 그 라이브러리에 같은 이름(키)이 있는가 */
export function pieceGroupNameRules(has: (name: string) => boolean): Pick<NameRules, 'kind' | 'existing'> {
  return { kind: 'pieceGroup', existing: (n: string) => has(n) };
}

/** 조각 이름 검사 규칙(새 조각) — 같은 그룹에 같은 이름의 조각이 있으면 거부 */
export function pieceNameRules(pieces: readonly { name: string }[]): Pick<NameRules, 'kind' | 'existing'> {
  return { kind: 'piece', existing: (n: string) => pieces.some((p) => p.name === n) };
}

/** 새 그룹을 라이브러리의 맨 끝에(화면 순서 = Map 에 넣은 순서) */
export function addPieceGroupTo<L>(library: Map<string, L>, name: string, group: L): void {
  library.set(name, group);
}

/** 새 조각을 그룹의 맨 끝에 */
export function appendPieceTo<P>(group: { pieces: P[] }, piece: P): void {
  group.pieces.push(piece);
}

/**
 * 프롬프트의 조각 참조 <그룹.이름> 으로 가리킬 수 없게 만드는 이름인가 — 문제 문구, 괜찮으면 null.
 *   · 점(.) — 참조를 점으로 나눠 정확히 두 부분이어야 한다(PromptService.tryExpandPiece·isMulti·findMissingPieces)
 *   · 꺾쇠(< >) — 참조의 시작·끝 표시
 *   · 쉼표·줄바꿈 — 프롬프트를 쉼표·줄바꿈으로 먼저 나눈 뒤 조각을 찾아(toPARR) 참조가 두 동강 난다
 *   · ## — 주석 표시(stripPromptComments 가 참조 안을 걷어 낸다)
 *   · 그 밖의 제어 문자
 * 화면의 이름 검사(validateName)는 이것들을 막지 않는다 — 에이전트 piece_edit 만 이 검사를 더 한다.
 */
export function pieceReferenceNameProblem(name: string, what: 'group' | 'piece'): string | null {
  const label = what === 'group' ? '그룹 이름' : '조각 이름';
  const bad: string[] = [];
  if (name.includes('.')) bad.push('.');
  if (name.includes('<')) bad.push('<');
  if (name.includes('>')) bad.push('>');
  if (name.includes(',')) bad.push(',');
  if (name.includes('##')) bad.push('##');
  let control = false;
  for (const ch of name) if (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) control = true;
  if (control) bad.push('줄바꿈·제어 문자');
  if (bad.length === 0) return null;
  return `${label}에 ${bad.join(' ')} 가 들어 있어 프롬프트에서 <그룹.이름> 으로 가리킬 수 없습니다 — 다른 이름을 쓰세요.`;
}
