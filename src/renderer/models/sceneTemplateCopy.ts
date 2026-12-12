// 씬 템플릿에서 씬 불러오기의 「씬 하나 복사」 — TemplateService.importSceneTemplate 에서 글자 그대로 옮겼다(2026-12-05 AI 에이전트
// 묶음 3 파트 3-8). 사람 경로(importSceneTemplate)와 에이전트(scene_arrange 의 add_from — models/agentSceneTemplateApp.ts, 일반 프로젝트·변형 씬 포함)가
// 같은 함수를 부른다 — 규칙을 두 벌로 만들지 않는다. 번호 붙이기 새 이름은 순수 모듈 sceneArrange.numberedSceneName.
import { genericSceneFromJSON } from './types';
import type { GenericScene } from './types';

/**
 * 템플릿 씬 하나의 사본 — 크로스 프로젝트 씬 복사 선례(AppContextMenu 「설정만 복사」)와 같은 toJSON 재역직렬화. 템플릿 프로젝트에서
 * 생성된 이미지·토너먼트 흔적(imageMap·mains·game·round)은 가져오지 않는다. 역직렬화가 실패하면 undefined(사람 경로는 그 씬을 건너뜀).
 */
export function sceneCopyForTemplateImport(src: GenericScene): GenericScene | undefined {
  const scene = genericSceneFromJSON(src.toJSON());
  if (!scene) return undefined;
  scene.imageMap = [];
  scene.mains = [];
  (scene as any).game = undefined;
  (scene as any).round = undefined;
  return scene;
}
