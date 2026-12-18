// AI 에이전트 A3 파트 5 — 확인 모드(ask)의 답 문구와 확인 창의 글 만들기. 순수 TypeScript(앱 상태·확인 창을 모른다).
//
// 순서(agentEndpoint.callEndpointAction): 관문 ask → 정의의 preview(같은 검증·개정 번호 대조·작성 방식 검사, 고치지 않음)
//   → 거부면 사람에게 묻지 않고 그 거부를 그대로 → 통과면 그 결과로 이 파일의 글을 만들어 확인 실행기(ctx.confirm)에 넘김
//   → 「허용」이면 run(모든 검증을 다시 한다). 그 밖의 답은 아래 문구로 답하고 아무것도 바꾸지 않는다.
// 확인 창을 실제로 띄우는 곳은 이 폴더 밖(models/agentConfirmApp.ts).
// 프로젝트 안의 글(프롬프트)은 확인 창에서 글자로만 보인다(ConfirmWindow 가 text 를 React 글자 노드로 그린다 — HTML 해석 없음).

import { AGENT_CONFIRM_TIMEOUT_MS } from '../../../shared/agentPreview';

/** 확인 대기 시간(초) — 문구용 */
export const AGENT_CONFIRM_TIMEOUT_SEC = Math.round(AGENT_CONFIRM_TIMEOUT_MS / 1000);

// ── 답의 문구(모델이 읽음) ──

export const CONFIRM_DENIED =
  '사용자가 SDStudio의 확인 창에서 거부했습니다. 아무것도 바뀌지 않았습니다. 같은 요청을 되풀이하지 말고 사용자에게 어떻게 할지 물어보세요.';

export function confirmTimeoutText(seconds: number = AGENT_CONFIRM_TIMEOUT_SEC): string {
  return `사용자가 ${seconds}초 안에 답하지 않아 실행하지 않았습니다(아무것도 바뀌지 않음). 사용자에게 SDStudio 창의 확인 창에 답해 달라고 알려 주세요.`;
}

export const CONFIRM_BUSY =
  'SDStudio에 다른 창(확인 창·진행 창 또는 다른 에이전트 확인)이 열려 있어 물어볼 수 없었습니다. 아무것도 바뀌지 않았습니다. 잠시 뒤 다시 시도하세요.';

export const CONFIRM_CANCELLED = '호출이 취소되어 실행하지 않았습니다(아무것도 바뀌지 않음).';

/** 확인 실행기가 연결돼 있지 않을 때(테스트·실행기 없음) — 확인 없이 실행하지 않는다. */
export const CONFIRM_UNAVAILABLE =
  '지금 권한 모드가 「확인」인데 이 창에서는 확인 창을 띄울 수 없어 실행하지 않았습니다(아무것도 바뀌지 않음). SDStudio의 문제일 수 있으니 사용자에게 알려 주세요.';

// ── 확인 창의 글 ──

export const CONFIRM_TEXT = {
  head: '연결된 도구(에이전트)가 다음을 하려고 합니다.',
  allow: '허용',
  deny: '거부',
  noChange: '바뀌는 칸이 없습니다(새 값이 지금 값과 같음).',
  foot: (seconds: number) =>
    `허용하면 바로 편집하고, 되돌리기 한 번으로 돌아갑니다. ${seconds}초 안에 답하지 않으면 거부됩니다.`,
  /** scene_rename 이 둘 이상일 때 줄 끝에 덧붙임(끝 문장의 「되돌리기 한 번」은 이름 변경 하나 기준) */
  renameEach: '· 이름은 하나씩 차례로 바뀌고(이미지 폴더도 옮겨짐), 되돌리기도 이름 변경마다 한 번씩입니다.',
} as const;

/** 바뀔 내용 줄 수 상한(scene_prompt_edit·preset_edit·scene_slots_edit) — 넘으면 「외 N건」 */
export const CONFIRM_LINES_MAX = 5;
/** 한 줄의 전·후 글 각각의 글자 수 상한 — 넘으면 말줄임 */
export const CONFIRM_VALUE_MAX = 28;
/** 「더함·뺌」으로 보여 줄 구획(쉼표로 나눈 말) 수 상한 — 넘으면 「외 N개」 */
export const CONFIRM_SEGMENTS_MAX = 4;
/** 바뀐 곳 앞뒤로 보여 줄 문맥 글자 수 */
export const CONFIRM_CONTEXT_CHARS = 10;
/** 넣을 말(prompt_insert)·대상 이름의 글자 수 상한 */
export const CONFIRM_NAME_MAX = 40;

