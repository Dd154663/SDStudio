/* eslint-disable no-console */

/**
 * Danbooru AI 자동완성 CSV를 SDStudio 태그 DB 형식으로 변환한다.
 *
 * 기본 입력은 V5 학습 시점에 맞춘 2026-06-01 스냅샷이다.
 * 원본: DraconicDragon/dbr-e621-lists-archive
 *       tag-list-processor-output-06 / danbooru_2026-06-01_pt20-ia-dd.csv
 *
 * 입력:  tag,category,post_count,"alias1,alias2,..."
 * 출력:  word,category,frequency,redirect
 *
 * 실행:
 *   node tools/update-danbooru-tags.js
 *   node tools/update-danbooru-tags.js <원본 CSV> <기존 DB> <최소 게시물 수>
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const INPUT_FILE = path.resolve(
  process.argv[2] || path.join(ROOT, 'assets', 'danbooru_20260601_raw.csv'),
);
const LEGACY_DB_FILE = path.resolve(
  process.argv[3] || path.join(ROOT, 'assets', 'db.txt'),
);
const MIN_POST_COUNT = Number(process.argv[4] || 25);
const DEFAULT_INPUT_FILE = path.join(
  ROOT,
  'assets',
  'danbooru_20260601_raw.csv',
);
const DEFAULT_INPUT_SHA256 =
  'DFC13491C865E8AA6A51209F5541AAEC9C4F78CD84F0A9EB93F70649E0B36EFA';
const OUTPUT_FILES = [
  path.join(ROOT, 'assets', 'db_v5.txt'),
  path.join(ROOT, 'src', 'native', 'db_v5.csv'),
  path.join(ROOT, 'release', 'app', 'data', 'db_v5.csv'),
];

const LEGACY_OUTPUT_FILES = [
  path.join(ROOT, 'assets', 'db.txt'),
  path.join(ROOT, 'src', 'native', 'db.csv'),
  path.join(ROOT, 'release', 'app', 'data', 'db.csv'),
];

const LOCAL_ALIAS_RE = /[\u3040-\u30ff\u3131-\u3163\uac00-\ud7af]/;
const VALID_CATEGORIES = new Set([0, 1, 3, 4, 5]);

/**
 * NovelAI \uac00 Danbooru \uc640 \ub2e4\ub978 \uc774\ub984\uc73c\ub85c \ud559\uc2b5\ud55c \ud0dc\uadf8.
 * \ucd9c\ucc98: NovelAI \uacf5\uc2dd \ubb38\uc11c \u300cRenamed Tags\u300d(https://docs.novelai.net/en/image/tags/, 2026-11-28 \ud655\uc778).
 * \ud0a4 = Danbooru \uc6d0\ubcf8 \uc774\ub984, \uac12 = NovelAI \ud504\ub86c\ud504\ud2b8\uc5d0 \uc368\uc57c \ud558\ub294 \uc774\ub984.
 * \uc0ac\uc804\uc5d0\uc11c\ub294 NovelAI \uc774\ub984\uc774 \ub300\ud45c \ud0dc\uadf8\uac00 \ub418\uace0, Danbooru \uc774\ub984\uc740 \uadf8\ucabd\uc73c\ub85c \uac00\ub294 \ubcc4\uce6d\uc774 \ub41c\ub2e4.
 * (\uac19\uc740 \ud45c\ub97c \ub454 \uc120\ud589 \uad6c\ud604: NAI Studio \uc758 tag-lookup.ts \u2014 \uc81c\uc791\uc790 \ud5c8\ub77d\uc744 \ubc1b\uc544 \ub300\uc870)
 */
const NAI_RENAMED_TAGS = new Map([
  ['v', 'peace sign'],
  ['double_v', 'double peace'],
  ['|_|', 'bar eyes'],
  ['\\||/', 'open \\m/'],
  [':|', 'neutral face'],
  [';|', 'neutral face'],
  ['<|>_<|>', 'neco-arc eyes'],
  ['eyepatch_bikini', 'square bikini'],
  ['tachi-e', 'character image'],
]);

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (ch === ',' && !quoted) {
      fields.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current);
  if (quoted) throw new Error(`닫히지 않은 따옴표가 있는 CSV 행: ${line}`);
  return fields;
}

function displayName(name) {
  return name.replace(/_/g, ' ');
}

function assertRuntimeSafeField(value, label) {
  if (value.includes(',') || value.includes('\n') || value.includes('\r')) {
    throw new Error(
      `${label}에 런타임 CSV가 처리할 수 없는 문자가 있습니다: ${value}`,
    );
  }
}

