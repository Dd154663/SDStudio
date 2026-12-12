// AI 에이전트 묶음 3 파트 3-8 — 씬 템플릿 만들기(project_create 의 sceneTemplate: true)와 씬 가져오기(scene_arrange 의 add_from)를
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
// 씬 가져오기(scene_arrange 의 add_from) — 원본 = 숨김 씬 템플릿(사람의 「프로젝트로 복사」 TemplateService.importSceneTemplate 와 같은 확인) 또는
//   보이는 일반 프로젝트(묶음 6 갈래 B — 사람의 「다른 프로젝트로 씬 복사」를 대상 쪽에서 부르는 꼴). 같은 불러오기(sessionService.get), 같은 씬 복사
//   (sceneTemplateCopy.sceneCopyForTemplateImport), 변형 씬 첨부는 같은 sceneCopyFlow.copySceneAttachments. 여기서는 읽기만 하고 사본 만들기·첨부 복사
//   함수를 돌려준다 — 실제로 넣는 일은 실행기의 scene_arrange 동기 구간(같은 호출의 다른 연산과 함께 되돌리기 1항목)이 한다.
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
import type {
  AgentSceneAttachmentCopy,
  AgentSceneImportScene,
  AgentSceneImportScenes,
  AgentSceneTemplateMakeRequest,
} from './agent/agentWriteShared';
import { copySceneAttachments, defaultSceneCopyDeps, sceneAttachmentFiles } from './sceneCopyFlow';
import type { SceneAttachmentCopyStats, SceneAttachmentFiles } from './sceneCopyFlow';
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

// ── 씬 가져오기(scene_arrange 의 add_from — 묶음 3 파트 3-8 의 씬 템플릿 불러오기를 묶음 6 갈래 B 에서 일반 프로젝트·변형 씬까지) ──

/**
 * 원본 프로젝트의 그 종류 씬(원본 순서)과 사본 만들기 함수. 원본 = 지정된 숨김 씬 템플릿(사람의 「프로젝트로 복사」와 같은 확인 — 지정 목록에서
 * 열린 프로젝트 자신을 뺀 이름) 또는 보이는 일반 프로젝트. 앱 내부용 숨김(씬 템플릿이 아닌 숨김)·목록에 없는 이름·열린 프로젝트 자신·씬 템플릿의
 * 변형 씬은 거부. 불러오기는 사람과 같은 sessionService.get(evict 하지 않음). 사본 = sceneCopyForTemplateImport(결과 이미지·월드컵 흔적을 뗀
 * toJSON 재역직렬화 — 사람의 「다른 프로젝트로 씬 복사 → 설정만 복사」가 비우는 imageMap·mains 를 포함). 한 번 시험해 만들어지지 않는 씬은 빼고
 * 수를 unreadable 로. 변형 씬이면 copyAttachments 를 함께 돌려준다 — 사람의 씬 복사와 같은 sceneAttachmentFiles·copySceneAttachments
 * (이 프로젝트에 같은 이름이 있으면 건너뜀, 덮어쓰지 않음). 여기서는 아무것도 쓰지 않는다. 던지지 않는다.
 */
export async function loadSceneImportForAgent(
  project: string,
  type: 'scene' | 'inpaint',
  current: AgentSessionView,
): Promise<AgentSceneImportScenes> {
  if (project === current.name) return { ok: false, refusal: 'self' };
  try {
    await templateService.ensureLoaded();
  } catch {
    /* 아래 판정으로 */
  }
  // 지정 목록을 못 읽으면 숨김(내부용·씬 템플릿)을 가릴 수 없다 — 일반 프로젝트 원본도 거부(조심스러운 쪽)
  if (templateService.loadFailed === true) return { ok: false, refusal: 'unavailable' };
  let fromTemplate: boolean;
  let hidden: boolean;
  try {
    fromTemplate = strings(templateService.listSceneTemplates()).includes(project);
    hidden = templateService.isHiddenProject?.(project) === true;
  } catch (e) {
    return { ok: false, refusal: 'unavailable', detail: errText(e) };
  }
  if (!listNow().includes(project)) return { ok: false, refusal: 'not-found' };
  if (hidden && !fromTemplate) return { ok: false, refusal: 'internal' };
  if (fromTemplate && type !== 'scene') return { ok: false, refusal: 'template-inpaint' };
  // 다른 창에 열린 원본은 불러오지 않는다(만들기의 원본과 같은 기준) — 그 창이 고친 내용이 디스크에 아직 없을 수 있고, 이 창에 올린 사본이
  // 낡은 채 남아 다른 창이 고친 내용을 나중에 덮을 수 있다. 사람의 「프로젝트로 복사」는 이 확인을 하지 않는다(에이전트는 사람이 보지 않는 사이에
  // 여러 번 부를 수 있어 조심스러운 쪽).
  try {
    if (await lockedElsewhere(project)) return { ok: false, refusal: 'other-window' };
  } catch (e) {
    return { ok: false, refusal: 'load-failed', detail: errText(e) };
  }
  let src: Session | null | undefined;
  try {
    src = (await sessionService.get(project)) as Session | null | undefined;
  } catch (e) {
    return { ok: false, refusal: 'load-failed', detail: errText(e) };
  }
  if (!src) return { ok: false, refusal: 'load-failed' };
  const source: Session = src;
  const sources: GenericScene[] = source.getScenes(type);
  if (sources.length === 0) return { ok: false, refusal: 'empty' };
  const scenes: AgentSceneImportScene[] = [];
  const files = new Map<string, SceneAttachmentFiles>();
  let unreadable = 0;
  for (const sc of sources) {
    const probe = sceneCopyForTemplateImport(sc);
    if (!probe) {
      unreadable++;
      continue;
    }
    if (type === 'inpaint') files.set(sc.name, sceneAttachmentFiles(probe));
    scenes.push({ name: sc.name, make: () => sceneCopyForTemplateImport(sc) as unknown as ReturnType<AgentSceneImportScene['make']> });
  }
  if (scenes.length === 0) return { ok: false, refusal: 'empty', detail: `읽지 못한 씬 ${unreadable}개` };
  const copyAttachments =
    type === 'inpaint'
      ? async (from: readonly string[]): Promise<AgentSceneAttachmentCopy> => {
          const stats: SceneAttachmentCopyStats = { copied: 0, skipped: 0, missing: 0 };
          const done = new Set<string>();
          const target = current as unknown as Session;
          const deps = defaultSceneCopyDeps();
          for (const name of from) {
            const f = files.get(name);
            if (f) await copySceneAttachments(deps, source, target, f, done, stats);
          }
          return { copied: stats.copied, skipped: stats.skipped, missing: stats.missing };
        }
      : undefined;
  return { ok: true, project, fromTemplate, scenes, unreadable, ...(copyAttachments ? { copyAttachments } : {}) };
}
