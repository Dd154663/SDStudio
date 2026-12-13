// 앱 안 대화 — 답변 글의 마크다운을 화면 단위(블록·줄 안 조각)로 나눈다(순수 함수).
// 모델이 쓴 글을 HTML 로 바꿔 넣지 않는다: 여기서는 구조만 뽑고, 그리는 쪽(AgentChatMarkdown)이 글자를 React 글 노드로 넣는다 —
// 글에 든 태그는 태그가 아니라 글자로 보인다. 다루는 것: 제목, 문단, 목록(순서 있음·없음, 겹침), 코드 블록, 인용, 표, 구분선,
// 줄 안의 굵게·기울임·취소선·코드·링크. 받는 중인 답도 넣으므로 닫히지 않은 코드 블록은 끝까지를 코드로 본다.

export type MdInline =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'bold' | 'italic' | 'strike'; c: MdInline[] }
  | { t: 'link'; c: MdInline[]; href: string };

export interface MdListItem {
  c: MdInline[];
  /** 겹친 목록 */
  sub?: MdList;
}

export interface MdList {
  t: 'list';
  ordered: boolean;
  /** 순서 있는 목록의 첫 번호 */
  start: number;
  items: MdListItem[];
}

export type MdBlock =
  | { t: 'p'; c: MdInline[] }
  | { t: 'h'; level: 1 | 2 | 3 | 4; c: MdInline[] }
  | { t: 'code'; lang: string; v: string }
  | MdList
  | { t: 'quote'; c: MdBlock[] }
  | { t: 'table'; head: MdInline[][]; rows: MdInline[][][] }
  | { t: 'hr' };

// 코드 → 굵게 → 취소선 → 기울임(* 또는 _) → 링크. 밑줄 기울임은 낱말 안의 밑줄(tag_name)을 건드리지 않는다.
const INLINE =
  /(`+)([\s\S]*?[^`])\1(?!`)|\*\*(?=\S)([\s\S]+?)\*\*(?!\*)|~~(?=\S)([\s\S]+?)~~|(?<![\w*])\*(?![\s*])([^*\n]+?)(?<!\s)\*(?![\w*])|(?<![\w_])_(?![\s_])([^_\n]+?)(?<!\s)_(?![\w_])|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

export function parseMdInline(text: string): MdInline[] {
  const out: MdInline[] = [];
  const pushText = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last && last.t === 'text') last.v += v;
    else out.push({ t: 'text', v });
  };
  let at = 0;
  let m: RegExpExecArray | null;
  const re = new RegExp(INLINE.source, 'g');
  while ((m = re.exec(text))) {
    pushText(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] !== undefined) out.push({ t: 'code', v: m[2].replace(/^ (.*) $/s, '$1') });
    else if (m[3] !== undefined) out.push({ t: 'bold', c: parseMdInline(m[3]) });
    else if (m[4] !== undefined) out.push({ t: 'strike', c: parseMdInline(m[4]) });
    else if (m[5] !== undefined) out.push({ t: 'italic', c: parseMdInline(m[5]) });
    else if (m[6] !== undefined) out.push({ t: 'italic', c: parseMdInline(m[6]) });
    else out.push({ t: 'link', c: parseMdInline(m[7]), href: m[8] });
  }
  pushText(text.slice(at));
  return out;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([\w+#.-]*)\s*$/;
const HEADING = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}>\s?/;
const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

function tableCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

interface FlatItem {
  indent: number;
  ordered: boolean;
  start: number;
  text: string;
}

/** 들여쓰기로 겹침을 가른다 — from 부터, 그 줄의 들여쓰기보다 깊은 줄은 바로 앞 항목의 겹친 목록. */
function buildList(items: FlatItem[], from: number): [MdList, number] {
  const level = items[from].indent;
  const list: MdList = { t: 'list', ordered: items[from].ordered, start: items[from].start, items: [] };
  let i = from;
  while (i < items.length && items[i].indent >= level) {
    if (items[i].indent > level + 1 && list.items.length) {
      const [sub, next] = buildList(items, i);
      const last = list.items[list.items.length - 1];
      if (last.sub) last.sub.items.push(...sub.items);
      else last.sub = sub;
      i = next;
    } else {
      list.items.push({ c: parseMdInline(items[i].text) });
      i += 1;
    }
  }
  return [list, i];
}

function startsBlock(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    LIST_ITEM.test(line) ||
    (line.includes('|') && next !== undefined && TABLE_RULE.test(next) && next.includes('-'))
  );
}

export function parseAgentChatMarkdown(text: string): MdBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      const mark = fence[1];
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i].trim().startsWith(mark[0].repeat(mark.length)) && /^[`~\s]+$/.test(lines[i]))) {
        body.push(lines[i]);
        i += 1;
      }
      i += 1; // 닫는 줄(없으면 끝)
      blocks.push({ t: 'code', lang: fence[2], v: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      blocks.push({ t: 'h', level: Math.min(4, heading[1].length) as 1 | 2 | 3 | 4, c: parseMdInline(heading[2]) });
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ t: 'hr' });
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) {
        body.push(lines[i].replace(QUOTE, ''));
        i += 1;
      }
      blocks.push({ t: 'quote', c: parseAgentChatMarkdown(body.join('\n')) });
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      const head = tableCells(line).map(parseMdInline);
      const rows: MdInline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        const cells = tableCells(lines[i]).map(parseMdInline);
        // 칸 수를 머리에 맞춘다
        while (cells.length < head.length) cells.push([]);
        rows.push(cells.slice(0, head.length));
        i += 1;
      }
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const items: FlatItem[] = [];
      while (i < lines.length) {
        const item = LIST_ITEM.exec(lines[i]);
        if (item) {
          const ordered = /\d/.test(item[2]);
          items.push({ indent: item[1].replace(/\t/g, '  ').length, ordered, start: ordered ? parseInt(item[2], 10) : 1, text: item[3] });
          i += 1;
        } else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && items.length) {
          // 들여 쓴 이어지는 줄은 앞 항목의 글
          items[items.length - 1].text += `\n${lines[i].trim()}`;
          i += 1;
        } else if (!lines[i].trim() && i + 1 < lines.length && LIST_ITEM.test(lines[i + 1])) {
          // 항목 사이의 빈 줄 하나는 같은 목록
          i += 1;
        } else {
          break;
        }
      }
      let from = 0;
      while (from < items.length) {
        const [list, next] = buildList(items, from);
        blocks.push(list);
        from = next;
      }
      continue;
    }
    const body: string[] = [line];
    i += 1;
    while (i < lines.length && lines[i].trim() && !startsBlock(lines[i], lines[i + 1])) {
      body.push(lines[i]);
      i += 1;
    }
    blocks.push({ t: 'p', c: parseMdInline(body.join('\n')) });
  }
  return blocks;
}
