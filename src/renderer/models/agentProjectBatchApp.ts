// AI 에이전트 묶음 3 파트 3-7 — project_batch_create(여러 개 만들기)를 실제 앱에 잇는 곳(models/agent 의 순수 파일은 서비스 이름을 모른다).
// 부르는 쪽은 agentWriteRuntime.ts 의 실행기 하나.
//
// 사람 흐름(componenets/BatchCreateModal.tsx 의 run)과 같은 서비스 함수·같은 순서를 쓴다:
//   쓰기 가능 확인(templateService.confirmWritable) → (전역 호스트 = 새 폴더) sessionService.createFolder → projectTemplateService.create
//   (「폴더 기본 (경로)」, folderLocal) → overwriteFromTemplate(사본 ← 고른 템플릿) → templateService.setFolderTemplate → 항목마다 하위 폴더
//   createFolder → createSessionFromProjectTemplate(inherited true + batchAxes — 베이스의 캐릭터·씬 대신 축) → moveToFolder.
// 사람 흐름과 다른 점:
//   · 서비스의 batchCreateFromTemplate 을 통째로 부르지 않는다 — 그 함수는 겹침 판정 목록(taken)을 시작 때 한 번만, 대소문자를 구분해
//     만든다. 여기서는 항목마다 **같은 동기 구간에서** 지금 목록(대소문자 무시)·등록된 물리 폴더(physicalDirOf)·이번 호출에서 정한 이름으로
//     `_n` 을 정하고 곧바로 서비스의 만들기를 시작한다(사이에 await 없음 — 생성 함수는 isLoaded 만 보고, 이미 등록된 폴더를 받은 채 실패하면
//     되감기가 그 폴더를 휴지통 없이 지울 수 있어서. 서비스의 되감기는 고치지 않는다).
//   · 쓰기 가능 확인 앞에 조용한 판정(두 템플릿 저장 목록이 읽혀 있고 막히지 않았는가)을 둔다 — 막혔으면 사람 화면에 안내를 띄우지 않고 거부.
//     그다음의 confirmWritable 은 사람과 같은 마지막 방어선이라 그대로 둔다(여기서 막히면 사람 화면에 안내가 뜬다).
//   · 새 폴더 준비(폴더·사본·덮기·지정)를 setUpNewBatchFolder 한 함수로 묶어 「방금 만든 사본의 id 에만 덮는」 길만 있게 한다(덮는 대상 id 를
//     밖에서 받지 않는다). 중간에 실패하면 멈추고 프로젝트는 하나도 만들지 않으며 무엇이 남았는지 결과에 적는다(정리하지 않는다).
//   · 폴더 이동 실패를 삼키지 않고 그 항목의 moveError 로. 만든 것을 열지 않는다. 진행 창·토스트·확인 창(빈 프롬프트·50개 이상) 없음.
//   · 호출 시작부터 시간 여유(PROJECT_BATCH_TIME_BUDGET_MS)가 지났거나 호출이 취소되면 다음 항목을 시작하지 않는다(못 시작한 조합은 notStarted).
// 진행 중 표시는 만들기·복제·이미지 포함 복제와 공용(agentProjectCreateApp 의 begin/end) — 어느 길로 끝나도 finally 에서 내린다.
import { globalCharacterPresetService, projectTemplateService, sessionService, templateService } from '.';
import { physicalDirOf } from './storageLayout';
import {
  beginAgentProjectMaking,
  endAgentProjectMaking,
  errText,
  listNow,
  moveIntoFolder,
  nameBlockedNow,
} from './agentProjectCreateApp';
import { agentProjectNameProblem, sameProjectName } from './agent/agentProjectCreate';
import type { AgentProjectMakeOutcome, AgentProjectTemplateRef } from './agent/agentProjectCreate';
import { agentFolderPathProblem } from './agent/agentProjectFolder';
import { PROJECT_BATCH_TIME_BUDGET_MS, projectBatchFolderTemplateName, resolveAgentBatchName } from './agent/agentProjectBatch';
import type {
  AgentBatchAxisInfo,
  AgentBatchCreated,
  AgentBatchCreateOutcome,
  AgentBatchCreateRequest,
  AgentBatchItem,
  AgentBatchNotStarted,
  AgentBatchRefusal,
  AgentBatchSetupStep,
  AgentBatchStore,
} from './agent/agentProjectBatch';

const refuse = (refusal: AgentBatchRefusal, detail?: string): AgentBatchCreateOutcome => ({
  ok: false,
  changed: false,
  refusal,
  ...(detail !== undefined ? { detail } : {}),
});

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** 지금 폴더(사람 화면과 같은 목록) */
const foldersNow = (): string[] => strings(sessionService.getOrderedFolders());
const folderExistsNow = (folder: string): boolean => foldersNow().includes(folder);