/** 줄바꿈·연속 공백을 한 칸으로, 길면 끝을 말줄임(…). 글자 그대로(이스케이프·해석 없음). */
export function clipText(value: string, max: number): string {
  const flat = value.replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : flat;
}

function valueOf(v: unknown): string {
  if (typeof v === 'boolean') return v ? '켬' : '끔';
  if (typeof v !== 'string') return '';
  const t = clipText(v, CONFIRM_VALUE_MAX);
  return t ? `「${t}」` : '(빈 칸)';
}

const num = (v: unknown) => (typeof v === 'number' ? v + 1 : '?');

const flat = (v: string) => v.replace(/\s+/g, ' ').trim();

/** 쉼표·줄바꿈으로 나눈 구획(앞뒤 공백 제거, 빈 구획 제외) — 프롬프트의 태그 단위 */
function segmentsOf(text: string): string[] {
  return text
    .split(/[,\n]/)
    .map((x) => flat(x))
    .filter((x) => x.length > 0);
}

/** a 에는 있고 b 에는 없는 구획(같은 구획이 여러 번이면 개수만큼 — 다중집합 차) */
function segmentsOnlyIn(a: readonly string[], b: readonly string[]): string[] {
  const left: Record<string, number> = Object.create(null);
  for (const x of b) left[x] = (left[x] ?? 0) + 1;
  return a.filter((x) => {
    if ((left[x] ?? 0) > 0) {
      left[x] -= 1;
      return false;
    }
    return true;
  });
}

function segmentList(items: readonly string[]): string {
  const shown = items.slice(0, CONFIRM_SEGMENTS_MAX).map((x) => `「${clipText(x, CONFIRM_VALUE_MAX)}」`);
  const rest = items.length - shown.length;
  return shown.join(', ') + (rest > 0 ? ` 외 ${rest}개` : '');
}

/** 바뀐 곳만 앞뒤 문맥과 함께 — 앞뒤로 같은 부분을 걷어 낸다(문장형 글·구획 안의 고침) */
function focusedChange(before: string, after: string): string {
  const b = Array.from(before);
  const a = Array.from(after);
  let pre = 0;
  while (pre < b.length && pre < a.length && b[pre] === a[pre]) pre += 1;
  let suf = 0;
  while (suf < b.length - pre && suf < a.length - pre && b[b.length - 1 - suf] === a[a.length - 1 - suf]) suf += 1;
  const left = b.slice(Math.max(0, pre - CONFIRM_CONTEXT_CHARS), pre).join('');
  const right = b.slice(b.length - suf, b.length - suf + CONFIRM_CONTEXT_CHARS).join('');
  const lead = pre > CONFIRM_CONTEXT_CHARS ? '…' : '';
  const tail = suf > CONFIRM_CONTEXT_CHARS ? '…' : '';
  const show = (mid: string[]) => `「${lead}${left}${clipText(mid.join(''), CONFIRM_VALUE_MAX)}${right}${tail}」`;
  return `${show(b.slice(pre, b.length - suf))} → ${show(a.slice(pre, a.length - suf))}`;
}

/**
 * 글 한 칸의 전 → 후를 **바뀐 부분이 보이게** 적는다(2026-11-30 실기 지적: 긴 글은 앞머리만 잘라 보여 주면 전·후가 똑같아 보인다).
 *   · 태그가 더해지거나 빠진 경우(가장 흔함): 「뺌 …」·「더함 …」
 *   · 구획은 같고 순서·띄어쓰기만 다른 경우: 그렇게 적는다
 *   · 그 밖(구획 안을 고침·문장형 글): 바뀐 곳과 앞뒤 문맥
 */
export function describeTextChange(beforeRaw: string, afterRaw: string): string {
  const before = flat(beforeRaw);
  const after = flat(afterRaw);
  if (!before) return `(빈 칸) → ${valueOf(afterRaw)}`;
  if (!after) return `${valueOf(beforeRaw)} → (빈 칸)`;
  const segB = segmentsOf(before);
  const segA = segmentsOf(after);
  const removed = segmentsOnlyIn(segB, segA);
  const added = segmentsOnlyIn(segA, segB);
  if (removed.length === 0 && added.length === 0) {
    return before === after ? '줄바꿈·띄어쓰기만 바뀜' : '순서·쉼표·띄어쓰기만 바뀜';
  }
  // 구획 하나를 통째로 갈아 끼운 것처럼 보여도 실제로는 긴 구획(문장) 안의 작은 고침일 수 있다 — 그때는 바뀐 곳을 보여 준다
  const longPair =
    removed.length === 1 &&
    added.length === 1 &&
    (Array.from(removed[0]).length > CONFIRM_VALUE_MAX || Array.from(added[0]).length > CONFIRM_VALUE_MAX);
  if (longPair) return focusedChange(before, after);
  // 구획 하나를 다른 하나로 바꾼 것은 「전 → 후」가 읽기 쉽다
  if (removed.length === 1 && added.length === 1) return `「${removed[0]}」 → 「${added[0]}」`;
  return [removed.length > 0 ? `뺌 ${segmentList(removed)}` : '', added.length > 0 ? `더함 ${segmentList(added)}` : '']
    .filter((x) => x)
    .join(' / ');
}

