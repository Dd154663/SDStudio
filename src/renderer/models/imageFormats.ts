// 앱이 지원하는 이미지 포맷 스펙 (단일 출처).
// 그동안 확장자(.png/.webp)와 accept 문자열이 여러 파일에 하드코딩돼 있었다.
// 포맷을 추가/변경할 때 이 모듈만 고치면 되도록 중앙화한다.
// 의존성 없는 순수 모듈(순환참조 안전).

// 생성 이미지(outs/ · inpaints/)로 저장·표시·메타데이터 추출하는 포맷.
// 정렬·필터·유실가드·export·휴지통·복구 등 "출력 이미지" 판정에 쓴다.
export const PNG_IMAGE_EXT = 'png';
export const OUTPUT_IMAGE_EXTS = [PNG_IMAGE_EXT, 'webp'] as const;

// 파일명이 앱이 다루는 생성 이미지인지 (확장자 기준, 소문자 .png/.webp).
export function isOutputImageFile(filename: string): boolean {
  return OUTPUT_IMAGE_EXTS.some((ext) => filename.endsWith('.' + ext));
}

// 출력 이미지 경로의 확장자(소문자) — 출력 포맷이 아니면 png. 이미지 복제·다른 씬으로 복사·붙여넣기의 새 파일이
// 원본 형식을 따르게 한다(webp 를 .png 로 고정 복사하던 결함 E9, 2026-11-02 되돌리기 U4).
export function outputImageExtOf(path: string): string {
  const name = path.split('/').pop() ?? '';
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
  return (OUTPUT_IMAGE_EXTS as readonly string[]).includes(ext) ? ext : PNG_IMAGE_EXT;
}

// 앱 밖으로 끌어 놓을 수 있는 이미지 파일 확장자(PC 「끌어서 다른 프로그램에 놓기」, 2026-11-22).
// main 프로세스(src/main/imageDragOut.ts)가 렌더러가 보낸 경로를 확인할 때 쓴다 — 생성 이미지(png·webp)와
// 사용자가 넣은 jpg/jpeg. 대소문자 무관.
export const DRAG_OUT_IMAGE_EXTS = [PNG_IMAGE_EXT, 'webp', 'jpg', 'jpeg'] as const;
export function isDragOutImageFile(filename: string): boolean {
  const lower = filename.toLowerCase();
  return DRAG_OUT_IMAGE_EXTS.some((ext) => lower.endsWith('.' + ext));
}

// 이미 손실 압축 최적화된 포맷. export 최적화 시 재인코딩하면 이중 손실(화질 저하).
export const OPTIMIZED_IMAGE_EXTS = ['webp', 'avif'] as const;
export function isOptimizedImageFile(filename: string): boolean {
  return OPTIMIZED_IMAGE_EXTS.some((ext) =>
    filename.toLowerCase().endsWith('.' + ext),
  );
}

// 사용자가 임포트(프롬프트 메타데이터 추출)할 수 있는 이미지 MIME.
// jpeg 는 NAI 메타가 없을 수 있으나 추출 시도는 허용(없으면 빈 결과).
export const IMPORT_IMAGE_MIMES = [
  'image/png',
  'image/webp',
  'image/jpeg',
] as const;

// <input accept> / 파일 다이얼로그용 문자열.
export const IMPORT_IMAGE_ACCEPT = IMPORT_IMAGE_MIMES.join(',');

// 드롭/선택한 파일의 MIME 이 메타추출 임포트 대상인지.
export function isImportImageMime(mime: string): boolean {
  return (IMPORT_IMAGE_MIMES as readonly string[]).includes(mime);
}

export type ImportImageMime = (typeof IMPORT_IMAGE_MIMES)[number];

// 바깥 이미지 파일(PC 절대 경로 — 에이전트 image_attach, 2026-12-05)의 확장자 → MIME. 받는 형식은 IMPORT_IMAGE_MIMES 그대로
// (main 의 read-external-image 가 확장자를, 렌더러가 바이트 시그니처를 이 표로 본다). 대소문자 무관.
const IMPORT_IMAGE_EXT_MIMES: Readonly<Record<string, ImportImageMime>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};
export const IMPORT_IMAGE_EXTS: readonly string[] = Object.keys(IMPORT_IMAGE_EXT_MIMES);

