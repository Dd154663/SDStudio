// 앱 내 사용 설명서 상호작용(위치 보기 · 1파트 따라하기) 상태 및 대상 레지스트리.
// 버튼 문구나 고정 좌표로 찾지 않고 data-guide-target 표식 + uiLayout 배치 해석을 사용한다.
// 순수 모듈(AppService·백엔드 미의존) — 단위 테스트가 그대로 호출한다.
import { makeAutoObservable } from 'mobx';
import type { UiToolbarConfig } from '../../main/config';
import type { GenericScene, Session } from './types';
import { numberedName } from './nameInput';
import {
  projectToolbarRegistry,
  resolveToolbarView,
  sceneToolbarRegistry,
} from './uiLayout';

export type GuideTargetId =
  | 'scene-editor-combo'
  | 'result-variant'
  | 'result-inpaint'
  | 'image-variant-tab'
  | 'agent-connection'
  | 'agent-api'
  | 'agent-permission'
  | 'agent-chat-tab'
  | 'prompt-syntax'
  | 'scene-trash'
  | 'project-trash'
  | 'export-project'
  | 'config-storage-tab'
  | 'config-recovery-tab'
  | 'config-system-tab'
  | 'config-drive-tab'
  | 'config-layout-tab'
  | 'config-keybindings-tab'
  | 'find-replace'
  | 'batch-insert'
  | 'scene-template'
  | 'project-browser'
  | 'global-preset-tab'
  | 'artist-library-tab'
  | 'scene-quick-edit'
  | 'scene-search'
  | 'scene-view-mode'
  | 'image-review'
  | 'quick-gen'
  | 'batch-queue'
  | 'vibe-editor'
  | 'settings-button'
  | 'config-login-tab'
  | 'new-project'
  | 'import-project'
  | 'new-preset'
  | 'character-prompt'
  | 'character-presets'
  | 'character-reference'
  | 'preset-select'
  | 'preset-upper-prompt'
  | 'piece-editor'
  | 'add-scene'
  | 'scene-card-body'
  | 'scene-card-edit'
  | 'scene-card-queue-add'
  | 'scene-editor-middle-prompt'
  | 'scene-editor-preview'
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
  /** 이미지생성 탭이 필요하고, 개별 씬 또는 결과가 필요한지 구분한다. */
  generationScope?: 'tab' | 'card' | 'result';
}

