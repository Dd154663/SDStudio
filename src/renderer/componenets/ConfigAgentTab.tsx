// 환경설정 「에이전트」 탭(2026-12-13 부터 일반 사용자에게 열림. 끄는 스위치는 shared/agentPreview.ts).
// 모바일(Android 6 이상, 앱 안 대화가 있을 때): MCP 구획(연결 스위치·토큰·확장·다른 도구 설정·알아 둘 것)은 PC 전용이라
// 그리지 않고(상태 조회도 하지 않는다), API·권한·작성 규칙 구획만 같은 모양으로 낸다. 안내 한 줄로 MCP 는 PC 에서만이라고 알린다.
// 하위 구획(2026-12-13 정비, 사용자 결정): MCP(외부 도구 연결) / API(앱 안 대화의 프로필) / 권한(두 방법 공통) / 작성 규칙(작성 방식과 지시문).
// 종전 「시스템」 탭 끝의 「에이전트 연결(실험)」 구역(ConfigAgentSection)을 옮겨 왔다. ConfigScreen 이 상태 조회로
// available 일 때만 탭을 끼우고, 이 컴포넌트도 「없음」이면 아무것도 그리지 않는다(DOM 없음).
// 탭 본문 = 하위 구획 배열(AGENT_TAB_SECTIONS 꼴의 { key, label, render }). 둘 이상이면 맨 위에 .seg-group 하위 탐색,
// 하나면 탐색 줄 없이 그 구획만. 구획 = 「연결」·「권한」·「프롬프트」(A3 파트 1, 2026-11-29 — 뒤 둘은 설정 조회가 성공했을 때만).
// 「권한」 = 권한 모드 셋(계획·확인·편집 자동) 목록형 택일, 「프롬프트」 = 작성 방식 셋 목록형 택일. 고르면 바로 저장(저장 단추 없음),
// 실패하면 오류 알림 후 화면 값을 되돌린다. 이름·설명은 AGENT_MODE_INFO·PROMPT_STYLE_MODES 에서(문구를 다시 쓰지 않음).
// 「연결」 = 묶음 상자 넷: 에이전트 연결 / Claude 데스크톱 / 다른 도구 / 접속 토큰(뒤 셋은 토큰이 있을 때만).
// 색은 --c-* 토큰·기존 클래스만(back-sky 는 「Claude 데스크톱에 연결」 하나, 나머지 back-gray), 등장 움직임·단축키 없음.
// 「권한」 구획의 모드 묶음 아래 「최근 한 일」(A3 파트 4) = 에이전트가 고친 기록(models/agentActivity — 메모리만)이 한 건 이상일 때만.
// 단추 없음(되돌리기는 하단 되돌리기 단추·Ctrl+Z).
// 「권한」 구획의 모드 묶음과 「최근 한 일」 사이 「생성 맡기기」(시작 도구 묶음 파트 2, 2026-12-06) = 스위치·범위·한도·쓴 장수.
// 켜기·anlas 로 바꾸기·한도 늘리기만 위험 확인 창(매번, 「다시 보지 않음」 없음 — agentGenerationWarningKind).
import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { observer } from 'mobx-react-lite';
import { backend, isMobile, taskQueueService } from '../models';
import { appState } from '../models/AppService';
import { BOOST_SCOPE_LABEL } from '../models/boostMode';
import {
  claudeCodeAddCommand,
  type AgentConnectionInfo,
  type AgentStatus,
  type AgentStdioConfigsResult,
} from '../../shared/agentPreview';
import type {
  AgentGenerationScope,
  AgentProjectScope,
  AgentSettings,
  AgentSettingsPatch,
  AgentPermissionMode,
  PromptStyleMode,
} from '../../shared/agentSettings';
import {
  AGENT_GENERATION_LIMIT_DEFAULT,
  AGENT_GENERATION_LIMIT_MAX,
  AGENT_GENERATION_SCOPES,
  AGENT_PROJECT_SCOPES,
  agentModeIgnoresHuman,
  isAgentFullPermissionMode,
  isAgentGenerationLimit,
} from '../../shared/agentSettings';
import { AGENT_MODE_INFO, AGENT_SELECTABLE_PERMISSION_MODES, agentModeDescription } from '../models/agent/agentPermission';
import { confirmAgentBypass } from '../models/agentBypassConfirm';
import { PROMPT_STYLE_MODES } from '../models/agent/promptStyleCheck';
import { SettingField, SettingGroup, SettingSwitchRow } from './SettingControls';
import { AgentAutomationSettings, useAgentSettings } from './AgentAutomation';
import ConfigAgentChatSection, { AGENT_CHAT_SECTION_TEXT } from './ConfigAgentChatSection';
import { ConfigAgentChatInstructionsLoader } from './ConfigAgentChatInstructions';
import {
  AGENT_ACTIVITY_MAX,
  AGENT_ACTIVITY_TEXT,
  activityTimeText,
  agentActivityLog,
  agentLabelBody,
} from '../models/agentActivity';
import type { AgentActivityLog } from '../models/agentActivity';

