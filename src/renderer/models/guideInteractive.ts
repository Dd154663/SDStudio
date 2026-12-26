// 앱 내 사용 설명서 상호작용(위치 보기 · 향후 따라하기) 상태 및 대상 레지스트리.
// 버튼 문구나 고정 좌표로 찾지 않고 data-guide-target 표식 + uiLayout 배치 해석을 사용한다.
import { makeAutoObservable } from 'mobx';
import type { UiToolbarConfig } from '../../main/config';
import {
  projectToolbarRegistry,
  resolveToolbarView,
  sceneToolbarRegistry,
} from './uiLayout';

export type GuideTargetId =
  | 'settings-button'
  | 'config-login-tab'
  | 'new-project'
  | 'import-project'
  | 'preset-upper-prompt'
  | 'add-scene'
  | 'scene-card-body'
  | 'scene-card-edit'
  | 'scene-card-queue-add'
  | 'scene-editor-middle-prompt'
  | 'gen-count-input'
  | 'gen-start-button'
  | 'result-download-button';

export interface GuideTargetMeta {
  id: GuideTargetId;
  label: string;
  hint: string;
  /** 현재 열린 프로젝트가 있어야 화면에 나타나는 대상 */
  requiresSession?: boolean;
  /** 툴바 커스터마이징 대상이면 더보기(⋯) 이동·숨김 여부를 판정한다 */
  toolbarArea?: 'project' | 'scene';
  toolbarId?: string;
  /** 대상이 닫힌 모달·하위 화면 안에 있을 때 1차로 안내할 진입점 */
  fallbackTargetId?: GuideTargetId;
  fallbackHint?: string;
  /** PC 호버 전용 씬 카드 버튼 줄을 강조 중 강제 노출해야 하는 대상 */
  revealSceneCardActions?: boolean;
}

export const GUIDE_TARGETS: Record<GuideTargetId, GuideTargetMeta> = {
  'settings-button': {
    id: 'settings-button',
    label: '환경설정',
    hint: '로그인·저장 경로·테마를 설정하는 버튼입니다.',
  },
  'config-login-tab': {
    id: 'config-login-tab',
    label: '환경설정 → 로그인 탭',
    hint: 'API 토큰 연결 상태와 입력칸을 확인하세요.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '먼저 상단의 환경설정 버튼을 눌러 여세요.',
  },
  'new-project': {
    id: 'new-project',
    label: '신규 프로젝트',
    hint: '새 프로젝트를 만들어 작업 공간을 여세요.',
    toolbarArea: 'project',
    toolbarId: 'add-session',
  },
  'import-project': {
    id: 'import-project',
    label: '프로젝트 불러오기',
    hint: '공유받은 파일(.json)이나 백업(.tar)을 불러오세요.',
    toolbarArea: 'project',
    toolbarId: 'backup-import',
  },
  'preset-upper-prompt': {
    id: 'preset-upper-prompt',
    label: '상위 프롬프트',
    hint: '여러 씬에 공통 적용할 외형·화풍 태그를 적으세요.',
    requiresSession: true,
  },
  'add-scene': {
    id: 'add-scene',
    label: '씬 추가 / 새 씬',
    hint: '새 씬을 추가해 장면별 프롬프트를 따로 관리하세요.',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'add-scene',
  },
  'scene-card-body': {
    id: 'scene-card-body',
    label: '씬 카드 본문',
    hint: '누르면 이 씬의 생성 결과 목록이 열립니다.',
    requiresSession: true,
  },
  'scene-card-edit': {
    id: 'scene-card-edit',
    label: '씬 편집',
    hint: '중간 프롬프트와 조합 에디터를 여는 버튼입니다.',
    requiresSession: true,
    revealSceneCardActions: true,
  },
  'scene-card-queue-add': {
    id: 'scene-card-queue-add',
    label: '예약 추가',
    hint: '생성 개수만큼 이 씬을 대기열에 등록합니다.',
    requiresSession: true,
    revealSceneCardActions: true,
  },
  'scene-editor-middle-prompt': {
    id: 'scene-editor-middle-prompt',
    label: '중간 프롬프트',
    hint: '현재 씬에만 적용할 표정·동작 태그를 적으세요.',
    requiresSession: true,
    fallbackTargetId: 'scene-card-edit',
    fallbackHint: '먼저 씬 카드의 씬 편집 버튼을 눌러 창을 여세요.',
  },
  'gen-count-input': {
    id: 'gen-count-input',
    label: '생성 개수',
    hint: '예약 한 번에 조합마다 생성할 장수를 정합니다.',
    requiresSession: true,
  },
  'gen-start-button': {
    id: 'gen-start-button',
    label: '생성 시작',
    hint: '예약된 작업을 실행합니다. 비용과 예약 수를 먼저 확인하세요.',
    requiresSession: true,
  },
  'result-download-button': {
    id: 'result-download-button',
    label: '다운로드',
    hint: '크게 보고 있는 이미지를 파일로 저장합니다.',
    requiresSession: true,
    fallbackTargetId: 'scene-card-body',
    fallbackHint: '먼저 씬 카드 본문을 열어 이미지를 크게 보세요.',
  },
};