function readSourceTags(content) {
  const tags = [];
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    const fields = parseCsvLine(line);
    if (fields.length !== 4) {
      throw new Error(`${i + 1}행의 열 수가 4가 아닙니다: ${fields.length}`);
    }
    const [name, categoryRaw, countRaw, aliasRaw] = fields;
    const category = Number(categoryRaw);
    const count = Number(countRaw);
    if (!name || !Number.isInteger(category) || !Number.isInteger(count)) {
      throw new Error(`${i + 1}행의 필수 값이 올바르지 않습니다.`);
    }
    if (!VALID_CATEGORIES.has(category)) {
      throw new Error(`${i + 1}행의 알 수 없는 카테고리: ${category}`);
    }
    if (count < MIN_POST_COUNT) continue;
    tags.push({
      name,
      category,
      count,
      aliases: aliasRaw ? aliasRaw.split(',').filter(Boolean) : [],
    });
  }
  return tags;
}

function readLocalAliases(content) {
  const aliasesByTarget = new Map();
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const fields = line.split(',');
    if (fields.length !== 4) continue;
    const [word, , , redirect] = fields;
    if (redirect === 'null' || !LOCAL_ALIAS_RE.test(word)) continue;
    const target = redirect.replace(/ /g, '_');
    const aliases = aliasesByTarget.get(target) || [];
    aliases.push(word);
    aliasesByTarget.set(target, aliases);
  }
  return aliasesByTarget;
}

function buildDatabase(tags, localAliases) {
  const canonicalNames = new Set(tags.map((tag) => tag.name));
  const seenRows = new Set();
  const rows = [];

  const addRow = (word, category, count, redirect) => {
    assertRuntimeSafeField(word, '태그');
    assertRuntimeSafeField(redirect, '리디렉션');
    const key = `${word}\u0000${redirect}`;
    if (seenRows.has(key)) return;
    seenRows.add(key);
    rows.push({ word, category, count, redirect });
  };

  // NovelAI 개명 태그: 대표 행의 게시물 수는 원본들 가운데 큰 값(neutral face 는 원본이 둘).
  const renamedCount = new Map();
  for (const tag of tags) {
    const renamed = NAI_RENAMED_TAGS.get(tag.name);
    if (!renamed) continue;
    renamedCount.set(renamed, Math.max(renamedCount.get(renamed) || 0, tag.count));
  }
  for (const [source, renamed] of NAI_RENAMED_TAGS) {
    if (!canonicalNames.has(source)) {
      console.warn(`개명 표의 원본 태그가 입력에 없습니다(건너뜀): ${source}`);
    }
    if (canonicalNames.has(renamed.replace(/ /g, '_'))) {
      throw new Error(`NovelAI 이름이 Danbooru 의 다른 태그와 겹칩니다: ${renamed}`);
    }
  }

  for (const tag of tags) {
    const own = displayName(tag.name);
    const renamed = NAI_RENAMED_TAGS.get(tag.name);
    const canonical = renamed || own;
    for (const alias of tag.aliases) {
      if (alias.startsWith('/') || canonicalNames.has(alias)) continue;
      const word = displayName(alias);
      // Danbooru 별칭이 NovelAI 이름과 같으면(peace sign 등) 그것이 대표 행이 된다.
      if (word === canonical) continue;
      addRow(word, tag.category, tag.count, canonical);
    }
    // 기존 DB 의 한글 별칭 — 개명 뒤의 DB 에서는 대상이 NovelAI 이름으로 적혀 있으므로 양쪽 키를 다 본다.
    const locals = (localAliases.get(tag.name) || []).concat(
      renamed ? localAliases.get(renamed.replace(/ /g, '_')) || [] : [],
    );
    for (const alias of locals) {
      addRow(alias, tag.category, tag.count, canonical);
    }
    if (renamed) {
      addRow(own, tag.category, tag.count, renamed);
      addRow(renamed, tag.category, renamedCount.get(renamed), 'null');
    } else {
      addRow(canonical, tag.category, tag.count, 'null');
    }
  }

  rows.sort(
    (a, b) =>
      b.count - a.count ||
      a.word.localeCompare(b.word, 'en') ||
      a.redirect.localeCompare(b.redirect, 'en'),
  );
  return `${rows
    .map(
      ({ word, category, count, redirect }) =>
        `${word},${category},${count},${redirect}`,
    )
    .join('\n')}\n`;
}