export const AGENT_SECTION_TEXT = {
  tabLabel: '에이전트',
  // 탭 머리(2026-12-13 정비): 구획 이름은 사용자 결정으로 도구 이름 그대로(MCP, API)
  tabIntro:
    '에이전트는 AI가 프로젝트를 읽고 편집과 관리를 돕는 기능입니다. Claude 같은 외부 AI 도구를 붙이려면 「MCP」를, SDStudio 안에서 바로 대화하려면 「API」를 쓰세요.',
  tabIntroMobile:
    '에이전트는 AI가 프로젝트를 읽고 편집과 관리를 돕는 기능입니다. 「API」에 프로필을 등록하면 작업 화면의 「에이전트」 탭에서 대화할 수 있습니다. 외부 AI 앱 연결(MCP)은 PC에서만 쓸 수 있습니다.',
  connectionSection: 'MCP',
  title: 'MCP 연결',
  description:
    'Claude 데스크톱이나 Claude Code 같은 외부 AI 도구를 이 PC의 SDStudio에 연결합니다. 연결한 도구는 지금 창에 열린 프로젝트를 읽고, 「권한」에서 허용한 범위 안에서 편집하고 관리합니다.',
  switchLabel: 'MCP 연결 켜기',
  firstEnableConfirm:
    '연결한 도구가 이 창에 열린 프로젝트의 내용(씬 이름·프롬프트·축소된 이미지 등)을 읽어 그 도구의 AI 제공자에게 보냅니다.\n' +
    '이용 약관을 위반하면 연결한 도구의 계정이 제재를 받을 수 있습니다.\n' +
    '연결한 도구는 「권한」에서 고른 모드에 따라 씬·프리셋 편집, 프로젝트 만들기, 이미지 정리, 생성 예약 같은 작업을 할 수 있습니다. 편집은 SDStudio의 되돌리기로 되돌릴 수 있고, 지운 것은 휴지통으로 갑니다. 켤까요?',
  firstEnableConfirmButton: '켜기',
  regenerateConfirm:
    '접속 토큰을 다시 만들까요?\n' +
    'Claude Code 연결 명령으로 연결한 도구는 끊기고, 새 명령으로 다시 연결해야 합니다.\n' +
    '확장이나 복사한 설정으로 연결한 도구는 그대로 이어집니다.',
  regenerateConfirmButton: '다시 만들기',
  stateOff: '꺼짐',
  stateOn: '켜짐(연결을 기다리는 중)',
  stateError: '열지 못함',
  address: '주소',
  desktopGroup: 'Claude 데스크톱',
  connectDesktop: 'Claude 데스크톱에 연결',
  connectDesktopNote:
    '확장 파일을 만들어 엽니다. Claude 데스크톱의 설치 창에서 설치를 누르면 일반 대화와 Code 탭에서 모두 쓸 수 있습니다.',
  desktopOpened: (filePath: string) =>
    `Claude 데스크톱 확장 파일을 만들어 열었습니다(${filePath}). Claude 데스크톱의 설치 창에서 설치를 누르세요.`,
  desktopNotOpened: (filePath: string) =>
    `Claude 데스크톱 확장 파일을 만들었습니다(${filePath}). 파일을 Claude 데스크톱의 설정 > 확장 프로그램 창에 끌어다 놓으세요.`,
  desktopFailed: 'Claude 데스크톱 확장 파일을 만들지 못했습니다.',
  claudeCodeGroup: 'Claude Code',
  otherToolsGroup: '그 밖의 도구',
  codexTitle: 'Codex',
  codexHint: '~/.codex/config.toml에 붙여 넣고 Codex를 다시 시작하세요.',
  mcpServersTitle: 'mcpServers 형식',
  mcpServersHint: 'Cursor·Gemini CLI·Antigravity 등의 MCP 설정에 붙여 넣으세요.',
  snippetNote:
    '이 설정에는 토큰이 들어 있지 않습니다. SDStudio를 다른 폴더로 옮기거나 다시 설치했다면 다시 복사하세요.',
  snippetLoading: '설정을 만드는 중…',
  snippetFailed: '다른 도구용 설정을 만들지 못했습니다.',
  copy: '복사',
  copiedCodex: 'Codex 설정을 복사했습니다.',
  copiedMcpServers: 'mcpServers 설정을 복사했습니다.',
  copyCommand: '연결 명령 복사',
  commandNote: '터미널에 붙여 넣어 실행하세요. 토큰이 들어 있으니 다른 사람에게 보여 주지 마세요.',
  tokenFold: '주소와 접속 토큰',
  token: '접속 토큰',
  copyToken: '토큰 복사',
  regenerate: '토큰 다시 만들기',
  regenerateNote:
    '토큰을 다시 만들면 Claude Code 명령으로 연결한 것만 끊깁니다. 확장이나 설정 복사로 연결한 도구는 그대로 유지됩니다.',
  copiedToken: '접속 토큰을 복사했습니다.',
  copiedCommand: 'Claude Code 연결 명령을 복사했습니다.',
  copyFailed: '복사하지 못했습니다.',
  actionFailed: '에이전트 연결 설정을 바꾸지 못했습니다.',
  permissionSection: '권한',
  promptSection: '작성 규칙',
  permissionGroup: '권한 모드',
  permissionCommon: '이 구획의 설정은 MCP 연결과 API 대화에 똑같이 적용됩니다. 에이전트는 이 설정을 바꿀 수 없습니다.',
  permissionCommonMobile: '에이전트는 이 설정을 바꿀 수 없습니다.',
  permissionMcpDiffers: (text: string) => `MCP 연결에서는 ${text}`,
  mcpNotesGroup: '알아 둘 것',
  more: '자세히',
  // 2026-11-30 사용자 결정: MCP 연결에서는 건별 승인을 연결한 도구가 맡는다(양쪽에서 두 번 묻지 않음). 「확인」 모드는 꺼 둔 것 —
  // 앱 안 API 연결이 생기면 그 연결에서만 고를 수 있게 다시 연다(shared/agentSettings.ts).
  permissionHostApproval:
    '편집을 하나씩 허용·거부하려면 연결한 AI 앱의 권한 설정(예: Claude의 「수동」 모드)을 쓰세요. SDStudio는 같은 편집을 다시 묻지 않습니다.',
  // 2026-12-08 사용자 결정(묶음 5 결정 3 가) — 안내만(스위치·설정값 없음)
  permissionImageViewNote:
    'MCP로 연결한 대화는 공식 앱을 통하기 때문에 대화 내역과 에이전트가 읽은 이미지는 저장 및 로깅될 수 있습니다.',
  // ── 「권한」 구획의 「프로젝트 열람 범위」(2026-12-13 사용자 결정. 판정은 models/agent/agentProjectScope.ts) ──
  projectScopeGroup: '프로젝트 열람 범위',
  projectScopeLabel: { all: '전체', folder: '폴더', project: '프로젝트' } as Readonly<Record<AgentProjectScope, string>>,
  projectScopeHint: {
    all: '에이전트가 모든 프로젝트를 보고 다룹니다.',
    folder:
      '지금 프로젝트가 속한 최상위 폴더 안의 프로젝트만 보고 다룹니다. 폴더에 없는 프로젝트를 열었다면 그 프로젝트 하나만 허용합니다.',
    project: '지금 열린 프로젝트 하나만 보고 다룹니다.',
  } as Readonly<Record<AgentProjectScope, string>>,
  projectScopeNote:
    '「폴더」와 「프로젝트」에서는 프로젝트를 열지 않은 동안 어떤 프로젝트도 보여 주지 않고, 에이전트가 프로젝트를 지우거나 되살리지 못합니다. 씬 템플릿과 글로벌 프리셋 같은 공용 자료는 그대로 씁니다. 「권한 무시」 모드에서도 이 범위는 지켜집니다.',
  projectScopeLimit:
    '이 설정은 SDStudio의 도구에만 적용됩니다. 컴퓨터의 파일을 직접 읽는 AI 앱은 SDStudio를 거치지 않고 저장 폴더를 읽을 수 있습니다.',
  promptGroup: '프롬프트 작성 방식',
  promptStyleNote:
    '에이전트가 새로 쓴 부분의 표기만 검사하며, 프롬프트 내용은 제한하지 않습니다. MCP 연결과 API 대화에 똑같이 적용됩니다.',
  promptStyleNoteMobile: '에이전트가 새로 쓴 부분의 표기만 검사하며, 프롬프트 내용은 제한하지 않습니다.',
  settingsFailed: '에이전트 설정을 바꾸지 못했습니다.',
  // ── 「권한」 구획의 「생성 맡기기」(시작 도구 묶음 파트 2, 2026-12-06 — 사용자가 본 초안 그대로) ──
  generationGroup: '생성 맡기기',
  generationStartLabel: '에이전트의 생성 시작 허용',
  generationStartDescription:
    '에이전트가 넣은 예약을 직접 시작하고 멈출 수 있습니다.',
  generationAutoOnly: '「전체 허용」 모드에서만 동작합니다.',
  generationStartConfirmButton: '위험을 이해하고 켜기',
  generationScopeTitle: '범위',
  generationScopeHint: {
    free: '무료 할당량 안에서만 생성하고, 소진되면 멈춥니다.',
    purchased: '추가 충전 할당량까지 쓰고, 모두 소진되면 멈춥니다.',
    anlas: 'Anlas가 차감됩니다. 크기·스텝·할당량과 상관없이 생성합니다.',
  } as Readonly<Record<AgentGenerationScope, string>>,
  generationScopeNote:
    '범위는 에이전트가 넣은 예약에만 적용됩니다. 사용자가 넣거나 승인한 예약은 범위와 상관없이 생성됩니다.',
  generationAnlasConfirm:
    '에이전트가 넣은 예약이 Anlas를 쓸 수 있게 됩니다. 한도는 장수만 세므로 Anlas 양은 막지 못합니다.',
  generationAnlasConfirmButton: 'Anlas 사용을 이해하고 바꾸기',
  generationLimitTitle: '한도',
  generationLimitUnit: '장',
  generationLimitDescription: '에이전트가 시작한 생성에서 만들 수 있는 최대 장수입니다(앱 실행 중 누적, 0 = 한도 없음).',
  generationLimitConfirm: (next: number) =>
    `에이전트가 시작한 생성의 한도를 ${next === 0 ? '없앱니다' : `${next}장으로 늘립니다`}. NovelAI는 자동화된 반복 생성을 허용하지 않는다고 밝히고 있습니다.`,
  generationLimitConfirmButton: '위험을 이해하고 바꾸기',
  generationUsedTitle: '누적 생성 수',
  generationUsed: (used: number, limit: number) =>
    `이번에 앱을 켠 뒤 ${used}장` + (limit > 0 ? ` / ${limit}장` : ''),
  generationUsedReset: '누적 초기화',
  generationUsedPeer: '누적 생성 수는 메인 창에서 볼 수 있습니다.',
} as const;

