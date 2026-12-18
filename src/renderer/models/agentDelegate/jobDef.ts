// 기능 안의 「AI에게 맡기기」 — 대상의 종류 하나의 정의(허용 도구, 대상 묶기, 처음에 실을 내용, 안내문, 바뀐 자리 읽기).
// 실행기(delegateRunner)는 공용이고, 종류마다 이 정의 하나를 둔다. 지금은 씬(sceneJob) 하나.

import type { PromptStyleMode } from '../../../shared/agentSettings';
import type { AgentToolResult } from '../agent/agentEndpoint';
import type { DelegateChange, DelegateTarget } from './types';

/** 처음 모델 호출 전에 실행기로 돌리는 읽기 하나 */
export interface DelegateContextCall {
  name: string;
  args: Record<string, unknown>;
  /** 첫 글에서 그 결과 앞에 붙는 머리(영어) */
  heading: string;
  /** true = 실패하면 맡긴 일을 멈춘다(대상 읽기). false = 실패하면 싣지 않고 넘어간다(덤). */
  required: boolean;
}

/** 쓰기 호출 하나가 대상 밖을 가리켜 막은 것 — model = 모델에게 돌려줄 글, human = 사람에게 보일 까닭 */
export interface DelegateRefusal {
  model: string;
  human: string;
}

/** 바뀐 자리 하나와 합칠 열쇠(같은 열쇠면 첫 전 글과 마지막 후 글로 합친다. 없으면 합치지 않는다) */
export interface DelegateChangeItem extends DelegateChange {
  mergeKey?: string;
}

export interface DelegateSystemInput {
  promptStyle: PromptStyleMode;
  /** 환경설정의 「추가 지시」(빈 글 = 없음) */
  extra: string;
}

export interface DelegateJobDef<T extends DelegateTarget = DelegateTarget> {
  kind: T['kind'];
  /** 읽기 도구(대상 밖도 읽을 수 있다) */
  readTools: readonly string[];
  /** 쓰기 도구(checkWrite 를 통과한 호출만 실행한다) */
  writeTools: readonly string[];
  /** 쓰기 호출이 대상만 가리키는가. 아니면 막은 까닭, 맞으면 null. */
  checkWrite(name: string, args: Record<string, unknown>, target: T): DelegateRefusal | null;
  contextCalls(target: T): DelegateContextCall[];
  system(input: DelegateSystemInput): string;
  firstMessage(target: T, instruction: string, context: readonly { heading: string; text: string }[]): string;
  /** 고친 결과(applied = true) 또는 미리보기 결과에서 바뀐 자리들 */
  changesOf(name: string, result: AgentToolResult, applied: boolean): DelegateChangeItem[];
}
