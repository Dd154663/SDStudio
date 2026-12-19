// AI 에이전트: 프로젝트 열람 범위의 판정(2026-12-13 사용자 결정). 순수 TypeScript.
//
// 뜻: 범위 밖의 프로젝트는 에이전트에게 없는 것과 같다(보기, 열기, 가져오기, 바꾸기 모두). 범위는 사람이 설정 화면에서만 고르고
// (shared/agentSettings 의 projectScope), 요청의 context 에 실려 온다. 권한 모드와 따로 본다(「권한 무시」도 넘지 못한다).
//
// 단계:
//   · all(전체)      제한 없음. 이 파일의 함수는 범위를 null 로 돌려주고 도구는 종전대로 돈다.
//   · folder(폴더)   지금 프로젝트가 속한 최상위 폴더(첫 마디) 아래의 프로젝트와 폴더(하위 폴더 포함). 지금 프로젝트가 어느 폴더에도
//                    없으면 그 프로젝트 하나.
//   · project(프로젝트) 지금 열린 프로젝트 하나.
//   folder, project 는 프로젝트를 열지 않은 상태면 아무 프로젝트도 허용하지 않는다.
//
// 기준은 스냅숏의 current(이 창에 열린 프로젝트)다. 사람이 다른 프로젝트를 열면 범위도 따라간다.
//
// 쓰는 곳(다른 프로젝트에 닿는 길 전부. 새 길을 만들면 여기 함수를 거치게 하고 이 목록에 더한다):
//   · project_list          보이는 목록(scopedSnapshot), 휴지통 목록 거부
//   · project_open          범위 밖 이름 거부
//   · scene_manage add_from 원본(scopeAllowsSource: 씬 템플릿은 어느 단계에서나 재료로 쓴다)
//   · project_create, project_batch_create  놓일 폴더와 복제 원본
//   · project_manage        조작마다 대상 프로젝트와 폴더
//   · delete, trash_restore 의 target: project   제한 단계에서는 모두 거부(휴지통 기록에 원래 폴더가 없어 가릴 수 없다)
//   · 이미지 출처의 path    제한 단계에서는 저장 폴더 안쪽 경로를 읽지 않는다(projectScopedDeps)
//   · project_overview      큐의 runningProject(범위 밖이면 가림)
//   · job_status(생성 호스트와 조회 창 모두), job_cancel, queue_run 생성 작업의 번호와 비용 거절 상세
//
// 이름 겹침 판정(새 이름이 이미 있는가)은 범위와 무관하게 전체 목록으로 한다. 범위로 걸러 보면 범위 밖 프로젝트를 덮어쓸 수 있다.
// 그래서 쓰기 도구에는 걸러진 스냅숏을 주지 않고, 입력에 적힌 이름과 폴더를 아래 함수로 먼저 본다.
// 거부 글은 「없는 이름」과 「범위 밖」을 구별하지 않는다(이름을 넣어 보며 있는지를 알아내는 길을 막는다).
import type { AgentProjectScope } from '../../../shared/agentSettings';
import type { AgentProjectListSnapshot, AgentReadDeps } from './agentReadTools';

/** 제한된 범위(전체면 이 값이 없다) */
export interface ProjectScope {
  level: 'folder' | 'project';
  /** 이 창에 열린 프로젝트(없으면 아무 프로젝트도 허용하지 않는다) */
  current: string | null;
  /** 허용하는 최상위 폴더(폴더 단계이고 지금 프로젝트가 폴더 안에 있을 때만) */
  root: string | null;
}

const folderOfName = (snap: AgentProjectListSnapshot, name: string): string => {
  const f = snap.folderOf[name];
  return typeof f === 'string' ? f : '';
};

/** 단계와 스냅숏에서 범위를 만든다. 전체(또는 모르는 값)면 null */
export function projectScopeOf(level: AgentProjectScope | undefined, snap: AgentProjectListSnapshot): ProjectScope | null {
  if (level !== 'folder' && level !== 'project') return null;
  const current = typeof snap.current === 'string' && snap.current ? snap.current : null;
  const top = level === 'folder' && current !== null ? folderOfName(snap, current).split('/')[0] : '';
  return { level, current, root: top ? top : null };
}