export const GUIDE_TARGETS: Record<GuideTargetId, GuideTargetMeta> = {
  'scene-editor-combo': {
    id: 'scene-editor-combo',
    generationScope: 'card',
    label: '조합 에디터',
    hint: '배경과 표정을 서로 다른 열에 넣으세요.',
    requiresSession: true,
    revealSceneCardActions: true,
    fallbackTargetId: 'scene-card-edit',
    fallbackHint: '씬 카드의 씬 편집 버튼을 누르세요.',
  },
  'result-variant': {
    id: 'result-variant',
    generationScope: 'result',
    label: '이미지 변형',
    hint: '이미지 변형 씬 생성을 누른 뒤 원하는 변형 방법을 선택하세요.',
    requiresSession: true,
    fallbackHint: '결과가 있는 씬 카드를 여세요.',
  },
  'result-inpaint': {
    id: 'result-inpaint',
    generationScope: 'result',
    label: '인페인팅 씬 생성',
    hint: '수정할 영역을 마스크로 지정할 수 있습니다.',
    requiresSession: true,
    fallbackHint: '결과가 있는 씬 카드를 여세요.',
  },
  'image-variant-tab': {
    id: 'image-variant-tab',
    label: '이미지변형 탭',
    hint: 'I2I·인페인트·미러 등 변형 씬을 모아 보고 일괄 적용하는 탭입니다.',
    requiresSession: true,
  },
  'agent-connection': {
    id: 'agent-connection',
    label: '에이전트 → MCP',
    hint: 'PC에서 Claude 데스크톱·Claude Code·Codex 같은 외부 MCP 도구를 연결합니다.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '먼저 환경설정을 여세요.',
  },
  'agent-api': {
    id: 'agent-api',
    label: '에이전트 → API',
    hint: 'API 프로필과 연결 상태를 확인하세요.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '환경설정을 여세요.',
  },
  'agent-permission': {
    id: 'agent-permission',
    label: '에이전트 → 권한',
    hint: '권한 모드와 자동화 설정을 확인하세요.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '환경설정을 여세요.',
  },
  'agent-chat-tab': {
    id: 'agent-chat-tab',
    label: '에이전트 대화 탭',
    hint: '앱 안에서 AI 에이전트와 직접 대화하고 이미지를 첨부해 검수합니다.',
    requiresSession: true,
  },
  'prompt-syntax': {
    id: 'prompt-syntax',
    label: '프롬프트 문법 도움말',
    hint: '상위 프롬프트 옆의 물음표를 누르세요.',
    requiresSession: true,
  },
  'scene-trash': {
    id: 'scene-trash',
    label: '씬 휴지통',
    hint: '현재 프로젝트에서 삭제한 씬을 확인하세요.',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'scene-trash',
  },
  'project-trash': {
    id: 'project-trash',
    label: '프로젝트 휴지통',
    hint: '삭제한 프로젝트를 확인하세요.',
    toolbarArea: 'project',
    toolbarId: 'project-trash',
  },
  'export-project': {
    id: 'export-project',
    label: '프로젝트 내보내기',
    hint: '프로젝트 파일 또는 백업을 내보냅니다.',
    requiresSession: true,
    toolbarArea: 'project',
    toolbarId: 'backup-export',
  },
  'config-storage-tab': {
    id: 'config-storage-tab',
    label: '환경설정 → 저장·이미지',
    hint: '저장 경로와 WebP 자동 변환 설정을 확인할 수 있습니다.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '먼저 환경설정을 여세요.',
  },
  'config-recovery-tab': {
    id: 'config-recovery-tab',
    label: '환경설정 → 복구',
    hint: '저장소 진단에서 권한과 데이터 인식 상태를 확인하세요.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '먼저 환경설정을 여세요.',
  },
  'config-system-tab': {
    id: 'config-system-tab',
    label: '환경설정 → 시스템',
    hint: '시스템 탭을 여세요.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '먼저 환경설정을 여세요.',
  },
  'config-drive-tab': {
    id: 'config-drive-tab',
    label: '드라이브',
    hint: 'Google 드라이브 연동과 백업 목록을 확인하세요.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '환경설정을 여세요.',
  },
  'config-layout-tab': {
    id: 'config-layout-tab',
    label: '환경설정 → 레이아웃',
    hint: '레이아웃 프리셋, 툴바 편집 모드, 동반 버튼과 퀵 메뉴를 설정합니다.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '먼저 환경설정을 여세요.',
  },
  'config-keybindings-tab': {
    id: 'config-keybindings-tab',
    label: '환경설정 → 단축키',
    hint: '화면별 키보드 단축키를 확인하고 원하는 키로 바꿀 수 있습니다.',
    fallbackTargetId: 'settings-button',
    fallbackHint: '먼저 환경설정을 여세요.',
  },
  'find-replace': {
    id: 'find-replace',
    label: '찾기 및 변환',
    hint: '여러 씬과 프리셋에 들어 있는 태그를 한 번에 찾아 바꿉니다(단축키 Ctrl+H).',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'find-replace',
  },
  'batch-insert': {
    id: 'batch-insert',
    label: '일괄 삽입',
    hint: '선택한 씬의 앞이나 뒤에 공통 태그를 한 번에 넣습니다.',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'batch-insert',
  },
  'scene-template': {
    id: 'scene-template',
    label: '씬 템플릿',
    hint: '자주 쓰는 씬 구성을 템플릿으로 저장하거나 현재 프로젝트에 적용합니다.',
    requiresSession: true,
    toolbarArea: 'project',
    toolbarId: 'scene-template',
  },
  'project-browser': {
    id: 'project-browser',
    label: '프로젝트 탐색',
    hint: '폴더별 프로젝트 정리, 일괄 생성, 폴더 기본 템플릿을 관리합니다.',
    toolbarArea: 'project',
    toolbarId: 'project-browser',
  },
  'global-preset-tab': {
    id: 'global-preset-tab',
    label: '글로벌 프리셋',
    hint: '여러 프로젝트에서 공통으로 재사용하는 화풍·캐릭터·씬 세팅 보관함입니다.',
    requiresSession: true,
  },
  'artist-library-tab': {
    id: 'artist-library-tab',
    label: '작가 라이브러리',
    hint: '작가 태그와 미리보기 이미지를 모아 두고 프롬프트에 바로 복사합니다.',
    requiresSession: true,
  },
  'scene-quick-edit': {
    id: 'scene-quick-edit',
    generationScope: 'card',
    label: '퀵 수정',
    hint: '중간 프롬프트와 조합 조각을 카드 위에서 빠르게 수정합니다.',
    requiresSession: true,
  },
  'scene-search': {
    id: 'scene-search',
    label: '씬 검색',
    hint: '씬 이름으로 목록을 좁힙니다.',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'scene-search',
  },
  'scene-view-mode': {
    id: 'scene-view-mode',
    label: '보기 방식',
    hint: '씬 카드와 이미지 목록 사이를 전환합니다.',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'scene-view-mode',
  },
  'image-review': {
    id: 'image-review',
    label: '이미지 검수',
    hint: '이미지를 크게 넘겨보며 검수합니다.',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'image-review',
  },
  'quick-gen': {
    id: 'quick-gen',
    label: '퀵 생성',
    hint: '퀵 생성 탭을 여세요.',
    requiresSession: true,
  },
  'batch-queue': {
    id: 'batch-queue',
    generationScope: 'tab',
    label: '씬 일괄 예약',
    hint: '선택된 씬이 없으면 전체 씬을 예약합니다.',
    requiresSession: true,
  },
  'vibe-editor': {
    id: 'vibe-editor',
    label: '바이브 이미지 설정',
    hint: '바이브 이미지와 활성 상태를 확인하세요.',
    requiresSession: true,
  },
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
  'new-preset': {
    id: 'new-preset',
    label: '새 사전 세팅',
    hint: '새 사전 세팅을 만들면 해당 세팅으로 전환됩니다.',
    requiresSession: true,
  },
  'character-prompt': {
    id: 'character-prompt',
    label: '캐릭터 프롬프트',
    hint: '캐릭터별로 외형과 표정을 입력하는 창을 여세요.',
    requiresSession: true,
  },
  'character-presets': {
    id: 'character-presets',
    label: '캐릭터 프리셋 관리',
    hint: '로컬 탭에서 캐릭터 프리셋을 등록하거나 적용하세요.',
    requiresSession: true,
    toolbarArea: 'project',
    toolbarId: 'character-presets',
  },
  'character-reference': {
    id: 'character-reference',
    label: '캐릭터 레퍼런스',
    hint: '레퍼런스 설정을 여세요. 미지원 모델에서는 잠겨 있습니다.',
    requiresSession: true,
  },
  'preset-select': {
    id: 'preset-select',
    label: '사전 세팅 선택',
    hint: '프로젝트에 들어 있는 다른 그림체·사전 세팅으로 전환하세요.',
    requiresSession: true,
  },
  'preset-upper-prompt': {
    id: 'preset-upper-prompt',
    label: '상위 프롬프트',
    hint: '여러 씬에 공통 적용할 외형·화풍 태그를 적으세요.',
    requiresSession: true,
  },
  'piece-editor': {
    id: 'piece-editor',
    label: '프롬프트조각',
    hint: '프로젝트에 포함된 <그룹.조각>의 내용을 확인하고 수정하세요.',
    requiresSession: true,
    toolbarArea: 'project',
    toolbarId: 'piece-editor',
  },
  'add-scene': {
    id: 'add-scene',
    generationScope: 'tab',
    label: '씬 추가 / 새 씬',
    hint: '새 씬을 추가해 장면별 프롬프트를 따로 관리하세요.',
    requiresSession: true,
    toolbarArea: 'scene',
    toolbarId: 'add-scene',
  },
  'scene-card-body': {
    id: 'scene-card-body',
    generationScope: 'card',
    label: '씬 카드 본문',
    hint: '누르면 이 씬의 생성 결과 목록이 열립니다.',
    requiresSession: true,
  },
  'scene-card-edit': {
    id: 'scene-card-edit',
    generationScope: 'card',
    label: '씬 편집',
    hint: '중간 프롬프트와 조합 에디터를 여는 버튼입니다.',
    requiresSession: true,
    revealSceneCardActions: true,
  },
  'scene-card-queue-add': {
    id: 'scene-card-queue-add',
    generationScope: 'card',
    label: '예약 추가',
    hint: '생성 개수만큼 이 씬을 대기열에 등록합니다.',
    requiresSession: true,
    revealSceneCardActions: true,
  },
  'scene-editor-middle-prompt': {
    id: 'scene-editor-middle-prompt',
    generationScope: 'card',
    label: '중간 프롬프트',
    hint: '현재 씬에만 적용할 표정·동작 태그를 적으세요.',
    requiresSession: true,
    revealSceneCardActions: true,
    fallbackTargetId: 'scene-card-edit',
    fallbackHint: '먼저 씬 카드의 씬 편집 버튼을 눌러 창을 여세요.',
  },
  'scene-editor-preview': {
    id: 'scene-editor-preview',
    generationScope: 'card',
    label: '최종 프롬프트 미리보기',
    hint: '조각이 펼쳐진 실제 프롬프트와 조합 수를 확인하세요.',
    requiresSession: true,
    revealSceneCardActions: true,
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
    generationScope: 'result',
    label: '다운로드',
    hint: '크게 보고 있는 이미지를 파일로 저장합니다.',
    requiresSession: true,
    fallbackTargetId: 'scene-card-body',
    fallbackHint: '먼저 씬 카드 본문을 열어 이미지를 크게 보세요.',
  },
};

