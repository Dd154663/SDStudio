/**
 * 바깥 이미지 파일 읽기 — main 의 `read-external-image` 처리(PC 전용, 2026-12-05 에이전트 image_attach).
 *
 * 사용자 결정(2026-12-05): 에이전트가 바깥 파일을 불러오는 길은 **이미지 파일에 한해** 연다(복사만, 원본 불변, 크기 상한).
 * 기존 `read-binary-file`(아무 경로나 통째로 읽음)과는 따로 둔다 — 그쪽과 그 사용처는 그대로.
 *
 * 핸들러는 stat → 판정 → 읽기만 한다. 판정(이 파일 — 순수, electron·fs 를 모른다):
 *  ① 문자열이고 절대 경로일 것(Windows = 드라이브 문자 + `\` 또는 `/`, 그 밖 = `/` 시작). 널 문자 거부.
 *  ② 네트워크 경로가 아닐 것(`\\` 또는 `//` 로 시작 — UNC·장치 경로. 읽으려다 네트워크 대기·자격 증명 창이 뜰 수 있다).
 *  ③ 확장자가 png·jpg·jpeg·webp(imageFormats.importImageMimeOfFileName — 지원 형식은 IMPORT_IMAGE_MIMES 단일 출처).
 *  ④ stat 으로 보통 파일인지·크기가 상한 이하인지 먼저 보고, 그 뒤에 읽는다(읽은 길이가 상한을 넘어도 거부 — 그사이 커진 파일).
 * 결과는 던지지 않는다. 실제 이미지인지(바이트 시그니처·디코드)는 렌더러가 본다.
 */
import path from 'path';
import { importImageMimeOfFileName } from '../renderer/models/imageFormats';
import type { ExternalImageReadReason, ExternalImageReadResult } from '../renderer/backend';

export const READ_EXTERNAL_IMAGE_CHANNEL = 'read-external-image';

/** main 이 받아 주는 크기의 천장(바이트) — 렌더러가 더 큰 상한을 보내도 이것으로 자른다(에이전트 image_attach 의 상한과 같은 값). */
export const EXTERNAL_IMAGE_MAX_BYTES_CEILING = 20 * 1024 * 1024;

/** 경로 모양 판정(①②③). 통과면 null. */
export function externalImagePathProblem(
  filePath: unknown,
  platform: NodeJS.Platform = process.platform,
): ExternalImageReadReason | null {
  if (typeof filePath !== 'string' || filePath === '' || filePath.includes('\0')) return 'not-absolute';
  if (filePath.startsWith('\\\\') || filePath.startsWith('//')) return 'network';
  const p = platform === 'win32' ? path.win32 : path.posix;
  const absolute = platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(filePath) : p.isAbsolute(filePath);
  if (!absolute) return 'not-absolute';
  if (!importImageMimeOfFileName(p.basename(filePath))) return 'extension';
  return null;
}

/** 받은 상한을 천장 안으로(수가 아니거나 1 미만이면 천장). */
export function externalImageLimit(maxBytes: unknown): number {
  if (typeof maxBytes !== 'number' || !Number.isFinite(maxBytes) || maxBytes < 1) return EXTERNAL_IMAGE_MAX_BYTES_CEILING;
  return Math.min(Math.floor(maxBytes), EXTERNAL_IMAGE_MAX_BYTES_CEILING);
}

/** 핸들러가 주입하는 파일 접근(jest 는 가짜로) */
export interface ExternalImageFs {
  stat(filePath: string): Promise<{ isFile(): boolean; size: number }>;
  readFile(filePath: string): Promise<Buffer>;
}

const isMissing = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

/** stat → 판정 → 읽기. 던지지 않는다. */
export async function readExternalImageFile(
  filePath: unknown,
  maxBytes: unknown,
  fsx: ExternalImageFs,
  platform: NodeJS.Platform = process.platform,
): Promise<ExternalImageReadResult> {
  const bad = externalImagePathProblem(filePath, platform);
  if (bad) return { ok: false, reason: bad };
  const target = filePath as string;
  const limit = externalImageLimit(maxBytes);
  let st: { isFile(): boolean; size: number };
  try {
    st = await fsx.stat(target);
  } catch (e) {
    return { ok: false, reason: isMissing(e) ? 'missing' : 'read-failed' };
  }
  if (!st.isFile()) return { ok: false, reason: 'not-file' };
  if (st.size > limit) return { ok: false, reason: 'too-large', bytes: st.size };
  let data: Buffer;
  try {
    data = await fsx.readFile(target);
  } catch (e) {
    return { ok: false, reason: isMissing(e) ? 'missing' : 'read-failed' };
  }
  if (data.length > limit) return { ok: false, reason: 'too-large', bytes: data.length };
  return { ok: true, base64: data.toString('base64'), bytes: data.length };
}