function changeOf(before: unknown, after: unknown): string {
  if (typeof before === 'string' && typeof after === 'string') return describeTextChange(before, after);
  return `${valueOf(before)} → ${valueOf(after)}`;
}

/** scene_prompt_edit 미리보기의 changes[] 한 항목 → 「대상」 */
function sceneTargetOf(c: any): string {
  const scene = `「${clipText(String(c?.name ?? ''), CONFIRM_NAME_MAX)}」${c?.type === 'inpaint' ? '(변형)' : ''}`;
  const pieceAt = `${num(c?.column)}번째 열 ${num(c?.row)}번째 조각`;
  switch (c?.target) {
    case 'piece_prompt':
      return `${scene} ${pieceAt}`;
    case 'piece_enabled':
      return `${scene} ${pieceAt} 켬끔`;
    case 'piece_character':
      return `${scene} ${pieceAt}의 캐릭터 ${num(c?.index)} 덧붙임`;
    case 'scene_negative':
      return `${scene} 씬 네거티브`;
    case 'character_prompt':
      return `${scene} 캐릭터 ${num(c?.index)} 프롬프트`;
    case 'character_negative':
      return `${scene} 캐릭터 ${num(c?.index)} 네거티브`;
    case 'scene_character_negative':
      return `${scene} 캐릭터 공통 네거티브`;
    case 'preset_field':
      return `${scene} 사전 세팅 ${clipText(String(c?.field ?? ''), CONFIRM_NAME_MAX)}`;
    default:
      return scene;
  }
}

/** preset_edit 미리보기의 changes[] 한 항목 → 「대상」 */
function presetTargetOf(c: any): string {
  const label = clipText(String(c?.label ?? c?.field ?? ''), CONFIRM_NAME_MAX);
  const owner = c?.source === 'shared' ? '공용 설정' : c?.source === 'session' ? '' : '사전 세팅';
  const head = owner ? `${owner} ${label}` : label;
  if (typeof c?.index !== 'number') return head;
  return `${head} ${c.index + 1}번 ${c?.part === 'uc' ? '네거티브' : '프롬프트'}`;
}

function changeLines(changes: unknown, targetOf: (c: any) => string): string[] {
  const list = Array.isArray(changes) ? changes.filter((c) => c && c.changed !== false) : [];
  if (list.length === 0) return [CONFIRM_TEXT.noChange];
  const shown = list.slice(0, CONFIRM_LINES_MAX).map((c) => `· ${targetOf(c)} — ${changeOf(c.before, c.after)}`);
  return list.length > CONFIRM_LINES_MAX ? shown.concat([`· 외 ${list.length - CONFIRM_LINES_MAX}건`]) : shown;
}

/** preset_edit — 글 칸 줄 + 기본 캐릭터 순서를 바꾸면 한 줄(빈 곳 메우기 1차 character_order) */
function presetEditLines(p: any): string[] {
  // 공용 설정의 시드(seed — 2026-12-06)를 바꾸면 한 줄(순서 줄과 같이 덧붙임)
  const seed = p?.seed?.changed === true ? [`· 공용 설정 시드 — ${p.seed.after === null ? '비움' : String(p.seed.after)}`] : [];
  // 샘플링 칸(settings — 묶음 4)은 바뀌는 칸마다 한 줄, 새 씬 해상도는 한 줄
  const settings = (Array.isArray(p?.settings) ? p.settings : [])
    .filter((c: any) => c && c.changed === true)
    .map((c: any) => `· ${clipText(String(c.label ?? c.field ?? ''), CONFIRM_NAME_MAX)} — ${String(c.before)} → ${String(c.after)}`);
  const nsr = p?.newSceneResolution;
  const newScene =
    nsr?.changed === true
      ? [`· 새 씬 해상도 — ${String(nsr.after?.width ?? '')}x${String(nsr.after?.height ?? '')}(${String(nsr.after?.preset ?? '')})`]
      : [];
  const note = typeof p?.settingsNote === 'string' && p.settingsNote ? [`· ${p.settingsNote}`] : [];
  // 기본 캐릭터 목록 쓰기(characters — 묶음 6)는 한 줄(더함·뺌·고침 수와 순서)
  const ch = p?.characters;
  const chars =
    ch?.changed === true
      ? [`· 기본 캐릭터 목록 — 더함 ${Number(ch.added) || 0}·뺌 ${Number(ch.removed) || 0}·고침 ${Number(ch.edited) || 0}${ch.reordered === true ? '·순서 바꿈' : ''}`]
      : [];
  const order = (p?.characterOrder?.changed === true ? ['· 기본 캐릭터 순서 바꾸기'] : []).concat(chars, seed, settings, newScene, note);
  const texts = Array.isArray(p?.changes) ? p.changes.filter((c: any) => c && c.changed !== false) : [];
  if (texts.length === 0 && order.length > 0) return order;
  return changeLines(p?.changes, presetTargetOf).concat(texts.length > 0 ? order : []);
}