export interface GuideRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface GuideClipBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type OffscreenDirection = 'up' | 'down' | 'left' | 'right';

/** 대상 사각형이 뷰포트·스크롤 컨테이너 경계 밖에 있으면 어느 방향에 있는지 판정한다(순수 함수). */
export function detectOffscreenDirection(
  rect: GuideRect,
  bounds: GuideClipBounds,
  margin = 8,
): OffscreenDirection | null {
  if (rect.bottom <= bounds.top + margin) return 'up';
  if (rect.top >= bounds.bottom - margin) return 'down';
  if (rect.right <= bounds.left + margin) return 'left';
  if (rect.left >= bounds.right - margin) return 'right';
  return null;
}

/** 따라하기 중 하위 모달·편집 창을 여는 단계에서 "한 번 연 뒤 닫았을 때" 다음 단계로 자동 진행할지 판정한다(순수 함수). */
export function shouldAutoAdvanceOnModalClose(wasOpen: boolean, isOpen: boolean): boolean {
  return wasOpen && !isOpen;
}

export interface GuideFallbackContext {
  hasSession: boolean;
  isMobile: boolean;
  uiToolbar: UiToolbarConfig | undefined;
  /** 동반 슬롯(사전세팅선택 행·상단 행 등)에 직접 배치된 버튼 맵(appState.companionSlotsView) */
  companionSlots?: Record<string, string[]>;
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
    // 동반 슬롯(사전세팅선택 행의 '조각', 모던 사이드바의 '불러오기' 등)에 배치된 경우 화면에 직접 노출된다.
    const inCompanion =
      !!ctx.companionSlots &&
      Object.values(ctx.companionSlots).some(
        (ids) => Array.isArray(ids) && ids.includes(meta.toolbarId!),
      );
    if (inCompanion) {
      return { kind: 'direct', targetId, hint: meta.hint };
    }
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

// ── 1파트 따라하기 (S3: 직접 만들기 / 공유 프리셋 빠른 사용) 정의 및 순수 판정 함수 ──

export type WalkthroughTrack = 'create' | 'import';

export type WalkthroughStepId =
  | 'login'
  | 'project'
  | 'upper-prompt'
  | 'add-scene'
  | 'scene-edit'
  | 'queue-generate'
  | 'view-result';

export type ImportWalkthroughStepId =
  | 'login'
  | 'import-file'
  | 'inspect-preset'
  | 'inspect-pieces'
  | 'inspect-scene'
  | 'safe-generate';

export type AnyWalkthroughStepId = WalkthroughStepId | ImportWalkthroughStepId;

export interface WalkthroughStepDef<T extends AnyWalkthroughStepId = AnyWalkthroughStepId> {
  id: T;
  title: string;
  exampleText?: string;
  skippableLabel?: string;
}

export const WALKTHROUGH_BASE_PROJECT_NAME = '튜토리얼 연습';
export const WALKTHROUGH_BASE_SCENE_NAME = '사진 찍기';
export const GUIDE_SCENE_PROMPT = 'looking at viewer, smile, v sign';

export const PART1_WALKTHROUGH_STEPS: readonly WalkthroughStepDef<WalkthroughStepId>[] = [
  {
    id: 'login',
    title: '로그인 확인',
    skippableLabel: '건너뛰기',
  },
  {
    id: 'project',
    title: '연습 프로젝트 준비',
    skippableLabel: '현재 프로젝트로 계속',
  },
  {
    id: 'upper-prompt',
    title: '공통 프롬프트 입력',
    exampleText:
      '1girl, solo, short hair, black hair, blue eyes, yellow hoodie, upper body, simple background',
    skippableLabel: '다음',
  },
  {
    id: 'add-scene',
    title: '새 씬 추가',
    skippableLabel: '기존 씬으로 계속',
  },
  {
    id: 'scene-edit',
    title: '씬 편집에서 프롬프트 입력',
    exampleText: GUIDE_SCENE_PROMPT,
    skippableLabel: '다음',
  },
  {
    id: 'queue-generate',
    title: '한 장 예약과 생성 (선택)',
    skippableLabel: '생성 없이 건너뛰기',
  },
  {
    id: 'view-result',
    title: '결과 다시 열기',
    skippableLabel: '따라하기 완료',
  },
];

export const PART1_IMPORT_WALKTHROUGH_STEPS: readonly WalkthroughStepDef<ImportWalkthroughStepId>[] = [
  {
    id: 'login',
    title: '로그인 확인',
    skippableLabel: '건너뛰기',
  },
  {
    id: 'import-file',
    title: '공유 파일 불러오기',
    skippableLabel: '현재 프로젝트로 계속',
  },
  {
    id: 'inspect-preset',
    title: '사전 세팅과 상위 프롬프트 확인',
    skippableLabel: '다음',
  },
  {
    id: 'inspect-pieces',
    title: '프롬프트 조각 확인',
    skippableLabel: '다음',
  },
  {
    id: 'inspect-scene',
    title: '씬 조합과 최종 프롬프트 확인',
    skippableLabel: '다음',
  },
  {
    id: 'safe-generate',
    title: '안전하게 시험 생성 (선택)',
    skippableLabel: '생성 없이 완료',
  },
];

/** 기존 프로젝트·씬 이름 목록과 겹치지 않는 예시 이름을 생성한다(numberedName 단일 출처). */
export function pickWalkthroughExampleName(
  base: string,
  existingNames: readonly string[],
): string {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  return numberedName(base, (candidate) => taken.has(candidate.trim().toLowerCase()));
}

export interface WalkthroughSubTargetEnv {
  editorOpen: boolean;
  resultViewerOpen: boolean;
  hasPracticeScene: boolean;
  samples: number;
  sceneQueueCount: number;
}

/** 현재 따라하기(직접 만들기) 단계와 화면 열림 상태에 맞는 강조 대상을 선택한다(순수 함수). */
export function resolveWalkthroughSubTarget(
  stepId: WalkthroughStepId,
  env: WalkthroughSubTargetEnv,
): GuideTargetId {
  switch (stepId) {
    case 'login':
      return 'config-login-tab';
    case 'project':
      return 'new-project';
    case 'upper-prompt':
      return 'preset-upper-prompt';
    case 'add-scene':
      return 'add-scene';
    case 'scene-edit':
      return env.editorOpen ? 'scene-editor-middle-prompt' : 'scene-card-edit';
    case 'queue-generate':
      if (env.sceneQueueCount > 0) return 'gen-start-button';
      if (env.samples !== 1) return 'gen-count-input';
      return 'scene-card-queue-add';
    case 'view-result':
      return env.resultViewerOpen ? 'result-download-button' : 'scene-card-body';
  }
}

export interface ImportWalkthroughSubTargetEnv {
  presetCount: number;
  hasFrontPrompt: boolean;
  editorOpen: boolean;
  resultViewerOpen: boolean;
  hasAnyScene: boolean;
  samples: number;
  sceneQueueCount: number;
  generatedNewImage: boolean;
}

/** 공유 프리셋 빠른 사용 따라하기 단계와 화면 상태에 맞는 강조 대상을 선택한다(순수 함수). */
export function resolveImportWalkthroughSubTarget(
  stepId: ImportWalkthroughStepId,
  env: ImportWalkthroughSubTargetEnv,
): GuideTargetId {
  switch (stepId) {
    case 'login':
      return 'config-login-tab';
    case 'import-file':
      return 'import-project';
    case 'inspect-preset':
      return env.presetCount > 1 ? 'preset-select' : 'preset-upper-prompt';
    case 'inspect-pieces':
      return 'piece-editor';
    case 'inspect-scene':
      if (!env.hasAnyScene) return 'add-scene';
      return env.editorOpen ? 'scene-editor-preview' : 'scene-card-edit';
    case 'safe-generate':
      if (!env.hasAnyScene) return 'add-scene';
      if (env.generatedNewImage) {
        return env.resultViewerOpen ? 'result-download-button' : 'scene-card-body';
      }
      if (env.sceneQueueCount > 0) return 'gen-start-button';
      if (env.samples !== 1) return 'gen-count-input';
      return 'scene-card-queue-add';
  }
}

export interface ImportWalkthroughGuardInput {
  stepId: ImportWalkthroughStepId;
  practiceProjectName: string | null;
  currentProjectName: string | null;
  sceneNames: readonly string[];
  practiceSceneName: string | null;
  missingPieces: readonly string[];
  baselineQueueCount: number;
  currentQueueCount: number;
  isRunning: boolean;
  targetQueueCount: number;
  targetComboCount: number;
  sceneSelectionMode: boolean;
  generatedNewImage: boolean;
}

export type ImportWalkthroughGuardResult =
  | { kind: 'ok' }
  | { kind: 'project-switched'; message: string }
  | { kind: 'scene-missing'; message: string }
  | { kind: 'no-scenes'; message: string }
  | { kind: 'missing-pieces'; message: string }
  | { kind: 'queue-surge'; message: string }
  | { kind: 'combo-count'; message: string }
  | { kind: 'queue-busy'; message: string }
  | { kind: 'selection-mode'; message: string };

// 생성 시작은 대기열 전체에 적용된다. 연습 씬 한 장만 새로 예약했을 때 안내한다.
function queueWarning(input: WalkthroughGuardInput | ImportWalkthroughGuardInput) {
  const count = input.currentQueueCount;
  if (count > 0 && (input.baselineQueueCount > 0 || count > 1 || count !== input.targetQueueCount)) {
    return { kind: 'queue-busy', message: `기존 예약이나 여러 장의 예약이 있습니다(총 ${count}장). 생성 시작 시 함께 실행되므로 대기열을 확인하거나 생성을 건너뛰세요.` } as const;
  }
  if (input.isRunning) {
    return { kind: 'queue-busy', message: '생성이 진행 중입니다. 완료될 때까지 기다리세요.' } as const;
  }
  if (input.targetComboCount !== 1) {
    if (count > 0) {
      return { kind: 'queue-busy', message: '예약한 장수와 현재 조합 수가 다릅니다. 대기열을 확인하세요.' } as const;
    }
    const message = input.targetComboCount === 0
      ? '활성화된 칸이 없는 열이 있어 예약할 수 없습니다. 조합 에디터에서 각 열에 한 칸씩 켜세요.'
      : `조합이 ${input.targetComboCount}종이라 생성 개수를 1로 설정해도 ${input.targetComboCount}장이 예약됩니다. 한 장만 연습하려면 각 열에 한 칸씩만 켜세요.`;
    return { kind: 'combo-count', message } as const;
  }
}

/** 공유 프리셋 빠른 사용 따라하기 전용 예외(프로젝트 전환·씬 없음·누락 조각·일괄 예약 폭증·기존 대기열·선택 모드)를 판정한다(순수 함수). */
export function evaluateImportWalkthroughGuard(
  input: ImportWalkthroughGuardInput,
): ImportWalkthroughGuardResult {
  const afterImportStep =
    input.stepId !== 'login' && input.stepId !== 'import-file';
  if (
    afterImportStep &&
    input.practiceProjectName &&
    input.currentProjectName !== input.practiceProjectName
  ) {
    return {
      kind: 'project-switched',
      message: input.currentProjectName
        ? `다른 프로젝트(「${input.currentProjectName}」)로 전환되었습니다. 이 프로젝트에서 이어서 진행하거나 따라하기를 종료하세요.`
        : '열려 있던 프로젝트가 닫혔습니다. 프로젝트를 다시 열거나 따라하기를 종료하세요.',
    };
  }
  const needsScene =
    input.stepId === 'inspect-scene' || input.stepId === 'safe-generate';
  if (needsScene && input.practiceSceneName && !input.sceneNames.includes(input.practiceSceneName)) {
    return { kind: 'scene-missing', message: '연습 씬이 삭제되었거나 이름이 바뀌었습니다.' };
  }
  if (needsScene && input.sceneNames.length === 0) {
    return {
      kind: 'no-scenes',
      message: '이 프로젝트에는 이미지 생성 씬이 없습니다. 새 씬을 하나 만들거나 다음 단계로 넘어가세요.',
    };
  }
  if (needsScene && input.missingPieces.length > 0) {
    const sample = input.missingPieces.slice(0, 2).join(', ');
    const extra = input.missingPieces.length > 2 ? ` 외 ${input.missingPieces.length - 2}건` : '';
    return {
      kind: 'missing-pieces',
      message: `이 씬에 프로젝트에 없는 조각 참조가 있습니다(${sample}${extra}). 조각 창에서 추가하거나 해당 문구를 정리한 뒤 생성하세요.`,
    };
  }
  if (input.stepId === 'safe-generate') {
    const addedQueue = input.currentQueueCount - input.baselineQueueCount;
    if (!input.generatedNewImage && addedQueue >= 10) {
      return {
        kind: 'queue-surge',
        message: `대기열에 한 번에 ${addedQueue}장이 등록되었습니다(총 ${input.currentQueueCount}장). 상단 일괄 예약이나 대형 조합 씬일 수 있으니 의도한 장수가 아니면 대기열을 비운 뒤 개별 씬만 예약하세요.`,
      };
    }
    if (!input.generatedNewImage) {
      const warning = queueWarning(input);
      if (warning) return warning;
    }
    if (input.generatedNewImage && input.sceneSelectionMode) {
      return {
        kind: 'selection-mode',
        message: '다중 선택 모드가 켜져 있어 카드 본문을 눌러도 목록이 열리지 않습니다. 먼저 선택 모드를 끄세요.',
      };
    }
  }
  return { kind: 'ok' };
}

export interface WalkthroughGuardInput {
  stepId: WalkthroughStepId;
  practiceProjectName: string | null;
  currentProjectName: string | null;
  practiceSceneName: string | null;
  sceneNames: readonly string[];
  baselineQueueCount: number;
  currentQueueCount: number;
  isRunning: boolean;
  targetQueueCount: number;
  targetComboCount: number;
  sceneSelectionMode: boolean;
}

export type WalkthroughGuardResult =
  | { kind: 'ok' }
  | { kind: 'combo-count'; message: string }
  | { kind: 'project-switched'; message: string }
  | { kind: 'scene-missing'; message: string }
  | { kind: 'queue-busy'; message: string }
  | { kind: 'selection-mode'; message: string };

/** 따라하기 도중 발생할 수 있는 예외(프로젝트 전환·씬 삭제·기존 예약·선택 모드)를 판정한다(순수 함수). */
export function evaluateWalkthroughGuard(
  input: WalkthroughGuardInput,
): WalkthroughGuardResult {
  const afterProjectStep =
    input.stepId !== 'login' && input.stepId !== 'project';
  if (
    afterProjectStep &&
    input.practiceProjectName &&
    input.currentProjectName !== input.practiceProjectName
  ) {
    return {
      kind: 'project-switched',
      message: input.currentProjectName
        ? `다른 프로젝트(「${input.currentProjectName}」)로 전환되었습니다. 이 프로젝트에서 이어서 진행하거나 따라하기를 종료하세요.`
        : '열려 있던 연습 프로젝트가 닫혔습니다. 프로젝트를 다시 열거나 따라하기를 종료하세요.',
    };
  }
  const needsScene =
    input.stepId === 'scene-edit' ||
    input.stepId === 'queue-generate' ||
    input.stepId === 'view-result';
  if (needsScene && input.sceneNames.length === 0) {
    return { kind: 'scene-missing', message: '연습할 씬이 없습니다. 씬 추가 단계로 돌아가서 씬을 하나 만드세요.' };
  }
  if (
    needsScene &&
    input.practiceSceneName &&
    !input.sceneNames.includes(input.practiceSceneName)
  ) {
    return {
      kind: 'scene-missing',
      message: `연습하던 씬(「${input.practiceSceneName}」)이 목록에 없습니다. 다른 씬으로 이어가거나 4단계로 돌아가세요.`,
    };
  }
  if (input.stepId === 'queue-generate') {
    const warning = queueWarning(input);
    if (warning) return warning;
  }
  if (input.stepId === 'view-result' && input.sceneSelectionMode) {
    return {
      kind: 'selection-mode',
      message: '다중 선택 모드가 켜져 있어 카드 본문을 눌러도 목록이 열리지 않습니다. 먼저 선택 모드를 끄세요.',
    };
  }
  return { kind: 'ok' };
}

export interface WalkthroughStartContext {
  track?: WalkthroughTrack;
  loggedIn: boolean;
  existingProjects: readonly string[];
  currentProjectName: string | null;
  currentFrontPrompt: string;
  currentSceneNames: readonly string[];
  pendingQueueCount: number;
  returnSnapshot?: GuideReturnSnapshot;
}

export interface GuideReturnSnapshot {
  pageId: string;
  scrollTop: number;
}

class GuideInteractiveState {
  mode: 'idle' | 'locate' | 'walkthrough' = 'idle';
  targetId: GuideTargetId | null = null;
  completed = false;
  returnSnapshot: GuideReturnSnapshot | null = null;

