// 에이전트가 휴지통에 넣은 씬·이미지의 30일 확인 창(AI 에이전트 덩어리 1 파트 1-4, 이미지 몫은 묶음 5 파트 3).
// 틀·단추·창 안 확인·Esc 삼키기·실패 안내는 만료 프로젝트 창(ExpiredProjectsDialog)과 같은 모양을 따로 쓴다.
//
// 두 창이 겹치지 않게: 둘 다 같은 층(confirm-window)·화면 전체 배경막·Esc 삼키기를 쓰므로, 이 창은 만료 프로젝트 목록
// (appState.pendingExpiredProjects)이 비어 있을 때만 본문을 마운트한다. 마운트되지 않는 동안에는 Esc 삼키기 훅도 없다.
// 본문은 마운트될 때 목록을 다시 읽는다(프로젝트를 영구 삭제하면 그 안의 씬 휴지통 기록도 사라지므로 시작 때 읽어 둔
// 목록이 낡을 수 있다). 다시 읽는 동안은 아무것도 그리지 않고(빈 창 번쩍임 없음), 남은 것이 없으면 띄우지 않는다.
//
// 다루는 것 = getExpiredAgentTrash() 의 둘:
//  · 씬(scenes — 에이전트가 넣은 씬 기록만) — 한 줄 = 씬 하나.
//  · 이미지(images — 에이전트가 넣은 이미지, 사람이 넣은 씬 안쪽의 에이전트 표시 이미지 포함) — (프로젝트, 씬 자리, 휴지통 씬
//    여부)로 묶어 **씬마다 한 줄**(「프로젝트 / 씬 · 이미지 n장」, 넣은 날 = 가장 이른 것). 썸네일은 넣지 않는다.
// 선택·[선택/모두 영구 삭제]·[선택/모두 미루기] 는 두 종류가 같은 단추를 쓴다.
// 영구 삭제는 사람이 고르고 창 안 확인을 거친 것만 한다 — 씬 = permanentlyDeleteScene, 이미지 = 경로 기반
// permanentlyDeleteExpiredAgentImages(열리지 않은 프로젝트의 것도 지움, 그 폴더의 meta 큐 안에서 표시를 다시 읽어 대조).
// 복원 단추는 두지 않는다(복원은 각 휴지통에서).
// 높이 상한 max-h-[80%] = 화면 전체(fixed inset-0) 부모의 80% — 만료 프로젝트 창의 80vh 와 같은 높이(vh 높이 동결 가드의 허용 수를 늘리지 않으려고 % 로 쓴다).
import { useState, useEffect } from 'react';
import { observer } from 'mobx-react-lite';
import { runInAction } from 'mobx';
import { appState } from '../models/AppService';
import { trashService } from '../models';
import { AGENT_TRASH_RETENTION_DAYS } from '../models/agentTrashMark';
import type { ExpiredAgentTrash } from '../models/trash/trashTypes';
import { sceneTrashLabel } from '../models/trashList';
import { TrashNameBadge } from './TrashViews';
import { deleteConfirmText } from '../models/deleteFlowRules';
import { useBackLayer } from '../models/BackStackService';
import { DIALOG_DANGER_BTN, DIALOG_PRIMARY_BTN, DIALOG_SECONDARY_BTN } from './ModalOverlay';

type AgentScene = ExpiredAgentTrash['scenes'][number];
type AgentImage = ExpiredAgentTrash['images'][number];

/** 이미지 줄 하나 = 한 씬 자리(프로젝트·루트·씬·휴지통 씬 여부)의 만료 이미지 묶음 */
interface ImageGroup {
  key: string;
  project: string;
  root: 'outs' | 'inpaints';
  scene: string;
  inTrashedScene: boolean;
  items: AgentImage[];
  /** 가장 이른 넣은 시각 */
  at: number;
}

const sceneSlotKey = (s: { project: string; slot: string }) => s.project + ':' + s.slot;
const sceneRowKey = (s: AgentScene) => 's:' + sceneSlotKey(s);
const imageGroupKey = (i: Pick<AgentImage, 'project' | 'root' | 'scene' | 'inTrashedScene'>) =>
  'i:' + JSON.stringify([i.project, i.root, i.scene, i.inTrashedScene]);
// 직전 다시 읽기 대조용 — 같은 자리·같은 파일·같은 넣은 시각
const sameImage = (i: AgentImage) => imageGroupKey(i) + ':' + i.filename + ':' + i.at;

