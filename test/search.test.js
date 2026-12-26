/**
 * Text extraction and full-text search semantics (phase 1: TXT/MD/CSV only).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  importReadyText,
  readDerivedText,
  useTestApp,
} from './helpers.js';

/** Import a ready text doc and apply an optional metadata patch. */
async function addText(app, name, text, patch) {
  const doc = await importReadyText(app, name, text);
  if (!patch) return doc;
  return (await app.updateDoc(doc.id, patch)).document;
}

/** Find an item by document id, failing with a readable message. */
function itemFor(page, id) {
  const item = page.items.find((entry) => entry.id === id);
  assert.ok(item, `expected document ${id} in results: ${page.items.map((i) => `${i.id}:${i.title}`).join(', ')}`);
  return item;
}

function idsOf(page) {
  return page.items.map((item) => item.id);
}

test('extraction decodes UTF-8 BOM, UTF-16LE BOM and GB18030 fallback, normalizes CRLF and keeps chunk line ranges', async (t) => {
  const app = await useTestApp(t);

  const bomBytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('BOMUNIQUE 带 BOM 的文本\n', 'utf8')]);
  const bomDoc = await importReadyText(app, 'bom.txt', bomBytes);
  const bom = { document: bomDoc };
  assert.equal(bom.document.contentStatus, 'ready');
  assert.equal(readDerivedText(app, bom.document.id), 'BOMUNIQUE 带 BOM 的文本\n');
  assert.equal((await app.getDetail(bom.document.id)).excerpt, 'BOMUNIQUE 带 BOM 的文本\n');

  const utf16Doc = await importReadyText(app, 'utf16.txt', Buffer.from('\uFEFFUTF16UNIQUE 内容 中文\n', 'utf16le'));
  const utf16 = { document: utf16Doc };
  assert.equal(utf16.document.contentStatus, 'ready');
  assert.equal(readDerivedText(app, utf16.document.id), 'UTF16UNIQUE 内容 中文\n');

  // GB18030 bytes for "中文内容" (invalid strict UTF-8 → fallback decode).
  const gbkBytes = Buffer.from([0xd6, 0xd0, 0xce, 0xc4, 0xc4, 0xda, 0xc8, 0xdd, 0x0a]);
  const gbkDoc = await importReadyText(app, 'gbk.txt', gbkBytes);
  const gbk = { document: gbkDoc };
  assert.equal(gbk.document.contentStatus, 'ready');
  assert.equal(readDerivedText(app, gbk.document.id), '中文内容\n');

  const crlfDoc = await importReadyText(app, 'crlf.txt', '行一\r\n行二\r\n');
  const crlf = { document: crlfDoc };
  assert.equal(crlf.document.contentStatus, 'ready');
  assert.equal(readDerivedText(app, crlf.document.id), '行一\n行二\n');
  const crlfHit = await app.list({ q: '行二' });
  assert.equal(crlfHit.total, 1);
  const crlfItem = itemFor(crlfHit, crlf.document.id);
  assert.deepEqual(crlfItem.matchedFields, ['body']);
  assert.equal(crlfItem.lineStart, 1, 'chunk starts at line 1');
  assert.equal(crlfItem.lineEnd, 2, 'a trailing newline terminates the last line; line numbers are chunk-level');

  // Search reaches all decoded texts through their respective paths.
  assert.equal(itemFor(await app.list({ q: 'BOMUNIQUE' }), bom.document.id).matchedFields.includes('body'), true);
  assert.equal(itemFor(await app.list({ q: 'UTF16UNIQUE' }), utf16.document.id).matchedFields.includes('body'), true);
  assert.equal(itemFor(await app.list({ q: '中文内容' }), gbk.document.id).matchedFields.includes('body'), true);

  // Whitespace-only text becomes "empty", not ready and not body-searchable.
  const blank = await app.importRaw('blank.txt', Buffer.from('   \n\t\n', 'utf8'));
  assert.equal(blank.status, 200, blank.text);
  const blankDetail = await app.waitForExtraction(blank.body.document.id);
  assert.equal(blankDetail.document.contentStatus, 'empty');
  assert.equal(blankDetail.document.contentError, null);
  assert.equal(blankDetail.excerpt.trim(), '', 'whitespace-only extracted text has a blank excerpt');
  const blankSearch = await app.list({ q: '   ' });
  assert.ok(blankSearch.total >= 1, 'whitespace-only q falls back to a normal listing');
  const blankMeta = await app.list({ q: 'blank' });
  assert.equal(itemFor(blankMeta, blank.body.document.id).matchedFields.includes('title'), true);
});