/**
 * 「생성 맡기기」 스위치를 켤 때의 경고 본문(시작 도구 묶음 파트 2 — 사용자가 본 초안). 범위 이름은 부스트 「참여 범위」와 같은
 * BOOST_SCOPE_LABEL. 한도 0 이면 넷째 줄을 「한도 없음」으로, 범위가 anlas 면 끝에 한 줄을 더한다.
 */
export function agentGenerationStartWarningText(scope: AgentGenerationScope, limit: number, automation = false): string {
  const lines = [
    '에이전트가 생성을 직접 시작할 수 있게 합니다.',
    'NovelAI는 생성을 사람이 직접 시작할 것을 강하게 권고하며, 자동화된 반복 생성과 일괄 생성은 약관에 따라 허용하지 않는다고 밝히고 있습니다. 이 기능을 켜서 생기는 계정 조치의 책임은 사용자에게 있습니다.',
    automation
      ? '· 모든 에이전트가 입력 중인 내용도 편집하고 휴지통 삭제를 실행할 수 있습니다. 동시에 사용하면 작업이 충돌할 수 있습니다.\n· 직접 끄거나 앱을 다시 시작할 때까지 권한 무시가 유지됩니다.'
      : '· 권한 모드가 「전체 허용」 또는 「권한 무시」일 때만 동작합니다.',
    `· 에이전트가 넣은 미승인 예약에 적용할 소비 범위는 「${BOOST_SCOPE_LABEL[scope]}」입니다.`,
    '· 사용자가 직접 넣거나 승인한 예약은 직접 시작했을 때와 똑같이 생성됩니다.',
    limit === 0
      ? '· 에이전트가 시작한 생성에 한도가 없습니다.'
      : `· 에이전트가 시작한 생성은 ${limit}장까지입니다. 사용자가 넣은 예약도 장수에 포함됩니다.`,
  ];
  if (scope === 'anlas') lines.push('Anlas가 차감됩니다.');
  return lines.join('\n');
}

/**
 * 「생성 맡기기」 변경 가운데 확인 창이 필요한 것(순수 판정). start = 스위치를 꺼짐 → 켜짐(끌 때는 묻지 않음) /
 * anlas = 범위를 다른 값에서 anlas 로 / limit = 한도를 기본값(500)보다 크게 늘리거나 0(없음)으로 — 줄이는 것은 묻지 않는다.
 * 그 밖에는 null. patch 에 칸이 여럿이면 앞의 순서(start → anlas → limit)로 첫 것을 돌려준다.
 */
export function agentGenerationWarningKind(
  current: Pick<AgentSettings, 'generationStart' | 'generationScope' | 'generationLimit'>,
  patch: AgentSettingsPatch,
): 'start' | 'anlas' | 'limit' | null {
  if (patch.generationStart === true && !current.generationStart) return 'start';
  if (patch.generationScope === 'anlas' && current.generationScope !== 'anlas') return 'anlas';
  if (patch.generationLimit !== undefined && patch.generationLimit !== current.generationLimit) {
    const next = patch.generationLimit;
    const prev = current.generationLimit;
    if (next === 0) return 'limit'; // prev 는 0 이 아님(같으면 위에서 걸러짐)
    if (prev !== 0 && next > prev && next > AGENT_GENERATION_LIMIT_DEFAULT) return 'limit';
  }
  return null;
}