function batchLines(p: any): string[] {
  const insert = p?.insert ?? {};
  const where = insert.position === 'prepend' ? '앞' : '뒤';
  const slot =
    insert.slot === 'new-column'
      ? `새 열(${where}에 추가)`
      : insert.slot === 'column'
        ? `${num(insert.column)}번째 열 조각의 ${where}에`
        : `모든 조각의 ${where}에`;
  const scenes = Array.isArray(p?.scenes) ? p.scenes.length : 0;
  const lines = [
    `· 넣을 말: 「${clipText(String(insert.text ?? ''), CONFIRM_NAME_MAX)}」`,
    `· 자리: ${slot}`,
    `· 대상 씬: ${scenes}개`,
  ];
  return typeof p?.summary === 'string' && p.summary ? lines.concat([`· ${p.summary}`]) : lines;
}

/** scene_slots_edit 미리보기의 ops[] 한 항목 → 사람이 읽는 줄(번호는 1부터, 연산 직전의 자리) */
function comboOpLine(v: any): string {
  const at = `${num(v?.column)}번째 열 ${num(v?.row)}번째 조각`;
  const pieceText = typeof v?.piece === 'string' ? `(${valueOf(v.piece)})` : '';
  const newText = typeof v?.text === 'string' && v.text ? ` ${valueOf(v.text)}` : ' (빈 조각)';
  switch (v?.op) {
    case 'create_first_piece':
      return '빈 조합에 첫 조각 만들기';
    case 'add_column':
      return `새 열(${num(v?.column)}번째)에 조각 추가${newText}`;
    case 'add_piece':
      return `${num(v?.column)}번째 열에 조각 추가${newText}`;
    case 'duplicate_piece':
      return `${at} 복제${pieceText}`;
    case 'move_piece':
      return `${at}${pieceText}을 ${num(v?.to_column)}번째 열 ${num(v?.to_row)}번째 자리로 이동`;
    case 'remove_piece':
      return `${at} 삭제${pieceText}`;
    case 'rename_piece': {
      const next = typeof v?.piece_name === 'string' ? v.piece_name.trim() : '';
      const before = typeof v?.name_before === 'string' && v.name_before ? `「${clipText(v.name_before, CONFIRM_VALUE_MAX)}」` : '(이름 없음)';
      return `${at} 이름 ${before} → ${next ? `「${clipText(next, CONFIRM_VALUE_MAX)}」` : '(이름 없음)'}`;
    }
    case 'add_character_slot':
      return `${at}${pieceText}에 캐릭터 칸 추가`;
    case 'remove_character_slot':
      return `${at}${pieceText}의 캐릭터 칸 ${num(v?.index)} 삭제${typeof v?.character === 'string' ? `(${valueOf(v.character)})` : ''}`;
    default:
      return String(v?.op ?? '');
  }
}

function comboLines(p: any): string[] {
  const list = Array.isArray(p?.ops) ? p.ops.filter((v: any) => v && v.changed !== false) : [];
  const first = p?.firstPieceCreated === true && !list.some((v: any) => v.op === 'create_first_piece');
  const lines = (first ? ['빈 조합에 첫 조각 만들기'] : []).concat(list.map(comboOpLine)).map((l: string) => `· ${l}`);
  if (lines.length === 0) return [CONFIRM_TEXT.noChange];
  const shown = lines.slice(0, CONFIRM_LINES_MAX);
  return lines.length > CONFIRM_LINES_MAX ? shown.concat([`· 외 ${lines.length - CONFIRM_LINES_MAX}건`]) : shown;
}

