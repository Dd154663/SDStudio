// AI 에이전트 — 「권한 무시」 모드의 적용(2026-12-13 사용자 결정). 순수 TypeScript.
//
// 뜻: 권한 모드가 「권한 무시」(bypass)인 호출은 「사람이 일하는 중」이라는 사유를 기다리지 않는다. 도구마다 고치지 않고, 호출의 context 를
// 만드는 한 지점(agentBridge.handleAgentToolCall — MCP 연결과 앱 안 대화가 모두 지나는 곳)에서 사람 쪽 재료를 「없음」으로 바꿔 끼운다.
//
// 바꿔 끼우는 것(넷):
//   · writer.humanEditOwner() → 없음. 부를 때 열린 편집 세션을 그 자리에서 확정한다(writer.settleHumanEdit — 사람이 입력 중이던 글이
//     되돌리기 1항목으로 닫히고, 그 뒤 에이전트의 편집이 따로 기록된다). 글은 이미 모델에 들어 있어 잃는 것이 없다.
//   · writer.editingScenesNow() 와 관문 재료 write.editingScenes → 빈 목록(편집 창이 열린 씬도 고친다 — 창은 씬 객체를 바로 고쳐 값이 갈리지 않는다).
//   · writer.characterPresetBlockNow() 의 managerOpen → false(관리 창은 사본을 들고 있어, 그 창에서 저장하면 에이전트 편집이 덮인다 —
//     모드 설명에 적어 둔 결과). cycling(순차 생성 중)은 그대로 — 진행 중인 작업이다.
//   · deps.openProject → ignoreTyping(프로젝트 전환 때 「입력 중」만 넘어간다. 확인 창·진행 창·씬 편집 창·크게 편집·사이클 생성은 그대로 막는다).
//
// 그대로 두는 것:
//   · 삭제 종류(kind 'delete')의 호출 — 편집 창이 열린 씬을 지우면 그 창의 편집이 갈 곳을 잃는다. 사람 충돌 판정을 종전대로 한다.
//   · 개정 번호 대조(읽은 뒤 사람이 고침) — 멈춤이 아니라 다시 읽기이고, 풀면 사람의 잔손질이 옛 글로 조용히 덮인다(사용자 결정 ③).
//   · 관문의 닫힘·미러·잠금·바쁨, 생성 맡기기 스위치, 300장 초과 승인.
import type { ActionContext, ActionKind } from './agentActions';
import { agentModeIgnoresHuman } from './agentPermission';
import type { AgentPermissionMode } from './agentPermission';
import type { AgentReadDeps } from './agentReadTools';

/** 그 호출이 사람 쪽 사유를 기다리지 않는가(모드가 「권한 무시」이고 삭제 종류가 아님) */
export function ignoresHumanFor(kind: ActionKind, mode: AgentPermissionMode): boolean {
  return agentModeIgnoresHuman(mode) && kind !== 'delete';
}

/** 「권한 무시」 호출의 context — 사람 쪽 재료를 「없음」으로 바꿔 끼운 것. 아니면 받은 그대로. */
export function humanIgnoringContext(
  kind: ActionKind,
  mode: AgentPermissionMode,
  ctx: ActionContext<AgentReadDeps>,
): ActionContext<AgentReadDeps> {
  if (!ignoresHumanFor(kind, mode)) return ctx;
  const deps = ctx.deps;
  const writer = deps.writer;
  // 원형을 이어받는 새 객체 — 나머지 기능은 그대로 보이고(있음 검사 포함) 원래 객체는 건드리지 않는다
  const blindWriter = writer
    ? Object.assign(Object.create(writer) as NonNullable<AgentReadDeps['writer']>, {
        humanEditOwner: () => {
          try {
            writer.settleHumanEdit?.();
          } catch {
            /* 확정 실패는 편집을 막지 않는다 */
          }
          return { kind: 'none' as const };
        },
        editingScenesNow: () => [],
        ...(writer.characterPresetBlockNow
          ? {
              characterPresetBlockNow: () => ({
                ...(writer.characterPresetBlockNow as NonNullable<typeof writer.characterPresetBlockNow>)(),
                managerOpen: false,
              }),
            }
          : {}),
      })
    : undefined;
  const open = deps.openProject;
  const blindDeps: AgentReadDeps = Object.assign(Object.create(deps) as AgentReadDeps, {
    ...(blindWriter ? { writer: blindWriter } : {}),
    ...(open
      ? { openProject: (name: string, signal?: AbortSignal) => open(name, signal, { ignoreTyping: true }) }
      : {}),
  });
  return {
    ...ctx,
    deps: blindDeps,
    ...(ctx.write ? { write: { ...ctx.write, editingScenes: [] } } : {}),
  };
}