/**
 * 지금 단계에만 맞는 안내(A3 파트 1). 편집 도구를 접속점에 내놓는 파트·확인 창 파트에서 이 한 곳만 고치거나 지운다.
 *  - editToolsPending: 편집 도구가 아직 접속점에 나오지 않음 — A3 파트 3(편집 도구 공개)에서 null 로 지웠다.
 *  - modeNotes: 모드 설명 옆에 붙는 표시 — 「확인」의 「확인 창은 준비 중」은 A3 파트 5(확인 창)에서 지웠다(지금은 없음).
 */
export const AGENT_STAGE_NOTES: {
  editToolsPending: string | null;
  modeNotes: Readonly<Partial<Record<AgentPermissionMode, string>>>;
} = {
  editToolsPending: null,
  modeNotes: {},
};

/** 토큰 가림 표시 — 끝 4자만 보인다. */
export function maskAgentToken(token: string): string {
  return '•'.repeat(12) + token.slice(-4);
}

async function copyText(text: string, message: string) {
  try {
    await navigator.clipboard.writeText(text);
    appState.pushMessage(message, 'success');
  } catch {
    appState.pushMessage(AGENT_SECTION_TEXT.copyFailed, 'error');
  }
}

// ─── 하위 구획 ───

export interface AgentTabSection {
  key: string;
  label: string;
  render: () => ReactNode;
}

/** 하위 탐색 줄을 그리는가 — 구획이 둘 이상일 때만. */
export function showAgentSubNav(sections: readonly AgentTabSection[]): boolean {
  return sections.length >= 2;
}