/** 그 호출의 범위(다리가 deps 에 끼운 단계 + 스냅숏). 전체면 null */
export function projectScopeFrom(deps: AgentReadDeps, snap: AgentProjectListSnapshot): ProjectScope | null {
  return projectScopeOf(deps.projectScopeLevel?.(), snap);
}

/** 그 폴더 경로가 범위 안인가(허용하는 최상위 폴더 자신과 그 아래) */
export function scopeAllowsFolder(scope: ProjectScope, path: string): boolean {
  return scope.root !== null && (path === scope.root || path.startsWith(scope.root + '/'));
}

/** 그 프로젝트를 열고 다뤄도 되는가. 숨김 프로젝트(숨김 씬 템플릿 등)는 지금 열린 것만 */
export function scopeAllowsProject(scope: ProjectScope, snap: AgentProjectListSnapshot, name: string): boolean {
  if (scope.current === null) return false;
  if (name === scope.current) return true;
  if (!snap.names.includes(name) || snap.hidden.includes(name)) return false;
  return scopeAllowsFolder(scope, folderOfName(snap, name));
}

/** 한 응답의 생성 작업은 같은 목록으로 판정한다. 대기 후에는 새로 만든다. */
export function generationProjectFilter(deps: AgentReadDeps, level = deps.projectScopeLevel?.()): (project: string) => boolean {
  if (level !== 'folder' && level !== 'project') return () => true;
  if (level === 'folder' && deps.projectList) {
    try {
      const snap = deps.projectList();
      const scope = projectScopeOf(level, snap);
      if (scope) return name => scopeAllowsProject(scope, snap, name);
    } catch {
      // 목록을 읽지 못하면 열린 프로젝트만 허용한다.
    }
  }
  const current = deps.getSession()?.name;
  return name => !!current && name === current;
}

/** 씬 가져오기의 원본으로 써도 되는가. 씬 템플릿은 글로벌 프리셋처럼 공용 재료라 어느 단계에서나 된다 */
export function scopeAllowsSource(scope: ProjectScope, snap: AgentProjectListSnapshot, name: string): boolean {
  return scopeAllowsProject(scope, snap, name) || snap.sceneTemplates.includes(name);
}

/** 새 프로젝트나 폴더를 만들 수 있는 범위인가(허용하는 최상위 폴더가 있을 때만) */
export function scopeAllowsCreating(scope: ProjectScope): boolean {
  return scope.root !== null;
}

/**
 * 목록 읽기용 스냅숏: 범위 안 프로젝트와 폴더, 그리고 재료로 쓸 씬 템플릿만 남긴다. 범위 밖 씬 템플릿은 폴더를 비워 싣는다
 * (폴더 이름이 드러나지 않게). 읽기 전용이다. 쓰기 도구의 이름 겹침 판정에 쓰면 안 된다(파일 머리 참조).
 */
export function scopedSnapshot(snap: AgentProjectListSnapshot, scope: ProjectScope): AgentProjectListSnapshot {
  const allowed = new Set(snap.names.filter((n) => scopeAllowsProject(scope, snap, n)));
  const shown = new Set(snap.names.filter((n) => allowed.has(n) || snap.sceneTemplates.includes(n)));
  const keep = (list: readonly string[], set: Set<string>) => list.filter((n) => set.has(n));
  return {
    ...snap,
    names: keep(snap.names, shown),
    folderOf: Object.fromEntries(Array.from(allowed).map((n) => [n, folderOfName(snap, n)])),
    folders: snap.folders.filter((f) => scopeAllowsFolder(scope, f.path)),
    favorites: keep(snap.favorites, allowed),
    sceneTemplates: keep(snap.sceneTemplates, shown),
    hidden: keep(snap.hidden, shown),
    recent: keep(snap.recent, allowed),
  };
}

// ── 에이전트에게 돌려주는 글 ──

const SCOPE_OWNER = '범위는 사용자만 SDStudio 설정에서 바꿉니다.';