// 파일 이름의 확장자로 본 MIME(받는 형식이 아니면 undefined).
export function importImageMimeOfFileName(filename: string): ImportImageMime | undefined {
  const dot = filename.lastIndexOf('.');
  if (dot < 0) return undefined;
  const mime = IMPORT_IMAGE_EXT_MIMES[filename.slice(dot + 1).toLowerCase()];
  return mime && isImportImageMime(mime) ? mime : undefined;
}

const BASE64_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// raw base64 앞부분의 바이트(최대 n개, 모양이 깨지면 거기까지).
function base64HeadBytes(base64: string, n: number): number[] {
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < base64.length && out.length < n; i++) {
    const v = BASE64_DIGITS.indexOf(base64[i]);
    if (v < 0) break;
    buf = ((buf << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return out;
}

// raw base64 의 바이트 시그니처로 본 MIME — 엄격(모르면 undefined, 추정하지 않음). imageExtFromBase64 와 달리
// WebP 는 RIFF(0~3) + 'WEBP'(8~11)까지 본다(RIFF 만으로는 WAV 등도 걸림). 받는 형식은 IMPORT_IMAGE_MIMES.
export function importImageMimeFromBase64(base64: string): ImportImageMime | undefined {
  const b = base64HeadBytes(base64, 12);
  const at = (i: number, bytes: readonly number[]) => bytes.every((x, k) => b[i + k] === x);
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return 'image/webp';
  return undefined;
}

// PNG 경로/파일명 → WebP 경로/파일명 (WebP 변환의 목적지 이름 규칙 단일 출처).
// 확장자만 교체하며 대소문자 무관(.PNG 도 매칭). PNG 가 아니면 그대로 반환.
export function pngPathToWebp(path: string): string {
  return path.replace(/\.png$/i, '.webp');
}

// WebP 일괄 변환의 목적지 이름 계획(PNG 이름 → 저장할 WebP 이름).
// 같은 폴더에 같은 이름의 WebP 가 이미 있으면 덮지 않고 「이름 (2).webp」 처럼 비어 있는 이름을 준다
// — WebP 를 외부 편집기로 고치면 편집기가 같은 이름의 PNG 를 옆에 저장할 수 있고, 그대로 변환하면
// 원본 WebP 를 말없이 덮어쓴다(2026-11-21).
// existing = 그 폴더에 지금 있는 파일 이름. 비교는 대소문자 무관(Windows·Android 공유 저장소 기준).
export function planWebpTargets(
  pngs: readonly string[],
  existing: readonly string[],
): Map<string, string> {
  const key = (name: string) => name.toLowerCase();
  const taken = new Set(existing.map(key));
  const targets = new Map<string, string>();
  for (const png of pngs) {
    const base = pngPathToWebp(png);
    const dot = base.lastIndexOf('.');
    const stem = dot > 0 ? base.slice(0, dot) : base;
    const ext = dot > 0 ? base.slice(dot) : '';
    let candidate = base;
    for (let n = 2; taken.has(key(candidate)); n++) {
      candidate = `${stem} (${n})${ext}`;
    }
    taken.add(key(candidate));
    targets.set(png, candidate);
  }
  return targets;
}

// 「캡처」(여러 장을 한 장으로 모아 내보내기, 2026-11-25)의 결과 파일 형식 — 캔버스 인코딩 MIME·품질·확장자.
// JPEG 가 기본(결과가 커도 파일이 작다), PNG 는 무손실. quality 는 canvas.toDataURL 의 둘째 인자(PNG 는 쓰지 않음).
export const CAPTURE_IMAGE_FORMATS = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg', quality: 0.9 as number | undefined },
  png: { mime: 'image/png', ext: PNG_IMAGE_EXT, quality: undefined as number | undefined },
} as const;
export type CaptureImageFormat = keyof typeof CAPTURE_IMAGE_FORMATS;

// 접두사 없는 raw base64 의 시그니처로 이미지 확장자를 추정한다(알 수 없으면 png).
// 저장 시 올바른 확장자를 붙여야 표시·MIME 이 어긋나지 않는다.
export function imageExtFromBase64(base64: string): string {
  if (base64.startsWith('iVBOR')) return 'png'; // 89 50 4E 47
  if (base64.startsWith('UklGR')) return 'webp'; // 'RIFF'
  if (base64.startsWith('/9j/')) return 'jpg'; // FF D8 FF
  return 'png';
}