/** 하위 구획 틀: 둘 이상이면 맨 위 .seg-group 택일 줄 + 고른 구획, 하나면 그 구획만. */
export function AgentTabSections({ sections }: { sections: readonly AgentTabSection[] }) {
  // 고르기 전에는 맨 앞 구획을 따른다(구획이 늦게 끼어도 처음 열리는 것은 맨 앞)
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const active = sections.find((s) => s.key === activeKey) ?? sections[0];
  if (!active) return null;
  return (
    <>
      {showAgentSubNav(sections) && (
        <div className="seg-group flex text-sm mb-3 w-fit" role="group" aria-label="에이전트 설정 구획" data-agent-subnav="">
          {sections.map((s) => (
            <button
              key={s.key}
              data-guide-target={s.key === 'api' || s.key === 'permission' ? `agent-${s.key}` : undefined}
              type="button"
              className={'seg-item' + (s.key === active.key ? ' seg-on' : '')}
              aria-pressed={s.key === active.key}
              onClick={() => setActiveKey(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      <div className="space-y-4" data-agent-section={active.key}>
        {active.render()}
      </div>
    </>
  );
}

// ─── 목록형 택일(환경설정 부스트 모드 고르기와 같은 모양: 라디오 + 이름 + 아래 설명 한 줄) ───

interface AgentChoice<T extends string> {
  value: T;
  label: string;
  description: string;
  note?: string;
}

function AgentChoiceList<T extends string>({
  name,
  legend,
  choices,
  value,
  disabled,
  onChange,
}: {
  name: string;
  legend: string;
  choices: readonly AgentChoice<T>[];
  value: T;
  disabled?: boolean;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="space-y-1.5" disabled={disabled} data-agent-choice-list={name}>
      <legend className="sr-only">{legend}</legend>
      {choices.map((c) => (
        <label
          key={c.value}
          className="flex items-start gap-2 text-xs text-default cursor-pointer"
          data-agent-choice={c.value}
        >
          <input
            type="radio"
            name={name}
            className="mt-0.5 flex-none"
            value={c.value}
            checked={value === c.value}
            onChange={() => onChange(c.value)}
          />
          <span className="min-w-0">
            <span className="block text-sm">{c.label}</span>
            <span className="block text-muted">{c.description}</span>
            {c.note && (
              <span className="block text-faint" data-agent-choice-note={c.value}>
                {c.note}
              </span>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * 「권한」 구획에 보일 모드. 이름과 설명은 AGENT_MODE_INFO(두 입구 공통의 글)이고, MCP 연결에서 뜻이 다른 모드
 * (AGENT_MODE_MCP_DESCRIPTIONS)는 그 차이를 아래 한 줄로 붙인다.
 */
export function agentPermissionChoices(withMcpNotes = true): AgentChoice<AgentPermissionMode>[] {
  return AGENT_SELECTABLE_PERMISSION_MODES.map((mode) => {
    const common = agentModeDescription(mode);
    const mcp = agentModeDescription(mode, 'mcp');
    return {
      value: mode,
      label: AGENT_MODE_INFO[mode].label,
      description: common,
      note:
        AGENT_STAGE_NOTES.modeNotes[mode] ??
        (withMcpNotes && mcp !== common ? AGENT_SECTION_TEXT.permissionMcpDiffers(mcp) : undefined),
    };
  });
}

/** 「생성 맡기기」의 범위 셋 — 이름은 부스트 「참여 범위」와 같은 BOOST_SCOPE_LABEL, 설명은 AGENT_SECTION_TEXT. */
export function agentGenerationScopeChoices(): AgentChoice<AgentGenerationScope>[] {
  return AGENT_GENERATION_SCOPES.map((scope) => ({
    value: scope,
    label: BOOST_SCOPE_LABEL[scope],
    description: AGENT_SECTION_TEXT.generationScopeHint[scope],
  }));
}

/** 「프로젝트 열람 범위」의 세 단계. */
export function agentProjectScopeChoices(): AgentChoice<AgentProjectScope>[] {
  return AGENT_PROJECT_SCOPES.map((scope) => ({
    value: scope,
    label: AGENT_SECTION_TEXT.projectScopeLabel[scope],
    description: AGENT_SECTION_TEXT.projectScopeHint[scope],
  }));
}

/** 「작성 규칙」 구획에 보일 작성 방식 — 이름·설명은 PROMPT_STYLE_MODES. */
export function promptStyleChoices(): AgentChoice<PromptStyleMode>[] {
  return PROMPT_STYLE_MODES.map((m) => ({ value: m.mode, label: m.label, description: m.description }));
}

// ─── 「권한」 구획의 「최근 한 일」(A3 파트 4) ───

/**
 * 에이전트가 고친 기록 — 한 건 이상일 때만 묶음을 그린다(없으면 DOM 없음). 줄 = 시:분 · 프로젝트 · 이름표(머리 「에이전트: 」 뺌) ·
 * 바뀐 항목 수, 최근 것부터 최대 AGENT_ACTIVITY_MAX 줄(넘치면 목록 안 스크롤). 대상 이름은 줄의 title 로만. 단추 없음.
 * 설정 창이 열려 있는 동안 새 기록이 생기면 다시 그린다(MobX 관찰).
 */
export const AgentRecentActivity = observer(({ log = agentActivityLog }: { log?: AgentActivityLog }) => {
  const items = log.items;
  if (items.length === 0) return null;
  return (
    <SettingGroup title={AGENT_ACTIVITY_TEXT.recentGroup}>
      <SettingField>
        <details data-agent-activity-fold="">
          <summary className="cursor-pointer text-xs text-muted select-none">
            {AGENT_ACTIVITY_TEXT.recentFold(Math.min(items.length, AGENT_ACTIVITY_MAX))}
          </summary>
          <div className="mt-2 space-y-2">
        <ul className="max-h-64 overflow-y-auto space-y-1 m-0 p-0 list-none" data-agent-activity-list="">
          {items.slice(0, AGENT_ACTIVITY_MAX).map((it) => (
            <li
              key={it.id}
              className="flex items-baseline gap-2 text-xs min-w-0"
              data-agent-activity={it.tool}
              title={it.targets.join(', ')}
            >
              <span className="flex-none text-faint tabular-nums">{activityTimeText(it.at)}</span>
              <span className="flex-none max-w-[10rem] truncate text-muted">{it.project}</span>
              <span className="flex-1 min-w-0 break-words text-default">{agentLabelBody(it.label)}</span>
              <span className="flex-none text-faint">{AGENT_ACTIVITY_TEXT.changed(it.changedCount)}</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-faint">{AGENT_ACTIVITY_TEXT.recentNote}</p>
          </div>
        </details>
      </SettingField>
    </SettingGroup>
  );
});

// ─── 「연결」 구획 ───

/** 줄 안의 보조 버튼(모바일은 손가락으로 누르기 좋게 크게) */
const GRAY_BTN = isMobile
  ? 'btn text-sm back-gray px-3 py-1.5 rounded disabled:opacity-50'
  : 'btn text-xs back-gray px-2 py-0.5 rounded disabled:opacity-50';
/** 묶음의 주 동작 버튼 */
const GROUP_BTN = 'btn text-sm back-gray px-3 py-1.5 rounded disabled:opacity-50';

/** 접어 둔 보충 설명 한 덩어리 */
function MoreNote({ children }: { children: ReactNode }) {
  return (
    <details className="text-xs" data-agent-more="">
      <summary className="cursor-pointer select-none text-faint">{AGENT_SECTION_TEXT.more}</summary>
      <p className="mt-1 text-muted">{children}</p>
    </details>
  );
}

function SnippetBlock({
  name,
  title,
  hint,
  text,
  copiedMessage,
}: {
  name: string;
  title: string;
  hint: string;
  text: string;
  copiedMessage: string;
}) {
  return (
    <div className="space-y-1 min-w-0" data-agent-snippet-block={name}>
      <div className="flex items-center gap-2">
        <span className="text-sm gray-label">{title}</span>
        <button
          type="button"
          className={GRAY_BTN}
          data-agent-copy-snippet={name}
          onClick={() => void copyText(text, copiedMessage)}
        >
          {AGENT_SECTION_TEXT.copy}
        </button>
      </div>
      <pre
        className="m-0 text-xs font-mono text-sub rounded bg-[var(--c-zone)] p-2 whitespace-pre-wrap break-all select-text max-w-full"
        data-agent-snippet={name}
      >
        {text}
      </pre>
      <p className="text-xs text-faint">{hint}</p>
    </div>
  );
}

const ConfigAgentTab = ({ active = true, onClose }: { active?: boolean; onClose?: () => void }) => {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [info, setInfo] = useState<AgentConnectionInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [snippets, setSnippets] = useState<AgentStdioConfigsResult | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);

  const applyStatus = useCallback(async (next: AgentStatus) => {
    setStatus(next ?? null);
    if (next?.available && next.hasToken) {
      setInfo(await backend.agentConnectionInfo().catch(() => null));
    } else {
      setInfo(null);
    }
  }, []);

  useEffect(() => {
    if (isMobile) return;
    let alive = true;
    // 조회 실패(동기 예외 포함)는 「없음」과 같다 — 아무것도 그리지 않는다.
    Promise.resolve()
      .then(() => backend.agentStatus())
      .then((s) => {
        if (alive) void applyStatus(s);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [applyStatus]);

  // MCP 연결 — PC 에서 상태가 available 일 때만(모바일은 조회하지 않아 늘 false: 연결 구획을 그리지 않는다)
  const available = !isMobile && !!status?.available;

  // 앱 안 대화 — 기능이 있을 때만 「API」 구획을 낸다(조회 실패·없음·옛 backend 면 내지 않음).
  // PC 는 MCP 가 available 일 때 조회하고(탭 자체가 그때만 열린다), 모바일은 이것이 탭을 여는 조건이라 바로 조회한다.
  const [chatAvailable, setChatAvailable] = useState(false);
  // 조회가 끝나기 전에는 구획을 그리지 않는다(맨 앞 구획이 바뀌며 깜박이지 않게)
  const [chatChecked, setChatChecked] = useState(false);
  const chatGate = isMobile || available;
  useEffect(() => {
    if (!chatGate) return;
    let alive = true;
    Promise.resolve()
      .then(() => (typeof backend.agentChatState === 'function' ? backend.agentChatState() : null))
      .then((s) => {
        if (alive) setChatAvailable(!!s);
      })
      .catch(() => {})
      .then(() => {
        if (alive) setChatChecked(true);
      });
    return () => {
      alive = false;
    };
  }, [chatGate]);

  // 에이전트 설정 — 기능이 있을 때 한 번 조회(PC = MCP available, 모바일 = 앱 안 대화 있음).
  // 실패·없음이면 「권한」·「프롬프트」 구획을 그리지 않는다(빈 자리 없음).
  const settingsGate = isMobile ? chatAvailable : available;
  const [settings, setSettings] = useAgentSettings(settingsGate);

  /** 고르면 바로 저장. 실패(던짐·없음)면 오류 알림 후 고르기 전 값으로 되돌린다. */
  const changeSettings = async (patch: AgentSettingsPatch) => {
    if (!settings || settingsBusy) return;
    const before = settings;
    setSettings({ ...before, ...patch });
    setSettingsBusy(true);
    try {
      const saved = await backend.agentSetSettings(patch);
      if (!saved) throw new Error('unavailable');
      setSettings(saved);
    } catch {
      setSettings(before);
      appState.pushMessage(AGENT_SECTION_TEXT.settingsFailed, 'error');
    } finally {
      setSettingsBusy(false);
    }
  };

  // 「권한 무시」는 고를 때 한 번 묻는다(대화 입력 상자의 권한 메뉴와 같은 확인 창)
  const changePermissionMode = async (permissionMode: AgentPermissionMode) => {
    if (agentModeIgnoresHuman(permissionMode) && !(await confirmAgentBypass())) return;
    await changeSettings({ permissionMode });
  };

  // ── 「생성 맡기기」 ──
  // 한도 입력은 글자 그대로 들고 있다가 blur·Enter 때 저장한다(저장값이 바뀌거나 되돌려지면 입력도 그 값으로).
  const savedLimit = settings?.generationLimit;
  const [limitDraft, setLimitDraft] = useState('');
  useEffect(() => {
    if (savedLimit !== undefined) setLimitDraft(String(savedLimit));
  }, [savedLimit]);
  // 「다시 세기」 직후 화면을 다시 그리기 위한 값(쓴 장수는 그릴 때마다 큐 서비스에서 읽는다 — observable 을 새로 요구하지 않음)
  const [, setUsageTick] = useState(0);

  /** 확인이 필요한 변경이면 창을 띄운다(위험 표시·단추를 직접 눌러야 함·「다시 보지 않음」 없음). 취소면 false. */
  const confirmGeneration = async (cur: AgentSettings, patch: AgentSettingsPatch): Promise<boolean> => {
    const kind = agentGenerationWarningKind(cur, patch);
    if (!kind) return true;
    const ask =
      kind === 'start'
        ? {
            text: agentGenerationStartWarningText(cur.generationScope, cur.generationLimit),
            confirmText: AGENT_SECTION_TEXT.generationStartConfirmButton,
          }
        : kind === 'anlas'
          ? { text: AGENT_SECTION_TEXT.generationAnlasConfirm, confirmText: AGENT_SECTION_TEXT.generationAnlasConfirmButton }
          : {
              text: AGENT_SECTION_TEXT.generationLimitConfirm(patch.generationLimit ?? 0),
              confirmText: AGENT_SECTION_TEXT.generationLimitConfirmButton,
            };
    return !!(await appState.confirmAsync({ ...ask, danger: true, requireClick: true }));
  };

  const changeGeneration = async (cur: AgentSettings, patch: AgentSettingsPatch) => {
    if (settingsBusy) return;
    if (!(await confirmGeneration(cur, patch))) return;
    await changeSettings(patch);
  };

  const commitLimit = async (cur: AgentSettings) => {
    const text = limitDraft.trim();
    const next = text === '' ? NaN : Number(text);
    if (!isAgentGenerationLimit(next) || settingsBusy) {
      setLimitDraft(String(cur.generationLimit));
      return;
    }
    if (next === cur.generationLimit) {
      setLimitDraft(String(next));
      return;
    }
    if (!(await confirmGeneration(cur, { generationLimit: next }))) {
      setLimitDraft(String(cur.generationLimit));
      return;
    }
    await changeSettings({ generationLimit: next });
  };

  const onResetUsage = () => {
    taskQueueService.resetAgentRunUsage();
    setUsageTick((n) => n + 1);
  };

  // 다른 도구용 문안 — 토큰이 있고 탭이 보일 때 만든다(성공하면 그대로 두고, 실패면 다음에 탭을 열 때 다시).
  const hasInfo = !!info;
  const snippetsInFlight = useRef(false);
  useEffect(() => {
    if (!active || !hasInfo || snippetsInFlight.current || snippets?.ok) return;
    snippetsInFlight.current = true;
    const fail: AgentStdioConfigsResult = { ok: false, error: AGENT_SECTION_TEXT.snippetFailed };
    Promise.resolve()
      .then(() => backend.agentStdioConfigs())
      .then((r) => setSnippets(r ?? fail))
      .catch(() => setSnippets(fail))
      .finally(() => {
        snippetsInFlight.current = false;
      });
    // snippets 는 일부러 넣지 않는다 — 실패 결과가 오자마자 다시 부르지 않게(탭을 다시 열 때만 재시도).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, hasInfo]);

  const run = async (fn: () => Promise<AgentStatus>) => {
    setBusy(true);
    try {
      await applyStatus(await fn());
    } catch {
      appState.pushMessage(AGENT_SECTION_TEXT.actionFailed, 'error');
    } finally {
      setBusy(false);
    }
  };

  const onToggle = async (checked: boolean) => {
    if (!status) return;
    if (checked && !status.hasToken) {
      const ok = await appState.confirmAsync({
        text: AGENT_SECTION_TEXT.firstEnableConfirm,
        confirmText: AGENT_SECTION_TEXT.firstEnableConfirmButton,
      });
      if (!ok) return;
    }
    await run(() => backend.agentSetEnabled(checked));
  };

  const onConnectDesktop = async () => {
    setBusy(true);
    try {
      const res = await backend.agentCreateDesktopExtension();
      if (res?.ok) {
        appState.pushMessage(
          res.opened
            ? AGENT_SECTION_TEXT.desktopOpened(res.filePath)
            : AGENT_SECTION_TEXT.desktopNotOpened(res.filePath),
          'success',
        );
      } else {
        appState.pushMessage(res?.error || AGENT_SECTION_TEXT.desktopFailed, 'error');
      }
    } catch {
      appState.pushMessage(AGENT_SECTION_TEXT.desktopFailed, 'error');
    } finally {
      setBusy(false);
    }
  };

  const onRegenerate = async () => {
    const ok = await appState.confirmAsync({
      text: AGENT_SECTION_TEXT.regenerateConfirm,
      confirmText: AGENT_SECTION_TEXT.regenerateConfirmButton,
      danger: true,
    });
    if (!ok) return;
    await run(() => backend.agentRegenerateToken());
  };

  // 그릴 것이 없으면 DOM 없음 — PC 는 MCP 가 available 일 때만, 모바일은 앱 안 대화가 있을 때만
  if (isMobile ? !chatAvailable : !status || !available) return null;

  const stateText = !status
    ? ''
    : status.state === 'on'
      ? AGENT_SECTION_TEXT.stateOn
      : status.state === 'error'
        ? `${AGENT_SECTION_TEXT.stateError}${status.error ? ': ' + status.error : ''}`
        : AGENT_SECTION_TEXT.stateOff;

  const renderConnection = () =>
    status && (
    <>
      <SettingGroup title={AGENT_SECTION_TEXT.title}>
        <SettingField>
          <p className="text-xs text-muted">{AGENT_SECTION_TEXT.description}</p>
        </SettingField>
        <SettingSwitchRow
          id="agent-connection-enabled"
          checked={status.enabled}
          disabled={busy}
          onChange={(checked) => void onToggle(checked)}
          label={AGENT_SECTION_TEXT.switchLabel}
          description={<span data-agent-state={status.state}>{stateText}</span>}
        />
      </SettingGroup>
      {info && (
        <>
          <SettingGroup title={AGENT_SECTION_TEXT.desktopGroup}>
            <SettingField className="space-y-1">
              <button
                type="button"
                className="px-3 py-1.5 text-sm back-sky rounded clickable disabled:opacity-50"
                data-agent-connect-desktop
                disabled={busy}
                onClick={() => void onConnectDesktop()}
              >
                {AGENT_SECTION_TEXT.connectDesktop}
              </button>
              <p className="text-xs text-faint">{AGENT_SECTION_TEXT.connectDesktopNote}</p>
            </SettingField>
          </SettingGroup>
          <SettingGroup title={AGENT_SECTION_TEXT.claudeCodeGroup}>
            <SettingField className="space-y-2">
              <div className="space-y-1">
                <button
                  type="button"
                  className={GROUP_BTN}
                  data-agent-copy-command
                  onClick={() =>
                    void copyText(claudeCodeAddCommand(info.url, info.token), AGENT_SECTION_TEXT.copiedCommand)
                  }
                >
                  {AGENT_SECTION_TEXT.copyCommand}
                </button>
                <p className="text-xs text-faint">{AGENT_SECTION_TEXT.commandNote}</p>
              </div>
              <details className="rounded border line-color px-2 py-1" data-agent-token-fold="">
                <summary className="cursor-pointer text-xs text-muted select-none">{AGENT_SECTION_TEXT.tokenFold}</summary>
                <div className="mt-2 space-y-2">
                  <div className="text-sm gray-label">
                    {AGENT_SECTION_TEXT.address}
                    <code
                      className="ml-2 text-xs font-mono rounded bg-[var(--c-zone)] px-1.5 py-0.5 break-all"
                      data-agent-url
                    >
                      {info.url}
                    </code>
                  </div>
                  <div className="text-sm gray-label flex items-center gap-2 flex-wrap">
                    <span>{AGENT_SECTION_TEXT.token}</span>
                    <code className="text-xs font-mono rounded bg-[var(--c-zone)] px-1.5 py-0.5" data-agent-token-masked>
                      {maskAgentToken(info.token)}
                    </code>
                    <button
                      type="button"
                      className={GRAY_BTN}
                      onClick={() => void copyText(info.token, AGENT_SECTION_TEXT.copiedToken)}
                    >
                      {AGENT_SECTION_TEXT.copyToken}
                    </button>
                    <button type="button" className={GRAY_BTN} disabled={busy} onClick={() => void onRegenerate()}>
                      {AGENT_SECTION_TEXT.regenerate}
                    </button>
                  </div>
                  <p className="text-xs text-faint">{AGENT_SECTION_TEXT.regenerateNote}</p>
                </div>
              </details>
            </SettingField>
          </SettingGroup>
          <SettingGroup title={AGENT_SECTION_TEXT.otherToolsGroup}>
            <SettingField>
              <div data-agent-snippets="">
                {snippets?.ok ? (
                  <div className="space-y-3">
                    <SnippetBlock
                      name="codex"
                      title={AGENT_SECTION_TEXT.codexTitle}
                      hint={AGENT_SECTION_TEXT.codexHint}
                      text={snippets.codexToml}
                      copiedMessage={AGENT_SECTION_TEXT.copiedCodex}
                    />
                    <SnippetBlock
                      name="mcpServers"
                      title={AGENT_SECTION_TEXT.mcpServersTitle}
                      hint={AGENT_SECTION_TEXT.mcpServersHint}
                      text={snippets.mcpServersJson}
                      copiedMessage={AGENT_SECTION_TEXT.copiedMcpServers}
                    />
                    <p className="text-xs text-muted">{AGENT_SECTION_TEXT.snippetNote}</p>
                  </div>
                ) : snippets && !snippets.ok ? (
                  <p className="text-xs text-muted" data-agent-snippet-error="">
                    {snippets.error || AGENT_SECTION_TEXT.snippetFailed}
                  </p>
                ) : (
                  <p className="text-xs text-faint">{AGENT_SECTION_TEXT.snippetLoading}</p>
                )}
              </div>
            </SettingField>
          </SettingGroup>
        </>
      )}
      <SettingGroup title={AGENT_SECTION_TEXT.mcpNotesGroup}>
        <SettingField className="space-y-1">
          <p className="text-xs text-muted" data-agent-host-approval="">
            {AGENT_SECTION_TEXT.permissionHostApproval}
          </p>
          <p className="text-xs text-amber-600 dark:text-amber-400" data-agent-image-view-note="">
            {AGENT_SECTION_TEXT.permissionImageViewNote}
          </p>
        </SettingField>
      </SettingGroup>
    </>
  );

  /**
   * 「생성 맡기기」 묶음(시작 도구 묶음 파트 2) — 스위치·범위·한도·쓴 장수. 색 단추 없음(보조 단추는 back-gray).
   * 쓴 장수는 생성 담당 창(메인 창)만 안다 — 보조 창에서는 안내 한 줄.
   */
  const renderGeneration = (cur: AgentSettings) => {
    const host = taskQueueService.isGenerationHost;
    const used = host ? taskQueueService.agentUsage() : 0;
    return (
      <SettingGroup title={AGENT_SECTION_TEXT.generationGroup}>
        <SettingSwitchRow
          id="agent-generation-start"
          checked={cur.generationStart}
          disabled={settingsBusy}
          onChange={(checked) => void changeGeneration(cur, { generationStart: checked })}
          label={AGENT_SECTION_TEXT.generationStartLabel}
          description={AGENT_SECTION_TEXT.generationStartDescription}
        />
        {!isAgentFullPermissionMode(cur.permissionMode) && (
          <SettingField>
            <p className="text-xs text-muted" data-agent-generation-auto-only="">
              {AGENT_SECTION_TEXT.generationAutoOnly}
            </p>
          </SettingField>
        )}
        <SettingField className="space-y-2">
          <div className="text-sm gray-label">{AGENT_SECTION_TEXT.generationScopeTitle}</div>
          <AgentChoiceList
            name="agentGenerationScope"
            legend={AGENT_SECTION_TEXT.generationScopeTitle}
            choices={agentGenerationScopeChoices()}
            value={cur.generationScope}
            disabled={settingsBusy}
            onChange={(generationScope) => void changeGeneration(cur, { generationScope })}
          />
          <MoreNote>{AGENT_SECTION_TEXT.generationScopeNote}</MoreNote>
        </SettingField>
        <SettingField className="space-y-1">
          <div className="flex items-center gap-2">
            <label htmlFor="agent-generation-limit" className="text-sm gray-label">
              {AGENT_SECTION_TEXT.generationLimitTitle}
            </label>
            <input
              type="number"
              id="agent-generation-limit"
              min={0}
              max={AGENT_GENERATION_LIMIT_MAX}
              step={1}
              value={limitDraft}
              disabled={settingsBusy}
              onChange={(e) => setLimitDraft(e.target.value)}
              onBlur={() => void commitLimit(cur)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur();
              }}
              className="gray-input w-20 text-sm text-center"
              data-agent-generation-limit=""
            />
            <span className="text-sm text-muted">{AGENT_SECTION_TEXT.generationLimitUnit}</span>
          </div>
          <p className="text-xs text-muted">{AGENT_SECTION_TEXT.generationLimitDescription}</p>
        </SettingField>
        <SettingField className="space-y-1">
          <div className="text-sm gray-label">{AGENT_SECTION_TEXT.generationUsedTitle}</div>
          {host ? (
            <div className="flex items-center gap-2 flex-wrap text-xs text-default">
              <span data-agent-generation-used="">{AGENT_SECTION_TEXT.generationUsed(used, cur.generationLimit)}</span>
              <button
                type="button"
                className={GRAY_BTN}
                data-agent-generation-reset=""
                onClick={onResetUsage}
              >
                {AGENT_SECTION_TEXT.generationUsedReset}
              </button>
            </div>
          ) : (
            <p className="text-xs text-muted" data-agent-generation-used-peer="">
              {AGENT_SECTION_TEXT.generationUsedPeer}
            </p>
          )}
        </SettingField>
      </SettingGroup>
    );
  };

  const renderPermission = (cur: AgentSettings) => (
    <>
      <p className="text-xs text-muted" data-agent-permission-common="">
        {isMobile ? AGENT_SECTION_TEXT.permissionCommonMobile : AGENT_SECTION_TEXT.permissionCommon}
      </p>
      <AgentAutomationSettings key={cur.automationId ?? 'off'} settings={cur} disabled={settingsBusy}
        warning={(scope, limit) => agentGenerationStartWarningText(scope, limit, true)} />
      {!cur.automationId && <SettingGroup title={AGENT_SECTION_TEXT.permissionGroup}>
        <SettingField>
          <AgentChoiceList
            name="agentPermissionMode"
            legend={AGENT_SECTION_TEXT.permissionGroup}
            choices={agentPermissionChoices(!isMobile)}
            value={cur.permissionMode}
            disabled={settingsBusy}
            onChange={(permissionMode) => void changePermissionMode(permissionMode)}
          />
        </SettingField>
      </SettingGroup>}
      <SettingGroup title={AGENT_SECTION_TEXT.projectScopeGroup}>
        <SettingField className="space-y-2">
          <AgentChoiceList
            name="agentProjectScope"
            legend={AGENT_SECTION_TEXT.projectScopeGroup}
            choices={agentProjectScopeChoices()}
            value={cur.projectScope}
            disabled={settingsBusy}
            onChange={(projectScope) => void changeSettings({ projectScope })}
          />
          {/* 컴퓨터의 파일을 직접 읽는 AI 앱 이야기(MCP 쪽)라 모바일에서는 내지 않는다 */}
          {!isMobile && <p className="text-xs text-amber-600 dark:text-amber-400">{AGENT_SECTION_TEXT.projectScopeLimit}</p>}
          <MoreNote>{AGENT_SECTION_TEXT.projectScopeNote}</MoreNote>
        </SettingField>
      </SettingGroup>
      {!cur.automationId && renderGeneration(cur)}
      <AgentRecentActivity />
    </>
  );

  const renderPrompt = (cur: AgentSettings) => (
    <>
      <SettingGroup title={AGENT_SECTION_TEXT.promptGroup}>
        <SettingField className="space-y-2">
          <AgentChoiceList
            name="agentPromptStyle"
            legend={AGENT_SECTION_TEXT.promptGroup}
            choices={promptStyleChoices()}
            value={cur.promptStyle}
            disabled={settingsBusy}
            onChange={(promptStyle) => void changeSettings({ promptStyle })}
          />
          <p className="text-xs text-muted">
            {isMobile ? AGENT_SECTION_TEXT.promptStyleNoteMobile : AGENT_SECTION_TEXT.promptStyleNote}
          </p>
        </SettingField>
      </SettingGroup>
      {chatAvailable && <ConfigAgentChatInstructionsLoader />}
    </>
  );

  // 구획 순서(2026-12-13 사용자 결정): MCP, API, 권한, 작성 규칙. 처음 열리는 구획은 맨 앞의 MCP.
  // 모바일은 MCP 구획 없이 API 부터.
  const sections: AgentTabSection[] = [
    ...(available ? [{ key: 'connection', label: AGENT_SECTION_TEXT.connectionSection, render: renderConnection }] : []),
    // API 대화의 프로필(기능이 있을 때만 구획을 낸다)
    ...(chatAvailable
      ? [{ key: 'api', label: AGENT_CHAT_SECTION_TEXT.section, render: () => <ConfigAgentChatSection onClose={onClose} /> }]
      : []),
    ...(settings
      ? [
          { key: 'permission', label: AGENT_SECTION_TEXT.permissionSection, render: () => renderPermission(settings) },
          { key: 'prompt', label: AGENT_SECTION_TEXT.promptSection, render: () => renderPrompt(settings) },
        ]
      : []),
  ];

  return (
    <div data-agent-tab="">
      <p className="text-xs text-muted mb-3" data-agent-tab-intro="">
        {isMobile ? AGENT_SECTION_TEXT.tabIntroMobile : AGENT_SECTION_TEXT.tabIntro}
      </p>
      {chatChecked && <AgentTabSections sections={sections} />}
    </div>
  );
};

export default ConfigAgentTab;