const sceneNameOf = (v: unknown) => `「${clipText(String(v ?? ''), CONFIRM_NAME_MAX)}」`;

function capLines(lines: readonly string[]): string[] {
  if (lines.length === 0) return [CONFIRM_TEXT.noChange];
  const shown = lines.slice(0, CONFIRM_LINES_MAX);
  return lines.length > CONFIRM_LINES_MAX ? shown.concat([`· 외 ${lines.length - CONFIRM_LINES_MAX}건`]) : shown;
}

/**
 * delete·trash_restore 의 target: 'project' 미리보기 → 「· 프로젝트 「a」 → 프로젝트 휴지통」·「· 휴지통의 「a」 → 프로젝트 「b」로 되살리기」
 * (휴지통이 있는 삭제 1단계). 씬 갈래는 줄 없이 요약만(종전 그대로).
 */
function projectBinLines(tool: string, p: any): string[] {
  if (p?.target === 'piece') return pieceBinLines(tool, p);
  if (p?.target === 'image') return imageBinLines(tool, p);
  if (p?.target === 'preset' || p?.target === 'character_preset') return presetBinLines(tool, p);
  if (p?.target !== 'project') return [];
  if (tool === 'delete') {
    const list = Array.isArray(p?.toTrash) ? p.toTrash : [];
    const lines = capLines(list.map((v: any) => `· ${v?.sceneTemplate ? '씬 템플릿' : '프로젝트'} ${sceneNameOf(v?.name)} → 프로젝트 휴지통`));
    const refused = Array.isArray(p?.refused) ? p.refused.length : 0;
    return refused > 0 ? lines.concat([`· 거부될 항목 ${refused}개가 있어 실제로는 아무것도 지우지 않습니다.`]) : lines;
  }
  const list = Array.isArray(p?.toRestore) ? p.toRestore : [];
  return capLines(
    list.map((v: any) =>
      v?.restoreAs && v.restoreAs !== v.name
        ? `· 휴지통의 ${sceneNameOf(v?.name)} → 프로젝트 ${sceneNameOf(v.restoreAs)}로 되살리기(열지 않음)`
        : `· 휴지통의 프로젝트 ${sceneNameOf(v?.name)} 되살리기(열지 않음)`,
    ),
  );
}

/**
 * delete·trash_restore 의 target: 'preset'·'character_preset' 미리보기(2026-12-12) → 「· 사전 세팅 「A」 → 휴지통」·「· 휴지통의 캐릭터 프리셋 「B」 되살리기」
 */
function presetBinLines(tool: string, p: any): string[] {
  const what = p?.target === 'preset' ? '사전 세팅' : '캐릭터 프리셋';
  if (tool === 'delete') {
    const list = Array.isArray(p?.toTrash) ? p.toTrash : [];
    const lines = capLines(list.map((v: any) => `· ${what} ${sceneNameOf(v)} → 휴지통`));
    const refused = Array.isArray(p?.refused) ? p.refused.length : 0;
    return refused > 0 ? lines.concat([`· 거부될 항목 ${refused}개가 있어 실제로는 아무것도 지우지 않습니다.`]) : lines;
  }
  const list = Array.isArray(p?.toRestore) ? p.toRestore : [];
  return capLines(
    list.map((v: any) =>
      v?.how === 'skip'
        ? `· 휴지통의 ${what} ${sceneNameOf(v?.name)} — 같은 이름이 있어 건너뜀`
        : `· 휴지통의 ${what} ${sceneNameOf(v?.name)} 되살리기${v?.how === 'rename' ? '(새 이름으로)' : ''}`,
    ),
  );
}

/**
 * delete·trash_restore 의 target: 'image' 미리보기(묶음 5 파트 2) → 「· 「A」 씬의 이미지 3장 → 이미지 휴지통(즐겨찾기 1장 남김)」·
 * 「· 「A」 씬의 이미지 2장 되살리기」
 */
function imageBinLines(tool: string, p: any): string[] {
  const countOf = (v: unknown) => (Array.isArray(v) ? v.length : typeof v === 'number' ? v : 0);
  if (tool === 'delete') {
    const list = Array.isArray(p?.toTrash) ? p.toTrash : [];
    const lines = capLines(
      list.map((v: any) => {
        const n = v?.count ?? countOf(v?.names);
        const kept = countOf(v?.favoritesKept);
        return `· ${sceneNameOf(v?.scene)} 씬의 이미지 ${n}장 → 이미지 휴지통${kept > 0 ? `(즐겨찾기 ${kept}장 남김)` : ''}`;
      }),
    );
    const refused = Array.isArray(p?.refused) ? p.refused.length : 0;
    return refused > 0 ? lines.concat([`· 거부될 항목 ${refused}개가 있어 실제로는 아무것도 지우지 않습니다.`]) : lines;
  }
  const list = Array.isArray(p?.toRestore) ? p.toRestore : [];
  return capLines(list.map((v: any) => `· ${sceneNameOf(v?.scene)} 씬의 이미지 ${countOf(v?.names)}장 되살리기`));
}

