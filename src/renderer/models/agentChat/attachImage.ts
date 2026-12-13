// 앱 안 대화 — 글에 붙일 이미지 한 장을 준비한다(2026-12-13). 화면(입력 상자)이 부른다.
//
// 받는 것: PNG·JPEG·WebP(바이트 시그니처로 본다 — 파일 이름이나 브라우저가 말한 종류를 믿지 않는다), 한 장 AGENT_CHAT_ATTACHMENT_BYTES_MAX 이하.
// 만드는 것 셋:
//   · original = 원본 바이트 그대로(도구가 캐릭터 레퍼런스 등으로 쓸 때의 것 — 줄이지 않는다)
//   · model    = 모델에게 보일 그림(긴 변 AGENT_CHAT_MODEL_IMAGE_PX 이하의 JPEG — 투명한 곳은 흰 바탕). 대화 기록에 이것이 실린다
//   · thumb    = 화면과 대화 파일에 두는 작은 미리보기
import { AGENT_CHAT_ATTACHMENT_BYTES_MAX } from '../../../shared/agentChat';
import { loadImageElement } from '../../backends/loadImageElement';
import { importImageMimeFromBase64 } from '../imageFormats';
import type { ChatAttachmentInput } from './chatSession';

/** 모델에게 보일 그림의 긴 변 상한(px) */
export const AGENT_CHAT_MODEL_IMAGE_PX = 1568;
const MODEL_JPEG_QUALITY = 0.85;
const THUMB_PX = 160;
const THUMB_JPEG_QUALITY = 0.72;

/** type = 받는 형식이 아님, too-large = 한 장 상한을 넘음, decode = 이미지로 열리지 않음 */
export type ChatAttachmentFailure = 'type' | 'too-large' | 'decode';
export type ChatAttachmentPrepared = { ok: true; attachment: ChatAttachmentInput } | { ok: false; reason: ChatAttachmentFailure };

function readBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      const comma = url.indexOf(',');
      if (comma < 0) reject(new Error('read'));
      else resolve(url.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error('read'));
    reader.readAsDataURL(file);
  });
}

/** 긴 변을 longSide 이하로 줄인 JPEG 의 base64(흰 바탕 위에 그린다). 그리지 못하면 null. */
function jpegOf(img: HTMLImageElement, longSide: number, quality: number): string | null {
  const side = Math.max(img.naturalWidth, img.naturalHeight);
  if (!side) return null;
  const scale = Math.min(1, longSide / side);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL('image/jpeg', quality);
  const comma = url.indexOf(',');
  return url.startsWith('data:image/jpeg') && comma >= 0 ? url.slice(comma + 1) : null;
}

/** 파일 하나를 붙일 수 있게 준비한다. 던지지 않는다. */
export async function prepareChatAttachment(file: Blob, name?: string): Promise<ChatAttachmentPrepared> {
  if (file.size > AGENT_CHAT_ATTACHMENT_BYTES_MAX) return { ok: false, reason: 'too-large' };
  let data: string;
  try {
    data = await readBase64(file);
  } catch {
    return { ok: false, reason: 'decode' };
  }
  const mimeType = importImageMimeFromBase64(data);
  if (!mimeType) return { ok: false, reason: 'type' };
  let img: HTMLImageElement;
  try {
    img = await loadImageElement(`data:${mimeType};base64,${data}`);
  } catch {
    return { ok: false, reason: 'decode' };
  }
  if (!(img.naturalWidth >= 1 && img.naturalHeight >= 1)) return { ok: false, reason: 'decode' };
  const model = jpegOf(img, AGENT_CHAT_MODEL_IMAGE_PX, MODEL_JPEG_QUALITY);
  if (!model) return { ok: false, reason: 'decode' };
  const thumb = jpegOf(img, THUMB_PX, THUMB_JPEG_QUALITY);
  return {
    ok: true,
    attachment: {
      ...(name ? { name } : {}),
      original: { mimeType, data },
      model: { mimeType: 'image/jpeg', data: model },
      thumb: thumb ? `data:image/jpeg;base64,${thumb}` : '',
    },
  };
}
