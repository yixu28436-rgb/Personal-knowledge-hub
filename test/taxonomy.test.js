/**
 * Taxonomy: virtual folders, multi-level categories and tags — creation,
 * validation, tree order, cycles/depth, duplicate names, moves, deletion
 * guards, counts, audit and persistence.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTempDir,
  createTestApp,
  dbRows,
  importReadyText,
  removeTempDir,
  useTestApp,
} from './helpers.js';

async function addText(app, name, text, patch) {
  let doc = await importReadyText(app, name, text);
  if (patch) doc = (await app.updateDoc(doc.id, patch)).document;
  return doc;
}

test('folders: create/list/order/depth/validation and counts', async (t) => {
  const app = await useTestApp(t);
  const assertError = async (endpoint, payload, code, label) => {
    const res = await app.callRpc(endpoint, payload);
    assert.equal(res.ok, false, `${label}: expected error`);
    assert.equal(res.error.code, code, `${label}: ${res.error.code} (${res.error.message})`);
  };

  const root = (await app.rpcOk('folders.create', { name: '  工作资料  ' })).folder;
  assert.deepEqual(Object.keys(root).sort(), ['count', 'id', 'name', 'parentId', 'sort']);
  assert.equal(root.name, '工作资料');
  assert.equal(root.parentId, null);
  assert.equal(root.sort, 0);
  assert.equal(root.count, 0);
  const child = (await app.rpcOk('folders.create', { name: '项目 A', parentId: root.id })).folder;
  assert.equal(child.parentId, root.id);
  assert.equal(child.sort, 0);
  const root2 = (await app.rpcOk('folders.create', { name: '归档' })).folder;
  assert.equal(root2.sort, 1);
  const child2 = (await app.rpcOk('folders.create', { name: '项目 B', parentId: root.id })).folder;
  assert.equal(child2.sort, 1);

  // list is the tree order (parent followed by its children, by sort).
  const list = (await app.rpcOk('folders.list')).folders;
  assert.deepEqual(list.map((f) => f.name), ['工作资料', '项目 A', '项目 B', '归档']);

  // Duplicate sibling names are case-insensitive; same name under another parent is fine.
  await assertError('folders.create', { name: '工作资料' }, 'duplicate_name', 'root duplicate');
  await assertError('folders.create', { name: '项目 A', parentId: root.id }, 'duplicate_name', 'child duplicate');
  const other = (await app.rpcOk('folders.create', { name: '归档', parentId: child.id })).folder;
  assert.equal(other.parentId, child.id);

  // Name validation.
  await assertError('folders.create', {}, 'name_required', 'missing name');
  await assertError('folders.create', { name: '' }, 'name_required', 'empty name');
  await assertError('folders.create', { name: '   ' }, 'name_required', 'blank name');
  await assertError('folders.create', { name: 'x'.repeat(81) }, 'name_too_long', '>80 name');
  await assertError('folders.create', { name: 5 }, 'bad_request', 'non-string name');
  await assertError('folders.create', { name: 'bad\u0000folder' }, 'bad_request', 'control char');
  await assertError('folders.create', { name: 'ok', parentId: 'missing-parent' }, 'invalid_parent', 'missing parent');
  await assertError('folders.create', { name: 'ok', parentId: '' }, 'bad_request', 'empty parent');
  const exactly80 = (await app.rpcOk('folders.create', { name: '目'.repeat(80) })).folder;
  assert.equal(exactly80.name.length, 80);

  // Depth limit 8: chain root(1) → d2 ... → d8 is allowed; a child below d8 fails.
  let parentId = null;
  const chain = [];
  for (let depth = 1; depth <= 8; depth += 1) {
    const created = (await app.rpcOk('folders.create', { name: `深度 ${depth}`, parentId })).folder;
    chain.push(created);
    parentId = created.id;
  }
  await assertError('folders.create', { name: '深度 9', parentId }, 'max_depth', 'depth 9');
  assert.equal((await app.rpcOk('folders.list')).folders.some((f) => f.name === '深度 9'), false);

  // Counts: active docs directly in a folder; trashed docs do not count.
  const folder = (await app.rpcOk('folders.create', { name: '计数文件夹' })).folder;
  const d1 = await addText(app, 'count1.txt', '计数 一\n', { folderId: folder.id });
  const d2 = await addText(app, 'count2.txt', '计数 二\n', { folderId: folder.id });
  assert.equal((await app.rpcOk('folders.list')).folders.find((f) => f.id === folder.id).count, 2);
  await app.trash(d2.id);
  assert.equal((await app.rpcOk('folders.list')).folders.find((f) => f.id === folder.id).count, 1);
  assert.equal((await app.getDoc(d1.id)).folderName, '计数文件夹');
  assert.deepEqual((await app.list({ folderId: folder.id })).items.map((i) => i.id), [d1.id]);

  // Audit rows.
  const audits = dbRows(app, "SELECT action, entity_type, entity_id, detail_json FROM audit_log WHERE entity_type = 'folder' ORDER BY id");
  assert.ok(audits.length >= 10);
  assert.ok(audits.every((a) => a.action.startsWith('folder.')));
  const createAudit = audits.find((a) => a.entity_id === root.id && a.action === 'folder.create');
  assert.equal(JSON.parse(createAudit.detail_json).name, '工作资料');
});

test('folders: update, move, cycles, depth, duplicates, delete guards and folderName propagation', async (t) => {
  const app = await useTestApp(t);
  const assertError = async (endpoint, payload, code, label) => {
    const res = await app.callRpc(endpoint, payload);
    assert.equal(res.ok, false, `${label}: expected error`);
    assert.equal(res.error.code, code, `${label}: ${res.error.code} (${res.error.message})`);
  };

  const a = (await app.rpcOk('folders.create', { name: 'A' })).folder;
  const a1 = (await app.rpcOk('folders.create', { name: 'A1', parentId: a.id })).folder;
  const b = (await app.rpcOk('folders.create', { name: 'B' })).folder;
  const b1 = (await app.rpcOk('folders.create', { name: 'B1', parentId: b.id })).folder;

  await assertError('folders.update', { id: a.id }, 'nothing_to_update', 'empty patch');
  await assertError('folders.update', { id: 'missing' }, 'not_found', 'missing folder');
  await assertError('folders.update', { id: a.id, name: '' }, 'name_required', 'empty name');
  await assertError('folders.update', { id: a.id, name: 'x'.repeat(81) }, 'name_too_long', 'long name');
  await assertError('folders.update', { id: a.id, name: 5 }, 'bad_request', 'non-string name');

  // Rename (trimmed); renaming to its own name is allowed.
  const renamed = (await app.rpcOk('folders.update', { id: a1.id, name: '  A1 新名  ' })).folder;
  assert.equal(renamed.name, 'A1 新名');
  assert.equal(renamed.parentId, a.id);
  const sameName = (await app.rpcOk('folders.update', { id: a1.id, name: 'A1 新名' })).folder;
  assert.equal(sameName.name, 'A1 新名');
  // Duplicate root names are case-insensitive.
  await assertError('folders.update', { id: b.id, name: 'a' }, 'duplicate_name', 'case-insensitive duplicate at root');

  // Move A1 under B; it gets the next sort in B, and counts/order follow.
  const moved = (await app.rpcOk('folders.update', { id: a1.id, parentId: b.id })).folder;
  assert.equal(moved.parentId, b.id);
  assert.equal(moved.sort, 1);
  // Duplicate sibling name after the move (B1 and A1 now share parent B).
  await assertError('folders.update', { id: a1.id, name: 'b1' }, 'duplicate_name', 'rename to sibling name');
  let list = (await app.rpcOk('folders.list')).folders;
  assert.deepEqual(list.map((f) => f.name), ['A', 'B', 'B1', 'A1 新名']);

  // Cycles and invalid parents.
  await assertError('folders.update', { id: b.id, parentId: b.id }, 'cycle', 'self parent');
  await assertError('folders.update', { id: b.id, parentId: a1.id }, 'cycle', 'descendant parent');
  await assertError('folders.update', { id: b.id, parentId: 'missing-parent' }, 'invalid_parent', 'missing parent');

  // Move A1 back to root; null parent moves to root, sort is after existing roots.
  const toRoot = (await app.rpcOk('folders.update', { id: a1.id, parentId: null })).folder;
  assert.equal(toRoot.parentId, null);
  assert.equal(toRoot.sort, 2);
  list = (await app.rpcOk('folders.list')).folders;
  assert.deepEqual(list.map((f) => f.name), ['A', 'B', 'B1', 'A1 新名']);

  // Depth on move: moving a subtree with height 2 under a depth-7 node would be depth 9.
  let parentId = null;
  for (let depth = 1; depth <= 7; depth += 1) {
    parentId = (await app.rpcOk('folders.create', { name: `深链 ${depth}`, parentId })).folder.id;
  }
  const tree = (await app.rpcOk('folders.create', { name: '待移动树' })).folder;
  await app.rpcOk('folders.create', { name: '待移动子树', parentId: tree.id });
  await assertError('folders.update', { id: tree.id, parentId }, 'max_depth', 'move exceeds depth 8');
  // The same tree fits when moved under a shallow node.
  const shallowFit = (await app.rpcOk('folders.update', { id: tree.id, parentId: a.id })).folder;
  assert.equal(shallowFit.parentId, a.id);

  // Rename + move in one call records both changed fields.
  const both = (await app.rpcOk('folders.update', { id: b1.id, name: 'B1 改名', parentId: null })).folder;
  assert.equal(both.name, 'B1 改名');
  assert.equal(both.parentId, null);

  // Delete guards: children block, active docs block, trashed docs block.
  await assertError('folders.delete', { id: a.id }, 'folder_not_empty', 'has child folders');
  const docA = await addText(app, 'folder-doc.txt', '文件夹文档 内容\n', { folderId: b.id });
  await assertError('folders.delete', { id: b.id }, 'folder_not_empty', 'has active doc');
  // Move the active doc away: deletion then succeeds.
  const movedDoc = await app.updateDoc(docA.id, { folderId: b1.id });
  assert.equal(movedDoc.document.folderName, 'B1 改名');
  assert.equal((await app.rpcOk('folders.list')).folders.find((f) => f.id === b.id).count, 0);
  const deletedB = await app.rpcOk('folders.delete', { id: b.id });
  assert.deepEqual(deletedB, { deleted: true });
  assert.equal((await app.rpcOk('folders.list')).folders.some((f) => f.id === b.id), false);

  // A doc in the trash still blocks folder deletion until it is moved away.
  const docB = await addText(app, 'folder-trash.txt', '废纸篓文档 内容\n', { folderId: b1.id });
  await app.trash(docB.id);
  await assertError('folders.delete', { id: b1.id }, 'folder_not_empty', 'has trashed doc');
  await app.restore(docB.id);
  await app.updateDoc(docB.id, { folderId: null });
  await app.updateDoc(docA.id, { folderId: null });
  assert.deepEqual(await app.rpcOk('folders.delete', { id: b1.id }), { deleted: true });

  // Delete child then parent (the '待移动树' subtree moved under A is the only child left).
  await assertError('folders.delete', { id: a.id }, 'folder_not_empty', 'still has children');
  const subChild = (await app.rpcOk('folders.list')).folders.find((f) => f.name === '待移动子树');
  assert.ok(subChild);
  assert.deepEqual(await app.rpcOk('folders.delete', { id: subChild.id }), { deleted: true });
  assert.deepEqual(await app.rpcOk('folders.delete', { id: tree.id }), { deleted: true });
  assert.deepEqual(await app.rpcOk('folders.delete', { id: a.id }), { deleted: true });
  await assertError('folders.delete', { id: 'missing' }, 'not_found', 'delete missing');

  // Audit recorded update/delete actions.
  const audits = dbRows(app, "SELECT action, entity_id, detail_json FROM audit_log WHERE entity_type = 'folder'");
  const updateAudit = audits.find((x) => x.action === 'folder.update' && x.entity_id === b1.id && JSON.parse(x.detail_json).changedFields?.length === 2);
  assert.ok(updateAudit, 'rename+move audit with two changed fields');
  const deleteAudit = audits.find((x) => x.action === 'folder.delete' && x.entity_id === b.id);
  assert.ok(deleteAudit);
});

test('categories: seeded tree, create/validation/depth, counts, move and cycle guards', async (t) => {
  const app = await useTestApp(t);
  const assertError = async (endpoint, payload, code, label) => {
    const res = await app.callRpc(endpoint, payload);
    assert.equal(res.ok, false, `${label}: expected error`);
    assert.equal(res.error.code, code, `${label}: ${res.error.code} (${res.error.message})`);
  };

  const seeded = (await app.rpcOk('categories.list')).categories;
  assert.equal(seeded.length, 24);
  const rootsBefore = seeded.filter((c) => c.parentId === null).map((c) => c.id);

  // Create a root and a child.
  const root = (await app.rpcOk('categories.create', { name: '  自建根分类  ' })).category;
  assert.deepEqual(Object.keys(root).sort(), ['count', 'id', 'name', 'parentId', 'preset', 'sort', 'totalCount']);
  assert.equal(root.name, '自建根分类');
  assert.equal(root.parentId, null);
  assert.equal(root.preset, 0);
  assert.equal(root.count, 0);
  assert.equal(root.totalCount, 0);
  assert.equal(root.sort, 5, 'new root sorts after the five presets');
  const child = (await app.rpcOk('categories.create', { name: '子分类', parentId: root.id })).category;
  assert.equal(child.parentId, root.id);
  assert.equal(child.sort, 0);
  const child2 = (await app.rpcOk('categories.create', { name: '子分类二', parentId: root.id })).category;
  assert.equal(child2.sort, 1);

  // Sibling duplicates (case-insensitive) and seeded-name collisions.
  await assertError('categories.create', { name: '自建根分类' }, 'duplicate_name', 'root duplicate');
  await assertError('categories.create', { name: '子分类', parentId: root.id }, 'duplicate_name', 'child duplicate');
  await assertError('categories.create', { name: '股票投资', parentId: 'cat:investment' }, 'duplicate_name', 'seeded duplicate');
  const other = (await app.rpcOk('categories.create', { name: '子分类', parentId: 'cat:life' })).category;
  assert.equal(other.parentId, 'cat:life', 'same name under another parent is allowed');

  // Validation.
  await assertError('categories.create', {}, 'name_required', 'missing name');
  await assertError('categories.create', { name: '   ' }, 'name_required', 'blank name');
  await assertError('categories.create', { name: 'x'.repeat(81) }, 'name_too_long', '>80 name');
  await assertError('categories.create', { name: 5 }, 'bad_request', 'non-string name');
  await assertError('categories.create', { name: 'bad\u0000cat' }, 'bad_request', 'control char');
  await assertError('categories.create', { name: 'ok', parentId: 'missing-parent' }, 'invalid_parent', 'missing parent');
  const exactly80 = (await app.rpcOk('categories.create', { name: '分'.repeat(80) })).category;
  assert.equal(exactly80.name.length, 80);

  // Max depth 5 (presets already occupy depth 1–2 under investment > stocks).
  const depth3 = (await app.rpcOk('categories.create', { name: '层三', parentId: 'cat:investment:stocks' })).category;
  const depth4 = (await app.rpcOk('categories.create', { name: '层四', parentId: depth3.id })).category;
  const depth5 = (await app.rpcOk('categories.create', { name: '层五', parentId: depth4.id })).category;
  await assertError('categories.create', { name: '层六', parentId: depth5.id }, 'max_depth', 'depth 6');

  // Update name (trimmed) and preset rename keeps preset=1.
  const renamed = (await app.rpcOk('categories.update', { id: root.id, name: '  改名根  ' })).category;
  assert.equal(renamed.name, '改名根');
  const renamedPreset = (await app.rpcOk('categories.update', { id: 'cat:investment:etf', name: 'ETF 指数' })).category;
  assert.equal(renamedPreset.name, 'ETF 指数');
  assert.equal(renamedPreset.preset, 1);
  await assertError('categories.update', { id: root.id }, 'nothing_to_update', 'empty patch');
  await assertError('categories.update', { id: 'missing' }, 'not_found', 'missing category');
  await assertError('categories.update', { id: root.id, name: '' }, 'name_required', 'empty name');
  await assertError('categories.update', { id: root.id, name: 'x'.repeat(81) }, 'name_too_long', 'long name');
  await assertError('categories.update', { id: child2.id, name: '子分类' }, 'duplicate_name', 'rename to sibling name');

  // Move a subtree under another root: descendants stay attached; cycle guards.
  const moved = (await app.rpcOk('categories.update', { id: root.id, parentId: 'cat:life' })).category;
  assert.equal(moved.parentId, 'cat:life');
  let list = (await app.rpcOk('categories.list')).categories;
  assert.equal(list.find((c) => c.id === child.id).parentId, root.id, 'descendant parent unchanged');
  assert.equal(list.find((c) => c.id === child2.id).parentId, root.id);
  assert.ok(list.findIndex((c) => c.id === 'cat:life') < list.findIndex((c) => c.id === root.id));
  const childUnderLife = list.find((c) => c.id === root.id).sort;
  assert.equal(childUnderLife, 4, 'sort after the three life children plus the custom 子分类');
  await assertError('categories.update', { id: root.id, parentId: root.id }, 'cycle', 'self parent');
  await assertError('categories.update', { id: root.id, parentId: child.id }, 'cycle', 'descendant parent');
  await assertError('categories.update', { id: root.id, parentId: 'missing-parent' }, 'invalid_parent', 'missing parent');

  // Move root (with children) under depth-4 node would exceed depth 5: depth 4 + 1 + height 2 - 1 = 6.
  await assertError('categories.update', { id: root.id, parentId: depth4.id }, 'max_depth', 'move exceeds depth 5');

  // Move back to root (null) and check ordering.
  const backToRoot = (await app.rpcOk('categories.update', { id: root.id, parentId: null })).category;
  assert.equal(backToRoot.parentId, null);
  assert.equal(backToRoot.sort, 7, 'after the preset roots and the earlier 80-char root');
  list = (await app.rpcOk('categories.list')).categories;
  const rootOrder = list.filter((c) => c.parentId === null).map((c) => c.id);
  assert.deepEqual(rootOrder.slice(0, 5), rootsBefore);
  assert.ok(rootOrder.indexOf(root.id) > rootOrder.indexOf('cat:life'));

  // Counts: direct + subtree, active docs only.
  const d1 = await addText(app, 'cat1.txt', '分类计数 一\n', { categoryIds: ['cat:investment:stocks', 'cat:life:knowledge'] });
  const d2 = await addText(app, 'cat2.txt', '分类计数 二\n', { categoryIds: ['cat:investment:etf'] });
  const d3 = await addText(app, 'cat3.txt', '分类计数 三\n', { categoryIds: [depth5.id] });
  let shapes = new Map((await app.rpcOk('categories.list')).categories.map((c) => [c.id, c]));
  assert.equal(shapes.get('cat:investment:stocks').count, 1);
  assert.equal(shapes.get('cat:investment:stocks').totalCount, 2, 'd1 directly + d3 under the depth chain');
  assert.equal(shapes.get('cat:investment:etf').count, 1);
  assert.equal(shapes.get('cat:investment').count, 0);
  assert.equal(shapes.get('cat:investment').totalCount, 3, 'd1 + d2 + d3');
  assert.equal(shapes.get('cat:life').count, 0);
  assert.equal(shapes.get('cat:life').totalCount, 1);
  assert.equal(shapes.get('cat:life:knowledge').count, 1);
  assert.equal(shapes.get(depth3.id).count, 0);
  assert.equal(shapes.get(depth3.id).totalCount, 1, 'depth-5 doc rolls up the subtree');
  assert.equal(shapes.get(depth4.id).totalCount, 1);
  assert.equal(shapes.get(depth5.id).count, 1);
  // Trashing removes docs from counts.
  await app.trash(d1.id);
  shapes = new Map((await app.rpcOk('categories.list')).categories.map((c) => [c.id, c]));
  assert.equal(shapes.get('cat:investment:stocks').count, 0);
  assert.equal(shapes.get('cat:investment:stocks').totalCount, 1, 'd3 remains under the (trashed d1-free) stocks subtree');
  assert.equal(shapes.get('cat:investment').totalCount, 2, 'd2 + d3');
  assert.equal(shapes.get('cat:life').totalCount, 0);
  // Audit rows for create/update.
  const audits = dbRows(app, "SELECT action, entity_type, entity_id, detail_json FROM audit_log WHERE entity_type = 'category'");
  assert.ok(audits.some((a) => a.action === 'category.create'));
  assert.ok(audits.some((a) => a.action === 'category.update' && a.entity_id === 'cat:investment:etf'));
  assert.ok(audits.filter((a) => a.action === 'category.create').length >= 6);
});

test('categories: delete guards (children, active docs, trashed docs); deleting presets; no revive on reopen', async (t) => {
  const dir = createTempDir('pkh-cat-');
  t.after(() => removeTempDir(dir));
  let app = await createTestApp({ dataDir: dir });
  try {
    const assertError = async (endpoint, payload, code, label) => {
      const res = await app.callRpc(endpoint, payload);
      assert.equal(res.ok, false, `${label}: expected error`);
      assert.equal(res.error.code, code, `${label}: ${res.error.code} (${res.error.message})`);
    };
    // Child categories block deletion.
    const parent = (await app.rpcOk('categories.create', { name: '待删父类', parentId: null })).category;
    const child = (await app.rpcOk('categories.create', { name: '待删子类', parentId: parent.id })).category;
    await assertError('categories.delete', { id: parent.id }, 'category_not_empty', 'child blocks');
    assert.deepEqual(await app.rpcOk('categories.delete', { id: child.id }), { deleted: true });
    assert.deepEqual(await app.rpcOk('categories.delete', { id: parent.id }), { deleted: true });
    await assertError('categories.delete', { id: parent.id }, 'not_found', 'already deleted');

    // Active doc reference blocks deletion; clearing associations unblocks.
    const doc1 = await addText(app, 'catdelete1.txt', '分类删除 一\n', { categoryIds: ['cat:learning:reading'] });
    await assertError('categories.delete', { id: 'cat:learning:reading' }, 'category_not_empty', 'active doc blocks');
    await app.updateDoc(doc1.id, { categoryIds: [] });
    assert.deepEqual(await app.rpcOk('categories.delete', { id: 'cat:learning:reading' }), { deleted: true });

    // Trashed doc reference also blocks deletion until the doc is restored and cleared.
    const doc2 = await addText(app, 'catdelete2.txt', '分类删除 二\n', { categoryIds: ['cat:life:lessons'] });
    await app.trash(doc2.id);
    await assertError('categories.delete', { id: 'cat:life:lessons' }, 'category_not_empty', 'trashed doc blocks');
    await app.restore(doc2.id);
    await app.updateDoc(doc2.id, { categoryIds: [] });
    assert.deepEqual(await app.rpcOk('categories.delete', { id: 'cat:life:lessons' }), { deleted: true });

    // Deleting a preset leaf does not revive after reopen.
    assert.deepEqual(await app.rpcOk('categories.delete', { id: 'cat:tech:automation' }), { deleted: true });
    await app.stop();
    app = await createTestApp({ dataDir: dir });
    let cats = (await app.rpcOk('categories.list')).categories;
    assert.equal(cats.some((c) => c.id === 'cat:tech:automation'), false, 'deleted preset must stay deleted');
    assert.equal(cats.length, 21, '24 presets minus 3 deleted presets; both custom categories were deleted');
    // Preset renames are not reverted by reopen either.
    await app.rpcOk('categories.update', { id: 'cat:investment:etf', name: '自定义 ETF 名称' });
    await app.stop();
    app = await createTestApp({ dataDir: dir });
    cats = (await app.rpcOk('categories.list')).categories;
    assert.equal(cats.find((c) => c.id === 'cat:investment:etf').name, '自定义 ETF 名称');
    assert.equal(cats.find((c) => c.id === 'cat:investment:etf').preset, 1);
    const audit = dbRows(app, "SELECT action, entity_id FROM audit_log WHERE action = 'category.delete'");
    assert.ok(audit.some((a) => a.entity_id === 'cat:tech:automation'));
    assert.ok(audit.some((a) => a.entity_id === 'cat:learning:reading'));
  } finally {
    await app.stop().catch(() => {});
    removeTempDir(dir);
  }
});

test('tags: create/list ordering/validation, counts, rename and delete across active and trashed docs', async (t) => {
  const app = await useTestApp(t);
  const assertError = async (endpoint, payload, code, label) => {
    const res = await app.callRpc(endpoint, payload);
    assert.equal(res.ok, false, `${label}: expected error`);
    assert.equal(res.error.code, code, `${label}: ${res.error.code} (${res.error.message})`);
  };

  const beta = (await app.rpcOk('tags.create', { name: '  beta  ' })).tag;
  assert.deepEqual(Object.keys(beta).sort(), ['count', 'id', 'name']);
  assert.equal(beta.name, 'beta');
  assert.equal(beta.count, 0);
  const alpha = (await app.rpcOk('tags.create', { name: 'Alpha' })).tag;
  const gamma = (await app.rpcOk('tags.create', { name: '中文标签' })).tag;
  // list is sorted by name_norm: alpha < beta < 中文标签.
  let tags = (await app.rpcOk('tags.list')).tags;
  assert.deepEqual(tags.map((x) => x.name), ['Alpha', 'beta', '中文标签']);
  // Tag create audit.
  assert.equal(dbRows(app, "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'tag.create'")[0].c, 3);

  // Validation and duplicates.
  await assertError('tags.create', { name: 'alpha' }, 'duplicate_name', 'case-insensitive duplicate');
  await assertError('tags.create', { name: '中文标签' }, 'duplicate_name', 'duplicate tag');
  await assertError('tags.create', {}, 'name_required', 'missing name');
  await assertError('tags.create', { name: '   ' }, 'name_required', 'blank name');
  await assertError('tags.create', { name: 'x'.repeat(41) }, 'name_too_long', '>40');
  await assertError('tags.create', { name: 'bad\u0000tag' }, 'bad_request', 'control char');
  const forty = (await app.rpcOk('tags.create', { name: '标'.repeat(40) })).tag;
  assert.equal(forty.name.length, 40);

  // Counts over active docs, then trashed.
  const d1 = await addText(app, 'tag1.txt', '标签计数 一\n', { tagNames: ['Alpha', 'beta'] });
  const d2 = await addText(app, 'tag2.txt', '标签计数 二\n', { tagNames: ['Alpha'] });
  tags = (await app.rpcOk('tags.list')).tags;
  const countOf = (name) => tags.find((x) => x.name === name).count;
  assert.equal(countOf('Alpha'), 2);
  assert.equal(countOf('beta'), 1);
  assert.equal(countOf('中文标签'), 0);
  await app.trash(d1.id);
  tags = (await app.rpcOk('tags.list')).tags;
  assert.equal(tags.find((x) => x.name === 'Alpha').count, 1);
  assert.equal(tags.find((x) => x.name === 'beta').count, 0);
  await app.restore(d1.id);

  // Rename: trim, duplicate conflict, id preserved, docs reflect new name, audit.
  const renamed = (await app.rpcOk('tags.rename', { id: beta.id, name: '  Beta 改名  ' })).tag;
  assert.equal(renamed.id, beta.id);
  assert.equal(renamed.name, 'Beta 改名');
  assert.equal(renamed.count, 1);
  const d1After = await app.getDoc(d1.id);
  assert.deepEqual(d1After.tags, ['Alpha', 'Beta 改名']);
  await assertError('tags.rename', { id: beta.id, name: 'alpha' }, 'duplicate_name', 'rename conflict');
  await assertError('tags.rename', { id: beta.id, name: '' }, 'name_required', 'rename empty');
  await assertError('tags.rename', { id: beta.id, name: 'x'.repeat(41) }, 'name_too_long', 'rename long');
  await assertError('tags.rename', { id: 'missing-tag', name: 'x' }, 'not_found', 'rename missing');
  await assertError('tags.rename', { id: beta.id }, 'name_required', 'rename without name');
  // Renaming to the same name (different case) is allowed and keeps the id.
  const sameId = (await app.rpcOk('tags.rename', { id: alpha.id, name: 'ALPHA' })).tag;
  assert.equal(sameId.id, alpha.id);
  assert.equal(sameId.name, 'ALPHA');
  assert.deepEqual((await app.getDoc(d1.id)).tags, ['ALPHA', 'Beta 改名']);
  // Rename audit has from/to.
  const renameAudits = dbRows(app, "SELECT entity_id, detail_json FROM audit_log WHERE action = 'tag.rename'");
  const betaRename = renameAudits.find((a) => a.entity_id === beta.id);
  assert.deepEqual(JSON.parse(betaRename.detail_json), { from: 'beta', to: 'Beta 改名' });

  // Delete removes associations from active AND trashed docs; tag disappears from summaries.
  await app.trash(d1.id);
  const del = await app.rpcOk('tags.delete', { id: alpha.id });
  assert.deepEqual(del, { deleted: true });
  assert.equal((await app.rpcOk('tags.list')).tags.some((x) => x.id === alpha.id), false);
  assert.deepEqual((await app.getDoc(d2.id)).tags, []);
  const trashSummary = (await app.list({ view: 'trash' })).items.find((i) => i.id === d1.id);
  assert.deepEqual(trashSummary.tags, ['Beta 改名']);
  assert.equal(dbRows(app, 'SELECT COUNT(*) AS c FROM doc_tags WHERE tag_id = ?', alpha.id)[0].c, 0);
  await app.restore(d1.id);
  assert.deepEqual((await app.getDoc(d1.id)).tags, ['Beta 改名']);
  await assertError('tags.delete', { id: alpha.id }, 'not_found', 'delete missing');
  const deleteAudit = dbRows(app, "SELECT detail_json FROM audit_log WHERE action = 'tag.delete' AND entity_id = ?", alpha.id)[0];
  assert.equal(JSON.parse(deleteAudit.detail_json).name, 'ALPHA');

  // Deleting a tag used only by a trashed doc also removes its associations.
  const onlyTrash = (await app.rpcOk('tags.create', { name: '仅回收站标签' })).tag;
  const d3 = await addText(app, 'tag3.txt', '标签计数 三\n', { tagNames: ['仅回收站标签'] });
  await app.trash(d3.id);
  await app.rpcOk('tags.delete', { id: onlyTrash.id });
  await app.restore(d3.id);
  assert.deepEqual((await app.getDoc(d3.id)).tags, []);
});