/** 경로의 앞부분들(짧은 것부터) — 'a/b/c' → a, a/b, a/b/c */
const prefixesOf = (path: string): string[] => {
  const segs = path.split('/');
  return segs.map((_s, i) => segs.slice(0, i + 1).join('/'));
};

// ── 조용한 쓰기 가능 판정(사람 화면에 안내를 띄우지 않음) ──

/**
 * 두 템플릿 저장 목록이 읽혀 있고 막히지 않았는가 — 막힌 목록. templateService 의 「읽음」 표시는 공개 조회가 없어(private loaded) 값을
 * 읽기만 한다(모양이 다르면 막힌 것으로 본다 — 안전한 쪽). 사람 흐름의 confirmWritable 은 막혔을 때 화면에 안내를 띄우므로 그 앞에서 거른다.
 */
export function batchWriteBlockedNow(): AgentBatchStore[] {
  const templatesLoaded = (templateService as unknown as { loaded?: unknown }).loaded === true;
  const templatesOk = templatesLoaded && templateService.loadFailed !== true;
  const projectTemplatesOk = projectTemplateService.loaded === true && projectTemplateService.loadFailed !== true;
  return [...(templatesOk ? [] : (['templates'] as const)), ...(projectTemplatesOk ? [] : (['project-templates'] as const))];
}

// ── 준비 재료 ──

/**
 * 축·템플릿 목록(사람의 일괄 생성 탭이 열 때 하는 것과 같은 읽기 — 전역 캐릭터 프리셋은 읽혀 있지 않으면 load, 템플릿 지정·프로젝트
 * 템플릿은 ensureLoaded). folder 를 주면 그 폴더 **자신의** 기본 템플릿(조상은 보지 않음). 아무것도 쓰지 않는다.
 */
export async function projectBatchAxesForAgent(folder: string | undefined): Promise<AgentBatchAxisInfo> {
  try {
    if (!globalCharacterPresetService.loaded) await globalCharacterPresetService.load();
  } catch {
    /* 아래 loaded 로 판단 */
  }
  try {
    await templateService.ensureLoaded();
  } catch {
    /* 아래 판정으로 */
  }
  try {
    await projectTemplateService.ensureLoaded();
  } catch {
    /* 아래 판정으로 */
  }
  const presetsOk = globalCharacterPresetService.loaded === true && globalCharacterPresetService.loadFailed !== true;
  const presets = presetsOk
    ? globalCharacterPresetService
        .list()
        .filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string')
        .map((e) => ({ id: e.id, name: e.name, ...(typeof e.folder === 'string' && e.folder ? { folder: e.folder } : {}) }))
    : [];
  const writeBlocked = batchWriteBlockedNow();
  const templatesOk = !writeBlocked.includes('templates');
  const projectTemplatesOk = !writeBlocked.includes('project-templates');
  let folderTemplate: AgentBatchAxisInfo['folderTemplate'];
  if (folder !== undefined) {
    const ft = templatesOk ? templateService.getFolderTemplate(folder) : undefined;
    const entry = ft && projectTemplatesOk ? projectTemplateService.get(ft.templateId) : undefined;
    folderTemplate = { assigned: !!ft, ...(entry ? { template: { id: entry.id, name: entry.name } } : {}) };
  }
  return {
    characterPresets: { loaded: presetsOk, list: presets },
    sceneTemplates: { loaded: templatesOk, list: templatesOk ? strings(templateService.listSceneTemplates()) : [] },
    projectTemplates: {
      loaded: projectTemplatesOk,
      list: projectTemplatesOk ? projectTemplateService.listGlobal().map((t) => ({ id: t.id, name: t.name })) : [],
    },
    ...(folderTemplate ? { folderTemplate } : {}),
    writeBlocked,
  };
}

// ── 새 폴더 준비(폴더 → 폴더 전용 사본 → 방금 만든 사본에만 덮기 → 폴더 기본 지정) ──

/** 새 폴더 준비가 남긴 것(중간에 멈췄을 때 결과에 적는다) */
export interface BatchSetupLeft {
  /** 새 폴더(남아 있을 때만) */
  folder?: string;
  /** 함께 생긴 상위 폴더 */
  parents: string[];
  /** 폴더 전용 템플릿 사본(만들어졌을 때만) */
  template?: AgentProjectTemplateRef;
  /** 사본에 고른 템플릿의 내용을 복사했는가 */
  filled: boolean;
}