export interface GuideFallbackContext {
  hasSession: boolean;
  isMobile: boolean;
  uiToolbar: UiToolbarConfig | undefined;
}

export type GuideTargetResolution =
  | { kind: 'direct'; targetId: GuideTargetId; hint: string }
  | { kind: 'prerequisite'; fallbackTargetId?: GuideTargetId; message: string }
  | { kind: 'overflow'; fallbackSelector: string; message: string }
  | { kind: 'hidden'; message: string };

/**
 * 대상 표식을 DOM에서 찾기 전에 세션 열림 여부와 툴바 배치(더보기/숨김)를 판정한다(순수 함수).
 * 사용자 배치를 임의로 변경하지 않고 현재 배치에서 가장 가까운 진입점이나 사유를 반환한다.
 */
export function resolveGuideTargetPlan(
  targetId: GuideTargetId,
  ctx: GuideFallbackContext,
): GuideTargetResolution {
  const meta = GUIDE_TARGETS[targetId];
  if (meta.requiresSession && !ctx.hasSession) {
    return {
      kind: 'prerequisite',
      fallbackTargetId: 'new-project',
      message: `먼저 프로젝트를 열거나 만들어 주세요. 프로젝트가 열리면 「${meta.label}」 위치를 확인할 수 있습니다.`,
    };
  }
  if (meta.toolbarId && meta.toolbarArea) {
    const views = resolveToolbarView(
      [
        { area: 'project', registry: projectToolbarRegistry },
        { area: 'scene', registry: sceneToolbarRegistry },
      ],
      ctx.uiToolbar,
      ctx.isMobile,
    );
    const projectView = views.find((v) => v.area === 'project');
    const sceneView = views.find((v) => v.area === 'scene');
    const inInline =
      !!projectView?.inline.includes(meta.toolbarId) ||
      !!sceneView?.inline.includes(meta.toolbarId);
    if (!inInline) {
      const inProjectMenu = !!projectView?.menu.includes(meta.toolbarId);
      const inSceneMenu = !!sceneView?.menu.includes(meta.toolbarId);
      if (inProjectMenu || inSceneMenu) {
        return {
          kind: 'overflow',
          fallbackSelector: inSceneMenu
            ? '[data-toolbar-toggle="more"]'
            : '[data-project-toolbar-more]',
          message: `「${meta.label}」 버튼이 더보기(⋯) 메뉴 안에 배치되어 있습니다. 표시된 더보기 메뉴를 열어 확인하세요.`,
        };
      }
      return {
        kind: 'hidden',
        message: `「${meta.label}」 버튼이 환경설정 → 툴바에서 숨겨져 있습니다. 필요하면 툴바 설정에서 다시 표시할 수 있습니다.`,
      };
    }
  }
  return { kind: 'direct', targetId, hint: meta.hint };
}

export interface GuideReturnSnapshot {
  pageId: string;
  scrollTop: number;
}

class GuideInteractiveState {
  mode: 'idle' | 'locate' = 'idle';
  targetId: GuideTargetId | null = null;
  completed = false;
  returnSnapshot: GuideReturnSnapshot | null = null;

  constructor() {
    makeAutoObservable(this);
  }

  get activeTargetMeta(): GuideTargetMeta | null {
    return this.targetId ? GUIDE_TARGETS[this.targetId] : null;
  }

  get shouldRevealSceneCardActions(): boolean {
    return this.mode !== 'idle' && !this.completed && !!this.activeTargetMeta?.revealSceneCardActions;
  }

  startLocate(targetId: GuideTargetId, snapshot?: GuideReturnSnapshot) {
    this.mode = 'locate';
    this.targetId = targetId;
    this.completed = false;
    this.returnSnapshot = snapshot ?? null;
  }

  markCompleted() {
    if (this.mode !== 'idle') {
      this.completed = true;
    }
  }

  returnToGuide() {
    this.mode = 'idle';
    this.targetId = null;
    this.completed = false;
  }

  cancel() {
    this.mode = 'idle';
    this.targetId = null;
    this.completed = false;
    this.returnSnapshot = null;
  }

  consumeReturnSnapshot(): GuideReturnSnapshot | null {
    const snap = this.returnSnapshot;
    this.returnSnapshot = null;
    return snap;
  }
}

export const guideInteractiveState = new GuideInteractiveState();