function groupImages(images: readonly AgentImage[]): ImageGroup[] {
  const map = new Map<string, ImageGroup>();
  for (const img of images) {
    const key = imageGroupKey(img);
    const g = map.get(key);
    if (g) {
      g.items.push(img);
      if (img.at < g.at) g.at = img.at;
    } else {
      map.set(key, {
        key,
        project: img.project,
        root: img.root,
        scene: img.scene,
        inTrashedScene: img.inTrashedScene,
        items: [img],
        at: img.at,
      });
    }
  }
  return Array.from(map.values());
}

/** 휴지통 안 이름(슬롯)과 원래 이름 — 씬 휴지통과 같은 표시(원래 이름 + 「삭제 2」 같은 보조 표기). */
function readOriginalNames(projects: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const project of new Set(projects)) {
    try {
      for (const d of trashService.getDeletedScenes(project)) {
        if (d.originalName) out.set(sceneSlotKey({ project, slot: d.name }), d.originalName);
      }
    } catch (e) {
      // 원래 이름을 못 읽으면 휴지통 안 이름만 보인다
    }
  }
  return out;
}

const ExpiredAgentTrashBody = observer(() => {
  const scenes = appState.pendingExpiredAgentScenes;
  const images = appState.pendingExpiredAgentImages;
  // 마운트 때 다시 읽기가 끝났는지 — 끝나기 전에는 그리지 않고 Esc 삼키기도 걸지 않는다
  const [ready, setReady] = useState(false);
  const [originalNames, setOriginalNames] = useState<Map<string, string>>(new Map());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // 영구 삭제 확인(창 안 확인 줄) — 대상 키. null 이면 확인 중이 아님(전역 확인 창은 이 창에 가려진다)
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  // 실패 안내 — 토스트는 이 창 배경막 아래 층이라 창 안에 보인다
  const [failures, setFailures] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    trashService
      .getExpiredAgentTrash()
      .then((fresh) => {
        if (cancelled) return;
        setOriginalNames(
          readOriginalNames([
            ...fresh.scenes.map((s) => s.project),
            ...fresh.images.filter((i) => i.inTrashedScene).map((i) => i.project),
          ]),
        );
        runInAction(() => {
          appState.pendingExpiredAgentScenes = fresh.scenes;
          appState.pendingExpiredAgentImages = fresh.images;
        });
        setReady(true);
      })
      .catch((e) => {
        if (cancelled) return;
        // 다시 읽지 못하면 이번 실행에서는 묻지 않는다(불확실할 때 삭제를 유도하지 않음)
        console.error('에이전트 휴지통 확인 목록을 다시 읽지 못함:', e);
        runInAction(() => {
          appState.pendingExpiredAgentScenes = [];
          appState.pendingExpiredAgentImages = [];
        });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Reset selection when list changes
  useEffect(() => {
    setSelected(new Set());
  }, [scenes.length, images.length]);

  const groups = groupImages(images);
  const rowCount = scenes.length + groups.length;
  const visible = ready && rowCount > 0;

  // ESC·Android 뒤로 가기로 닫지 않는다(만료 프로젝트 창과 같음). 창 안 확인 줄이 떠 있으면 그 확인만 취소. 확인 창 층이라 선점.
  useBackLayer(visible, () => {
    if (pendingDelete) setPendingDelete(null);
  }, { preempt: true });

  if (!visible) return null;

  const now = Date.now();
  const allKeys = [...scenes.map(sceneRowKey), ...groups.map((g) => g.key)];
  const allSelected = selected.size === rowCount && rowCount > 0;
  const slotLabel = (project: string, slot: string) =>
    sceneTrashLabel({ name: slot, originalName: originalNames.get(sceneSlotKey({ project, slot })) });
  const plainName = (project: string, slot: string) => {
    const l = slotLabel(project, slot);
    return `${project} / ${l.base}${l.suffix ? ' ' + l.suffix : ''}`;
  };
  // 이미지 줄의 씬 이름 — 휴지통에 있는 씬이면 휴지통 안 이름(원래 이름 + 보조 표기), 아니면 지금 씬 이름 그대로
  const groupLabel = (g: ImageGroup) =>
    g.inTrashedScene ? slotLabel(g.project, g.scene) : { base: g.scene, suffix: '' };
  const groupPlainName = (g: ImageGroup) => {
    const l = groupLabel(g);
    return `${g.project} / ${l.base}${l.suffix ? ' ' + l.suffix : ''}`;
  };

  const kinds = scenes.length > 0 && groups.length > 0 ? '씬과 이미지' : scenes.length > 0 ? '씬' : '이미지';

  const toggleSelect = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (allSelected) {
      setSelected(new Set());
    } else {
      setSelected(new Set(allKeys));
    }
  };

  /** 다 끝난 씬 줄(keys)·이미지 줄(doneGroups) 을 목록에서 뺀다. 이미지 줄은 keep(실패한 파일)만 남긴다. */
  const removeFromPending = (keys: string[], doneGroups: Set<string> = new Set(), keep: Set<string> = new Set()) => {
    runInAction(() => {
      appState.pendingExpiredAgentScenes = appState.pendingExpiredAgentScenes.filter(
        (s) => !keys.includes(sceneRowKey(s)),
      );
      appState.pendingExpiredAgentImages = appState.pendingExpiredAgentImages.filter(
        (i) => !doneGroups.has(imageGroupKey(i)) || keep.has(sameImage(i)),
      );
    });
    setSelected((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => next.delete(k));
      doneGroups.forEach((k) => next.delete(k));
      return next;
    });
  };

  const handleDelete = async (keys: string[]) => {
    const sceneTargets = scenes.filter((s) => keys.includes(sceneRowKey(s)));
    const groupTargets = groups.filter((g) => keys.includes(g.key));
    const done: string[] = [];
    const failed: string[] = [];
    setDeleting(true);
    // 지우기 직전에 다시 확인한다 — 목록을 읽은 뒤 다른 창에서 그 씬이 정리되거나 미뤄지고, 같은 프로젝트에 같은 이름의 씬이
    // 사람 손으로 휴지통에 들어왔을 수 있다(휴지통 안 이름이 같다). 영구 삭제는 되돌릴 수 없으므로, 지금도 「에이전트가 넣었고
    // 기한이 지난 같은 기록」(프로젝트·휴지통 안 이름·종류·넣은 시각이 같음)인 것만 지운다. 확인하지 못하면 하나도 지우지 않는다.
    // 이미지도 같은 규칙(자리·파일 이름·넣은 시각) — 서비스가 그 폴더의 meta 큐 안에서 표시를 한 번 더 읽어 대조한다.
    const sameRecord = (s: AgentScene) => sceneSlotKey(s) + ':' + s.type + ':' + s.at;
    let still: Set<string>;
    let stillImages: Set<string>;
    try {
      const fresh = await trashService.getExpiredAgentTrash();
      still = new Set(fresh.scenes.map(sameRecord));
      stillImages = new Set(fresh.images.map(sameImage));
    } catch (e: any) {
      setDeleting(false);
      setFailures([`지우기 전에 휴지통을 다시 확인하지 못해 지우지 않았습니다: ${e?.message ?? e}`]);
      return;
    }
    for (const s of sceneTargets) {
      if (!still.has(sameRecord(s))) {
        // 이미 없어졌거나 다른 기록으로 바뀜 — 지우지 않고 목록에서만 뺀다
        done.push(sceneRowKey(s));
        continue;
      }
      try {
        await trashService.permanentlyDeleteScene(s.project, s.slot, s.type);
        done.push(sceneRowKey(s));
      } catch (e: any) {
        failed.push(`「${plainName(s.project, s.slot)}」 영구 삭제에 실패했습니다: ${e?.message ?? e}`);
      }
    }
    const doneGroups = new Set<string>();
    const keep = new Set<string>();
    const imageTargets = groupTargets.flatMap((g) => g.items).filter((i) => stillImages.has(sameImage(i)));
    if (groupTargets.length > 0) {
      if (imageTargets.length === 0) {
        // 전부 그사이 없어졌거나 바뀜 — 지우지 않고 목록에서만 뺀다
        groupTargets.forEach((g) => doneGroups.add(g.key));
      } else {
        try {
          const r = await trashService.permanentlyDeleteExpiredAgentImages(imageTargets);
          groupTargets.forEach((g) => doneGroups.add(g.key));
          const failedByGroup = new Map<string, number>();
          for (const i of r.failed) {
            keep.add(sameImage(i));
            const k = imageGroupKey(i);
            failedByGroup.set(k, (failedByGroup.get(k) ?? 0) + 1);
          }
          for (const g of groupTargets) {
            const n = failedByGroup.get(g.key);
            if (n) failed.push(`「${groupPlainName(g)}」 이미지 ${n}장을 영구 삭제하지 못했습니다.`);
          }
        } catch (e: any) {
          failed.push(`이미지 영구 삭제에 실패했습니다: ${e?.message ?? e}`);
        }
      }
    }
    setDeleting(false);
    setFailures(failed);
    removeFromPending(done, doneGroups, keep);
  };

  // [선택 영구 삭제]·[모두 영구 삭제] → 창 안 확인 1회 → 실행
  const askDelete = (keys: string[]) => {
    if (keys.length === 0) return;
    setFailures([]);
    setPendingDelete(keys);
  };

  const handleDefer = async (keys: string[]) => {
    const sceneTargets = scenes.filter((s) => keys.includes(sceneRowKey(s)));
    const groupTargets = groups.filter((g) => keys.includes(g.key));
    if (sceneTargets.length === 0 && groupTargets.length === 0) return;
    setFailures([]);
    const imageTargets = groupTargets.flatMap((g) => g.items);
    try {
      await trashService.deferAgentTrash({
        ...(sceneTargets.length > 0 ? { scenes: sceneTargets.map((s) => ({ project: s.project, slot: s.slot })) } : {}),
        ...(imageTargets.length > 0
          ? {
              images: imageTargets.map((i) => ({
                project: i.project,
                root: i.root,
                scene: i.scene,
                inTrashedScene: i.inTrashedScene,
                filename: i.filename,
              })),
            }
          : {}),
      });
    } catch (e: any) {
      setFailures([`미루지 못했습니다: ${e?.message ?? e}`]);
      return;
    }
    removeFromPending(
      sceneTargets.map(sceneRowKey),
      new Set(groupTargets.map((g) => g.key)),
    );
  };

  const selectedKeys = Array.from(selected);
  // 창 안 확인 줄의 문구·버튼 라벨 — 삭제 확인 문구 단일 출처. 씬과 이미지가 섞이면 씬 문구 + 이미지 장 수 한 줄.
  const pendingConfirm = (() => {
    if (!pendingDelete) return null;
    const n = scenes.filter((s) => pendingDelete.includes(sceneRowKey(s))).length;
    const m = groups.filter((g) => pendingDelete.includes(g.key)).reduce((sum, g) => sum + g.items.length, 0);
    if (m === 0) return deleteConfirmText({ kind: 'scene', count: n, outcome: 'permanent' });
    if (n === 0) return deleteConfirmText({ kind: 'image', count: m, outcome: 'permanent' });
    return deleteConfirmText({
      kind: 'scene',
      count: n,
      outcome: 'permanent',
      extra: `이미지 ${m}장도 함께 영구 삭제합니다.`,
    });
  })();

  const daysAgo = (at: number) => Math.floor((now - at) / (24 * 60 * 60 * 1000));
  const dateText = (at: number) => (at ? new Date(at).toLocaleDateString() : '알 수 없음');
  const showSections = scenes.length > 0 && groups.length > 0;
  const sectionHead = (text: string, kind: string) =>
    showSections ? (
      <div className="px-2 pt-1 text-xs font-semibold text-faint" data-agent-trash-section={kind}>
        {text}
      </div>
    ) : null;

  return (
    <div
      className="fixed inset-0 flex items-center justify-center confirm-window"
      data-agent-trash-dialog
    >
      <div className="flex flex-col m-4 p-4 rounded-md r-modal shadow-xl bg-[var(--c-zone)] text-default w-[28rem] max-w-[calc(100%-2rem)] max-h-[80%]">
        <div className="text-center text-base font-semibold text-default mb-2">
          에이전트가 휴지통에 넣은 {kinds} 정리
        </div>
        <div className="text-center text-sm text-default mb-3">
          에이전트가 휴지통에 넣은 지 {AGENT_TRASH_RETENTION_DAYS}일이 지난 {kinds}입니다.
          <br />
          영구 삭제하거나 {AGENT_TRASH_RETENTION_DAYS}일 미룰 수 있습니다.
        </div>

        {/* Select all */}
        <label className="flex items-center gap-2 px-2 py-1 cursor-pointer text-default text-sm border-b line-color">
          <input
            type="checkbox"
            className="setting-check"
            checked={allSelected}
            onChange={toggleAll}
          />
          전체 선택 ({selected.size}/{rowCount})
        </label>

        {/* 씬 줄 + 이미지 줄(씬마다 한 줄) */}
        <div className="overflow-y-auto max-h-60 my-2">
          {scenes.length > 0 && sectionHead('씬', 'scene')}
          {scenes.map((s) => {
            const key = sceneRowKey(s);
            const label = slotLabel(s.project, s.slot);
            return (
              <label
                key={key}
                className="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer rounded"
                data-agent-trash-row
              >
                <input
                  type="checkbox"
                  className="setting-check"
                  checked={selected.has(key)}
                  onChange={() => toggleSelect(key)}
                />
                <span className="flex-1 min-w-0 text-sm text-default truncate">
                  {s.project} / {label.base}
                  <TrashNameBadge text={label.suffix} tone="sky" />
                </span>
                <span className="text-xs text-muted flex-none">
                  {dateText(s.at)} ({daysAgo(s.at)}일 경과)
                </span>
              </label>
            );
          })}
          {groups.length > 0 && sectionHead('이미지', 'image')}
          {groups.map((g) => {
            const label = groupLabel(g);
            const notes =
              ` · 이미지 ${g.items.length}장` +
              (g.root === 'inpaints' ? ' · 인페인트 씬' : '') +
              (g.inTrashedScene ? ' · 휴지통에 있는 씬' : '');
            return (
              <label
                key={g.key}
                className="flex items-center gap-2 px-2 py-1.5 hover:bg-gray-100 dark:hover:bg-slate-700 cursor-pointer rounded"
                data-agent-trash-row
                data-agent-trash-image-row
              >
                <input
                  type="checkbox"
                  className="setting-check"
                  checked={selected.has(g.key)}
                  onChange={() => toggleSelect(g.key)}
                />
                <span className="flex-1 min-w-0 text-sm text-default truncate">
                  {g.project} / {label.base}
                  <TrashNameBadge text={label.suffix} tone="sky" />
                  <span className="text-muted">{notes}</span>
                </span>
                <span className="text-xs text-muted flex-none">
                  {dateText(g.at)} ({daysAgo(g.at)}일 경과)
                </span>
              </label>
            );
          })}
        </div>

        {/* 실패 안내(창 안 — 토스트는 이 창에 가려진다) */}
        {failures.length > 0 && (
          <div
            className="mb-2 px-3 py-2 rounded text-sm back-red whitespace-pre-wrap break-words"
            role="alert"
            data-agent-trash-failures
          >
            {failures.join('\n')}
          </div>
        )}

        {pendingDelete ? (
          // 영구 삭제 확인 1회(되돌릴 수 없음) — [영구 삭제] / [취소]
          <div className="flex flex-col gap-2 mt-2" data-agent-trash-confirm>
            <div className="text-center text-sm text-default whitespace-pre-line">
              {pendingConfirm!.text}
            </div>
            <div className="flex gap-2">
              <button
                className={DIALOG_DANGER_BTN + ' flex-1'}
                disabled={deleting}
                onClick={async () => {
                  const keys = pendingDelete;
                  await handleDelete(keys);
                  setPendingDelete(null);
                }}
              >
                {deleting ? '삭제 중…' : pendingConfirm!.confirmText}
              </button>
              <button
                className={DIALOG_SECONDARY_BTN + ' flex-1'}
                disabled={deleting}
                onClick={() => setPendingDelete(null)}
              >
                취소
              </button>
            </div>
          </div>
        ) : (
          /* Action buttons */
          <div className="flex flex-wrap gap-2 mt-2">
            <button
              className={DIALOG_DANGER_BTN + ' flex-1 min-w-[6rem]'}
              disabled={selected.size === 0}
              onClick={() => askDelete(selectedKeys)}
            >
              선택 영구 삭제
            </button>
            <button
              className={DIALOG_DANGER_BTN + ' flex-1 min-w-[6rem]'}
              onClick={() => askDelete(allKeys)}
            >
              모두 영구 삭제
            </button>
            <button
              className={DIALOG_PRIMARY_BTN + ' flex-1 min-w-[6rem]'}
              disabled={selected.size === 0}
              onClick={() => handleDefer(selectedKeys)}
            >
              선택 미루기
            </button>
            <button
              className={DIALOG_PRIMARY_BTN + ' flex-1 min-w-[6rem]'}
              onClick={() => handleDefer(allKeys)}
            >
              모두 미루기
            </button>
          </div>
        )}
      </div>
    </div>
  );
});

/**
 * 만료 프로젝트 목록이 비어 있고 에이전트 확인 목록(씬 또는 이미지)이 있을 때만 본문을 마운트한다(두 창이 동시에 뜨지 않게).
 * 프로젝트 창이 닫히면(목록이 비면) 그때 본문이 마운트되어 목록을 다시 읽는다.
 */
const ExpiredAgentTrashDialog = observer(() => {
  if (appState.pendingExpiredProjects.length > 0) return null;
  if (appState.pendingExpiredAgentScenes.length === 0 && appState.pendingExpiredAgentImages.length === 0) return null;
  return <ExpiredAgentTrashBody />;
});

export default ExpiredAgentTrashDialog;