export type BatchSetupResult =
  /** 준비 끝 — 이 사본의 id 로 만든다 */
  | { ok: true; template: AgentProjectTemplateRef; parents: string[] }
  /** 시작 전 거부(아무것도 만들지 않음) */
  | { ok: false; refusal: AgentBatchRefusal; detail?: string }
  /** 중간에 멈춤 — left 가 남은 것 */
  | { ok: false; step: AgentBatchSetupStep; error: string; left: BatchSetupLeft };

/**
 * 새 폴더 준비. **재스캔 직후에 부른다** — 첫 부분(폴더가 지금도 없는가·이름 규칙·원본 템플릿)이 동기이고 그 흐름에서 폴더 만들기를 시작한다.
 * 덮는 대상은 이 함수 안에서 방금 만든 사본의 id 하나뿐이다(인자로 받지 않는다 — 다른 템플릿을 덮는 길이 구조적으로 없게).
 * 던지지 않는다. 실패하면 그 단계에서 멈추고 남은 것을 돌려준다(정리하지 않는다).
 */
export async function setUpNewBatchFolder(folder: string, sourceTemplateId: string): Promise<BatchSetupResult> {
  // ── 재스캔 뒤 동기: 폴더가 지금도 없다(대소문자 무시) · 이름 규칙 · 원본 템플릿 → 폴더 만들기 시작 ──
  const before = foldersNow();
  const clash = before.find((f) => sameProjectName(f, folder));
  if (clash !== undefined) return { ok: false, refusal: 'folder-exists', detail: clash };
  const rule = agentFolderPathProblem(folder, before, listNow());
  if (!rule.ok) return { ok: false, refusal: 'bad-folder', detail: rule.problem };
  const source = projectTemplateService.loaded === true ? projectTemplateService.get(sourceTemplateId) : undefined;
  if (!source || source.folderLocal) return { ok: false, refusal: 'template-missing', detail: sourceTemplateId };
  const parentsBefore = prefixesOf(folder)
    .slice(0, -1)
    .filter((p) => !before.includes(p));
  const leftNow = (extra: Partial<BatchSetupLeft> = {}): BatchSetupLeft => {
    const now = foldersNow();
    return {
      ...(now.includes(folder) ? { folder } : {}),
      parents: parentsBefore.filter((p) => now.includes(p)),
      filled: false,
      ...extra,
    };
  };
  let started: Promise<void>;
  try {
    started = sessionService.createFolder(folder);
  } catch (e) {
    return { ok: false, step: 'folder', error: errText(e), left: leftNow() };
  }
  // ── 동기 구간 끝 ──
  try {
    await started;
  } catch (e) {
    return { ok: false, step: 'folder', error: errText(e), left: leftNow() };
  }
  if (!folderExistsNow(folder)) {
    return { ok: false, step: 'folder', error: '폴더 만들기가 목록에 반영되지 않았습니다', left: leftNow() };
  }
  let copy: AgentProjectTemplateRef;
  try {
    const entry = await projectTemplateService.create(projectBatchFolderTemplateName(folder), { folderLocal: true });
    copy = { id: entry.id, name: entry.name };
  } catch (e) {
    return { ok: false, step: 'template-copy', error: errText(e), left: leftNow() };
  }
  try {
    // 덮는 대상 = 바로 위에서 만든 사본(copy.id)뿐
    await projectTemplateService.overwriteFromTemplate(copy.id, sourceTemplateId);
  } catch (e) {
    return { ok: false, step: 'template-fill', error: errText(e), left: leftNow({ template: copy }) };
  }
  try {
    await templateService.setFolderTemplate(folder, copy.id);
  } catch (e) {
    return { ok: false, step: 'assign', error: errText(e), left: leftNow({ template: copy, filled: true }) };
  }
  // 서비스는 저장 목록이 막혔으면 조용히 돌아온다 — 지정이 실제로 됐는지 확인한다
  if (templateService.getFolderTemplate(folder)?.templateId !== copy.id) {
    return {
      ok: false,
      step: 'assign',
      error: '폴더 기본 템플릿 지정이 반영되지 않았습니다(지정 목록을 저장할 수 없는 상태일 수 있음)',
      left: leftNow({ template: copy, filled: true }),
    };
  }
  return { ok: true, template: copy, parents: leftNow().parents };
}

// ── 여러 개 만들기 ──

/** 시계(테스트가 바꾼다) */
let clock: () => number = () => Date.now();

/** 테스트용 — 시계를 바꾼다(없으면 Date.now) */
export function setAgentBatchClockForTest(fn?: () => number): void {
  clock = fn ?? (() => Date.now());
}