  // ── 1파트 따라하기 상태 ──
  walkthroughTrack: WalkthroughTrack = 'create';
  walkthroughStepIndex = 0;
  walkthroughFinished = false;
  startedLoggedIn = false;
  recommendedProjectName = WALKTHROUGH_BASE_PROJECT_NAME;
  recommendedSceneName = WALKTHROUGH_BASE_SCENE_NAME;
  baselineProjectName: string | null = null;
  baselineProjectList: string[] = [];
  practiceProjectName: string | null = null;
  baselineFrontPrompt = '';
  baselineSceneNames: string[] = [];
  practiceSceneName: string | null = null;
  baselineQueueCount = 0;
  baselineOutputCount = 0;
  /** 따라하기 중 현재 강조 중인 서브 대상(SceneCell 호버 강제 노출 판정용) */
  walkthroughActiveTargetId: GuideTargetId | null = null;

  constructor() {
    makeAutoObservable(this);
  }

  get activeTargetMeta(): GuideTargetMeta | null {
    return this.targetId ? GUIDE_TARGETS[this.targetId] : null;
  }

  get currentWalkthroughSteps(): readonly WalkthroughStepDef[] {
    return this.walkthroughTrack === 'import'
      ? PART1_IMPORT_WALKTHROUGH_STEPS
      : PART1_WALKTHROUGH_STEPS;
  }

