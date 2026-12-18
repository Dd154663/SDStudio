import { closeHistoryView } from '../models/historyView';
import { observer } from 'mobx-react-lite';
import { useEffect } from 'react';
import { getSnapshot } from 'mobx-state-tree';
import { Item, Menu, Separator } from 'react-contexify';
// 메뉴가 떠 있는 동안 뒤로 가기·Esc 는 메뉴만 닫는다(닫기 관문, 2026-10-03 U1·X6)
import { contextMenuBackLayer } from './contextMenuBack';
import {
  FaArrowDown,
  FaArrowUp,
  FaExchangeAlt,
  FaExpand,
  FaFolderOpen,
  FaImages,
  FaPortrait,
  FaRedoAlt,
  FaSearchPlus,
  FaShareSquare,
} from 'react-icons/fa';
import { ActionIcon } from './ActionIcon';
import { MenuItemLabel } from './ContextMenuList';
import { AGENT_DELEGATE_TEXT, AgentDelegateHost, startAgentDelegate } from './AgentDelegateFlow';
import { agentDelegate } from '../models/agentDelegate/delegateApp';
import {
  sessionService,
  backend,
  imageService,
  isMobile,
  imageDownloadService,
  imageHistoryService,
  taskQueueService,
} from '../models';
import { appState } from '../models/AppService';
import { dataUriToBase64, deleteImageFiles } from '../models/ImageService';
import { attachedNameOfOutput } from '../models/attachedImageName';
import { attachOutputImagesToShared } from '../models/outputImageAttach';
import type { OutputAttachKind } from '../models/outputImageAttach';
import { setImageFavorites } from '../models/imageStateUndo';
import { IMAGE_RETENTION_DAYS, SCENE_RETENTION_DAYS } from '../models/TrashService';
import {
  batchResultLine,
  DELETE_RESULT_TEXT,
  deleteConfirmText,
  imageCopyResultText,
  imageDeleteScopeLine,
  runTrashDelete,
  sceneDeleteFailureHint,
  shouldSkipImageDeleteConfirm,
  showImageDeleteSkipOption,
} from '../models/deleteFlowRules';
import { createImageWithText, embedJSONInPNG } from '../models/SessionService';
import {
  SceneContextAlt,
  ImageContextAlt,
  StyleContextAlt,
  ContextMenuType,
  genericSceneFromJSON,
  GallaryImageContextAlt,
  GenericScene,
  HistoryImageContextAlt,
  SDJob,
} from '../models/types';
import { oneTimeFlowMap, oneTimeFlows } from '../models/workflows/OneTimeFlows';
import { queueNaiUpscaleImages } from '../models/workflows/NaiUpscaleFlow';
import { extractPromptDataFromBase64 } from '../models/util';
import {
  addScenesToQueue,
  removeScenesFromQueue,
} from '../models/sceneQueueActions';
import {
  assignScenesToSeedGroup,
  createSceneSeedGroup,
  dissolveSceneSeedGroup,
  getSceneSeedGroupInfo,
  listSceneSeedGroups,
  removeScenesFromSeedGroups,
} from '../models/sceneSeedGroups';
import type { SeedGroupScene, SeedGroupSceneKind } from '../models/sceneSeedGroups';
import { openImageAttachFlow } from '../models/i2iBatchFlow';
import { openMaskApplyFlow, openStrengthBatchFlow } from '../models/variantBatchFlow';
import { sceneSelectorHost } from '../models/sceneSelectorHost';
import { recordSceneOrder } from '../models/sceneOrderUndo';
import { editPresetList } from '../models/presetUndo';
import { confirmPresetDelete } from '../models/presetDeleteConfirm';
import { recordScenesCreated, SceneQueueBusyError } from '../models/sceneStructureUndo';
import {
  beginImageDelete,
  beginSceneDelete,
  copyImagesRecorded,
  deleteImageFilesRecorded,
} from '../models/deleteUndo';
import { UNDO_TEXT } from '../models/undoService';
import { suggestFolderCopyName } from '../models/nameInput';
import { editQueueGroups, editSeedGroups } from '../models/sceneFieldUndo';
import {
  assignScenesToQueueGroup,
  createSceneQueueGroup,
  dissolveSceneQueueGroup,
  getSceneQueueGroupInfo,
  listSceneQueueGroups,
  removeScenesFromQueueGroups,
  SCENE_QUEUE_GROUP_TEXT,
} from '../models/sceneQueueGroups';
import {
  copyScenesToProjectFlow,
  defaultSceneCopyDeps,
  sceneCopyTargets,
} from '../models/sceneCopyFlow';