/**
 * 기존 DB(V4.5 이하용 db.txt)에 NovelAI 개명 표를 반영한다. 생성 원본이 없는 파일이라 행을 직접 고친다.
 * - NovelAI 이름 행 = 대표(redirect null), Danbooru 이름 행 = NovelAI 이름으로 가는 별칭,
 *   Danbooru 이름을 가리키던 별칭(영문·한글)도 NovelAI 이름을 가리키게.
 * - 여러 번 돌려도 결과가 같다. 표의 원본 태그가 파일에 없으면 그 쌍은 건너뛴다.
 */
function patchLegacyDatabase(content) {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const renamedByOld = new Map(
    [...NAI_RENAMED_TAGS].map(([source, renamed]) => [displayName(source), renamed]),
  );
  const renamedNames = new Set(renamedByOld.values());

  // NovelAI 이름별 분류·게시물 수(원본 행 가운데 큰 값)
  const info = new Map();
  for (const line of lines) {
    const fields = line.split(',');
    if (fields.length !== 4) continue;
    const renamed = renamedByOld.get(fields[0]);
    if (!renamed) continue;
    const count = Number(fields[2]);
    const prev = info.get(renamed);
    if (!prev || count > prev.count) info.set(renamed, { category: fields[1], count });
  }

  const emitted = new Set();
  const out = [];
  const emitCanonical = (renamed) => {
    if (emitted.has(renamed)) return;
    emitted.add(renamed);
    const { category, count } = info.get(renamed);
    out.push(`${renamed},${category},${count},null`);
  };
  for (const line of lines) {
    const fields = line.split(',');
    if (fields.length !== 4) {
      out.push(line);
      continue;
    }
    const [word, category, count, redirect] = fields;
    if (renamedNames.has(word) && info.has(word)) {
      emitCanonical(word); // 종전의 별칭 행(peace sign → v)이 대표 행이 된다
    } else if (renamedByOld.has(word) && info.has(renamedByOld.get(word))) {
      const renamed = renamedByOld.get(word);
      emitCanonical(renamed);
      out.push(`${word},${category},${count},${renamed}`);
    } else if (renamedByOld.has(redirect) && info.has(renamedByOld.get(redirect))) {
      out.push(`${word},${category},${count},${renamedByOld.get(redirect)}`);
    } else {
      out.push(line);
    }
  }
  return out.join(eol);
}

function sha256(content) {
  return crypto
    .createHash('sha256')
    .update(content)
    .digest('hex')
    .toUpperCase();
}

function main() {
  if (!Number.isInteger(MIN_POST_COUNT) || MIN_POST_COUNT < 1) {
    throw new Error(`최소 게시물 수가 올바르지 않습니다: ${MIN_POST_COUNT}`);
  }
  const source = fs.readFileSync(INPUT_FILE, 'utf8');
  if (
    INPUT_FILE === DEFAULT_INPUT_FILE &&
    sha256(source) !== DEFAULT_INPUT_SHA256
  ) {
    throw new Error('2026-06-01 원본 CSV의 SHA-256이 예상값과 다릅니다.');
  }
  let legacy = fs.readFileSync(LEGACY_DB_FILE, 'utf8');
  // 기본 경로로 돌릴 때만 기존 DB(V4.5 이하용) 세 벌에도 NovelAI 개명 표를 반영한다.
  if (LEGACY_DB_FILE === LEGACY_OUTPUT_FILES[0]) {
    const patched = patchLegacyDatabase(legacy);
    if (patched !== legacy) {
      for (const legacyFile of LEGACY_OUTPUT_FILES) {
        fs.writeFileSync(legacyFile, patched, 'utf8');
        console.log(`기존 DB 개명 반영: ${legacyFile}`);
      }
      legacy = patched;
    }
  }
  const tags = readSourceTags(source);
  const localAliases = readLocalAliases(legacy);
  const output = buildDatabase(tags, localAliases);

  for (const outputFile of OUTPUT_FILES) {
    fs.writeFileSync(outputFile, output, 'utf8');
  }

  const lineCount = output.trimEnd().split('\n').length;
  console.log(`원본: ${INPUT_FILE}`);
  console.log(`최소 게시물 수: ${MIN_POST_COUNT}`);
  console.log(`정규 태그: ${tags.length}`);
  console.log(`출력 행: ${lineCount}`);
  console.log(`출력 크기: ${Buffer.byteLength(output)} bytes`);
  console.log(`SHA-256: ${sha256(output)}`);
  for (const outputFile of OUTPUT_FILES) console.log(`저장: ${outputFile}`);
}

main();
