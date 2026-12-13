// AI 에이전트 묶음 3 — project_list(작업 공간 읽기)를 실제 앱에 잇는 곳(models/agent 의 순수 파일은 서비스 이름을 모른다).
//
// 부르는 쪽은 agentRuntime.ts 의 deps(projectList·projectOpenElsewhere) 하나. 기능을 꺼 두면(끄는 스위치) 접속점이 없어 부르는 길이 없다.
// **메모리에 이미 있는 값만 읽는다**: 프로젝트 목록(list)·폴더 배치(folderMap)·폴더(getOrderedFolders — 사람 화면과 같은 순서)·폴더 색·
// 즐겨찾기·목록 상태(listState)·씬 템플릿/숨김 지정·폴더 기본 템플릿(지정과 그 템플릿 이름)·최근 연 목록(localStorage)·이 창의 프로젝트.
// 부르지 않는 것: 목록 재스캔(update·refreshList 류), 프로젝트 로드(get — 마이그레이션·.bak 쓰기 부수효과), 지연 로드(ensureLoaded),
// 저장·쓰기 계열 전부. 돌려주는 배열·객체는 새로 만든 사본이다(서비스의 observable 을 넘기지 않음).
// 프로젝트 템플릿(project_create 의 template 고르기)은 사람의 고르기 창과 같은 listGlobal(폴더 전용 사본 제외)을, 이미 읽혀 있을 때만
// 싣는다(loaded 가 아니면 빈 목록 + projectTemplatesLoaded false — 여기서 ensureLoaded 를 부르지 않는다).
// 전역 캐릭터 프리셋(project_batch_create 의 캐릭터 축 — 묶음 3 파트 3-7)도 같은 방식: 사람의 일괄 생성 탭과 같은 list() 를 이미 읽혀 있을 때만
// id·이름·프리셋 폴더로 싣는다(load 를 부르지 않음 — 내용·이미지는 싣지 않음). 글로벌 사전 세팅(preset_manage 의 import_global)도 같은 방식(id·이름).
// 다른 창 잠금 조회는 main 의 project-lock-query(잠금 표를 읽기만 — 소유 창이 사라진 줄을 메모리에서 걷어 내는 것 말고는 바꾸지 않음).
import { backend, globalCharacterPresetService, globalPresetService, projectTemplateService, sessionService, templateService } from '.';
import { appState } from './AppService';
import { getRecentProjects } from './recentProjects';
import type { AgentProjectListSnapshot, AgentWorkspaceFolderView } from './agent/agentReadTools';

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** 작업 공간 스냅숏(부작용 없음). 서비스가 준비되지 않아 읽다 던지면 그대로 던진다(도구가 오류로 답함). */
export function readAgentProjectList(): AgentProjectListSnapshot {
  const names = strings(sessionService.list());
  const map = sessionService.folderMap ?? {};
  const folderOf: Record<string, string> = {};
  for (const n of names) {
    const f = map[n];
    folderOf[n] = typeof f === 'string' ? f : '';
  }
  const folders: AgentWorkspaceFolderView[] = strings(sessionService.getOrderedFolders()).map((path) => {
    const color = sessionService.getFolderColor(path);
    const ft = templateService.getFolderTemplate(path);
    const tplName = ft ? projectTemplateService.get(ft.templateId)?.name : undefined;
    return {
      path,
      ...(typeof color === 'string' && color ? { color } : {}),
      ...(ft ? { defaultTemplate: typeof tplName === 'string' && tplName ? { name: tplName } : {} } : {}),
    };
  });
  const state = sessionService.listState;
  const current = appState.curSession?.name;
  return {
    listState: state === 'ready' || state === 'error' ? state : 'loading',
    names,
    folderOf,
    folders,
    favorites: Array.from(sessionService.favorites ?? []),
    sceneTemplates: strings(templateService.sceneNames),
    hidden: strings(templateService.hiddenNames),
    templatesUnavailable: !!templateService.loadFailed,
    recent: strings(getRecentProjects()),
    current: typeof current === 'string' && current ? current : null,
    ...projectTemplatesView(),
    ...characterPresetsView(),
    ...stylePresetsView(),
  };
}

/** 메모리에 읽혀 있는 글로벌 사전 세팅(id·이름 — 사람의 글로벌 사전 세팅 탭과 같은 list() 순서). 읽기 전·읽기 실패·읽다 던지면 빈 목록 + 미로드 표시. */
function stylePresetsView(): Pick<AgentProjectListSnapshot, 'stylePresets' | 'stylePresetsLoaded'> {
  try {
    if (globalPresetService.loaded !== true || globalPresetService.loadFailed === true) {
      return { stylePresets: [], stylePresetsLoaded: false };
    }
    const list = globalPresetService.list();
    return {
      stylePresets: (Array.isArray(list) ? list : [])
        .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
        .map((p) => ({ id: p.id, name: p.name })),
      stylePresetsLoaded: true,
    };
  } catch {
    return { stylePresets: [], stylePresetsLoaded: false };
  }
}

/** 메모리에 읽혀 있는 전역 캐릭터 프리셋(사람의 일괄 생성 탭과 같은 목록·순서). 읽기 전·읽기 실패·읽다 던지면 빈 목록 + 미로드 표시. */
function characterPresetsView(): Pick<AgentProjectListSnapshot, 'characterPresets' | 'characterPresetsLoaded'> {
  try {
    if (globalCharacterPresetService.loaded !== true || globalCharacterPresetService.loadFailed === true) {
      return { characterPresets: [], characterPresetsLoaded: false };
    }
    const list = globalCharacterPresetService.list();
    return {
      characterPresets: (Array.isArray(list) ? list : [])
        .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
        .map((p) => ({ id: p.id, name: p.name, ...(typeof p.folder === 'string' && p.folder ? { folder: p.folder } : {}) })),
      characterPresetsLoaded: true,
    };
  } catch {
    return { characterPresets: [], characterPresetsLoaded: false };
  }
}

/** 메모리에 읽혀 있는 프로젝트 템플릿(사람의 고르기 창과 같은 목록·순서). 읽기 전이거나 읽다 던지면 빈 목록 + 미로드 표시. */
function projectTemplatesView(): Pick<AgentProjectListSnapshot, 'projectTemplates' | 'projectTemplatesLoaded'> {
  try {
    if (projectTemplateService.loaded !== true) return { projectTemplates: [], projectTemplatesLoaded: false };
    const list = projectTemplateService.listGlobal();
    return {
      projectTemplates: (Array.isArray(list) ? list : [])
        .filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string')
        .map((t) => ({ id: t.id, name: t.name })),
      projectTemplatesLoaded: true,
    };
  } catch {
    return { projectTemplates: [], projectTemplatesLoaded: false };
  }
}

/** 다른 SDStudio 창에 열려 있는가(잠금 조회 — 읽기만). 조회가 던지면 그대로 던진다(도구가 그 항목을 「모름」으로). */
export async function projectOpenInOtherWindow(name: string): Promise<boolean> {
  const r = await backend.queryProjectLock(name);
  return !!r && r.locked === true && r.mine !== true;
}