  get currentWalkthroughStep(): WalkthroughStepDef {
    const steps = this.currentWalkthroughSteps;
    return steps[this.walkthroughStepIndex] ?? steps[0];
  }

  get effectiveTargetId(): GuideTargetId | null {
    if (this.mode === 'locate') return this.targetId;
    if (this.mode === 'walkthrough' && !this.walkthroughFinished) {
      return this.walkthroughActiveTargetId;
    }
    return null;
  }

  get shouldRevealSceneCardActions(): boolean {
    if (this.mode === 'idle') return false;
    if (this.mode === 'locate' && this.completed) return false;
    if (this.mode === 'walkthrough' && this.walkthroughFinished) return false;
    const id = this.effectiveTargetId;
    return !!id && !!GUIDE_TARGETS[id]?.revealSceneCardActions;
  }

  locateSceneName: string | null = null;

  setLocateScene(name: string | null) {
    this.locateSceneName = name;
  }

  shouldTargetScene(scene: GenericScene): boolean {
    if (scene.type !== 'scene' || this.mode === 'idle') return false;
    return scene.name === (this.mode === 'walkthrough' ? this.practiceSceneName : this.locateSceneName);
  }

  startLocate(targetId: GuideTargetId, snapshot?: GuideReturnSnapshot) {
    this.locateSceneName = null;
    this.mode = 'locate';
    this.targetId = targetId;
    this.completed = false;
    this.walkthroughFinished = false;
    this.walkthroughActiveTargetId = null;
    this.returnSnapshot = snapshot ?? null;
  }