test('Chinese 1/2/3+ code point queries, multi-term AND and MD/CSV/TXT body search', async (t) => {
  const app = await useTestApp(t);
  const a = await addText(app, '股票笔记.txt', [
    '价值投资 安全边际',
    '股票 估值 分析',
    'ETF 指数基金定投',
    '归因分析 100% 确定性_测试',
    '',
  ].join('\n'));
  const b = await addText(app, '学习计划.md', [
    '# 学习计划',
    '',
    '本周目标',
    '- 复习 概率论',
    '- 股票 观察清单',
    '- 阅读《贫穷的本质》',
    '',
  ].join('\n'));
  const c = await addText(app, '持仓.csv', '代码,名称,备注\n600519,贵州茅台,白酒\n000858,五粮液,白酒\n');

  // 1 code point (instr path).
  const one = await app.list({ q: '茅' });
  assert.equal(one.total, 1, 'single-char Chinese body query');
  assert.deepEqual(idsOf(one), [c.id]);
  const oneItem = itemFor(one, c.id);
  assert.deepEqual(oneItem.matchedFields, ['body']);
  assert.ok(oneItem.snippet.includes('[[茅]]'), `snippet markers: ${oneItem.snippet}`);
  assert.equal(oneItem.lineStart, 1);
  assert.equal(oneItem.lineEnd, 3, 'CSV file has 3 data lines');

  const oneGong = await app.list({ q: '股' });
  assert.equal(oneGong.total, 2);
  assert.deepEqual(new Set(idsOf(oneGong)), new Set([a.id, b.id]));
  const aGong = itemFor(oneGong, a.id);
  assert.ok(aGong.matchedFields.includes('title'));
  assert.ok(aGong.matchedFields.includes('filename'));
  assert.ok(aGong.matchedFields.includes('body'));
  assert.ok(aGong.snippet.includes('[[股]]'), 'body match provides snippet even with metadata hits');

  // 2 code points (instr path).
  const two = await app.list({ q: '股票' });
  assert.equal(two.total, 2);
  assert.deepEqual(new Set(idsOf(two)), new Set([a.id, b.id]));
  assert.deepEqual(itemFor(two, a.id).matchedFields, ['title', 'filename', 'body']);
  assert.deepEqual(itemFor(two, b.id).matchedFields, ['body']);

  // 3 code points (FTS5 trigram phrase path), body only.
  const three = await app.list({ q: '安全边' });
  assert.equal(three.total, 1);
  assert.deepEqual(idsOf(three), [a.id]);
  const threeItem = itemFor(three, a.id);
  assert.deepEqual(threeItem.matchedFields, ['body']);
  assert.ok(threeItem.snippet.includes('[[安全边]]'), `trigram snippet: ${threeItem.snippet}`);
  assert.equal(threeItem.lineStart, 1);
  assert.equal(threeItem.lineEnd, 4, 'a.txt has 4 content lines');

  // 4 code points (FTS5 trigram phrase path).
  const four = await app.list({ q: '安全边际' });
  assert.equal(four.total, 1);
  const fourItem = itemFor(four, a.id);
  assert.equal(fourItem.snippet.includes('[[安全边际]]'), true, fourItem.snippet);
  assert.ok(fourItem.snippet.includes('价值投资'));
  assert.equal(fourItem.lineStart, 1);
  assert.equal(fourItem.lineEnd, 4);

  const latin = await app.list({ q: 'ETF' });
  assert.equal(latin.total, 1);
  assert.deepEqual(idsOf(latin), [a.id]);
  assert.ok(itemFor(latin, a.id).snippet.includes('[[ETF]]'));

  const csvThree = await app.list({ q: '贵州茅' });
  assert.equal(csvThree.total, 1);
  assert.deepEqual(idsOf(csvThree), [c.id]);
  assert.ok(itemFor(csvThree, c.id).snippet.includes('[[贵州茅]]'));

  const mdThree = await app.list({ q: '概率论' });
  assert.equal(mdThree.total, 1);
  assert.deepEqual(idsOf(mdThree), [b.id]);

  // Multi-term AND: both terms must match, across metadata and body.
  const andBody = await app.list({ q: '股票 估值' });
  assert.equal(andBody.total, 1);
  assert.deepEqual(idsOf(andBody), [a.id]);

  const andMetaBody = await app.list({ q: '股票 学习计划' });
  assert.equal(andMetaBody.total, 1);
  assert.deepEqual(idsOf(andMetaBody), [b.id]);
  const reversed = await app.list({ q: '学习计划 股票' });
  assert.deepEqual(idsOf(reversed), [b.id], 'term order must not matter');

  const andNone = await app.list({ q: '股票 贵州茅台' });
  assert.equal(andNone.total, 0);
  assert.deepEqual(andNone.items, []);

  // Titles/filenames are metadata-only hits with no snippet.
  const meta = await app.list({ q: '持仓' });
  assert.equal(meta.total, 1);
  const metaItem = itemFor(meta, c.id);
  assert.deepEqual(metaItem.matchedFields, ['title', 'filename']);
  assert.equal(metaItem.snippet, null);
  assert.equal(metaItem.lineStart, null);
  assert.equal(metaItem.lineEnd, null);
});

