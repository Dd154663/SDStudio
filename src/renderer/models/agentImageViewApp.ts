// AI 에이전트 묶음 5 파트 1 — image_view·scene_list 의 images 를 실제 앱에 잇는 곳(models/agent 의 순수 파일은 backend·서비스를 모른다).
// 부르는 쪽은 agent/agentRuntime.ts 의 deps.imageView 뿐.
//
// 읽기만 한다:
// · 경로는 경로 관문(projectPaths.projectPath — 화면의 결과 폴더와 같은 'outs'/'inpaints'·'vibes'·'references')으로만 만들고,
//   폴더의 절대 경로는 backend.getDataRoot()(지금 실행의 데이터 루트) + 그 상대 경로.
// · 원본은 backend.readDataFile 로 직접 읽는다(캡처의 고화질 읽기와 같은 길 — 썸네일 캐시 파일을 만들지 않고, 이미지 목록의 메모리 캐시에도
//   넣지 않는다). 디코드는 한 장씩(createImageBitmap — 시트는 칸 너비로 줄이며 읽음, 없으면 Image), 그리기·인코딩은 agentImageSheetRender.
// · 이미지 북마크 = sessionService.getImageBookmark(전역 bookmarks.json 의 메모리 값), 순위 = imageDetailInfo.detailRankOf(씬의 game 읽기만),
//   생성 정보 = util.extractPromptDataFromBase64(화면 상세 보기와 같은 파서) + detailModelLabel.
// · 원본 보기(mode source): 변형 씬 프리셋의 image·mask(vibes 폴더의 첨부 파일)를 같은 readRaw 로 원본 크기로 읽어 agentImageSheetRender 가 겹쳐 그린다.
// 파일을 쓰거나 지우거나 옮기는 호출은 없다.
import { backend, sessionService } from '.';
import { detailModelLabel, detailRankOf } from './imageDetailInfo';
import { projectPath } from './projectPaths';
import type { ProjectImageRoot } from './projectPaths';
import { extractPromptDataFromBase64 } from './util';
import type { ImportableMetadata } from './types';
import {
  AgentImageDrawable,
  AgentImageRenderDeps,
  AgentSourceRenderDeps,
  renderAgentImageSheet,
  renderAgentSingleImage,
  renderAgentSourceView,
} from './agentImageSheetRender';
import { absoluteDataPath } from './agent/agentImageView';
import type { AgentImageSource, AgentImageViewPort, AgentReferenceSource } from './agent/agentImageView';
import type { AgentSceneView, AgentSessionView } from './agent/agentReadTools';

/** 씬 종류 → 결과 폴더 루트(ImageService.getOutputDir 와 같은 규칙) */
export function outputRootOf(type: 'scene' | 'inpaint'): ProjectImageRoot {
  return type === 'scene' ? 'outs' : 'inpaints';
}

/** 그 씬의 결과 이미지 한 장의 데이터 경로(상대 — 경로 관문) */
export function outputImagePath(session: AgentSessionView, scene: AgentSceneView, name: string): string {
  return projectPath(outputRootOf(scene.type), session.name, scene.name, name);
}

const baseName = (p: string) => p.split('/').pop() ?? '';

/** 캐릭터 프리셋 카드에 보이는 그림의 데이터 경로(대표 이미지 → 첫 캐릭터 레퍼런스 → 첫 바이브 — CharacterPresetCards 와 같은 순서) */
export function characterPresetImagePath(session: AgentSessionView, presetName: string): string | undefined {
  const preset = session.characterPresets?.get(presetName) as
    | { representativeImage?: string; characterReferences?: readonly { path?: string }[]; vibes?: readonly { path?: string }[] }
    | undefined;
  if (!preset) return undefined;
  const pick = (root: ProjectImageRoot, p: string | undefined) => {
    const name = p ? baseName(p) : '';
    return name ? projectPath(root, session.name, name) : undefined;
  };
  if (preset.representativeImage) return pick('vibes', preset.representativeImage);
  const ref = preset.characterReferences?.[0]?.path;
  if (ref) return pick('references', ref);
  return pick('vibes', preset.vibes?.[0]?.path);
}

function sourcePathOf(session: AgentSessionView, source: AgentImageSource): string | undefined {
  const ref: AgentReferenceSource | AgentImageSource = source.kind === 'reference' ? source.ref : source;
  if (ref.kind === 'character_preset') return characterPresetImagePath(session, ref.name);
  // 공용 설정에 붙은 캐릭터 레퍼런스·바이브 — 화면과 같은 규칙(ImageService.getReferenceImagePath·getVibeImagePath: 그 폴더 + 파일 이름)
  if (ref.kind === 'attached') {
    const name = baseName(ref.path);
    return name ? projectPath(ref.list === 'reference' ? 'references' : 'vibes', session.name, name) : undefined;
  }
  return outputImagePath(session, ref.scene, ref.name);
}

/** 확장자 → 디코드용 MIME(모르면 png) */
function mimeOf(path: string): string {
  const ext = (path.split('.').pop() ?? '').toLowerCase();
  if (ext === 'webp') return 'image/webp';
  if (ext === 'avif') return 'image/avif';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  return 'image/png';
}

/** 원본을 직접 읽어 접두사 없는 base64 로(없으면 undefined). 캐시·파일 쓰기 없음 */
async function readRaw(path: string): Promise<string | undefined> {
  if (!(await backend.existFile(path))) return undefined;
  const uri = await backend.readDataFile(path);
  if (typeof uri !== 'string' || !uri) return undefined;
  const comma = uri.indexOf(',');
  return comma >= 0 ? uri.slice(comma + 1) : uri;
}