/** project_list 결과에 붙이는 안내(가려진 것의 수나 이름은 알리지 않는다) */
export function projectScopeNote(scope: ProjectScope): string {
  if (scope.current === null) {
    return `사용자가 에이전트의 프로젝트 열람 범위를 제한해 두었고 지금 열린 프로젝트가 없어, 어떤 프로젝트도 보이지 않습니다. 사용자가 SDStudio에서 프로젝트를 열어야 합니다. ${SCOPE_OWNER}`;
  }
  const what =
    scope.root !== null
      ? `최상위 폴더 「${scope.root}」 안의 프로젝트와 폴더만`
      : '지금 열린 프로젝트만';
  return `사용자가 에이전트의 프로젝트 열람 범위를 제한해 두어 ${what} 보이고 다룰 수 있습니다. 목록에 있는 범위 밖 씬 템플릿은 scene_manage 씬 가져오기의 원본으로만 씁니다. ${SCOPE_OWNER}`;
}

export function projectScopeMissing(name: string): string {
  return `「${name}」은(는) 지금 열람 범위에서 찾을 수 없는 프로젝트입니다(없는 이름이거나 범위 밖). project_list로 확인하세요.`;
}

export function folderScopeMissing(path: string): string {
  if (path === '') return '최상위(폴더 없음)는 지금 열람 범위 밖이라 쓸 수 없습니다. project_list의 folders에 있는 폴더를 넣으세요.';
  return `폴더 「${path}」은(는) 지금 열람 범위에서 찾을 수 없습니다(없는 폴더이거나 범위 밖). project_list의 folders를 확인하세요.`;
}

export const PROJECT_SCOPE_NO_CREATE = `프로젝트 열람 범위가 지금 프로젝트 하나로 제한돼 있어 새 프로젝트나 폴더를 만들지 않았습니다. ${SCOPE_OWNER}`;

export const PROJECT_SCOPE_NO_BIN =
  '프로젝트 열람 범위가 제한된 동안에는 프로젝트의 삭제와 복원, 프로젝트 휴지통 읽기를 하지 않습니다. 사용자가 SDStudio에서 직접 합니다.';

export const PROJECT_SCOPE_PATH_REASON =
  '프로젝트 열람 범위가 제한된 동안에는 SDStudio 저장 폴더 안의 파일을 경로로 읽지 않습니다. 지금 프로젝트의 이미지는 scene과 name으로 가리키세요.';

// ── 경로 ──

function normalPath(p: string): string {
  let parts: string[] = [];
  for (const seg of p.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts = parts.slice(0, -1);
    else parts = parts.concat([seg]);
  }
  return parts.join('/').toLowerCase();
}

/** 그 경로가 저장 폴더(root) 자신이거나 그 안쪽인가. 글자로만 본다(바로 가기 폴더를 따라가지 않는다). root 가 비면 true(알 수 없음 = 막음) */
export function pathInsideRoot(path: string, root: string): boolean {
  const r = normalPath(root);
  if (!r) return true;
  const t = normalPath(path);
  return t === r || t.startsWith(r + '/');
}

// ── 다리가 끼우는 것 ──

/**
 * 그 호출의 deps 에 열람 범위 단계를 끼운다(agentBridge.handleAgentToolCall: 두 입구가 모두 지나는 한 곳).
 * 전체면 받은 그대로. 제한 단계면 단계 조회(projectScopeLevel)와, 저장 폴더 안쪽을 받지 않는 바깥 이미지 읽기로 바꿔 끼운다.
 * 저장 폴더의 위치를 모르면 경로 읽기를 막는다.
 */
export function projectScopedDeps(deps: AgentReadDeps, level: AgentProjectScope | undefined): AgentReadDeps {
  if (level !== 'folder' && level !== 'project') return deps;
  const writer = deps.writer;
  const read = writer?.imageAttachRead;
  const scopedWriter =
    writer && read
      ? Object.assign(Object.create(writer) as NonNullable<AgentReadDeps['writer']>, {
          imageAttachRead: async (path: string, maxBytes: number) => {
            let root = '';
            try {
              root = (await deps.dataRoot?.()) ?? '';
            } catch {
              root = '';
            }
            if (pathInsideRoot(path, root)) return { ok: false as const, reason: 'scope' as const };
            return read.call(writer, path, maxBytes);
          },
        })
      : undefined;
  return Object.assign(Object.create(deps) as AgentReadDeps, {
    projectScopeLevel: () => level,
    ...(scopedWriter ? { writer: scopedWriter } : {}),
  });
}