test('metadata search matches title, filename, tags, categories and keywords with matchedFields', async (t) => {
  const app = await useTestApp(t);
  const doc = await addText(app, 'm1.txt', '完全无关的正文内容\n', {
    title: '独特标题词',
    keywords: ['关键词甲'],
    tagNames: ['标签乙'],
    categoryIds: ['cat:life:knowledge'],
  });
  assert.deepEqual(doc.tags, ['标签乙']);
  assert.deepEqual(doc.keywords, ['关键词甲']);
  assert.deepEqual(doc.categories.map((c) => c.id), ['cat:life:knowledge']);

  const expectations = [
    ['独特标题词', ['title']],
    ['m1', ['filename']],
    ['标签乙', ['tags']],
    ['实用知识', ['categories']],
    ['关键词甲', ['keywords']],
  ];
  for (const [q, fields] of expectations) {
    const page = await app.list({ q });
    assert.equal(page.total, 1, `q=${q}`);
    const item = itemFor(page, doc.id);
    assert.deepEqual(item.matchedFields, fields, `matchedFields for q=${q}`);
    assert.equal(item.snippet, null, `metadata-only hit q=${q} must not have a snippet`);
  }

  // Body-only match of the same doc.
  const body = await app.list({ q: '无关的正文' });
  assert.equal(body.total, 1);
  const bodyItem = itemFor(body, doc.id);
  assert.deepEqual(bodyItem.matchedFields, ['body']);
  assert.ok(bodyItem.snippet.includes('[[无关的正文]]'));
  assert.equal(bodyItem.lineStart, 1);
  assert.equal(bodyItem.lineEnd, 1);

  // A combined metadata+body query reports every matching field in contract order.
  const both = await app.list({ q: '标签乙 正文内容' });
  assert.equal(both.total, 1);
  assert.deepEqual(itemFor(both, doc.id).matchedFields, ['tags', 'body']);
});