  startWalkthrough(ctx: WalkthroughStartContext) {
    this.mode = 'walkthrough';
    this.walkthroughTrack = ctx.track ?? 'create';
    this.targetId = null;
    this.completed = false;
    this.walkthroughFinished = false;
    this.startedLoggedIn = ctx.loggedIn;
    // W1: 이미 로그인된 사용자는 2단계부터 시작(이전 버튼으로 1단계 열람 가능)
    this.walkthroughStepIndex = ctx.loggedIn ? 1 : 0;
    this.recommendedProjectName = pickWalkthroughExampleName(
      WALKTHROUGH_BASE_PROJECT_NAME,
      ctx.existingProjects,
    );
    this.recommendedSceneName = pickWalkthroughExampleName(
      WALKTHROUGH_BASE_SCENE_NAME,
      ctx.currentSceneNames,
    );
    this.baselineProjectName = ctx.currentProjectName;
    this.baselineProjectList = [...ctx.existingProjects];
    this.practiceProjectName = null;
    this.baselineFrontPrompt = ctx.currentFrontPrompt;
    this.baselineSceneNames = [...ctx.currentSceneNames];
    this.practiceSceneName = null;
    this.baselineQueueCount = ctx.pendingQueueCount;
    this.baselineOutputCount = 0;
    this.walkthroughActiveTargetId = null;
    this.returnSnapshot = ctx.returnSnapshot ?? null;
  }