const notStartedOf = (items: readonly AgentBatchItem[]): AgentBatchNotStarted[] =>
  items.map((i) => ({
    ...(i.charPresetId !== undefined ? { characterPreset: i.charPresetId } : {}),
    ...(i.sceneTemplateName !== undefined ? { sceneTemplate: i.sceneTemplateName } : {}),
  }));

/** 이름 검사 거부를 항목 실패 사유로 */
function blockedText(b: AgentProjectMakeOutcome): string {
  if (b.ok) return '';
  switch (b.refusal) {
    case 'exists':
      return `같은 이름(대소문자만 다른 이름 포함)의 프로젝트가 이미 있습니다${b.detail ? `(${b.detail})` : ''}`;
    case 'registered':
      return '그 이름의 프로젝트 폴더가 이미 저장소에 있습니다(다른 SDStudio 창이 막 만들었을 수 있음)';
    case 'busy':
      return '그 이름의 프로젝트가 이름 변경·이동·삭제·불러오기 중입니다';
    default:
      return '이름을 쓸 수 없습니다';
  }
}

/** 여러 개 만들기(열지 않음). 던지지 않고 결과로 답한다. */
export async function batchCreateProjectsForAgent(req: AgentBatchCreateRequest, signal?: AbortSignal): Promise<AgentBatchCreateOutcome> {
  if (!beginAgentProjectMaking()) return refuse('in-progress');
  try {
    return await batchNow(req, signal);
  } catch (e) {
    return refuse('unexpected', errText(e));
  } finally {
    endAgentProjectMaking();
  }
}

