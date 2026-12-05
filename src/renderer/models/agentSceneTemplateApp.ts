// AI 에이전트 묶음 3 파트 3-8 — 씬 템플릿 만들기(project_create 의 sceneTemplate: true)와 씬 템플릿 불러오기(scene_arrange 의 add_from_template)를
// 실제 앱에 잇는 곳(models/agent 의 순수 파일은 서비스 이름을 모른다). 부르는 쪽은 agentWriteRuntime.ts 의 실행기 하나.
//
// 만들기 — 사람 흐름(TemplateService.createSceneTemplate·createEmptySceneTemplate)과 같은 서비스 함수·같은 범위:
//   · 원본 있음 = exportSessionShallow(원본 Session — 이미지·변형 씬 없음) → importSessionShallow(새 이름) → 숨김 씬 템플릿 지정
//     (사람의 관리 창 「현재 씬 전체로 만들기」·「복제」, 서랍 「씬 템플릿으로 만들기」)
//   · 원본 없음 = sessionService.add(이름) → 지정(사람의 「빈 씬 템플릿」 — 사람은 만든 뒤 열지만 에이전트는 열지 않는다)
//   · 폴더로 옮기지 않는다(사람 경로도 옮기지 않음 — 새 프로젝트는 최상위).
// 사람 흐름과 다른 점:
//   · 쓰기 가능 확인 앞에 조용한 판정(batchWriteBlockedNow 의 씬 템플릿 지정 목록 — 막혔으면 사람 화면에 안내를 띄우지 않고 거부). 그다음의
//     templateService.confirmWritable 은 사람과 같은 마지막 방어선이라 그대로 둔다(여기서 막히면 사람 화면에 안내가 뜬다 — 파트 3-7 과 같음).
//   · 지정은 화면 없는 templateService.designateSceneTemplate(막혔으면 안내 없이 false). 지정 저장에 실패해도 만든 것은 남기고 결과에 사실대로.
//   · 이름 입력 창·토스트 없음, 만든 것을 열지 않음. 원본·이름이 다른 창에 열려 있으면 거부(복제와 같은 기준).
// 만들기 직전 순서(최종 방어선 — 파트 3-5a 와 같음): (원본의 얕은 내보내기는 이름과 무관한 읽기라 먼저 마친다) → 목록 재스캔(await) →
//   **같은 동기 구간에서** 원본 다시 확인 · 같은 이름(대소문자 무시)·등록된 물리 폴더(physicalDirOf)·바쁨·이름 규칙 → 서비스 함수 시작.
//   ②와 ③ 사이에 await 가 없다. 진행 중 표시는 만들기·복제와 공용(agentProjectCreateApp 의 begin/end — finally 에서 내림).
//
// 불러오기 — 사람의 「프로젝트로 복사」(TemplateService.importSceneTemplate)와 같은 확인(지정된 씬 템플릿 목록에서 열린 프로젝트 자신을 뺌)과
//   같은 불러오기(sessionService.get), 같은 씬 복사(sceneTemplateCopy.sceneCopyForTemplateImport). 여기서는 읽기만 하고 사본 만들기 함수를
//   돌려준다 — 실제로 넣는 일은 실행기의 scene_arrange 동기 구간(같은 호출의 다른 연산과 함께 되돌리기 1항목)이 한다.
import { appState } from './AppService';
import { sessionService, templateService } from '.';
import {
  beginAgentProjectMaking,
  endAgentProjectMaking,
  errText,
  listNow,
  lockedElsewhere,
  nameBlockedNow,
  refuse,
  resourceBusy,
  suggestNow,
} from './agentProjectCreateApp';
import { batchWriteBlockedNow } from './agentProjectBatchApp';
import { agentProjectNameProblem } from './agent/agentProjectCreate';
import type { AgentProjectMakeOutcome } from './agent/agentProjectCreate';
import type { AgentSessionView } from './agent/agentReadTools';
import type { AgentSceneTemplateMakeRequest, AgentSceneTemplateScene, AgentSceneTemplateScenes } from './agent/agentWriteShared';
import { sceneCopyForTemplateImport } from './sceneTemplateCopy';
import type { GenericScene, Session } from './types';

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** 씬 템플릿 지정 목록이 읽혀 있고 막히지 않았는가(조용한 판정 — 파트 3-7 의 batchWriteBlockedNow 중 씬 템플릿 몫) */
const templatesWritableNow = (): boolean => !batchWriteBlockedNow().includes('templates');