  setWalkthroughActiveTarget(id: GuideTargetId | null) {
    this.walkthroughActiveTargetId = id;
  }

  // 예제를 이미 열었다면 로그인 뒤 불러오기를 반복하지 않는다.
  stepAfterLogin(currentProjectName?: string) {
    return this.walkthroughTrack === 'import' && this.practiceProjectName &&
      this.practiceProjectName === currentProjectName ? 2 : 1;
  }

  /** 새 프로젝트 생성 확인 또는 '현재 프로젝트로 계속' 선택 시 연습 프로젝트를 확정한다. */
  adoptPracticeProject(
    projectName: string,
    frontPrompt: string,
    sceneNames: readonly string[],
    pendingQueueCount: number,
  ) {
    this.practiceProjectName = projectName;
    this.baselineFrontPrompt = frontPrompt;
    this.baselineSceneNames = [...sceneNames];
    this.practiceSceneName = null;
    this.recommendedSceneName = pickWalkthroughExampleName(
      WALKTHROUGH_BASE_SCENE_NAME,
      sceneNames,
    );
    this.baselineQueueCount = pendingQueueCount;
    this.baselineOutputCount = 0;
  }

  /** 연습 씬을 확정하고(새로 만든 씬 또는 기존 씬) 결과 기준 개수를 기록한다. */
  setPracticeScene(sceneName: string | null, outputCount: number) {
    this.practiceSceneName = sceneName;
    this.baselineOutputCount = outputCount;
  }

