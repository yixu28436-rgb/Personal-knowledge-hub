/**
 * Listing: filters (category descendants, tags, folders, ext, unclassified,
 * dates, trash view), pagination, sorting, overview aggregates and payload
 * validation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  importReadyText,
  useTestApp,
} from './helpers.js';

const LIST_KEYS = ['hasMore', 'items', 'page', 'pageSize', 'total'];
const ENTRY_EXTRA_KEYS = ['matchedFields', 'lineEnd', 'lineStart', 'snippet'];

async function addText(app, name, text, patch) {
  let doc = await importReadyText(app, name, text);
  if (patch) doc = (await app.updateDoc(doc.id, patch)).document;
  return doc;
}

function ids(page) {
  return page.items.map((item) => item.id);
}

test('category filter includes descendants; counts and overview.categoryStats use active docs', async (t) => {
  const app = await useTestApp(t);
  const folder = (await app.rpcOk('folders.create', { name: '资料夹' })).folder;

  const d1 = await addText(app, '投资.txt', '投资 ETF 内容 甲\n', {
    categoryIds: ['cat:investment:stocks'],
    tagNames: ['标签A'],
    folderId: folder.id,
  });
  const d2 = await addText(app, '配置.txt', '资产配置 内容 乙\n', {
    categoryIds: ['cat:investment:asset-allocation'],
    tagNames: ['标签A', '标签B'],
  });
  const d3 = await addText(app, '工作.txt', '工作流程 内容 丙\n', {
    categoryIds: ['cat:work:workflow'],
  });
  const d4 = await addText(app, '未分类.txt', '未分类 内容 丁\n');
  const d5 = await addText(app, '已删除.txt', '已删除 内容 戊\n');
  const pdf = await app.importBuffer('doc.pdf', (await import('./helpers.js')).fixture('pdf').data);
  const d6 = pdf.document;
  await app.trash(d5.id);

  const tagList = (await app.rpcOk('tags.list')).tags;
  const tagA = tagList.find((tag) => tag.name === '标签A');
  const tagB = tagList.find((tag) => tag.name === '标签B');
  assert.equal(tagA.count, 2, 'tagA counts only active docs');
  assert.equal(tagB.count, 1);
  assert.deepEqual(tagList.map((tag) => tag.name), ['标签A', '标签B']);

  const byCategory = new Map((await app.rpcOk('categories.list')).categories.map((c) => [c.id, c]));
  assert.equal(byCategory.get('cat:investment:stocks').count, 1);
  assert.equal(byCategory.get('cat:investment:stocks').totalCount, 1);
  assert.equal(byCategory.get('cat:investment:asset-allocation').count, 1);
  assert.equal(byCategory.get('cat:investment:asset-allocation').totalCount, 1);
  assert.equal(byCategory.get('cat:investment').count, 0, 'no docs directly in the root');
  assert.equal(byCategory.get('cat:investment').totalCount, 2, 'root total includes descendants');
  assert.equal(byCategory.get('cat:work').count, 0);
  assert.equal(byCategory.get('cat:work').totalCount, 1);
  assert.equal(byCategory.get('cat:tech').totalCount, 0);

  // Root filter includes both descendants.
  const investment = await app.list({ categoryId: 'cat:investment' });
  assert.equal(investment.total, 2);
  assert.deepEqual(new Set(ids(investment)), new Set([d1.id, d2.id]));
  assert.deepEqual(ids(await app.list({ categoryId: 'cat:investment:stocks' })), [d1.id]);
  assert.deepEqual(ids(await app.list({ categoryId: 'cat:investment:asset-allocation' })), [d2.id]);
  assert.deepEqual(ids(await app.list({ categoryId: 'cat:work' })), [d3.id]);
  assert.equal((await app.list({ categoryId: 'cat:tech' })).total, 0);

  // Tag filter + counts; trash view still supports filters.
  const byTagA = await app.list({ tagId: tagA.id });
  assert.equal(byTagA.total, 2);
  assert.deepEqual(new Set(ids(byTagA)), new Set([d1.id, d2.id]));
  const byTagB = await app.list({ tagId: tagB.id });
  assert.deepEqual(ids(byTagB), [d2.id]);
  await app.trash(d1.id);
  const afterTrashTags = (await app.rpcOk('tags.list')).tags;
  assert.equal(afterTrashTags.find((tag) => tag.name === '标签A').count, 1);
  const byTagATrash = await app.list({ view: 'trash', tagId: tagA.id });
  assert.deepEqual(ids(byTagATrash), [d1.id]);
  assert.deepEqual(ids(await app.list({ tagId: tagA.id })), [d2.id]);

  // ext filter (with normalization) and unclassified.
  const txt = await app.list({ ext: 'txt' });
  assert.equal(txt.total, 3, 'd1 is trashed; active txt docs are d2,d3,d4');
  assert.deepEqual(new Set(ids(txt)), new Set([d2.id, d3.id, d4.id]));
  assert.deepEqual(ids(await app.list({ ext: 'pdf' })), [d6.id]);
  assert.equal((await app.list({ ext: 'JPEG' })).total, 0, 'valid extension aliases normalize instead of erroring');
  assert.equal((await app.list({ ext: 'md' })).total, 0);
  const unclassified = await app.list({ unclassified: true });
  assert.equal(unclassified.total, 2);
  assert.deepEqual(new Set(ids(unclassified)), new Set([d4.id, d6.id]));
  assert.equal((await app.list({ unclassified: false })).total, 4);

  // Combined filters are ANDed.
  assert.deepEqual(
    new Set(ids(await app.list({ categoryId: 'cat:investment', tagId: tagA.id, ext: 'txt' }))),
    new Set([d2.id]),
  );
  assert.deepEqual(ids(await app.list({ categoryId: 'cat:investment', tagId: tagB.id })), [d2.id]);
  assert.equal((await app.list({ categoryId: 'cat:investment', unclassified: true })).total, 0);
  assert.deepEqual(ids(await app.list({ unclassified: true, ext: 'pdf' })), [d6.id]);

  // Folder filter and active-only count.
  const folders = (await app.rpcOk('folders.list')).folders;
  assert.equal(folders.find((f) => f.id === folder.id).count, 0, 'd1 is now trashed');
  assert.equal((await app.list({ folderId: folder.id })).total, 0);
  assert.deepEqual(ids(await app.list({ view: 'trash', folderId: folder.id })), [d1.id]);

  // Overview aggregates: category stats for top-level roots include descendants,
  // trashed docs and tags are excluded, unclassified counts active docs only.
  const overview = await app.rpcOk('overview.get');
  const catStats = new Map(overview.categoryStats.map((c) => [c.id, c.count]));
  assert.equal(catStats.get('cat:investment'), 1, 'd1 is trashed, d2 remains');
  assert.equal(catStats.get('cat:work'), 1);
  assert.equal(catStats.get('cat:tech'), 0);
  assert.equal(catStats.get('cat:learning'), 0);
  assert.equal(catStats.get('cat:life'), 0);
  assert.equal(overview.stats.active, 4, 'd2,d3,d4,d6');
  assert.equal(overview.stats.trashed, 2, 'd1,d5');
  assert.equal(overview.stats.unclassified, 2, 'd4,d6');
  assert.equal(overview.stats.tags, 2);
  assert.equal(overview.stats.folders, 1);

  // Category/tag counts ignore trashed docs after trash too.
  const byCategoryAfter = new Map((await app.rpcOk('categories.list')).categories.map((c) => [c.id, c]));
  assert.equal(byCategoryAfter.get('cat:investment:stocks').count, 0);
  assert.equal(byCategoryAfter.get('cat:investment:stocks').totalCount, 0);
  assert.equal(byCategoryAfter.get('cat:investment').totalCount, 1);
});

test('date filters are inclusive local calendar days (a UTC-day implementation would fail)', async (t) => {
  let clock = new Date(2025, 2, 1, 23, 30, 0, 0).getTime();
  const app = await useTestApp(t, { now: () => clock });

  async function importAt(name, text, when) {
    clock = when;
    return importReadyText(app, name, text);
  }
  const d1 = await importAt('march1.txt', '三月一日 内容 甲\n', new Date(2025, 2, 1, 23, 30, 0, 0).getTime());
  const d2 = await importAt('march2.txt', '三月二日 内容 乙\n', new Date(2025, 2, 2, 0, 30, 0, 0).getTime());
  const d3 = await importAt('march3.txt', '三月三日 内容 丙\n', new Date(2025, 2, 3, 12, 0, 0, 0).getTime());

  // Local day boundaries: d1 = 2025-03-01 23:30 (+08 → 15:30 UTC), d2 = 2025-03-02 00:30
  // (+08 → 2025-03-01 16:30 UTC). A UTC-day filter would misclassify d2.
  assert.deepEqual(new Set(ids(await app.list({ dateFrom: '2025-03-02' }))), new Set([d2.id, d3.id]));
  assert.deepEqual(ids(await app.list({ dateTo: '2025-03-01' })), [d1.id]);
  assert.deepEqual(ids(await app.list({ dateFrom: '2025-03-02', dateTo: '2025-03-02' })), [d2.id]);
  assert.deepEqual(ids(await app.list({ dateFrom: '2025-03-01', dateTo: '2025-03-01' })), [d1.id]);
  const all = await app.list({ dateFrom: '2025-03-01', dateTo: '2025-03-03' });
  assert.equal(all.total, 3);
  assert.equal((await app.list({ dateFrom: '2025-03-03', dateTo: '2025-03-02' })).total, 0, 'from > to is empty, not an error');

  // Trash view applies the same date filters.
  await app.trash(d2.id);
  assert.deepEqual(ids(await app.list({ dateFrom: '2025-03-02' })), [d3.id]);
  assert.deepEqual(ids(await app.list({ view: 'trash', dateFrom: '2025-03-02', dateTo: '2025-03-02' })), [d2.id]);

  // importedThisWeek starts at local Monday 00:00. 2025-03-03 is a Monday.
  clock = new Date(2025, 2, 3, 13, 0, 0, 0).getTime();
  const overview = await app.rpcOk('overview.get');
  assert.equal(overview.stats.importedThisWeek, 1, 'only d3 (Monday) is active and inside this week');
  assert.equal(overview.stats.active, 2);
  assert.equal(overview.stats.trashed, 1);
});

test('pagination, sorting and relevance ordering are stable and use the documented tie-breaks', async (t) => {
  const base = new Date(2025, 4, 10, 9, 0, 0, 0).getTime();
  let clock = base;
  const app = await useTestApp(t, { now: () => clock });

  // Import s1..s5 one minute apart; importedAt order is s1 < s2 < s3 < s4 < s5.
  const docs = [];
  for (let i = 1; i <= 5; i += 1) {
    clock = base + i * 60_000;
    docs.push(await importReadyText(app, `s${i}.txt`, `内容 序号${i} 共有词\n`));
  }
  const [e1, e2, e3, e4, e5] = docs;

  // Deliberately different updatedAt order than importedAt order.
  const updates = [
    [e1, 'Alpha', 14],
    [e2, 'Bravo', 10],
    [e3, 'Charlie', 12],
    [e4, 'Delta', 11],
    [e5, 'Echo', 13],
  ];
  for (const [doc, title, minute] of updates) {
    clock = base + minute * 60_000;
    await app.updateDoc(doc.id, { title });
  }
  assert.deepEqual(
    (await app.list({ sort: 'title' })).items.map((i) => i.title),
    ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'],
  );

  const importedOrder = [e5.id, e4.id, e3.id, e2.id, e1.id];
  const updatedOrder = [e1.id, e5.id, e3.id, e4.id, e2.id];

  const defaultList = await app.list();
  assert.deepEqual(Object.keys(defaultList).sort(), [...LIST_KEYS].sort());
  assert.deepEqual(ids(defaultList), importedOrder, 'default sort is imported desc');
  assert.equal(defaultList.total, 5);
  assert.equal(defaultList.page, 1);
  assert.equal(defaultList.pageSize, 30);
  assert.equal(defaultList.hasMore, false);
  for (const item of defaultList.items) {
    for (const key of ENTRY_EXTRA_KEYS) assert.ok(key in item, `DocListEntry missing ${key}`);
    assert.equal(item.snippet, null);
    assert.equal(item.lineStart, null);
    assert.equal(item.lineEnd, null);
    assert.deepEqual(item.matchedFields, []);
  }

  assert.deepEqual(ids(await app.list({ sort: 'imported' })), importedOrder);
  assert.deepEqual(ids(await app.list({ sort: 'relevance' })), importedOrder, 'relevance without q falls back to imported');
  assert.deepEqual(ids(await app.list({ sort: 'updated' })), updatedOrder, 'newest update first, not newest import');
  assert.deepEqual(ids(await app.list({ sort: 'title' })), [e1.id, e2.id, e3.id, e4.id, e5.id]);

  // Pagination over the default imported order.
  const p1 = await app.list({ pageSize: 2, page: 1 });
  assert.deepEqual(ids(p1), [e5.id, e4.id]);
  assert.equal(p1.total, 5);
  assert.equal(p1.page, 1);
  assert.equal(p1.pageSize, 2);
  assert.equal(p1.hasMore, true);
  const p2 = await app.list({ pageSize: 2, page: 2 });
  assert.deepEqual(ids(p2), [e3.id, e2.id]);
  assert.equal(p2.hasMore, true);
  const p3 = await app.list({ pageSize: 2, page: 3 });
  assert.deepEqual(ids(p3), [e1.id]);
  assert.equal(p3.hasMore, false);
  const p4 = await app.list({ pageSize: 2, page: 4 });
  assert.deepEqual(p4.items, []);
  assert.equal(p4.total, 5);
  assert.equal(p4.hasMore, false);

  // page < 1 is clamped to 1; pageSize 1..100 is enforced.
  const p0 = await app.list({ pageSize: 2, page: 0 });
  assert.equal(p0.page, 1);
  assert.deepEqual(ids(p0), [e5.id, e4.id]);
  const pNeg = await app.list({ pageSize: 2, page: -7 });
  assert.equal(pNeg.page, 1);
  assert.deepEqual(ids(pNeg), [e5.id, e4.id]);
  const all100 = await app.list({ pageSize: 100 });
  assert.equal(all100.items.length, 5);
  assert.equal(all100.hasMore, false);

  // With q, default sort is relevance: equal body scores fall back to imported desc.
  const allQ = await app.list({ q: '共有词', pageSize: 100 });
  assert.equal(allQ.total, 5);
  assert.deepEqual(ids(allQ), importedOrder, 'equal relevance ties break by importedAt desc');
  for (const item of allQ.items) {
    assert.ok(item.matchedFields.includes('body'));
    assert.equal(item.snippet, '内容 序号' + (item.title === 'Alpha' ? '1' : item.title === 'Bravo' ? '2' : item.title === 'Charlie' ? '3' : item.title === 'Delta' ? '4' : '5') + ' [[共有词]]');
  }
  assert.deepEqual(ids(await app.list({ q: '共有词', sort: 'title' })), [e1.id, e2.id, e3.id, e4.id, e5.id]);
  const qPage = await app.list({ q: '共有词', pageSize: 2, page: 2 });
  assert.equal(qPage.total, 5);
  assert.equal(qPage.hasMore, true);
  assert.deepEqual(ids(qPage), [e3.id, e2.id]);

  // Relevance: a title hit (8) outranks a newer body-only hit (1).
  const b = await addText(app, 'score-body.txt', '普通正文 评分词\n');
  let clock2 = base + 60 * 60_000;
  clock = clock2;
  const a = await addText(app, 'score-title.txt', '普通正文\n', { title: '评分词 标题' });
  clock2 += 60_000;
  clock = clock2;
  const relevance = await app.list({ q: '评分词' });
  const relevanceIds = ids(relevance);
  assert.equal(relevance.total, 2);
  assert.ok(relevanceIds.indexOf(a.id) < relevanceIds.indexOf(b.id), `title hit must outrank body hit: ${relevanceIds.join(',')}`);
  assert.deepEqual(relevance.items[0].matchedFields, ['title']);
  assert.deepEqual(await app.list({ q: '评分词', sort: 'imported' }).then(ids), [a.id, b.id], 'imported sort keeps newest first');
});

test('overview aggregates: stats, recent lists, pending unclassified docs and totalBytes', async (t) => {
  let clock = new Date(2025, 4, 4, 10, 0, 0, 0).getTime();
  const app = await useTestApp(t, { now: () => clock });
  const day = (d, h, m = 0) => new Date(2025, 4, d, h, m, 0, 0).getTime();

  // One old doc from the previous week (Sunday 2025-05-04).
  clock = day(4, 10, 0);
  const old1 = await importReadyText(app, 'old1.txt', '旧资料 内容 甲\n');

  // Seven active docs imported on Monday 2025-05-12, one minute apart.
  const fresh = [];
  for (let i = 1; i <= 7; i += 1) {
    clock = day(12, 10, i);
    fresh.push(await importReadyText(app, `new${i}.txt`, `新资料 ${i} 内容 乙\n`));
  }
  // A trashed doc imported this week.
  clock = day(13, 10, 0);
  const trashed = await importReadyText(app, 'trashed.txt', '回收资料 内容 丙\n');
  await app.trash(trashed.id);

  // Updates on Wednesday 2025-05-14 (clock moved onward).
  clock = day(14, 9, 0);
  await app.updateDoc(old1.id, { title: '旧资料已更新' });
  clock = day(14, 9, 5);
  await app.updateDoc(fresh[2].id, { title: '新资料三已更新' }); // new3
  clock = day(14, 9, 10);
  await app.updateDoc(fresh[0].id, { title: '新资料一已更新' }); // new1

  // Categorize new2 (investment) and new6 (work); tag new2.
  clock = day(14, 9, 20);
  const tag = (await app.rpcOk('tags.create', { name: '总览标签' })).tag;
  await app.updateDoc(fresh[1].id, { categoryIds: ['cat:investment:stocks'], tagNames: [tag.name] });
  clock = day(14, 9, 21);
  await app.updateDoc(fresh[5].id, { categoryIds: ['cat:work:workflow'] });

  clock = day(14, 9, 30);
  await app.whenIdle();
  const overview = await app.rpcOk('overview.get');

  // active: old1 + new1..new7 = 8; trashed: 1.
  assert.equal(overview.stats.active, 8);
  assert.equal(overview.stats.trashed, 1);
  assert.equal(overview.stats.importedThisWeek, 7, 'old1 is last week; the trashed doc is excluded');
  assert.equal(overview.stats.unclassified, 6, 'old1,new1,new3,new4,new5,new7');
  assert.equal(overview.stats.processing, 0);
  assert.equal(overview.stats.failed, 0);
  assert.equal(overview.stats.deferred, 0);
  assert.equal(overview.stats.categories, 24);
  assert.equal(overview.stats.tags, 1);
  assert.equal(overview.stats.folders, 0);
  const allSizes = [old1, ...fresh, trashed].reduce((sum, d) => sum + d.sizeBytes, 0);
  assert.equal(overview.stats.totalBytes, allSizes, 'totalBytes includes active and trashed docs');
  assert.deepEqual(overview.learningRecent, []);

  // recentImports: newest 6 active by importedAt (trashed excluded, old1 excluded).
  assert.deepEqual(
    overview.recentImports.map((d) => d.originalName),
    ['new7.txt', 'new6.txt', 'new5.txt', 'new4.txt', 'new3.txt', 'new2.txt'],
  );
  assert.ok(overview.recentImports.every((d) => d.trashedAt === null));

  // recentUpdates: newest 6 active by updatedAt.
  assert.deepEqual(
    overview.recentUpdates.map((d) => d.originalName),
    ['new6.txt', 'new2.txt', 'new1.txt', 'new3.txt', 'old1.txt', 'new7.txt'],
    'new6/new2 were updated at 09:21/09:20, new1 09:10, new3 09:05, old1 09:00, then new7 imported 10:07',
  );

  // pendingDocs: up to 6 active docs with no categories, newest updatedAt first.
  assert.deepEqual(
    overview.pendingDocs.map((d) => d.originalName),
    ['new1.txt', 'new3.txt', 'old1.txt', 'new7.txt', 'new5.txt', 'new4.txt'].sort(() => 0),
  );
  // Deterministic order: new1 (09:10), new3 (09:05), old1 (09:00), new7 (import 10:07), new5 (10:05), new4 (10:04).
  assert.deepEqual(
    overview.pendingDocs.map((d) => d.originalName),
    ['new1.txt', 'new3.txt', 'old1.txt', 'new7.txt', 'new5.txt', 'new4.txt'],
  );
  assert.ok(overview.pendingDocs.every((d) => d.categories.length === 0 && d.trashedAt === null));

  const catStats = new Map(overview.categoryStats.map((c) => [c.id, c]));
  assert.equal(catStats.get('cat:investment').count, 1);
  assert.equal(catStats.get('cat:work').count, 1);
  assert.equal(catStats.get('cat:tech').count, 0);
  assert.equal(overview.categoryStats.length, 5);
});

test('trash view: search, counts and filters only see trashed docs; active view excludes them', async (t) => {
  const app = await useTestApp(t);
  const active = await addText(app, 'active.txt', '共享词 活跃内容 甲\n', { tagNames: ['共享标签'] });
  const trashed = await addText(app, 'trash.txt', '共享词 回收内容 乙\n', { tagNames: ['共享标签'] });
  const pdf = await app.importBuffer('trash.pdf', (await import('./helpers.js')).fixture('pdf').data);
  await app.trash(trashed.id);
  await app.trash(pdf.document.id);

  const activeSearch = await app.list({ q: '共享词' });
  assert.equal(activeSearch.total, 1);
  assert.deepEqual(ids(activeSearch), [active.id]);
  const trashSearch = await app.list({ view: 'trash', q: '共享词' });
  assert.equal(trashSearch.total, 1);
  assert.deepEqual(ids(trashSearch), [trashed.id]);
  const trashItem = trashSearch.items[0];
  assert.ok(trashItem.trashedAt);
  assert.ok(trashItem.snippet.includes('[[共享词]]'));
  assert.ok(trashItem.matchedFields.includes('body'));

  assert.equal((await app.list({ q: '回收内容' })).total, 0, 'active view must not search trashed bodies');
  assert.equal((await app.list({ view: 'trash', q: '活跃内容' })).total, 0);
  assert.deepEqual(ids(await app.list({ view: 'trash', q: '回收内容' })), [trashed.id]);

  // Metadata search in trash only.
  const metaTrash = await app.list({ view: 'trash', q: 'trash.pdf' });
  assert.equal(metaTrash.total, 1);
  assert.equal(metaTrash.items[0].id, pdf.document.id);

  // Trash view contents and ordering by importedAt desc.
  const allTrash = await app.list({ view: 'trash' });
  assert.equal(allTrash.total, 2);
  assert.deepEqual(new Set(ids(allTrash)), new Set([trashed.id, pdf.document.id]));
  assert.deepEqual(await app.list({ view: 'trash', ext: 'pdf' }).then(ids), [pdf.document.id]);
  assert.deepEqual(await app.list({ view: 'trash', ext: 'txt' }).then(ids), [trashed.id]);
  assert.equal(allTrash.items.every((item) => item.trashedAt !== null), true);

  // Active view total excludes trashed; unclassified only counts active docs.
  assert.equal((await app.list()).total, 1);
  assert.equal((await app.list({ unclassified: true })).total, 1);
  assert.deepEqual(ids(await app.list({ unclassified: true })), [active.id]);
  assert.equal((await app.list({ tagId: (await app.rpcOk('tags.list')).tags[0].id })).total, 1, 'tag count/filter sees active only');
  assert.equal((await app.rpcOk('overview.get')).stats.active, 1);
  assert.equal((await app.rpcOk('overview.get')).stats.trashed, 2);

  // Restore brings it back into the active view and active search.
  await app.restore(trashed.id);
  const restored = await app.list({ q: '共享词' });
  assert.equal(restored.total, 2);
  assert.equal((await app.list({ view: 'trash' })).total, 1);
  assert.equal(restored.items.find((item) => item.id === trashed.id).trashedAt, null);
});

test('documents.list validates payload fields and enum/range constraints', async (t) => {
  const app = await useTestApp(t);
  const bad = async (payload, code, label) => {
    const res = await app.callRpc('documents.list', payload);
    assert.equal(res.ok, false, `${label}: expected error, got ${JSON.stringify(res)}`);
    assert.equal(res.error.code, code, `${label}: ${JSON.stringify(res.error)}`);
    assert.equal(typeof res.error.message, 'string');
    assert.ok(res.error.message.length > 0);
  };

  await bad({ view: 'all' }, 'bad_request', 'view');
  await bad({ view: 1 }, 'bad_request', 'view type');
  await bad({ q: 5 }, 'bad_request', 'q type');
  await bad({ q: ['a'] }, 'bad_request', 'q array');
  await bad({ unclassified: 'yes' }, 'bad_request', 'unclassified');
  await bad({ sort: 'newest' }, 'bad_request', 'sort');
  await bad({ sort: 1 }, 'bad_request', 'sort type');
  await bad({ ext: 'exe' }, 'bad_request', 'ext');
  await bad({ ext: 5 }, 'bad_request', 'ext type');
  await bad({ folderId: 'missing-folder' }, 'not_found', 'folderId');
  await bad({ categoryId: 'missing-category' }, 'not_found', 'categoryId');
  await bad({ tagId: 'missing-tag' }, 'not_found', 'tagId');
  await bad({ folderId: 5 }, 'bad_request', 'folderId type');
  await bad({ categoryId: 5 }, 'bad_request', 'categoryId type');
  await bad({ tagId: 5 }, 'bad_request', 'tagId type');
  await bad({ page: 1.5 }, 'bad_request', 'page float');
  await bad({ page: '2' }, 'bad_request', 'page string');
  await bad({ pageSize: 0 }, 'bad_request', 'pageSize 0');
  await bad({ pageSize: 101 }, 'bad_request', 'pageSize 101');
  await bad({ pageSize: '10' }, 'bad_request', 'pageSize string');
  await bad({ dateFrom: '2025-02-30' }, 'bad_request', 'dateFrom impossible');
  await bad({ dateFrom: '2025-3-1' }, 'bad_request', 'dateFrom format');
  await bad({ dateTo: '2025-13-01' }, 'bad_request', 'dateTo month');
  await bad({ dateTo: 'not-a-date' }, 'bad_request', 'dateTo format');
  await bad({ dateTo: 20250301 }, 'bad_request', 'dateTo type');
  await bad([], 'bad_request', 'payload array');
  await bad('string', 'bad_request', 'payload string');

  // Explicit null / empty-string filters are treated as absent, and page<1 clamps.
  const page = await app.list({ view: null, q: null, folderId: '', categoryId: '', tagId: '', ext: '', dateFrom: null, dateTo: '', sort: null, unclassified: null, page: 0 });
  assert.equal(page.page, 1);
  assert.equal(page.total, 0);
  assert.deepEqual(page.items, []);
  // Unknown endpoint and missing/non-string id payloads.
  const unknown = await app.callRpc('does.not.exist', {});
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'unknown_endpoint');
  assert.equal((await app.callRpc('documents.get', {})).error.code, 'bad_request');
  assert.equal((await app.callRpc('documents.get', { id: 7 })).error.code, 'bad_request');
  assert.equal((await app.callRpc('documents.get', { id: 'missing-doc' })).error.code, 'not_found');
  assert.equal((await app.callRpc('documents.get', null)).error.code, 'bad_request');
});