/** 조각 하나의 쓰는 곳 수(delete 의 target: 'piece' 미리보기의 uses) → 「 — 씬 2곳에서 씀」 */
function pieceUseText(v: any): string {
  const u = v?.uses;
  if (!u || typeof u !== 'object') return '';
  const parts = [
    u.scenes ? `씬 ${u.scenes}` : '',
    u.presets ? `사전 세팅 ${u.presets}` : '',
    u.pieces ? `조각 ${u.pieces}` : '',
    u.characterPresets ? `캐릭터 프리셋 ${u.characterPresets}` : '',
  ].filter((x) => x);
  return parts.length > 0 ? ` — ${parts.join('·')}곳에서 씀` : '';
}

/**
 * delete·trash_restore 의 target: 'piece' 미리보기(2026-12-08) → 「· 조각 <g.n> → 조각 휴지통 — 씬 2곳에서 씀」·「· 조각 그룹 「g」(조각 N개) → 조각 휴지통」·
 * 「· 조각 휴지통의 「n」(그룹 g) 되살리기」
 */
function pieceBinLines(tool: string, p: any): string[] {
  if (tool === 'delete') {
    const list = Array.isArray(p?.toTrash) ? p.toTrash : [];
    const lines = capLines(
      list.map((v: any) =>
        v?.kind === 'group'
          ? `· 조각 그룹 ${sceneNameOf(v?.group)}(조각 ${Array.isArray(v?.pieces) ? v.pieces.length : 0}개) → 조각 휴지통`
          : `· 조각 ${clipText(String(v?.reference ?? ''), CONFIRM_NAME_MAX)} → 조각 휴지통${pieceUseText(v)}`,
      ),
    );
    const refused = Array.isArray(p?.refused) ? p.refused.length : 0;
    return refused > 0 ? lines.concat([`· 거부될 항목 ${refused}개가 있어 실제로는 아무것도 지우지 않습니다.`]) : lines;
  }
  const list = Array.isArray(p?.toRestore) ? p.toRestore : [];
  return capLines(
    list.map((v: any) => {
      const renamed = Array.isArray(v?.pieces) ? v.pieces.filter((x: any) => x?.how === 'rename').length : 0;
      const skipped = Array.isArray(v?.pieces) ? v.pieces.filter((x: any) => x?.how === 'skip').length : 0;
      const extra = [renamed > 0 ? `새 이름으로 ${renamed}개` : '', skipped > 0 ? `휴지통에 남김 ${skipped}개` : ''].filter((x) => x);
      const what = v?.kind === 'group' ? `조각 그룹 ${sceneNameOf(v?.name)}` : `조각 ${sceneNameOf(v?.name)}(그룹 ${sceneNameOf(v?.group)})`;
      return `· 조각 휴지통의 ${what} 되살리기${extra.length > 0 ? ` — ${extra.join('·')}` : ''}`;
    }),
  );
}

/** scene_manage 미리보기의 ops[] 한 항목 → 사람이 읽는 줄(A4 파트 3) */
function arrangeOpLine(v: any): string {
  switch (v?.op) {
    case 'add':
      return `씬 추가 ${sceneNameOf(v.name)}`;
    case 'duplicate':
      return `${sceneNameOf(v.name)} 복제 → ${sceneNameOf(v.new_name)}`;
    case 'move':
      if (typeof v?.before === 'string') return `${sceneNameOf(v.name)}를 ${sceneNameOf(v.before)} 앞으로`;
      return `${sceneNameOf(v.name)}를 ${v?.to === 'first' ? '맨 앞으로' : '맨 뒤로'}`;
    case 'sort_by_name':
      return '이름순 정렬';
    case 'order':
      return typeof v?.moved === 'number' ? `순서 바꾸기(${v.moved}개 자리 바뀜)` : '순서 바꾸기';
    default:
      return String(v?.op ?? '');
  }
}

function arrangeLines(p: any): string[] {
  const list = Array.isArray(p?.ops) ? p.ops.filter((v: any) => v && v.changed !== false) : [];
  return capLines(list.map((v: any) => `· ${arrangeOpLine(v)}`));
}