/** 원본 직접 읽기(위 readRaw) — image_attach 의 생성 이미지 출처도 같은 길로 읽는다(agentImageAttachApp, 2026-12-10) */
export const readProjectImageRaw = readRaw;

interface Decoded extends AgentImageDrawable {
  close(): void;
}

function decodeWithElement(base64: string, mime: string): Promise<Decoded> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () =>
      resolve(
        Object.assign(img, {
          close: () => {
            img.src = '';
          },
        }) as unknown as Decoded,
      );
    img.onerror = () => reject(new Error('이미지를 읽을 수 없습니다'));
    img.src = `data:${mime};base64,${base64}`;
  });
}

/** base64 → 그릴 수 있는 그림. fitWidth 가 있으면 읽으면서 그 너비로 줄인다(높이는 비율대로 — 브라우저가 계산) */
async function decode(base64: string, mime: string, fitWidth?: number): Promise<Decoded> {
  if (typeof createImageBitmap !== 'function' || typeof Blob === 'undefined' || typeof atob !== 'function') {
    return decodeWithElement(base64, mime);
  }
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });
  let bitmap: ImageBitmap;
  try {
    bitmap =
      fitWidth && fitWidth > 0
        ? await createImageBitmap(blob, { resizeWidth: Math.round(fitWidth), resizeQuality: 'high' })
        : await createImageBitmap(blob);
  } catch {
    // 크기 조절 옵션을 받지 않는 환경이거나 형식을 못 읽음 — 옵션 없이, 그래도 안 되면 Image 로
    try {
      bitmap = await createImageBitmap(blob);
    } catch {
      return decodeWithElement(base64, mime);
    }
  }
  // ImageBitmap 은 width·height·close() 를 이미 갖고 있다 — 그대로 돌려준다.
  // (2026-12-09 실기 버그: 여기서 close 를 「bitmap.close() 를 부르는 함수」로 덮어써 자기 자신을 끝없이 불렀다 — 시트는
  //  「Maximum call stack size exceeded」, 한 장 보기는 전부 unreadable. 형식(WebP 등)과는 무관했다.)
  return bitmap as unknown as Decoded;
}

function renderDeps(session: AgentSessionView, signal?: AbortSignal): AgentImageRenderDeps {
  let family = 'sans-serif';
  try {
    family = getComputedStyle(document.body).fontFamily || family;
  } catch {
    /* 기본 글꼴 */
  }
  return {
    createCanvas: (w, h) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    },
    loadImage: async (source, fitWidth) => {
      const path = sourcePathOf(session, source);
      if (!path) return undefined;
      const raw = await readRaw(path);
      if (!raw) return undefined;
      return decode(raw, mimeOf(path), fitWidth);
    },
    // 읽은 그림은 그리자마자 놓는다(전부 메모리에 들고 있지 않게)
    // 놓다가 난 오류로 이미 그린 그림을 버리지 않는다(놓기는 메모리 정리일 뿐)
    releaseImage: (img) => {
      try {
        (img as Decoded).close?.();
      } catch {
        /* 정리 실패는 결과에 영향 없음 */
      }
    },
    isCancelled: () => !!signal?.aborted,
    fontFamily: family,
  };
}

/** 변형 씬 프리셋의 첨부 파일(image·mask — vibes 폴더의 이름)의 데이터 경로. 화면과 같은 규칙(ImageService.getVibeImagePath: 그 폴더 + 파일 이름) */
export function variantFilePath(session: AgentSessionView, path: string): string | undefined {
  const name = baseName(path);
  return name ? projectPath('vibes', session.name, name) : undefined;
}

/** 원본 보기(mode source)의 그리기 재료 — 첨부 파일을 원본 크기로 직접 읽는다(캐시·파일 쓰기 없음) */
function sourceRenderDeps(session: AgentSessionView, signal?: AbortSignal): AgentSourceRenderDeps {
  const base = renderDeps(session, signal);
  return {
    createCanvas: base.createCanvas,
    loadFile: async (path) => {
      const full = variantFilePath(session, path);
      if (!full) return undefined;
      const raw = await readRaw(full);
      if (!raw) return undefined;
      return decode(raw, mimeOf(full));
    },
    releaseImage: base.releaseImage,
    isCancelled: base.isCancelled,
  };
}

/** deps.imageView — 실제 앱의 이미지 보기 창(읽기만) */
export const agentImageViewPort: AgentImageViewPort = {
  async folderOf(session, scene) {
    const root = await backend.getDataRoot();
    if (!root) return undefined;
    return absoluteDataPath(root, projectPath(outputRootOf(scene.type), session.name, scene.name));
  },
  imageBookmark(session, scene) {
    return sessionService.getImageBookmark(session.name, scene.name);
  },
  rankOf(scene, name) {
    return detailRankOf((scene as unknown as { game?: { rank: number; path: string }[] }).game, name);
  },
  renderSheet(session, layout, cells, signal) {
    return renderAgentImageSheet(layout, cells, renderDeps(session, signal));
  },
  renderSingle(session, source, longSide, signal) {
    return renderAgentSingleImage(source, longSide, renderDeps(session, signal));
  },
  renderSource(session, request, longSide, signal) {
    return renderAgentSourceView(request, longSide, sourceRenderDeps(session, signal));
  },
  async readInfo(session, scene, name) {
    const raw = await readRaw(outputImagePath(session, scene, name));
    if (!raw) return undefined;
    let meta: ImportableMetadata | undefined;
    try {
      meta = await extractPromptDataFromBase64(raw);
    } catch {
      meta = undefined;
    }
    return meta ? { meta, model: detailModelLabel(meta) } : { meta: undefined };
  },
};