export const AppContextMenu = observer(() => {
  // 선택은 (종류, 이름) 쌍이다 — 변형 탭의 선택으로 같은 이름의 일반 씬을 다루지 않는다
  // (models/sceneSelection.ts, SPEC_GUIDE 드래그 다중 선택 절).
  // 시드 그룹 대상(2026-11-03 — 변형 탭도): 우클릭한 씬의 종류와 같은 종류의 선택만, 선택이 없으면 우클릭한 씬 하나.
  const selectedSeedGroupScenes = (
    type: SeedGroupSceneKind,
    fallback?: GenericScene,
  ): SeedGroupScene[] => {
    const session = appState.curSession;
    if (!session) return [];
    if (appState.selectedSceneCount(type) > 0) {
      return Array.from(appState.selectedScenes)
        .map((name) => session.getScene(type, name))
        .filter((scene): scene is SeedGroupScene => scene !== undefined);
    }
    return fallback?.type === type ? [fallback] : [];
  };
  // 우클릭한 씬과 같은 종류의 선택만 그 종류의 Map 에서 조회한다.
  const selectedScenesLike = (ctxScene: GenericScene): GenericScene[] => {
    const session = appState.curSession;
    if (!session) return [];
    return session
      .getScenes(ctxScene.type)
      .filter((scene) => appState.isSceneSelected(scene));
  };
  // 메뉴 라벨 수: 우클릭한 씬 종류와 일치하는 선택만 센다
  const selCount = appState.selectedSceneCount(appState.contextSceneType);
  // 「AI에게 맡기기」(2026-12-17): 쓸 수 있는 환경인지 한 번 조회한다(줄은 supported 일 때만)
  useEffect(() => {
    void agentDelegate.refresh();
  }, []);

  const configureSceneSeedGroup = async (ctx: SceneContextAlt) => {
    const session = appState.curSession;
    if (!session) return;
    const type: SeedGroupSceneKind = ctx.scene.type;
    const scenes = selectedSeedGroupScenes(type, ctx.scene);
    if (scenes.length < 2) {
      appState.pushMessage(
        `${type === 'inpaint' ? '변형' : '일반'} 씬을 2개 이상 선택한 뒤 실행해 주세요.`,
      );
      return;
    }

    // 그룹·이름표는 탭(씬 종류)별 — 이 탭의 그룹에만 추가할 수 있다
    const groups = listSceneSeedGroups(session, type);
    const choice = await appState.pushDialogAsync({
      type: 'select',
      text: `선택한 ${scenes.length}개 씬의 시드 그룹을 설정합니다.`,
      items: [
        { text: '새 그룹으로 묶기', value: '__new__' },
        ...groups.map((group) => ({
          text: `그룹 ${group.label}에 추가`,
          value: group.id,
        })),
      ],
    });
    if (!choice) return;

    // 만들기·추가 = 한 번의 동작 1항목(U2b — 씬별 그룹 키만, 되돌림 역순)
    const group = editSeedGroups(
      session,
      UNDO_TEXT.seedGroupSet(scenes.length),
      () =>
        choice === '__new__'
          ? createSceneSeedGroup(session, scenes)
          : assignScenesToSeedGroup(session, scenes, choice)
            ? listSceneSeedGroups(session, type).find((item) => item.id === choice)
            : undefined,
      { type },
    );
    if (!group) {
      appState.pushMessage('시드 그룹을 설정하지 못했습니다.');
      return;
    }
    sessionService.markDirty(session.name);
    appState.pushMessage(
      `${scenes.length}개 씬을 시드 그룹 ${group.label}로 설정했습니다.`,
    );
  };

  // ── 예약 그룹(2026-12-14): 시드 그룹과 같은 흐름. 선택한 씬을 이름 없이 묶고, 예약은 예약 버튼 옆 화살표 메뉴에서 ──
  const configureSceneQueueGroup = async (ctx: SceneContextAlt) => {
    const session = appState.curSession;
    if (!session) return;
    const type = ctx.scene.type;
    const scenes = selectedSeedGroupScenes(type, ctx.scene) as GenericScene[];
    if (scenes.length < 2) {
      appState.pushMessage(SCENE_QUEUE_GROUP_TEXT.needTwo(type === 'inpaint'));
      return;
    }
    const groups = listSceneQueueGroups(session, type);
    // 그룹이 하나도 없으면 물을 것이 없다. 바로 묶는다.
    const choice =
      groups.length === 0
        ? '__new__'
        : await appState.pushDialogAsync({
            type: 'select',
            text: SCENE_QUEUE_GROUP_TEXT.ask(scenes.length),
            items: [
              { text: SCENE_QUEUE_GROUP_TEXT.askNew, value: '__new__' },
              ...groups.map((group) => ({
                text: SCENE_QUEUE_GROUP_TEXT.askAdd(group.label),
                value: group.id,
              })),
            ],
          });
    if (!choice || appState.curSession !== session) return;
    const group = editQueueGroups(
      session,
      UNDO_TEXT.queueGroupSet(scenes.length),
      () =>
        choice === '__new__'
          ? createSceneQueueGroup(session, scenes)
          : assignScenesToQueueGroup(session, scenes, choice)
            ? listSceneQueueGroups(session, type).find((item) => item.id === choice)
            : undefined,
      { type },
    );
    if (!group) {
      appState.pushMessage(SCENE_QUEUE_GROUP_TEXT.failed);
      return;
    }
    sessionService.markDirty(session.name);
    appState.pushMessage(SCENE_QUEUE_GROUP_TEXT.done(scenes.length, group.label));
  };

  const removeSceneQueueGroup = (ctx: SceneContextAlt) => {
    const session = appState.curSession;
    if (!session) return;
    const ctxScene = ctx.scene;
    const type = ctxScene.type;
    const selected = selectedSeedGroupScenes(type) as GenericScene[];
    const changed = editQueueGroups(
      session,
      UNDO_TEXT.queueGroupRemove,
      () => {
        if (selected.length > 0) return removeScenesFromQueueGroups(selected);
        const group = getSceneQueueGroupInfo(session, ctxScene);
        return group ? dissolveSceneQueueGroup(session, group.id, type) : 0;
      },
      { type },
    );
    if (changed === 0) {
      appState.pushMessage(SCENE_QUEUE_GROUP_TEXT.nothing);
      return;
    }
    sessionService.markDirty(session.name);
    appState.pushMessage(SCENE_QUEUE_GROUP_TEXT.removed);
  };

  const removeSceneSeedGroup = (ctx: SceneContextAlt) => {
    const session = appState.curSession;
    if (!session) return;
    const ctxScene = ctx.scene;
    const type: SeedGroupSceneKind = ctxScene.type;
    const selected = selectedSeedGroupScenes(type);
    // 해제 = 한 번의 동작 1항목(U2b)
    const changed = editSeedGroups(
      session,
      UNDO_TEXT.seedGroupRemove,
      () => {
        if (selected.length > 0) return removeScenesFromSeedGroups(selected);
        const group = getSceneSeedGroupInfo(session, ctxScene);
        return group ? dissolveSceneSeedGroup(session, group.id, type) : 0;
      },
      { type },
    );
    if (changed === 0) {
      appState.pushMessage('해제할 시드 그룹이 없습니다.');
      return;
    }
    sessionService.markDirty(session.name);
    appState.pushMessage('시드 그룹을 해제했습니다.');
  };

  const duplicateScene = async (ctx: SceneContextAlt) => {
    // 살아있는 씬의 toJSON() 재역직렬화라 null(프리셋 역직렬화 실패)이 나올 수 없다
    const newScene = genericSceneFromJSON(ctx.scene.toJSON())!;
    const session = appState.curSession!;
    // 복제 이름 단일 규칙(2026-11-14 M2 C7) — 「X 복사본」→「X 복사본 (2)」(종전 「X_copy」·「X_copy1」).
    // 생성·변형 탭 공용 한 함수, 겹침 판정 범위는 종전과 같이 같은 종류(type) 씬만
    newScene.name = suggestFolderCopyName(newScene.name, (n) => session.hasScene(newScene.type, n));
    session.addScene(newScene);
    // 되돌리기(U2a): 되돌림 = 휴지통행, 다시 실행 = 휴지통 복원
    recordScenesCreated(session, [newScene], UNDO_TEXT.sceneDuplicate(newScene.name));
  };

  const regenerateSceneFromImages = async (ctx: SceneContextAlt) => {
    const session = appState.curSession;
    if (!session) return;

    const sourceScene = ctx.scene;
    await imageService.refresh(session, sourceScene);
    const files = [...imageService.getOutputs(session, sourceScene)];
    let generationSnapshot;
    if (files.length > 0) {
      try {
        generationSnapshot =
          await taskQueueService.captureGenerationSnapshot();
      } catch (e) {
        appState.pushMessage('생성 설정을 읽지 못해 예약하지 못했습니다.');
        return;
      }
    }

    const regenerated = genericSceneFromJSON(sourceScene.toJSON());
    if (!regenerated) {
      appState.pushMessage('씬을 복제할 수 없습니다.');
      return;
    }

    const baseName = `${sourceScene.name}_regen`;
    let name = baseName;
    let suffix = 2;
    while (session.hasScene(regenerated.type, name)) {
      name = `${baseName}${suffix++}`;
    }
    regenerated.name = name;
    regenerated.imageMap = [];
    regenerated.mains = [];
    session.addScene(regenerated);
    const sourceIndex = session
      .getScenes(sourceScene.type)
      .findIndex((scene) => scene === sourceScene);
    if (sourceIndex >= 0) session.moveScene(regenerated, sourceIndex + 1);
    // 되돌리기(U2a): 씬 생성만 기록 — 아래 예약·복원한 바이브/레퍼런스 파일은 되돌리지 않는다
    // (되돌리면 예약이 남은 씬을 휴지통으로 보내는 일반 씬 삭제와 같다)
    recordScenesCreated(session, [regenerated], UNDO_TEXT.sceneRegenerate(regenerated.name));

    if (files.length === 0) {
      appState.pushMessage(
        `"${regenerated.name}" 씬을 만들었습니다. 재생성할 이미지가 없습니다.`,
      );
      return;
    }

    const sourceDir = imageService.getOutputDir(session, sourceScene);
    const outputDir = imageService.getOutputDir(session, regenerated);
    let queued = 0;
    let skipped = 0;
    let assetWarnings = 0;

    appState.setProgressDialog({
      text: '이미지 생성 설정을 읽는 중...',
      done: 0,
      total: files.length,
    });
    try {
      for (let imageIndex = 0; imageIndex < files.length; imageIndex++) {
        try {
          const image = await imageService.fetchImage(
            `${sourceDir}/${files[imageIndex]}`,
          );
          if (!image) {
            skipped++;
            continue;
          }
          const metadata = await extractPromptDataFromBase64(
            dataUriToBase64(image),
          );
          if (!metadata?.prompt) {
            skipped++;
            continue;
          }

          const vibes = [];
          for (
            let vibeIndex = 0;
            vibeIndex < (metadata.vibes?.length ?? 0);
            vibeIndex++
          ) {
            const vibe = metadata.vibes[vibeIndex];
            const encoded = metadata.vibeImageData?.[vibeIndex];
            if (!encoded) {
              assetWarnings++;
              continue;
            }
            try {
              const filename = `regen-${Date.now()}-${imageIndex}-v${vibeIndex}-${Math.random()
                .toString(36)
                .slice(2)}.png`;
              await imageService.storeEncodedVibeImage(
                session,
                filename,
                encoded,
                vibe.info,
              );
              vibes.push({ ...vibe, path: filename });
            } catch (e) {
              assetWarnings++;
              console.warn('바이브 복원 실패:', e);
            }
          }

          const characterReferences = [];
          for (
            let referenceIndex = 0;
            referenceIndex < (metadata.characterReferences?.length ?? 0);
            referenceIndex++
          ) {
            const reference = metadata.characterReferences[referenceIndex];
            const encoded = metadata.referenceImageData?.[referenceIndex];
            if (!encoded) {
              assetWarnings++;
              continue;
            }
            try {
              const referencePath = await imageService.storeReferenceImage(
                session,
                encoded,
              );
              characterReferences.push({
                ...reference,
                path: referencePath,
                enabled: true,
              });
            } catch (e) {
              assetWarnings++;
              console.warn('캐릭터 레퍼런스 복원 실패:', e);
            }
          }

          const job: SDJob = {
            type: 'sd',
            cfgRescale: metadata.cfgRescale ?? 0,
            steps: metadata.steps ?? 28,
            promptGuidance: metadata.promptGuidance ?? 5,
            prompt: { type: 'text', text: metadata.prompt },
            sampling: metadata.sampling || 'k_euler_ancestral',
            uc: metadata.uc || '',
            characterPrompts: (metadata.characterPrompts || []).map(
              (prompt) => ({
                ...prompt,
                prompt: { type: 'text', text: prompt.prompt || '' },
                uc: prompt.uc || '',
              }),
            ),
            useCoords: !!metadata.useCoords,
            legacyPromptConditioning: !!metadata.legacyPromptConditioning,
            normalizeStrength: metadata.normalizeStrength ?? true,
            varietyPlus: !!metadata.varietyPlus,
            deliberateEulerAncestralBug:
              !!metadata.deliberateEulerAncestralBug,
            characterReferences,
            noiseSchedule: metadata.noiseSchedule || 'karras',
            backend: metadata.backend ? { ...metadata.backend } : { type: 'NAI' },
            vibes,
            seed: undefined,
            overrideResolution: metadata.resolution,
          };
          await taskQueueService.addTask(
            {
              session,
              job,
              outputPath: outputDir,
              scene: regenerated,
              generationSnapshot,
            },
            1,
          );
          queued++;
        } catch (e) {
          skipped++;
          console.error(
            '씬 이미지 설정 재생성 준비 실패:',
            files[imageIndex],
            e,
          );
        } finally {
          appState.setProgressDialog({
            text: '이미지 생성 설정을 읽는 중...',
            done: imageIndex + 1,
            total: files.length,
          });
        }
      }
    } finally {
      appState.setProgressDialog(undefined);
    }

    const result = [`${queued}장 예약됨`];
    if (skipped > 0) result.push(`${skipped}장 정보 없음/읽기 실패`);
    if (assetWarnings > 0)
      result.push(`참조 자료 ${assetWarnings}개 제외`);
    appState.pushMessage(
      `"${regenerated.name}" 씬 생성 · ${result.join(' · ')}`,
    );
  };
  const moveSceneFront = (ctx: SceneContextAlt) => {
    const curSession = appState.curSession;
    if (!curSession) return;
    recordSceneOrder(curSession, ctx.scene.type, UNDO_TEXT.sceneMoveFront, () =>
      curSession.moveScene(ctx.scene, 0),
    );
  };
  const moveSceneBack = (ctx: SceneContextAlt) => {
    const curSession = appState.curSession;
    if (!curSession) return;
    // 맨 뒤 = 그 씬 종류 목록의 마지막(예전엔 변형 씬도 일반 씬 수 기준이라 어긋났다 — 2026-11-01 A3)
    const last = curSession.getScenes(ctx.scene.type).length - 1;
    recordSceneOrder(curSession, ctx.scene.type, UNDO_TEXT.sceneMoveBack, () =>
      curSession.moveScene(ctx.scene, last),
    );
  };
  const copySceneToProject = async (ctx: SceneContextAlt) => {
    await copyScenesToProject([ctx.scene]);
  };

  // 다른 프로젝트로 씬 복사 — 공용 흐름(models/sceneCopyFlow.ts, 대량 작업 메뉴와 같은 흐름, 2026-11-16 M5 a)
  const copyScenesToProject = async (scenes: GenericScene[]) => {
    const session = appState.curSession;
    if (!session || scenes.length === 0) return;
    const deps = defaultSceneCopyDeps();
    // 숨김 씬 템플릿 제외 (씬 템플릿 개편 2026-07-18)
    const targets = sceneCopyTargets(deps, session.name);
    if (!targets) return;
    await copyScenesToProjectFlow(deps, {
      scenes,
      targets,
      // 이미지·첨부 파일 원본 = 흐름 시작 때의 프로젝트
      sourceSession: session,
    });
  };

  const handleSceneItemClick = ({ id, props }: any) => {
    const ctx = props.ctx as SceneContextAlt;
    if (id === 'edit-prompt') {
      sessionService.dispatchEvent(
        new CustomEvent('open-scene-editor', {
          detail: { scene: ctx.scene, tabIndex: 0 },
        }),
      );
    } else if (id === 'edit-combination') {
      sessionService.dispatchEvent(
        new CustomEvent('open-scene-editor', {
          detail: { scene: ctx.scene, tabIndex: 1 },
        }),
      );
    } else if (id === 'ai-delegate') {
      // 씬 하나만(여러 씬을 고른 메뉴에는 줄이 없다). 생성·변형 탭 공용 — 종류는 우클릭한 씬에서
      void startAgentDelegate({ kind: 'scene', sceneType: ctx.scene.type, name: ctx.scene.name });
    } else if (id === 'duplicate') {
      duplicateScene(ctx);
    } else if (id === 'regenerate-scene') {
      regenerateSceneFromImages(ctx);
    } else if (id === 'copy-to-project') {
      if (appState.selectedSceneCount(ctx.scene.type) > 1) {
        const selectedScenes = selectedScenesLike(ctx.scene);
        if (selectedScenes.length > 0) {
          copyScenesToProject(selectedScenes);
          return;
        }
      }
      copySceneToProject(ctx);
    } else if (id === 'change-resolution') {
      // 삭제·복사와 같은 규칙: 같은 종류의 선택이 2개 이상이면 선택한 씬 전부, 아니면 이 씬 하나
      const selectedScenes =
        appState.selectedSceneCount(ctx.scene.type) > 1
          ? selectedScenesLike(ctx.scene)
          : [];
      appState.changeResolutionOfScenes(
        selectedScenes.length > 0 ? selectedScenes : [ctx.scene],
      );
    } else if (
      id === 'variant-attach-image' ||
      id === 'variant-apply-mask' ||
      id === 'variant-strength'
    ) {
      // 변형 씬 일괄 작업(2026-10-04 P2~P4) — 해상도 변경과 같은 규칙: 같은 종류의 선택이 2개 이상이면 선택한 씬 전부,
      // 아니면 이 씬 하나. 씬 선택 창은 건너뛰고(이미 고름), 이미지·마스크 원본 고르기는 변형 탭의 씬 선택 창을 빌린다.
      if (ctx.scene.type !== 'inpaint') return;
      const selectedScenes =
        appState.selectedSceneCount(ctx.scene.type) > 1 ? selectedScenesLike(ctx.scene) : [];
      const targets = selectedScenes.length > 0 ? selectedScenes : [ctx.scene];
      const host =
        sceneSelectorHost('inpaint') ??
        ((item) => {
          if (item) appState.pushMessage('씬 선택 창을 열 수 없습니다. 변형 탭에서 다시 시도해 주세요.');
        });
      if (id === 'variant-attach-image') openImageAttachFlow('inpaint', host, targets);
      else if (id === 'variant-apply-mask') openMaskApplyFlow('inpaint', host, targets);
      else void openStrengthBatchFlow('inpaint', host, targets);
    } else if (id === 'move-front') {
      moveSceneFront(ctx);
    } else if (id === 'move-back') {
      moveSceneBack(ctx);
    } else if (id === 'delete') {
      const selectedCount = appState.selectedSceneCount(ctx.scene.type);
      if (selectedCount > 1) {
        appState.pushDialog({
          type: 'confirm',
          ...deleteConfirmText({
            kind: ctx.scene.type === 'inpaint' ? 'inpaintScene' : 'scene',
            count: selectedCount,
            outcome: { trashDays: SCENE_RETENTION_DAYS },
          }),
          callback: async () => {
            const session = appState.curSession;
            if (!session) return;
            // 우클릭한 씬과 같은 종류의 Map 에서만 대상을 찾는다. 이름만으로
            // scenes→inpaints 순으로 찾으면 변형 탭의 삭제가 같은 이름의 일반 씬을 지운다.
            // 휴지통 이동에 실패한 씬은 그대로 남는다(2026-10-02 S1) — 건수·이름을 알린다.
            // 실제로 옮긴 씬 전부 = 되돌리기 1항목(U4, 되돌림은 역순으로 원래 이름·자리)
            const failedNames: string[] = [];
            // 예약이 남아 보내지 않은 씬(파일 문제가 아님 — 안내 문구를 따로)
            let queueBusy = 0;
            const targets = selectedScenesLike(ctx.scene);
            const rec = beginSceneDelete(session);
            for (const scene of targets) {
              try {
                await rec.trash(scene);
                // 다른 창 잠금 등으로 조용히 돌아온 경우도 실패로 센다
                if (session.hasScene(scene.type, scene.name)) failedNames.push(scene.name);
              } catch (e) {
                if (e instanceof SceneQueueBusyError) queueBusy++;
                else console.error('씬 휴지통 이동 실패:', scene.name, e);
                failedNames.push(scene.name);
              }
            }
            rec.commit();
            appState.clearSceneSelection();
            if (failedNames.length > 0) {
              appState.pushDialog({
                type: 'yes-only',
                text:
                  `${targets.length - failedNames.length}개를 휴지통으로 옮겼습니다.\n` +
                  `옮기지 못해 남겨 둔 씬 ${failedNames.length}개: ${failedNames.slice(0, 5).join(', ')}${failedNames.length > 5 ? ' 외' : ''}\n` +
                  sceneDeleteFailureHint(failedNames.length, queueBusy),
              });
            }
          },
        });
      } else {
        appState.pushDialog({
          type: 'confirm',
          ...deleteConfirmText({
            kind: ctx.scene.type === 'inpaint' ? 'inpaintScene' : 'scene',
            name: ctx.scene.name,
            outcome: { trashDays: SCENE_RETENTION_DAYS },
          }),
          callback: async () => {
            const session = appState.curSession!;
            // 잠금으로 조용히 돌아와 씬이 남아 있어도 실패로 알린다(SPEC §8, X4). 옮겼으면 되돌리기 기록(U4)
            const rec = beginSceneDelete(session);
            const outcome = await runTrashDelete({
              remove: () => rec.trash(ctx.scene),
              stillExists: () => session.hasScene(ctx.scene.type, ctx.scene.name),
            });
            rec.commit();
            if (outcome.kind === 'error') {
              appState.pushMessage(outcome.message || '씬을 휴지통으로 옮기지 못했습니다.');
            } else if (outcome.kind === 'still-present') {
              appState.pushMessage(DELETE_RESULT_TEXT.sceneStillPresent);
            }
          },
        });
      }
    } else if (id === 'delete-all-selected-images') {
      deleteAllImagesFromSelected(false, ctx.scene);
    } else if (id === 'delete-all-selected-images-except-fav') {
      deleteAllImagesFromSelected(true, ctx.scene);
    } else if (id === 'queue-add-all-or-selected') {
      const session = appState.curSession;
      if (session) {
        addScenesToQueue(
          session,
          ctx.scene.type,
          appState.selectedSceneCount(ctx.scene.type) > 0,
        );
      }
    } else if (id === 'queue-remove-all-or-selected') {
      const session = appState.curSession;
      if (session) {
        removeScenesFromQueue(
          session,
          ctx.scene.type,
          appState.selectedSceneCount(ctx.scene.type) > 0,
        );
      }
    } else if (id === 'seed-group-set') {
      void configureSceneSeedGroup(ctx);
    } else if (id === 'seed-group-remove') {
      removeSceneSeedGroup(ctx);
    } else if (id === 'queue-group-set') {
      void configureSceneQueueGroup(ctx);
    } else if (id === 'queue-group-remove') {
      removeSceneQueueGroup(ctx);
    }
  };
  const deleteAllImagesFromSelected = async (
    excludeFav: boolean,
    ctxScene: GenericScene,
  ) => {
    const session = appState.curSession;
    if (!session) return;
    if (appState.selectedSceneCount(ctxScene.type) === 0) {
      appState.pushMessage('선택된 씬이 없습니다.');
      return;
    }

    // 대상 수집 헬퍼 — 확인 다이얼로그용 미리보기와 실제 삭제 시점 재계산에
    // 같은 로직을 쓴다(클릭 시점 스냅샷을 실행까지 들고 가면 다이얼로그가 떠
    // 있는 동안 생성된 이미지가 목록 갱신에서 빠져 화면에 남는 간헐 버그).
    const collectTargets = () => {
      const scenes: { scene: any; paths: string[] }[] = [];
      let totalImages = 0;
      for (const scene of selectedScenesLike(ctxScene)) {
        if (!scene.imageMap || scene.imageMap.length === 0) continue;

        const dir = imageService.getOutputDir(session, scene);
        let paths = scene.imageMap.map((img: string) => dir + '/' + img);

        if (excludeFav && scene.mains) {
          const favs = new Set(scene.mains);
          paths = paths.filter((p: string) => {
            const filename = p.split('/').pop()!;
            return !favs.has(filename);
          });
        }

        if (paths.length > 0) {
          scenes.push({ scene, paths });
          totalImages += paths.length;
        }
      }
      return { scenes, totalImages };
    };

    const preview = collectTargets();
    if (preview.totalImages === 0) {
      appState.pushMessage('삭제할 이미지가 없습니다.');
      return;
    }

    const doBatchDelete = async () => {
      // 실행 시점 재계산 — 확인 다이얼로그 대기 중 생성분까지 반영.
      const { scenes, totalImages } = collectTargets();
      appState.setProgressDialog({ text: '이미지 삭제 중...', done: 0, total: scenes.length });
      let done = 0;
      let failed = 0;
      // 여러 씬 일괄 삭제 = 되돌리기 1항목(U4)
      const rec = beginImageDelete(session);
      try {
        for (const { scene, paths } of scenes) {
          try {
            // 씬마다 토스트가 쌓이지 않게 공용 알림은 끄고 아래에서 한 번에 알린다(X13)
            failed += (await rec.delete(scene, paths, { notify: false })).failed.length;
          } catch (e) {
            console.error('이미지 삭제 실패:', e);
            failed += paths.length;
          }
          appState.setProgressDialog({ text: '이미지 삭제 중...', done: ++done, total: scenes.length });
        }
      } finally {
        rec.commit();
        appState.setProgressDialog(undefined);
      }
      const ok = Math.max(0, totalImages - failed);
      appState.pushMessage(
        failed > 0
          ? `${scenes.length}개 씬 이미지 ${batchResultLine(ok, failed)}장. 실패한 이미지는 잠시 후 다시 시도해 주세요.`
          : `${scenes.length}개 씬에서 ${ok}장의 이미지를 삭제했습니다.`,
      );
    };
    // 여러 씬 일괄 삭제도 이미지 삭제 — 「다시 묻지 않음」 체크박스·설정 존중(v5.4.0 범위, deleteFlowRules)
    if (shouldSkipImageDeleteConfirm(appState.skipImageDeleteConfirm, preview.totalImages)) {
      await doBatchDelete();
      return;
    }
    appState.pushDialog({
      type: 'confirm',
      ...deleteConfirmText({
        kind: 'image',
        count: preview.totalImages,
        outcome: { trashDays: IMAGE_RETENTION_DAYS },
        extra: imageDeleteScopeLine({ sceneCount: preview.scenes.length, excludeFav }),
      }),
      showSkipConfirm: showImageDeleteSkipOption(preview.totalImages),
      callback: doBatchDelete,
    });
  };
  const duplicateImage = async (ctx: GallaryImageContextAlt) => {
    if (!ctx.scene) return;
    // 원본 확장자 보존·같은 ms 이름 충돌 없음(E9 — copyImageFilesInto), 만든 파일만 되돌리기 기록(U4)
    const r = await copyImagesRecorded(appState.curSession!, ctx.scene, ctx.path, 'duplicate');
    appState.pushDialog({
      type: 'yes-only',
      text: imageCopyResultText('복제', r.created.length, r.failed.length),
    });
  };
  const copyImage = (ctx: GallaryImageContextAlt) => {
    appState.pushDialog({
      type: 'dropdown',
      text: '이미지를 어디에 복사할까요?',
      items: Array.from(appState.curSession!.scenes.keys()).map((key) => ({
        text: key,
        value: key,
      })),
      callback: async (value) => {
        if (!value) return;

        const scene = appState.curSession!.scenes.get(value);
        if (!scene) {
          return;
        }

        // 원본 확장자 보존(.png 고정이던 결함)·같은 ms 이름 충돌 없음(E9), 만든 파일만 되돌리기 기록(U4)
        const r = await copyImagesRecorded(appState.curSession!, scene, ctx.path, 'copy');
        appState.pushDialog({
          type: 'yes-only',
          text: imageCopyResultText('복사', r.created.length, r.failed.length),
        });
      },
    });
  };
  const clipboardImage = async (ctx: GallaryImageContextAlt) => {
    await backend.copyImageToClipboard(ctx.path[0]);
  };
  const favImage = (ctx: GallaryImageContextAlt) => {
    if (!ctx.scene) return;
    // 창 간 동기화 헬퍼(읽기 전용 미러): 소유 창 위임 + 로컬 반영. 한 번의 메뉴 = 되돌리기 1항목(U3a, 단일·선택 여러 장 공용)
    setImageFavorites(
      appState.curSession!,
      ctx.scene,
      ctx.path.map((p) => p.split('/').pop()!),
      'toggle',
    );
  };
  const deleteImg = async (ctx: GallaryImageContextAlt) => {
    const doDelete = async () => {
      // 되돌리기 기록(U4) — 휴지통 이동·실패 알림은 deleteImageFiles 와 같다
      if (ctx.scene) await deleteImageFilesRecorded(appState.curSession!, ctx.path, ctx.scene);
      else await deleteImageFiles(appState.curSession!, ctx.path, ctx.scene);
    };
    // 「다시 묻지 않음」은 장수와 무관하게 적용 — 단일·여러 장(선택 모드 우클릭) 모두 체크박스·설정 존중(deleteFlowRules)
    const count = ctx.path.length;
    if (shouldSkipImageDeleteConfirm(appState.skipImageDeleteConfirm, count)) {
      await doDelete();
      return;
    }
    appState.pushDialog({
      type: 'confirm',
      ...deleteConfirmText({
        kind: 'image',
        count: count > 1 ? count : undefined,
        outcome: { trashDays: IMAGE_RETENTION_DAYS },
      }),
      showSkipConfirm: showImageDeleteSkipOption(count),
      callback: doDelete,
    });
  };
  const downloadImage = async (ctx: GallaryImageContextAlt) => {
    if (!ctx.scene) return;
    // 플랫폼 분기(모바일 = 다운로드 폴더 복사, PC = 저장 폴더·파일명 규칙)는 서비스 한 곳(2026-11-19)
    await imageDownloadService.downloadImages(
      appState.curSession!,
      ctx.scene,
      ctx.path,
      appState.getAppliedCharacterPreset(),
    );
  };
  const upscaleImages = async (ctx: GallaryImageContextAlt) => {
    const session = appState.curSession;
    if (!session || !ctx.scene) return;
    await queueNaiUpscaleImages(session, ctx.path.map((path) => ({ scene: ctx.scene!, path })));
  };
  const transformImage = async (ctx: GallaryImageContextAlt) => {
    const items = oneTimeFlows.map((x) => ({
      text: x.text,
      value: x.text,
    }));
    const menu = await appState.pushDialogAsync({
      text: '이미지 변형 방법을 선택하세요',
      type: 'select',
      items: items,
    });
    if (!menu) return;
    const menuItem = oneTimeFlowMap.get(menu)!;
    const input = menuItem.getInput
      ? await menuItem.getInput(appState.curSession!)
      : undefined;
    for (const p of ctx.path) {
      let image = await imageService.fetchImage(p);
      image = dataUriToBase64(image!);
      const job = await extractPromptDataFromBase64(image);
      menuItem.handler(
        appState.curSession!,
        ctx.scene!,
        image,
        undefined,
        job,
        input,
      );
    }
  };
  const saveImageAsGlobalPreset = async (ctx: any) => {
    const path = Array.isArray(ctx.path) ? ctx.path[0] : ctx.path;
    if (!path) return;
    await appState.saveImageAsGlobalPreset(path);
  };
  const saveImageToArtistLibrary = async (ctx: any) => {
    const path = Array.isArray(ctx.path) ? ctx.path[0] : ctx.path;
    if (!path) return;
    await appState.saveImageToArtistLibrary(path);
  };
  // 파일 탐색기에서 열기 (데스크톱 전용 — 메뉴 항목도 !isMobile 게이트).
  // showFile 은 저장소 상대경로를 받아 OS 탐색기에서 해당 파일을 선택해 보여준다.
  const revealImageInExplorer = async (path: string | undefined) => {
    if (!path) return;
    try {
      await backend.showFile(path);
    } catch (e: any) {
      appState.pushMessage(e.message || '파일 탐색기 열기에 실패했습니다.');
    }
  };
  // 이미지 편집(외부 편집기, PC 전용 — 메뉴 항목도 !isMobile 게이트, 2026-11-22). 상세 보기 「이미지 편집」 버튼과 같은
  // 동작(편집기 열기 → 감시 시작). 열기 실패는 알림 한 줄.
  const openImageInEditor = async (path: string | undefined) => {
    if (!path) return;
    try {
      await backend.openImageEditor(path);
    } catch (e: any) {
      appState.pushMessage(e?.message || '이미지 편집기를 열지 못했습니다.', 'error');
      return;
    }
    backend.watchImage(path).catch(() => {});
  };
  // 생성 설정 적용(PC·모바일, 2026-11-22) — 상세 보기 「생성 설정 적용」과 같은 창(ExternalImageView, appState.openExternalImage).
  const openImageSettings = async (path: string | undefined, scene?: GenericScene) => {
    if (!path) return;
    let image: string | null | undefined;
    try {
      image = await imageService.fetchImage(path);
    } catch {
      image = undefined;
    }
    if (!image) {
      appState.pushMessage('이미지를 읽지 못했습니다.', 'error');
      return;
    }
    appState.openExternalImage(dataUriToBase64(image), scene);
  };
  // 생성 이미지를 공용 설정의 캐릭터 레퍼런스·바이브에 추가(2026-12-11 — outputImageAttach, PC·모바일). 잠금·순차 생성 중이면
  // 붙이지 않고 사유를 알린다. 붙는 곳은 지금 열린 프로젝트(히스토리의 다른 프로젝트 이미지도 지금 프로젝트에 붙는다).
  const attachImagesToShared = async (kind: OutputAttachKind, paths: (string | undefined)[], sceneName?: string) => {
    const session = appState.curSession;
    const out = await attachOutputImagesToShared(
      session,
      kind,
      paths.filter((p): p is string => !!p),
      // 항목에 원래 이름을 적는다(에이전트 읽기의 source) — 씬을 알면 「씬 이름/파일 이름」
      { isCurrent: (s) => appState.curSession === s, nameOf: (p) => attachedNameOfOutput(sceneName, p) },
    );
    appState.pushMessage(out.message, out.ok ? undefined : 'error');
  };
  // 그리드에서 고른 이미지 메뉴(여러 장일 수 있음)는 한 장일 때만 이 두 항목을 보인다.
  const singleGalleryPath = ({ props }: any): boolean =>
    Array.isArray(props?.ctx?.path) && props.ctx.path.length === 1;
  const handleImageItemClick = ({ id, props }: any) => {
    const ctx2: GallaryImageContextAlt = {
      ...props.ctx,
      type: 'gallary_image',
      path: [props.ctx.path],
    };
    if (id === 'duplicate') {
      duplicateImage(ctx2);
    } else if (id === 'copy') {
      copyImage(ctx2);
    } else if (id === 'clipboard') {
      clipboardImage(ctx2);
    } else if (id === 'fav') {
      favImage(ctx2);
    } else if (id === 'delete') {
      deleteImg(ctx2);
    } else if (id === 'download') {
      downloadImage(ctx2);
    } else if (id === 'upscale') {
      upscaleImages(ctx2).catch(() => appState.pushMessage('업스케일 예약 실패'));
    } else if (id === 'save-global') {
      saveImageAsGlobalPreset(ctx2);
    } else if (id === 'save-artist') {
      saveImageToArtistLibrary(ctx2);
    } else if (id === 'reveal') {
      revealImageInExplorer(ctx2.path[0]);
    } else if (id === 'image-edit') {
      openImageInEditor(ctx2.path[0]);
    } else if (id === 'image-settings') {
      openImageSettings(ctx2.path[0], ctx2.scene);
    } else if (id === 'attach-reference') {
      attachImagesToShared('reference', ctx2.path, ctx2.scene?.name);
    } else if (id === 'attach-vibe') {
      attachImagesToShared('vibe', ctx2.path, ctx2.scene?.name);
    }
  };
  const handleImageItemClick2 = ({ id, props }: any) => {
    if (id === 'open-grid') {
      // 씬 목록 이미지 뷰에서 연 메뉴만 이 항목이 보인다(ctx.openGrid 가 있을 때 — 아래 Menu 의 hidden)
      props.ctx.openGrid?.();
    } else if (id === 'duplicate') {
      duplicateImage(props.ctx);
    } else if (id === 'copy') {
      copyImage(props.ctx);
    } else if (id === 'clipboard') {
      clipboardImage(props.ctx);
    } else if (id === 'fav') {
      favImage(props.ctx);
    } else if (id === 'delete') {
      deleteImg(props.ctx);
    } else if (id === 'transform') {
      transformImage(props.ctx);
    } else if (id === 'upscale') {
      upscaleImages(props.ctx).catch(() => appState.pushMessage('업스케일 예약 실패'));
    } else if (id === 'download') {
      downloadImage(props.ctx);
    } else if (id === 'save-global') {
      saveImageAsGlobalPreset(props.ctx);
    } else if (id === 'save-artist') {
      saveImageToArtistLibrary(props.ctx);
    } else if (id === 'reveal') {
      revealImageInExplorer(props.ctx.path?.[0]);
    } else if (id === 'image-edit') {
      if (props.ctx.path?.length === 1) openImageInEditor(props.ctx.path[0]);
    } else if (id === 'image-settings') {
      if (props.ctx.path?.length === 1) openImageSettings(props.ctx.path[0], props.ctx.scene);
    } else if (id === 'attach-reference') {
      attachImagesToShared('reference', props.ctx.path ?? [], props.ctx.scene?.name);
    } else if (id === 'attach-vibe') {
      attachImagesToShared('vibe', props.ctx.path ?? [], props.ctx.scene?.name);
    }
  };
  const exportStyle = async (ctx: StyleContextAlt) => {
    await appState.exportPreset(appState.curSession!, ctx.preset);
  };
  const deleteStyle = async (ctx: StyleContextAlt) => {
    // 「최소 1개」 검사는 확인 창 전에 한다 — 확인을 누른 뒤에야 거절당하지 않게(X9)
    const before = appState.curSession?.presets.get(ctx.preset.type) ?? [];
    if (before.length <= 1) {
      appState.pushMessage('그림체는 최소 한 개 이상이어야 합니다');
      return;
    }
    // 그림체는 휴지통이 없다 — Enter 무시(2026-10-03 E1). editPresetList 기록으로 되돌리기 가능(2026-11-15).
    // 「이번 세션에서 다시 묻지 않음」(2026-11-22) — 사전 세팅 줄의 삭제 버튼과 같은 플래그
    confirmPresetDelete({ kind: 'style', name: ctx.preset.name }, () => {
      const curSession = appState.curSession;
      const presets = curSession?.presets.get(ctx.preset.type) ?? [];
      // 확인 창이 떠 있는 동안 다른 곳에서 지워졌을 수 있어 한 번 더 본다
      if (presets.length <= 1) {
        appState.pushMessage('그림체는 최소 한 개 이상이어야 합니다');
        return;
      }
      // 되돌리기(U3b) — 같은 객체를 원래 자리로(대표 이미지 파일은 지우지 않으므로 그대로)
      editPresetList(curSession, UNDO_TEXT.presetRemove([ctx.preset.name]), () =>
        curSession!.removePreset(ctx.preset.type, ctx.preset.name),
      );
    });
  };
  const editStyle = async (ctx: StyleContextAlt) => {
    sessionService.styleEdit(ctx.preset, ctx.container);
  };
  // ── 히스토리 사이드바 이미지 메뉴 ──
  // 히스토리는 타 프로젝트 항목이 있을 수 있어 curSession 대신 resolve()로 세션/씬을 얻는다.
  // (비활성 세션의 mains 토글 등도 ResourceSyncService가 자동 저장)
  const historyDownloadImage = async (ctx: HistoryImageContextAlt) => {
    // 모바일은 서비스가 원본 씬을 찾지 않고 바로 다운로드 폴더로 복사한다(종전 동작 그대로)
    await imageDownloadService.downloadHistoryImage(ctx.entry.path, async () => {
      const resolved = await imageHistoryService.resolve(ctx.entry);
      if (!resolved) return null;
      const { session, scene } = resolved;
      const characterPreset =
        session === appState.curSession
          ? appState.getAppliedCharacterPreset()
          : undefined;
      return { session, scene, characterPreset };
    });
  };
  const historyDeleteImage = async (ctx: HistoryImageContextAlt) => {
    const resolved = await imageHistoryService.resolve(ctx.entry);
    if (!resolved) return;
    const { session, scene } = resolved;
    const doDelete = async () => {
      // 그 이미지의 프로젝트 스택에 되돌리기 기록(U4 — 히스토리 항목은 되살리지 않음, 1차)
      await deleteImageFilesRecorded(session, [ctx.entry.path], scene);
      imageHistoryService.remove(ctx.entry.id);
    };
    if (shouldSkipImageDeleteConfirm(appState.skipImageDeleteConfirm, 1)) {
      await doDelete();
      return;
    }
    appState.pushDialog({
      type: 'confirm',
      ...deleteConfirmText({ kind: 'image', outcome: { trashDays: IMAGE_RETENTION_DAYS } }),
      showSkipConfirm: showImageDeleteSkipOption(1),
      callback: doDelete,
    });
  };
  const historyUpscaleImage = async (ctx: HistoryImageContextAlt) => {
    const resolved = await imageHistoryService.resolve(ctx.entry);
    if (!resolved) return;
    await queueNaiUpscaleImages(resolved.session, [{ scene: resolved.scene, path: ctx.entry.path }]);
  };
  const handleHistoryItemClick = ({ id, props }: any) => {
    const ctx = props.ctx as HistoryImageContextAlt;
    if (id === 'goto-scene' || id === 'open-grid') {
      // 히스토리 「크게 보기」 창에서 연 메뉴면 그 창을 먼저 닫는다(씬 목록·그리드가 그 창에 가려지거나 그리드 단축키가 막히지 않게 — 패널 메뉴면 아무 일 없음)
      closeHistoryView();
      imageHistoryService.navigateTo(ctx.entry, { openGrid: id === 'open-grid' });
    } else if (id === 'fav') {
      imageHistoryService.toggleFavorite(ctx.entry);
    } else if (id === 'download') {
      historyDownloadImage(ctx);
    } else if (id === 'upscale') {
      historyUpscaleImage(ctx).catch(() => appState.pushMessage('업스케일 예약 실패'));
    } else if (id === 'delete') {
      historyDeleteImage(ctx);
    } else if (id === 'reveal') {
      revealImageInExplorer(ctx.entry.path);
    } else if (id === 'image-edit') {
      openImageInEditor(ctx.entry.path);
    } else if (id === 'image-settings') {
      historyImageSettings(ctx);
    } else if (id === 'attach-reference') {
      attachImagesToShared('reference', [ctx.entry.path], ctx.entry.sceneName);
    } else if (id === 'attach-vibe') {
      attachImagesToShared('vibe', [ctx.entry.path], ctx.entry.sceneName);
    } else if (id === 'save-global') {
      // 그리드·이미지 메뉴와 같은 함수(appState.saveImageAsGlobalPreset 경유)
      saveImageAsGlobalPreset({ path: ctx.entry.path });
    }
  };
  // 히스토리 항목은 다른 프로젝트 것일 수 있다 — 씬 맥락은 지금 프로젝트의 씬일 때만 넘긴다(창의 적용 대상 = 지금 프로젝트).
  const historyImageSettings = async (ctx: HistoryImageContextAlt) => {
    let scene: GenericScene | undefined;
    try {
      const resolved = await imageHistoryService.resolve(ctx.entry);
      if (resolved && resolved.session === appState.curSession) scene = resolved.scene;
    } catch {
      scene = undefined;
    }
    await openImageSettings(ctx.entry.path, scene);
  };
  const handleStyleItemClick = ({ id, props }: any) => {
    if (id === 'export') {
      exportStyle(props.ctx as StyleContextAlt);
    } else if (id === 'delete') {
      deleteStyle(props.ctx as StyleContextAlt);
    } else if (id === 'edit') {
      editStyle(props.ctx as StyleContextAlt);
    } else if (id === 'to-global') {
      const ctx = props.ctx as StyleContextAlt;
      appState.exportPresetToGlobal(ctx.session, ctx.preset);
    }
  };
  // 줄 앞 아이콘(2026-11-18 우클릭 메뉴 정비): 사전(<ActionIcon>) 우선, 없으면 다른 화면에서 같은 기능에 쓰는 아이콘,
  // 그것도 없으면 빈 칸(MenuItemLabel 이 같은 폭을 비워 글자 시작을 맞춘다). 크기 14px. 글자·순서·동작·조건 불변.
  // 생성·변형 탭은 같은 씬 메뉴(ContextMenuType.Scene)를 쓰므로 아이콘도 같다.
  const I = 14;
  return (
    <>
      <Menu id={ContextMenuType.Scene} onVisibilityChange={contextMenuBackLayer(ContextMenuType.Scene)}>
        <Item id="edit-prompt" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<ActionIcon id="edit" size={I} />}>씬 편집기로</MenuItemLabel>
        </Item>
        <Item id="edit-combination" onClick={handleSceneItemClick}>
          {/* 씬 빠른 수정 창의 「전체 조합 에디터 열기」 버튼과 같은 아이콘 */}
          <MenuItemLabel icon={<FaExpand size={I} />}>조합 에디터로</MenuItemLabel>
        </Item>
        {/* AI에게 맡기기(2026-12-17): 씬 하나에만 — 같은 종류의 선택이 둘 이상이면 감춘다(복사·해상도의 「여러 씬」 기준과 같음) */}
        {agentDelegate.supported && selCount <= 1 && (
          <Item id="ai-delegate" onClick={handleSceneItemClick}>
            <MenuItemLabel icon={<ActionIcon id="agent" size={I} />}>{AGENT_DELEGATE_TEXT.menu}</MenuItemLabel>
          </Item>
        )}
        <Separator />
        <Item id="queue-add-all-or-selected" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<ActionIcon id="queue-add" size={I} />}>
            {selCount > 0
              ? `선택한 씬 예약 추가 (${selCount})`
              : '모든 씬 예약 추가'}
          </MenuItemLabel>
        </Item>
        <Item id="queue-remove-all-or-selected" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<ActionIcon id="queue-remove" size={I} />}>
            {selCount > 0
              ? `선택한 씬 예약 제거 (${selCount})`
              : '모든 씬 예약 제거'}
          </MenuItemLabel>
        </Item>
        <Separator />
        <Item id="duplicate" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<ActionIcon id="duplicate" size={I} />}>해당 씬 복제</MenuItemLabel>
        </Item>
        <Item id="regenerate-scene" onClick={handleSceneItemClick}>
          {/* FaRedo 는 사전 redo(다시 실행) — 같은 계열의 다른 모양으로 구분 */}
          <MenuItemLabel icon={<FaRedoAlt size={I} />}>씬 재생성 (이미지별 설정)</MenuItemLabel>
        </Item>
        <Item id="copy-to-project" onClick={handleSceneItemClick}>
          {/* 이미지 그리드 「다른 씬으로 복사」와 같은 아이콘 */}
          <MenuItemLabel icon={<FaShareSquare size={I} />}>
            {selCount > 1
              ? `선택한 씬(${selCount}) 복사`
              : '다른 프로젝트로 씬 복사'}
          </MenuItemLabel>
        </Item>
        <Item id="move-front" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<FaArrowUp size={I} />}>해당 씬 맨 위로</MenuItemLabel>
        </Item>
        <Item id="move-back" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<FaArrowDown size={I} />}>해당 씬 맨 뒤로</MenuItemLabel>
        </Item>
        <Item id="change-resolution" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<ActionIcon id="change-resolution" size={I} />}>
            {selCount > 1
              ? `선택한 씬(${selCount}) 해상도 변경`
              : '해당 씬 해상도 변경'}
          </MenuItemLabel>
        </Item>
        {/* 변형 탭 전용 일괄 작업(2026-10-04 P2~P4) — 대량 작업 메뉴와 같은 흐름에 이미 고른 씬을 넘긴다.
            대량 작업 메뉴는 글자(이모지 접두) 항목이라 같은 기능의 아이콘이 없다 → 빈 칸 */}
        {appState.contextSceneType === 'inpaint' && (
          <Item id="variant-attach-image" onClick={handleSceneItemClick}>
            <MenuItemLabel>
              {selCount > 1 ? `선택한 씬(${selCount})에 이미지 첨부` : '해당 씬에 이미지 첨부'}
            </MenuItemLabel>
          </Item>
        )}
        {appState.contextSceneType === 'inpaint' && (
          <Item id="variant-apply-mask" onClick={handleSceneItemClick}>
            <MenuItemLabel>
              {selCount > 1 ? `선택한 씬(${selCount})에 인페인트 마스크 적용` : '해당 씬에 인페인트 마스크 적용'}
            </MenuItemLabel>
          </Item>
        )}
        {appState.contextSceneType === 'inpaint' && (
          <Item id="variant-strength" onClick={handleSceneItemClick}>
            <MenuItemLabel>
              {selCount > 1 ? `선택한 씬(${selCount}) 강도·노이즈 변경` : '해당 씬 강도·노이즈 변경'}
            </MenuItemLabel>
          </Item>
        )}
        <Separator />
        {/* 시드 그룹은 다른 화면에도 아이콘이 없다 → 빈 칸 */}
        {selCount > 1 && (
          <Item id="seed-group-set" onClick={handleSceneItemClick}>
            <MenuItemLabel>선택한 씬 시드 그룹 설정 ({selCount})</MenuItemLabel>
          </Item>
        )}
        <Item id="seed-group-remove" onClick={handleSceneItemClick}>
          <MenuItemLabel>
            {selCount > 0
              ? '선택한 씬을 시드 그룹에서 제외'
              : '현재 시드 그룹 해제'}
          </MenuItemLabel>
        </Item>
        {/* 예약 그룹(2026-12-14): 시드 그룹과 같은 두 줄. 예약은 예약 버튼 옆 화살표 메뉴에서 */}
        {selCount > 1 && (
          <Item id="queue-group-set" onClick={handleSceneItemClick}>
            <MenuItemLabel>{SCENE_QUEUE_GROUP_TEXT.menuSet(selCount)}</MenuItemLabel>
          </Item>
        )}
        <Item id="queue-group-remove" onClick={handleSceneItemClick}>
          <MenuItemLabel>
            {selCount > 0
              ? SCENE_QUEUE_GROUP_TEXT.menuRemoveSelected
              : SCENE_QUEUE_GROUP_TEXT.menuDissolve}
          </MenuItemLabel>
        </Item>
        <Separator />
        <Item id="delete" onClick={handleSceneItemClick}>
          <MenuItemLabel icon={<ActionIcon id="delete" size={I} />}>
            {selCount > 1
              ? `선택한 씬(${selCount}) 삭제`
              : '해당 씬 삭제'}
          </MenuItemLabel>
        </Item>
        <Separator />
        {/* 이미지 모두 삭제 두 줄 = 빈 칸 — 빗자루(empty-image-trash)는 「삭제 이미지 일괄 비우기」 뜻이라
            휴지통으로 옮기는 이 동작과 헷갈리고, 한 줄에만 붙이면 두 줄이 다른 동작처럼 보인다 */}
        <Item id="delete-all-selected-images" onClick={handleSceneItemClick}>
          <MenuItemLabel>선택한 씬 이미지 모두 삭제</MenuItemLabel>
        </Item>
        <Item id="delete-all-selected-images-except-fav" onClick={handleSceneItemClick}>
          <MenuItemLabel>선택한 씬 이미지 모두 삭제 (즐겨찾기 제외)</MenuItemLabel>
        </Item>
      </Menu>
      <AgentDelegateHost />
      <Menu id={ContextMenuType.GallaryImage} onVisibilityChange={contextMenuBackLayer(ContextMenuType.GallaryImage)}>
        {/* 씬 목록 이미지 뷰에서 연 메뉴에만(2026-11-26 — 칸 누름이 상세 보기로 바뀌어 그리드 열기가 이리로). 글자는 히스토리 메뉴와 같게,
            자리도 히스토리처럼 위쪽. 그리드 안에서 연 같은 메뉴에는 ctx.openGrid 가 없어 가려진다 */}
        <Item id="open-grid" onClick={handleImageItemClick2} hidden={(p) => typeof p?.props?.ctx?.openGrid !== 'function'}>
          {/* 같은 기능의 아이콘이 없다 → 빈 칸(히스토리 메뉴와 같음) */}
          <MenuItemLabel>이미지 그리드에서 보기</MenuItemLabel>
        </Item>
        <Item id="download" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<ActionIcon id="download" size={I} />}>이미지 다운로드</MenuItemLabel>
        </Item>
        <Item id="fav" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<ActionIcon id="favorite" size={I} />}>즐겨찾기 토글</MenuItemLabel>
        </Item>
        <Item id="transform" onClick={handleImageItemClick2}>
          {/* 이미지 상세 V2 칸의 변형(플러그인) 버튼과 같은 아이콘 */}
          <MenuItemLabel icon={<FaExchangeAlt size={I} />}>이미지 변형</MenuItemLabel>
        </Item>
        <Item id="upscale" onClick={handleImageItemClick2}>
          {/* 이미지 상세 V2 칸의 업스케일 버튼과 같은 아이콘 */}
          <MenuItemLabel icon={<FaSearchPlus size={I} />}>업스케일 ×2 (Anlas)</MenuItemLabel>
        </Item>
        <Item id="delete" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<ActionIcon id="delete" size={I} />}>해당 이미지 삭제</MenuItemLabel>
        </Item>
        <Item id="duplicate" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<ActionIcon id="duplicate" size={I} />}>해당 이미지 복제</MenuItemLabel>
        </Item>
        <Item id="copy" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<FaShareSquare size={I} />}>다른 씬으로 이미지 복사</MenuItemLabel>
        </Item>
        {!isMobile && (
          <Item id="clipboard" onClick={handleImageItemClick2}>
            <MenuItemLabel icon={<ActionIcon id="copy" size={I} />}>클립보드로 이미지 복사</MenuItemLabel>
          </Item>
        )}
        {!isMobile && (
          <Item id="reveal" onClick={handleImageItemClick2}>
            <MenuItemLabel icon={<FaFolderOpen size={I} />}>파일 탐색기에서 열기</MenuItemLabel>
          </Item>
        )}
        {/* 이미지 편집(PC)·생성 설정 적용 — 한 장만 골랐을 때만(2026-11-22) */}
        {!isMobile && (
          <Item id="image-edit" onClick={handleImageItemClick2} hidden={(p) => !singleGalleryPath(p)}>
            <MenuItemLabel icon={<ActionIcon id="edit" size={I} />}>이미지 편집</MenuItemLabel>
          </Item>
        )}
        <Item id="image-settings" onClick={handleImageItemClick2} hidden={(p) => !singleGalleryPath(p)}>
          <MenuItemLabel icon={<ActionIcon id="gen-settings" size={I} />}>생성 설정 적용</MenuItemLabel>
        </Item>
        {/* 공용 설정의 레퍼런스·바이브에 추가(2026-12-11) — 여러 장을 골랐으면 한 번에. 세 이미지 메뉴 공통·같은 자리 */}
        <Item id="attach-reference" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<FaPortrait size={I} />}>캐릭터 레퍼런스에 추가</MenuItemLabel>
        </Item>
        <Item id="attach-vibe" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<FaImages size={I} />}>바이브에 추가</MenuItemLabel>
        </Item>
        <Separator />
        <Item id="save-global" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<ActionIcon id="copy-to-global" size={I} />}>글로벌 프리셋으로 복사</MenuItemLabel>
        </Item>
        <Item id="save-artist" onClick={handleImageItemClick2}>
          <MenuItemLabel icon={<ActionIcon id="artist" size={I} />}>작가 라이브러리에 저장</MenuItemLabel>
        </Item>
      </Menu>
      <Menu id={ContextMenuType.Image} onVisibilityChange={contextMenuBackLayer(ContextMenuType.Image)}>
        <Item id="upscale" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<FaSearchPlus size={I} />}>업스케일 ×2 (Anlas)</MenuItemLabel>
        </Item>
        <Item id="download" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<ActionIcon id="download" size={I} />}>이미지 다운로드</MenuItemLabel>
        </Item>
        <Item id="fav" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<ActionIcon id="favorite" size={I} />}>즐겨찾기 토글</MenuItemLabel>
        </Item>
        <Item id="duplicate" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<ActionIcon id="duplicate" size={I} />}>해당 이미지 복제</MenuItemLabel>
        </Item>
        <Item id="copy" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<FaShareSquare size={I} />}>다른 씬으로 이미지 복사</MenuItemLabel>
        </Item>
        {!isMobile && (
          <Item id="clipboard" onClick={handleImageItemClick}>
            <MenuItemLabel icon={<ActionIcon id="copy" size={I} />}>클립보드로 이미지 복사</MenuItemLabel>
          </Item>
        )}
        {!isMobile && (
          <Item id="reveal" onClick={handleImageItemClick}>
            <MenuItemLabel icon={<FaFolderOpen size={I} />}>파일 탐색기에서 열기</MenuItemLabel>
          </Item>
        )}
        {!isMobile && (
          <Item id="image-edit" onClick={handleImageItemClick}>
            <MenuItemLabel icon={<ActionIcon id="edit" size={I} />}>이미지 편집</MenuItemLabel>
          </Item>
        )}
        <Item id="image-settings" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<ActionIcon id="gen-settings" size={I} />}>생성 설정 적용</MenuItemLabel>
        </Item>
        <Item id="attach-reference" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<FaPortrait size={I} />}>캐릭터 레퍼런스에 추가</MenuItemLabel>
        </Item>
        <Item id="attach-vibe" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<FaImages size={I} />}>바이브에 추가</MenuItemLabel>
        </Item>
        <Separator />
        <Item id="save-global" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<ActionIcon id="copy-to-global" size={I} />}>글로벌 프리셋으로 복사</MenuItemLabel>
        </Item>
        <Item id="save-artist" onClick={handleImageItemClick}>
          <MenuItemLabel icon={<ActionIcon id="artist" size={I} />}>작가 라이브러리에 저장</MenuItemLabel>
        </Item>
      </Menu>
      <Menu id={ContextMenuType.HistoryImage} onVisibilityChange={contextMenuBackLayer(ContextMenuType.HistoryImage)}>
        <Item id="upscale" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<FaSearchPlus size={I} />}>업스케일 ×2 (Anlas)</MenuItemLabel>
        </Item>
        <Item id="goto-scene" onClick={handleHistoryItemClick}>
          {/* 사전 scene-find = 「씬 위치로 이동」(그 씬 자리로) */}
          <MenuItemLabel icon={<ActionIcon id="scene-find" size={I} />}>해당 씬으로 이동</MenuItemLabel>
        </Item>
        <Item id="open-grid" onClick={handleHistoryItemClick}>
          {/* 같은 기능의 아이콘이 없다 → 빈 칸 */}
          <MenuItemLabel>이미지 그리드에서 보기</MenuItemLabel>
        </Item>
        <Item id="fav" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<ActionIcon id="favorite" size={I} />}>즐겨찾기 토글</MenuItemLabel>
        </Item>
        <Item id="download" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<ActionIcon id="download" size={I} />}>이미지 다운로드</MenuItemLabel>
        </Item>
        {!isMobile && (
          <Item id="reveal" onClick={handleHistoryItemClick}>
            <MenuItemLabel icon={<FaFolderOpen size={I} />}>파일 탐색기에서 열기</MenuItemLabel>
          </Item>
        )}
        {!isMobile && (
          <Item id="image-edit" onClick={handleHistoryItemClick}>
            <MenuItemLabel icon={<ActionIcon id="edit" size={I} />}>이미지 편집</MenuItemLabel>
          </Item>
        )}
        <Item id="image-settings" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<ActionIcon id="gen-settings" size={I} />}>생성 설정 적용</MenuItemLabel>
        </Item>
        <Item id="attach-reference" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<FaPortrait size={I} />}>캐릭터 레퍼런스에 추가</MenuItemLabel>
        </Item>
        <Item id="attach-vibe" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<FaImages size={I} />}>바이브에 추가</MenuItemLabel>
        </Item>
        <Separator />
        {/* 그리드·이미지 메뉴와 같은 항목·자리(「생성 설정 적용」 뒤 구분선 다음, 2026-11-22). PC·모바일 공통 */}
        <Item id="save-global" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<ActionIcon id="copy-to-global" size={I} />}>글로벌 프리셋으로 복사</MenuItemLabel>
        </Item>
        <Separator />
        <Item id="delete" onClick={handleHistoryItemClick}>
          <MenuItemLabel icon={<ActionIcon id="delete" size={I} />}>해당 이미지 삭제</MenuItemLabel>
        </Item>
      </Menu>
      <Menu id={ContextMenuType.Style} onVisibilityChange={contextMenuBackLayer(ContextMenuType.Style)}>
        <Item id="export" onClick={handleStyleItemClick}>
          <MenuItemLabel icon={<ActionIcon id="export" size={I} />}>해당 그림체 내보내기</MenuItemLabel>
        </Item>
        <Item id="to-global" onClick={handleStyleItemClick}>
          <MenuItemLabel icon={<ActionIcon id="copy-to-global" size={I} />}>글로벌로 복사</MenuItemLabel>
        </Item>
        <Item id="edit" onClick={handleStyleItemClick}>
          <MenuItemLabel icon={<ActionIcon id="edit" size={I} />}>해당 그림체 편집</MenuItemLabel>
        </Item>
        <Item id="delete" onClick={handleStyleItemClick}>
          <MenuItemLabel icon={<ActionIcon id="delete" size={I} />}>해당 그림체 삭제</MenuItemLabel>
        </Item>
      </Menu>
    </>
  );
});