test('LIKE wildcards %, _, \\ and quotes are matched literally (no wildcard or FTS syntax injection)', async (t) => {
  const app = await useTestApp(t);

  const p = await addText(app, 'pct.txt', '没有关键词的内容 甲\n', { title: '增长100%' });
  const q = await addText(app, 'pct-decoy.txt', '没有关键词的内容 乙\n', { title: '增长100X' });
  const y = await addText(app, 'bodypct.txt', '成功率 100% 测试 壬\n');
  const r = await addText(app, 'under.txt', '没有关键词的内容 丙\n', { title: '计划_A' });
  const s = await addText(app, 'under-decoy.txt', '没有关键词的内容 丁\n', { title: '计划XA' });
  const tDoc = await addText(app, 'slash.txt', '没有关键词的内容 戊\n', { title: '路径C:\\notes' });
  const u = await addText(app, 'slash-decoy.txt', '没有关键词的内容 己\n', { title: 'C:notes' });
  const v = await addText(app, 'quote.txt', '没有关键词的内容 庚\n', { title: '报告"重要"' });
  const w = await addText(app, 'quote-decoy.txt', '没有关键词的内容 辛\n', { title: '报告重要' });
  const x = await addText(app, 'bodyquote.txt', '信号："买入" 确认 癸\n');
  const z = await addText(app, 'bodyunder.txt', '变量_name_测试 子\n');

  // `%` must not act as a LIKE wildcard; body FTS must handle "%" safely too.
  const pct = await app.list({ q: '100%' });
  assert.equal(pct.total, 2, `expected pct + bodypct, got ${idsOf(pct).join(',')}`);
  assert.deepEqual(new Set(idsOf(pct)), new Set([p.id, y.id]));
  assert.deepEqual(itemFor(pct, p.id).matchedFields, ['title']);
  assert.deepEqual(itemFor(pct, y.id).matchedFields, ['body']);
  assert.ok(!idsOf(pct).includes(q.id), 'decoy 100X must not match 100%');
  assert.equal(itemFor(pct, y.id).snippet.includes('[[100%]]'), true, itemFor(pct, y.id).snippet);

  const pctAnd = await app.list({ q: '100% 成功率' });
  assert.deepEqual(idsOf(pctAnd), [y.id]);

  // `_` must not match an arbitrary character.
  const under = await app.list({ q: '计划_A' });
  assert.equal(under.total, 1);
  assert.deepEqual(idsOf(under), [r.id]);
  assert.equal(idsOf(under).includes(s.id), false, 'decoy 计划XA must not match 计划_A');
  const zUnder = await app.list({ q: '_name_' });
  assert.deepEqual(idsOf(zUnder), [z.id]);

  // Backslash in metadata is literal, not a LIKE escape prefix.
  const slash = await app.list({ q: 'C:\\notes' });
  assert.equal(slash.total, 1, `backslash query got ${idsOf(slash).join(',')}`);
  assert.deepEqual(idsOf(slash), [tDoc.id]);
  assert.equal(idsOf(slash).includes(u.id), false, 'C:notes must not match C:\\notes');

  // Quotes in metadata are literal and quotes in FTS body queries are escaped.
  const quotedMeta = await app.list({ q: '"重要"' });
  assert.equal(quotedMeta.total, 1, `quoted metadata query got ${idsOf(quotedMeta).join(',')}`);
  assert.deepEqual(idsOf(quotedMeta), [v.id]);
  assert.equal(idsOf(quotedMeta).includes(w.id), false);

  const quotedBody = await app.list({ q: '"买入"' });
  assert.equal(quotedBody.total, 1, `quoted body query got ${idsOf(quotedBody).join(',')}`);
  assert.deepEqual(idsOf(quotedBody), [x.id]);
  assert.deepEqual(itemFor(quotedBody, x.id).matchedFields, ['body']);
  assert.ok(itemFor(quotedBody, x.id).snippet.includes('[[\"买入\"]]'), itemFor(quotedBody, x.id).snippet);

  // FTS/LIKE metacharacters must never turn into a syntax error.
  for (const weird of ['"', '(', ')', 'OR', 'NOT', 'AND', 'NEAR', 'a*b', '%%%', '\\', 'x"y', ']["']) {
    const page = await app.list({ q: weird });
    assert.equal(typeof page.total, 'number', `q=${weird} must return a page, not an error`);
    assert.ok(Array.isArray(page.items));
  }
  assert.equal((await app.list({ q: 'OR' })).total, 0);
  assert.equal((await app.list({ q: 'NEAR' })).total, 0);
  assert.equal((await app.list({ q: '(' })).total, 0);
  assert.equal((await app.list({ q: 'a*b' })).total, 0);

  // A single unmatchable backslash still matches the one document containing it.
  assert.deepEqual(idsOf(await app.list({ q: '\\' })), [tDoc.id]);
});