/**
 * 만들기 원본 확인(동기) — 목록에 있음, 숨김이면 씬 템플릿일 때만(퀵 생성 전용 = internal — 사람 화면에 없음), 바쁘지 않음.
 * 씬 템플릿 원본은 사람의 관리 창 「복제」와 같이 허용한다(이미지 미포함 복제와 다른 점).
 */
function templateSourceBlocked(source: string): AgentProjectMakeOutcome | null {
  if (!listNow().includes(source)) return refuse('not-found', source);
  let hidden = false;
  let sceneTemplate = false;
  try {
    hidden = templateService?.isHiddenProject?.(source) === true;
    sceneTemplate = templateService?.isSceneTemplate?.(source) === true;
  } catch {
    hidden = true;
    sceneTemplate = false;
  }
  if (hidden && !sceneTemplate) return refuse('internal');
  if (resourceBusy(source)) return refuse('busy', source);
  return null;
}

/** 씬 템플릿 만들기(열지 않음). 던지지 않고 결과로 답한다. */
export async function makeSceneTemplateForAgent(
  req: AgentSceneTemplateMakeRequest,
  signal?: AbortSignal,
): Promise<AgentProjectMakeOutcome> {
  if (!beginAgentProjectMaking()) return refuse('in-progress');
  try {
    return await makeNow(req, signal);
  } catch (e) {
    return refuse('create-failed', errText(e));
  } finally {
    endAgentProjectMaking();
  }
}

type ShallowJson = Awaited<ReturnType<typeof sessionService.exportSessionShallow>>;

async function makeNow(req: AgentSceneTemplateMakeRequest, signal?: AbortSignal): Promise<AgentProjectMakeOutcome> {
  if (signal?.aborted) return refuse('cancelled');
  // ── 쓰기 가능 확인 — 만들기 전에. 조용한 판정 → 사람 흐름과 같은 마지막 방어선 ──
  try {
    await templateService.ensureLoaded();
  } catch {
    /* 아래 판정으로 */
  }
  if (!templatesWritableNow()) return refuse('not-writable');
  let writable: boolean;
  try {
    writable = await templateService.confirmWritable();
  } catch (e) {
    return refuse('not-writable', errText(e));
  }
  if (!writable) return refuse('not-writable');
  if (signal?.aborted) return refuse('cancelled');

  const { source } = req;
  let json: ShallowJson | undefined;
  if (source !== undefined) {
    const first = templateSourceBlocked(source);
    if (first) return first;
    try {
      if (await lockedElsewhere(source)) return refuse('other-window', source);
      if (req.name !== undefined && (await lockedElsewhere(req.name))) return refuse('other-window', req.name);
    } catch (e) {
      return refuse('lock-unknown', errText(e));
    }
    if (signal?.aborted) return refuse('cancelled');
    // 원본 Session — 이 창에 열려 있으면 그 객체 그대로(저장 전 편집 포함 — 사람의 「현재 씬 전체로 만들기」와 같음), 아니면 get(evict 하지 않음)
    const cur = appState.curSession;
    let live: Session | undefined = cur && cur.name === source ? cur : undefined;
    if (!live) {
      try {
        live = ((await sessionService.get(source)) as Session | undefined) ?? undefined;
      } catch (e) {
        return refuse('load-failed', errText(e));
      }
    }
    if (!live || live.name !== source) return refuse('load-failed');
    // 사람 경로와 같은 얕은 내보내기 — 이름과 무관한 읽기라 재스캔 앞에서 마친다(이름 검사와 만들기 시작 사이에 await 를 두지 않으려고)
    try {
      json = await sessionService.exportSessionShallow(live);
    } catch (e) {
      return refuse('load-failed', errText(e));
    }
  }
  try {
    await sessionService.update();
  } catch (e) {
    return refuse('rescan-failed', errText(e));
  }

  // ── 재스캔 뒤 같은 동기 구간: 검사 → 서비스 시작(사이에 await 없음) ──
  if (signal?.aborted) return refuse('cancelled');
  if (source !== undefined) {
    const again = templateSourceBlocked(source);
    if (again) return again;
  }
  if (!templatesWritableNow()) return refuse('not-writable');
  const list = listNow();
  const name = req.name ?? (source !== undefined ? suggestNow(source, list) : undefined);
  if (name === undefined) return refuse('bad-name', '이름이 없습니다');
  const blocked = nameBlockedNow(name, list);
  if (blocked) return blocked;
  const problem = agentProjectNameProblem(name, list);
  if (problem) return refuse('bad-name', problem);
  let started: Promise<unknown>;
  try {
    started = json !== undefined ? sessionService.importSessionShallow(json, name) : sessionService.add(name);
  } catch (e) {
    started = Promise.reject(e);
  }
  // ── 동기 구간 끝 ──
  try {
    await started;
  } catch (e) {
    // 서비스가 되감은 뒤(얕은 불러오기는 되감지 않음) — 여기서 따로 정리하지 않는다
    return refuse('create-failed', errText(e));
  }
  // 숨김 씬 템플릿 지정(사람 경로와 같은 지정 — 화면 없는 판)
  let designated = false;
  let designateError: string | undefined;
  try {
    designated = (await templateService.designateSceneTemplate(name)) === true;
  } catch (e) {
    designateError = errText(e);
  }
  return {
    ok: true,
    changed: true,
    name,
    folder: sessionService.getFolderOf(name) ?? '',
    designated,
    ...(designateError !== undefined ? { designateError } : {}),
  };
}