/** scene_rename 미리보기의 items[] → 「「a」 → 「b」로 이름 변경」, 둘 이상이면 하나씩 처리·되돌리기 안내 한 줄(A4 파트 3) */
function renameLines(p: any): string[] {
  const list = Array.isArray(p?.items) ? p.items : [];
  const lines = capLines(list.map((v: any) => `· ${sceneNameOf(v?.name)} → ${sceneNameOf(v?.new_name)}로 이름 변경`));
  return list.length > 1 ? lines.concat([CONFIRM_TEXT.renameEach]) : lines;
}

/** preset_manage 미리보기의 ops[] 한 항목 → 사람이 읽는 줄(A4 파트 4) */
function presetArrangeOpLine(v: any): string {
  switch (v?.op) {
    case 'add':
      return `프리셋 추가 ${sceneNameOf(v.name)}`;
    case 'duplicate':
      return `${sceneNameOf(v.name)} 복제 → ${sceneNameOf(v.new_name)}`;
    case 'rename':
      return `${sceneNameOf(v.name)} → ${sceneNameOf(v.new_name)}로 이름 변경`;
    case 'select':
      return typeof v?.current === 'string'
        ? `${sceneNameOf(v.name)} 선택(지금 ${sceneNameOf(v.current)})`
        : `${sceneNameOf(v.name)} 선택`;
    case 'order':
      return '프리셋 순서 바꾸기';
    default:
      return String(v?.op ?? '');
  }
}

function presetArrangeLines(p: any): string[] {
  // import_global 미리보기(imported[] — 글로벌 이름과 붙을 이름)
  if (Array.isArray(p?.imported)) {
    return capLines(p.imported.map((v: any) => `· 글로벌 사전 세팅 ${sceneNameOf(v?.globalName)} 불러오기 → ${sceneNameOf(v?.name)}`));
  }
  const list = Array.isArray(p?.ops) ? p.ops.filter((v: any) => v && v.changed !== false) : [];
  return capLines(list.map((v: any) => `· ${presetArrangeOpLine(v)}`));
}

/** piece_edit 미리보기의 ops[] 한 항목 → 사람이 읽는 줄(A4 파트 5). 글 고침은 describeTextChange(바뀐 부분이 보이게) */
function pieceEditOpLine(v: any): string {
  const group = sceneNameOf(v?.group);
  const ref = clipText(String(v?.reference ?? ''), CONFIRM_NAME_MAX);
  const multiWord = (on: unknown) => (on === true ? '켬' : '끔');
  switch (v?.op) {
    case 'add_group':
      return `그룹 추가 ${group}`;
    case 'add_piece': {
      const text = typeof v?.text === 'string' && v.text ? valueOf(v.text) : '(빈 글)';
      return `${group}에 조각 추가 ${sceneNameOf(v?.name)}: ${text}${v?.multi === true ? ' (랜덤 줄 선택 켬)' : ''}`;
    }
    case 'edit_piece': {
      const text =
        typeof v?.before === 'string' && typeof v?.after === 'string' && v.before !== v.after
          ? [`글 고침: ${describeTextChange(v.before, v.after)}`]
          : [];
      const multi =
        typeof v?.multi === 'boolean' && typeof v?.multi_before === 'boolean' && v.multi !== v.multi_before
          ? [`랜덤 줄 선택 ${multiWord(v.multi_before)} → ${multiWord(v.multi)}`]
          : [];
      return `${ref} ${text.concat(multi).join(' / ')}`;
    }
    case 'order':
      return `${group} 조각 순서 바꾸기`;
    case 'import_global':
    case 'to_global': {
      // 그룹 복사(더하기만) — 어디서 어디로·새 그룹인가·더할 조각 수·건너뛸 조각 수
      const [from, to] = v.op === 'import_global' ? ['전역', '프로젝트'] : ['프로젝트', '전역'];
      const into = sceneNameOf(v?.into ?? v?.group);
      const added = Array.isArray(v?.added) ? v.added.length : 0;
      const skipped = Array.isArray(v?.skipped) ? v.skipped.length : 0;
      return v?.newGroup === true
        ? `${from} ${group} → ${to} ${into} 새 그룹으로 복사(조각 ${added}개)`
        : `${from} ${group}의 조각 ${added}개를 ${to} ${into}에 더함${skipped > 0 ? ` (겹쳐서 건너뜀 ${skipped}개)` : ''}`;
    }
    default:
      return String(v?.op ?? '');
  }
}