test('q term limits: at most 8 whitespace-separated terms and 80 code points per term', async (t) => {
  const app = await useTestApp(t);
  await addText(app, 'limits.txt', '边界测试 x 内容\n');

  const eight = await app.list({ q: 'a b c d e f g h' });
  assert.equal(eight.total, 0);
  const nine = await app.callRpc('documents.list', { q: 'a b c d e f g h i' });
  assert.equal(nine.ok, false);
  assert.equal(nine.error.code, 'bad_request');

  // Exactly 80 code points is accepted; 81 is rejected.
  const eighty = '𠀀'.repeat(80);
  const eightyPage = await app.list({ q: eighty });
  assert.equal(eightyPage.total, 0);
  const eightyOne = await app.callRpc('documents.list', { q: '𠀀'.repeat(81) });
  assert.equal(eightyOne.ok, false);
  assert.equal(eightyOne.error.code, 'bad_request');

  // A 41-code-point emoji term is 82 UTF-16 units but must still be accepted.
  const emojiTerm = '𠀀'.repeat(39) + 'abc'; // 41 code points, 81 UTF-16 units
  const emojiPage = await app.list({ q: emojiTerm });
  assert.equal(emojiPage.total, 0, 'limit is counted in code points, not UTF-16 units');
});

test('deferred binary types are never body-searchable (only metadata/title/filename)', async (t) => {
  const app = await useTestApp(t);
  const pdfBytes = Buffer.concat([
    Buffer.from('%PDF-1.4\n'),
    Buffer.from('PDFBODYTOKEN123 unique raw bytes\n'),
    Buffer.from('%%EOF\n'),
  ]);
  const pdf = await app.importRaw('deferred-doc.pdf', pdfBytes);
  assert.equal(pdf.status, 200, pdf.text);
  assert.equal(pdf.body.document.contentStatus, 'deferred');
  await app.whenIdle();
  assert.equal((await app.getDoc(pdf.body.document.id)).contentStatus, 'deferred');

  // A token that only exists inside the raw (non-extracted) PDF must not match.
  const bodyToken = await app.list({ q: 'PDFBODYTOKEN123' });
  assert.equal(bodyToken.total, 0, 'PDF raw bytes must not be indexed');

  // Its filename/title remain searchable as metadata with no snippet.
  const meta = await app.list({ q: 'deferred' });
  assert.equal(meta.total, 1);
  const item = itemFor(meta, pdf.body.document.id);
  assert.deepEqual(item.matchedFields, ['title', 'filename']);
  assert.equal(item.snippet, null);

  const pngBytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('PNGBODYTOKEN456'),
  ]);
  const png = await app.importRaw('deferred-image.png', pngBytes);
  assert.equal(png.status, 200, png.text);
  assert.equal(png.body.document.contentStatus, 'deferred');
  assert.equal((await app.list({ q: 'PNGBODYTOKEN456' })).total, 0);

  // Office fixtures contain real XML with text inside; phase 1 still must not index them.
  const docx = await app.importRaw('deferred-doc.docx', (await import('./helpers.js')).fixture('docx').data);
  assert.equal(docx.body.document.contentStatus, 'deferred');
  await app.whenIdle();
  assert.equal((await app.list({ q: '知识中心' })).total, 0, 'DOCX text must not be extracted in phase 1');

  // The only active docs are the three deferred archives; none has derived text.
  const all = await app.list({ pageSize: 100 });
  assert.equal(all.total, 3);
  for (const entry of all.items) {
    assert.equal(entry.contentStatus, 'deferred');
    assert.equal(await (await import('node:fs')).existsSync(path.join(app.dataDir, 'derived', entry.id)), false);
  }
});

test('empty q / whitespace q returns the normal filtered listing; search is stable', async (t) => {
  const app = await useTestApp(t);
  const d1 = await addText(app, 'one.txt', '同义词 搜索 第一份\n');
  const d2 = await addText(app, 'two.txt', '同义词 搜索 第二份\n');
  assert.equal(new Set([d1.id, d2.id]).size, 2);

  const empty = await app.list({ q: '' });
  assert.equal(empty.total, 2);
  const spaces = await app.list({ q: '   \t  ' });
  assert.equal(spaces.total, 2);
  const none = await app.list({ q: '不存在的词' });
  assert.equal(none.total, 0);
  assert.equal(none.hasMore, false);
  assert.equal(none.page, 1);
  assert.equal(none.pageSize, 30);

  // Repeated identical searches return the same order (stable relevance ties).
  const first = idsOf(await app.list({ q: '同义词' }));
  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual(idsOf(await app.list({ q: '同义词' })), first, 'search order must be stable');
  }
});