// ── 불러오기(scene_arrange 의 add_from_template) ──

/**
 * 씬 템플릿의 생성 씬과 사본 만들기 함수(템플릿 순서). 확인은 사람의 「프로젝트로 복사」와 같다 — 지정된 씬 템플릿 목록(지금 목록에 있는 것)에서
 * 열린 프로젝트 자신을 뺀 이름만. 불러오기는 사람과 같은 sessionService.get. 사본을 한 번 시험해 만들어지지 않는 씬(역직렬화 실패 — 사람 경로도
 * 건너뜀)은 빼고 그 수를 unreadable 로. 던지지 않는다.
 */
export async function loadSceneTemplateForAgent(template: string, current: AgentSessionView): Promise<AgentSceneTemplateScenes> {
  try {
    await templateService.ensureLoaded();
  } catch {
    /* 아래 판정으로 */
  }
  if (templateService.loadFailed === true) return { ok: false, refusal: 'unavailable' };
  if (template === current.name) return { ok: false, refusal: 'self' };
  let templates: string[];
  try {
    templates = strings(templateService.listSceneTemplates()).filter((n) => n !== current.name);
  } catch (e) {
    return { ok: false, refusal: 'unavailable', detail: errText(e) };
  }
  if (!templates.includes(template)) return { ok: false, refusal: 'not-template' };
  // 다른 창에 열린 템플릿은 불러오지 않는다(만들기의 원본과 같은 기준) — 이 창에 올린 사본이 낡은 채 남아, 다른 창이 고친 내용을 나중에
  // 덮을 수 있다. 사람의 「프로젝트로 복사」는 이 확인을 하지 않는다(에이전트는 사람이 보지 않는 사이에 여러 번 부를 수 있어 조심스러운 쪽).
  try {
    if (await lockedElsewhere(template)) return { ok: false, refusal: 'other-window' };
  } catch (e) {
    return { ok: false, refusal: 'load-failed', detail: errText(e) };
  }
  let tpl: Session | null | undefined;
  try {
    tpl = (await sessionService.get(template)) as Session | null | undefined;
  } catch (e) {
    return { ok: false, refusal: 'load-failed', detail: errText(e) };
  }
  if (!tpl) return { ok: false, refusal: 'load-failed' };
  const sources: GenericScene[] = tpl.getScenes('scene');
  if (sources.length === 0) return { ok: false, refusal: 'empty' };
  const scenes: AgentSceneTemplateScene[] = [];
  let unreadable = 0;
  for (const src of sources) {
    if (!sceneCopyForTemplateImport(src)) {
      unreadable++;
      continue;
    }
    scenes.push({ name: src.name, make: () => sceneCopyForTemplateImport(src) as unknown as ReturnType<AgentSceneTemplateScene['make']> });
  }
  if (scenes.length === 0) return { ok: false, refusal: 'empty', detail: `읽지 못한 씬 ${unreadable}개` };
  return { ok: true, template, scenes, unreadable };
}