  prepareQueueStep(pendingQueueCount: number, outputCount: number) {
    this.baselineQueueCount = pendingQueueCount;
    this.baselineOutputCount = outputCount;
  }

  clearQueueBaseline() {
    this.baselineQueueCount = 0;
  }

  goToWalkthroughStep(index: number) {
    if (this.mode !== 'walkthrough') return;
    if (index < 0) return;
    if (index >= this.currentWalkthroughSteps.length) {
      this.walkthroughFinished = true;
      this.walkthroughActiveTargetId = null;
      return;
    }
    this.walkthroughFinished = false;
    this.walkthroughStepIndex = index;
  }

  markWalkthroughFinished() {
    if (this.mode === 'walkthrough') {
      this.walkthroughFinished = true;
      this.walkthroughActiveTargetId = null;
    }
  }

  markCompleted() {
    if (this.mode === 'locate') {
      this.completed = true;
    }
  }

  returnToGuide() {
    this.mode = 'idle';
    this.targetId = null;
    this.completed = false;
    this.walkthroughFinished = false;
    this.walkthroughActiveTargetId = null;
  }

  cancel() {
    this.mode = 'idle';
    this.targetId = null;
    this.completed = false;
    this.walkthroughFinished = false;
    this.walkthroughActiveTargetId = null;
    this.practiceProjectName = null;
    this.practiceSceneName = null;
    this.returnSnapshot = null;
  }

  consumeReturnSnapshot(): GuideReturnSnapshot | null {
    const snap = this.returnSnapshot;
    this.returnSnapshot = null;
    return snap;
  }
}

export const guideInteractiveState = new GuideInteractiveState();

// 저장하지 않는 작업 문맥. 같은 이름으로 다시 만든 씬이나 다른 프로젝트로 넘기지 않는다.
export const recentGuideScene = new WeakMap<Session, GenericScene>();

export function pickGuideScene(
  candidates: GenericScene[],
  selected: Set<string> | undefined,
  recent: GenericScene | undefined,
  chosen: GenericScene | undefined,
): GenericScene | undefined {
  if (chosen && candidates.includes(chosen)) return chosen;
  if (candidates.length === 1) return candidates[0];
  if (selected?.size) {
    return selected.size === 1 ? candidates.find((s) => selected.has(s.name)) : undefined;
  }
  return recent && candidates.includes(recent) ? recent : undefined;
}