function pieceEditLines(p: any): string[] {
  const list = Array.isArray(p?.ops) ? p.ops.filter((v: any) => v && v.changed !== false) : [];
  return capLines(list.map((v: any) => `· ${pieceEditOpLine(v)}`));
}

/** prompt_replace 미리보기의 samples[] 한 항목 → 「대상」(A4 파트 7 — 자리는 prompt_search 의 where) */
function replaceTargetOf(s: any): string {
  const w = s?.where ?? {};
  if (w.kind === 'scene') return sceneTargetOf(w);
  if (w.kind === 'preset') return presetTargetOf({ ...w, label: s?.label });
  if (w.kind === 'character_preset') return `캐릭터 프리셋 ${sceneNameOf(w.name)} ${String(s?.label ?? w.field ?? '')}`;
  return `조각 ${clipText(String(w.reference ?? ''), CONFIRM_NAME_MAX)}`;
}

/** prompt_replace 미리보기 → 머리 한 줄(무엇을 무엇으로·몇 곳·범위별 수) + 표본 몇 줄 */
function replaceLines(p: any): string[] {
  const matches = typeof p?.matches === 'number' ? p.matches : 0;
  if (matches === 0) return [CONFIRM_TEXT.noChange];
  const how = p?.match === 'tag' ? '태그 통째' : '글자 그대로';
  const sm = p?.summary ?? {};
  const parts = [
    sm.scenes?.generation ? `생성 씬 ${sm.scenes.generation}개` : '',
    sm.scenes?.variant ? `변형 씬 ${sm.scenes.variant}개` : '',
    sm.presets?.presets ? `사전 세팅 ${sm.presets.presets}개` : '',
    sm.pieces?.pieces ? `조각 ${sm.pieces.pieces}개` : '',
    sm.characterPresets?.presets ? `캐릭터 프리셋 ${sm.characterPresets.presets}개` : '',
  ].filter((x) => x);
  const head = `· 「${clipText(String(p?.query ?? ''), CONFIRM_NAME_MAX)}」 → 「${clipText(String(p?.replacement ?? ''), CONFIRM_NAME_MAX)}」 모두 바꾸기(${how}) — ${matches}곳${parts.length > 0 ? `: ${parts.join('·')}` : ''}`;
  const samples = Array.isArray(p?.samples) ? p.samples : [];
  const shown = samples
    .slice(0, CONFIRM_LINES_MAX - 1)
    .map((s: any) => `· ${replaceTargetOf(s)} — ${describeTextChange(String(s?.before ?? ''), String(s?.after ?? ''))}`);
  const rest = typeof p?.fields === 'number' ? p.fields - shown.length : 0;
  return [head].concat(shown, rest > 0 ? [`· 외 ${rest}칸`] : []);
}

/**
 * 확인 창의 글. preview = 정의의 preview 결과의 structuredContent(모양은 도구마다 — 쓰기 도구 셋의 미리보기).
 * 모르는 도구는 바뀔 내용 줄 없이 머리·요약·끝 문장만.
 */
export function buildAgentConfirmText(input: {
  tool: string;
  summary: string;
  preview: unknown;
  seconds?: number;
}): string {
  const seconds = input.seconds ?? AGENT_CONFIRM_TIMEOUT_SEC;
  const p: any = input.preview && typeof input.preview === 'object' ? input.preview : {};
  let lines: string[] = [];
  if (input.tool === 'scene_prompt_edit') lines = changeLines(p.changes, sceneTargetOf);
  else if (input.tool === 'preset_edit') lines = presetEditLines(p);
  else if (input.tool === 'draft_prompt_edit') lines = changeLines(p.changes, c => c.label);
  else if (input.tool === 'prompt_insert') lines = batchLines(p);
  else if (input.tool === 'scene_slots_edit') lines = comboLines(p);
  else if (input.tool === 'scene_manage') lines = arrangeLines(p);
  else if (input.tool === 'scene_rename') lines = renameLines(p);
  else if (input.tool === 'preset_manage') lines = presetArrangeLines(p);
  else if (input.tool === 'piece_edit') lines = pieceEditLines(p);
  else if (input.tool === 'prompt_replace') lines = replaceLines(p);
  else if (input.tool === 'delete' || input.tool === 'trash_restore') lines = projectBinLines(input.tool, p);
  return [CONFIRM_TEXT.head, clipText(input.summary, 120)]
    .concat(lines.length > 0 ? [lines.join('\n')] : [])
    .concat([CONFIRM_TEXT.foot(seconds)])
    .join('\n\n');
}