async function batchNow(req: AgentBatchCreateRequest, signal?: AbortSignal): Promise<AgentBatchCreateOutcome> {
  if (signal?.aborted) return refuse('cancelled');
  // ── 쓰기 가능 확인 — 폴더·사본·프로젝트를 만들기 전에. 조용한 판정 → 사람 흐름과 같은 마지막 방어선 ──
  const blocked = batchWriteBlockedNow();
  if (blocked.length > 0) return refuse('not-writable', blocked.join(','));
  let writable: boolean;
  try {
    writable = await templateService.confirmWritable();
  } catch (e) {
    return refuse('not-writable', errText(e));
  }
  if (!writable) return refuse('confirm-declined');
  if (signal?.aborted) return refuse('cancelled');
  try {
    await sessionService.update();
  } catch (e) {
    return refuse('rescan-failed', errText(e));
  }
  if (signal?.aborted) return refuse('cancelled');

  const base = req.target.folder;
  let templateId: string;
  let made: {
    createdFolder?: string;
    createdParentFolders?: string[];
    createdFolderTemplate?: AgentProjectTemplateRef;
    folderTemplateFilled?: boolean;
    folderTemplateAssigned?: boolean;
  } = {};
  if (req.target.kind === 'new') {
    // 재스캔 직후 — setUpNewBatchFolder 의 첫 부분이 동기 확인이다
    const setup = await setUpNewBatchFolder(base, req.target.sourceTemplateId);
    if (!setup.ok && 'refusal' in setup) return refuse(setup.refusal, setup.detail);
    if (!setup.ok) {
      const left = setup.left;
      const changed = left.folder !== undefined || left.parents.length > 0 || left.template !== undefined;
      return {
        ok: true,
        changed,
        ...(left.folder !== undefined ? { createdFolder: left.folder } : {}),
        ...(left.parents.length > 0 ? { createdParentFolders: left.parents } : {}),
        ...(left.template ? { createdFolderTemplate: left.template } : {}),
        folderTemplateFilled: left.filled,
        folderTemplateAssigned: false,
        setupFailed: { step: setup.step, error: setup.error },
        createdSubfolders: [],
        created: [],
        failed: [],
        notStarted: notStartedOf(req.items),
        cancelled: false,
        stoppedForTime: false,
      };
    }
    templateId = setup.template.id;
    made = {
      createdFolder: base,
      ...(setup.parents.length > 0 ? { createdParentFolders: setup.parents } : {}),
      createdFolderTemplate: setup.template,
      folderTemplateFilled: true,
      folderTemplateAssigned: true,
    };
  } else {
    // ── 재스캔 뒤 동기: 폴더와 그 폴더 자신의 기본 템플릿이 준비 때 그대로 ──
    if (!folderExistsNow(base)) return refuse('folder-missing', base);
    const ft = templateService.getFolderTemplate(base);
    if (!ft || ft.templateId !== req.target.templateId) return refuse('template-changed', base);
    if (!(projectTemplateService.loaded === true && projectTemplateService.get(ft.templateId))) return refuse('template-missing');
    templateId = ft.templateId;
  }

  const created: AgentBatchCreated[] = [];
  const failed: { name: string; error: string }[] = [];
  const createdSubfolders: string[] = [];
  /** 이번 호출에서 정한 이름(실패한 것 포함 — 반쯤 남았을 수 있어 다시 쓰지 않는다) */
  const chosen: string[] = [];
  let notStarted: AgentBatchNotStarted[] = [];
  let cancelled = false;
  let stoppedForTime = false;

  for (let i = 0; i < req.items.length; i++) {
    const item = req.items[i];
    if (signal?.aborted) {
      cancelled = true;
      notStarted = notStartedOf(req.items.slice(i));
      break;
    }
    if (clock() - req.startedAt >= PROJECT_BATCH_TIME_BUDGET_MS) {
      stoppedForTime = true;
      notStarted = notStartedOf(req.items.slice(i));
      break;
    }
    const target = item.subfolder !== undefined ? `${base}/${item.subfolder}` : base;
    if (item.subfolder !== undefined && !folderExistsNow(target)) {
      // 하위 폴더 — 사람 일괄 생성과 같은 createFolder(되돌리기 기록 없음). 규칙은 준비 때와 같은 엄격한 규칙으로 다시 본다
      const rule = agentFolderPathProblem(target, foldersNow(), listNow());
      if (!rule.ok) {
        failed.push({ name: item.baseName, error: `하위 폴더 「${target}」: ${rule.problem}` });
        continue;
      }
      try {
        await sessionService.createFolder(target);
      } catch (e) {
        if (folderExistsNow(target)) createdSubfolders.push(target);
        failed.push({ name: item.baseName, error: `하위 폴더 「${target}」를 만들지 못했습니다: ${errText(e)}` });
        continue;
      }
      if (!folderExistsNow(target)) {
        failed.push({ name: item.baseName, error: `하위 폴더 「${target}」 만들기가 목록에 반영되지 않았습니다` });
        continue;
      }
      createdSubfolders.push(target);
    }

    // ── 항목 동기 구간: 취소 → 이름 정하기(지금 목록·등록부·이번 호출) → 검사 → 서비스 시작(사이에 await 없음) ──
    if (signal?.aborted) {
      cancelled = true;
      notStarted = notStartedOf(req.items.slice(i));
      break;
    }
    const list = listNow();
    const name = resolveAgentBatchName(
      item.baseName,
      (n) => list.some((e) => sameProjectName(e, n)) || physicalDirOf(n) !== undefined || chosen.some((e) => sameProjectName(e, n)),
    );
    chosen.push(name);
    const nameBlocked = nameBlockedNow(name, list);
    const problem = agentProjectNameProblem(name, list);
    // 템플릿이 메모리에 있어야 서비스 안의 ensureLoaded 가 실제 읽기 없이 지나간다(틈을 마이크로태스크 하나로 — project_create 와 같음)
    const entry = projectTemplateService.loaded === true ? projectTemplateService.get(templateId) : undefined;
    let started: Promise<unknown> | undefined;
    let refused: string | undefined;
    if (nameBlocked) refused = blockedText(nameBlocked);
    else if (problem) refused = problem;
    else if (!entry) refused = '쓸 폴더 기본 템플릿이 없어졌습니다';
    else {
      try {
        started = sessionService.createSessionFromProjectTemplate(templateId, name, {
          inherited: true,
          batchAxes: { charPresetId: item.charPresetId, sceneTemplateName: item.sceneTemplateName },
        });
      } catch (e) {
        started = Promise.reject(e);
      }
    }
    // ── 항목 동기 구간 끝 ──
    if (!started) {
      failed.push({ name, error: refused ?? '만들지 않았습니다' });
      continue;
    }
    try {
      await started;
    } catch (e) {
      // 서비스가 되감은 뒤 — 여기서 따로 정리하지 않는다
      failed.push({ name, error: errText(e) });
      continue;
    }
    const moved = await moveIntoFolder(name, target);
    created.push({
      name,
      folder: moved.folder,
      ...(item.charPresetName !== undefined ? { characterPreset: item.charPresetName } : {}),
      ...(item.sceneTemplateName !== undefined ? { sceneTemplate: item.sceneTemplateName } : {}),
      ...(moved.moveError !== undefined ? { moveError: moved.moveError } : {}),
    });
  }

  return {
    ok: true,
    changed: created.length > 0 || createdSubfolders.length > 0 || made.createdFolder !== undefined,
    ...made,
    createdSubfolders,
    created,
    failed,
    notStarted,
    cancelled,
    stoppedForTime,
  };
}
