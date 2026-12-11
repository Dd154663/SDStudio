/**
 * 붙인 이미지의 원래 이름(2026-12-11) — 캐릭터 레퍼런스·바이브 항목의 `srcName` 칸 단일 출처.
 *
 * 붙일 때 이미지를 새 파일로 복사하므로 저장 파일 이름만으로는 어느 그림이었는지 알 수 없다. 붙이는 자리에서 원래 이름을 함께 적어
 * 에이전트 읽기(`preset_detail` 의 references·vibes 항목 `source`)가 보여 준다. 선택 값 — 없으면 종전과 완전히 같고, 이 칸이
 * 생기기 전에 붙은 항목은 비어 있다(사용자 결정: 감수).
 *
 * · 생성 이미지 = 「씬 이름/파일 이름」, PC 파일 = 파일 이름만(폴더 경로는 적지 않는다).
 * · import 없음(순수) — types.ts·에이전트 순수 모듈·화면이 같이 쓴다.
 */

/** 이름 길이 상한(넘으면 앞에서부터 이만큼만) */
export const ATTACHED_NAME_MAX_LENGTH = 200;

/** 적어도 되는 이름으로 다듬는다 — 문자열이 아니거나 비면 undefined, 제어 문자는 빈칸으로, 길면 자름 */
export function cleanAttachedName(name: unknown): string | undefined {
  if (typeof name !== 'string') return undefined;
  let out = '';
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f ? ' ' : ch;
  }
  out = out.trim();
  if (!out) return undefined;
  return out.length > ATTACHED_NAME_MAX_LENGTH ? out.slice(0, ATTACHED_NAME_MAX_LENGTH) : out;
}

/** 경로나 파일 이름에서 마지막 마디(파일 이름)만 */
function lastSegment(pathOrName: string): string {
  const parts = pathOrName.split('/').join('\\').split('\\');
  return parts[parts.length - 1] ?? '';
}

/** PC 파일(절대 경로나 파일 이름) → 파일 이름만 */
export function attachedNameOfFile(pathOrName: unknown): string | undefined {
  return typeof pathOrName === 'string' ? cleanAttachedName(lastSegment(pathOrName)) : undefined;
}

/** 생성 이미지 → 「씬 이름/파일 이름」(씬 이름을 모르면 파일 이름만) */
export function attachedNameOfOutput(scene: unknown, file: unknown): string | undefined {
  const name = attachedNameOfFile(file);
  if (!name) return undefined;
  const s = typeof scene === 'string' ? scene.trim() : '';
  return cleanAttachedName(s ? `${s}/${name}` : name);
}
