// 知识分类 and 标签管理 pages. Category editing happens in the right panel;
// creating a child/root category uses a dialog.

function CategoriesPage(props) {
  const t = useT();
  const { dirs, api, notify } = props;
  const [collapsed, setCollapsed] = useState(function () {
    return new Set();
  });
  const [dialog, setDialog] = useState(null);
  const categories = asArray(dirs.categories);
  const forest = useMemo(() => buildForest(categories), [categories]);

  const toggle = (id) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openCreate = (parentId) => setDialog({ parentId: parentId || '' });

  const created = (category) => {
    setDialog(null);
    notify('success', t('categories.created', { name: category.name }));
    props.onSelect({ type: 'category', id: category.id });
    props.onChanged();
  };

  const selectedId =
    props.selection && props.selection.type === 'category' ? props.selection.id : null;

  const renderNodes = (nodes, depth) =>
    nodes.map((node) => {
      const item = node.item;
      const hasChildren = node.children.length > 0;
      const isCollapsed = collapsed.has(item.id);
      const selected = selectedId === item.id;
      return h(
        'li',
        { key: item.id, className: 'pkh-tree-node' },
        h(
          'div',
          {
            className: cx('pkh-tree-row', selected && 'pkh-tree-row-selected'),
            style: { paddingLeft: `${6 + depth * 18}px` },
          },
          hasChildren
            ? h(
                'button',
                {
                  type: 'button',
                  className: cx('pkh-tree-caret', isCollapsed && 'pkh-tree-caret-closed'),
                  onClick: () => toggle(item.id),
                  'aria-label': isCollapsed
                    ? t('categories.expand', { name: item.name })
                    : t('categories.collapse', { name: item.name }),
                  'aria-expanded': isCollapsed ? 'false' : 'true',
                },
                h(IconChevronDown, { size: 14 }),
              )
            : h('span', { className: 'pkh-tree-caret pkh-tree-caret-empty', 'aria-hidden': 'true' }),
          h(
            'button',
            {
              type: 'button',
              className: 'pkh-tree-select',
              onClick: () => props.onSelect({ type: 'category', id: item.id }),
              'aria-label': t('categories.select', { name: item.name }),
              'aria-pressed': selected ? 'true' : 'false',
            },
            h('span', { className: 'pkh-tree-icon' }, h(IconFolder, { size: 15 })),
            h('span', { className: 'pkh-tree-name' }, item.name),
            item.preset
              ? h('span', { className: 'pkh-tree-preset' }, t('detail.category.preset'))
              : null,
            h(
              'span',
              {
                className: 'pkh-tree-count',
                title: t('categories.directChip', { count: fmtCount(item.count || 0) }),
              },
              t('categories.totalChip', { total: fmtCount(item.totalCount || 0) }),
            ),
          ),
          h(IconButton, {
            label: t('categories.addChild', { name: item.name }),
            icon: h(IconPlus, { size: 14 }),
            className: 'pkh-tree-add',
            onClick: () => openCreate(item.id),
          }),
        ),
        hasChildren && !isCollapsed ? h('ul', { className: 'pkh-tree-children' }, renderNodes(node.children, depth + 1)) : null,
      );
    });

  const header = h(
    'header',
    { className: 'pkh-page-head' },
    h(
      'div',
      null,
      h('h1', { className: 'pkh-h1' }, t('categories.title')),
      h('p', { className: 'pkh-sub' }, t('categories.subtitle')),
    ),
    h(
      'div',
      { className: 'pkh-page-actions' },
      h(
        Button,
        {
          variant: 'primary',
          icon: h(IconPlus, { size: 15 }),
          onClick: () => openCreate(''),
        },
        t('categories.newRoot'),
      ),
    ),
  );

  const dialogNode =
    dialog !== null
      ? h(CategoryDialog, {
          categories,
          defaultParentId: dialog.parentId,
          api,
          onClose: () => setDialog(null),
          onCreated: created,
        })
      : null;

  if (!dirs.loaded && dirs.loading) {
    return h(
      'div',
      { className: 'pkh-page' },
      h('div', { className: 'pkh-page-inner' }, header, h('div', { className: 'pkh-page-loading' }, h(Loading, { label: t('categories.loading') }))),
    );
  }
  if (!dirs.loaded && dirs.error) {
    return h(
      'div',
      { className: 'pkh-page' },
      h(
        'div',
        { className: 'pkh-page-inner' },
        header,
        h(ErrorState, {
          title: t('categories.loadError'),
          message: dirs.error,
          onRetry: props.onRetry,
        }),
      ),
    );
  }

  return h(
    'div',
    { className: 'pkh-page' },
    h(
      'div',
      { className: 'pkh-page-inner' },
      header,
      h(Banner, { kind: 'info' }, t('categories.protected')),
      dirs.error
        ? h(Banner, {
            kind: 'error',
            extra: h(Button, { small: true, onClick: props.onRetry }, t('common.retry')),
          }, dirs.error ? `${t('categories.loadError')}：${dirs.error}` : t('categories.loadError'))
        : null,
      h(
        'section',
        { className: 'pkh-card', 'aria-label': t('categories.treeAria') },
        categories.length === 0
          ? h(EmptyState, {
              icon: h(IconCategories, { size: 22 }),
              title: t('categories.empty'),
              description: t('categories.emptyDesc'),
              action: h(
                Button,
                { variant: 'primary', icon: h(IconPlus, { size: 15 }), onClick: () => openCreate('') },
                t('categories.newRoot'),
              ),
            })
          : h('ul', { className: 'pkh-tree', 'aria-label': t('categories.treeAria') }, renderNodes(forest, 0)),
        h('p', { className: 'pkh-hint pkh-tree-hint' }, t('categories.maxDepth')),
      ),
      dialogNode,
    ),
  );
}

function TagsPage(props) {
  const t = useT();
  const tRef = useLatest(t);
  const { dirs, api, notify } = props;
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(null);
  const tags = asArray(dirs.tags);
  const selectedId = props.selection && props.selection.type === 'tag' ? props.selection.id : null;
  const inputId = useId();

  const create = async (event) => {
    if (event) event.preventDefault();
    if (creating) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setCreateError(tRef.current('tags.nameRequired'));
      return;
    }
    if (trimmed.length > 40) {
      setCreateError(tRef.current('tags.nameTooLong'));
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const result = await api.call('tags.create', { name: trimmed });
      const tag = result && result.tag ? result.tag : null;
      setName('');
      notify('success', tRef.current('tags.created', { name: trimmed }));
      props.onChanged();
      if (tag && tag.id) props.onSelect({ type: 'tag', id: tag.id });
    } catch (failure) {
      const message = errMessage(tRef.current, failure);
      setCreateError(message);
    } finally {
      setCreating(false);
    }
  };

  const header = h(
    'header',
    { className: 'pkh-page-head' },
    h(
      'div',
      null,
      h('h1', { className: 'pkh-h1' }, t('tags.title')),
      h('p', { className: 'pkh-sub' }, t('tags.subtitle')),
    ),
  );

  const createForm = h(
    'section',
    { className: 'pkh-card' },
    h(
      'form',
      { className: 'pkh-tag-create', onSubmit: create, noValidate: true },
      h(
        'div',
        { className: 'pkh-tag-create-field' },
        h('label', { className: 'pkh-label', htmlFor: inputId }, t('tags.nameLabel')),
        h('input', {
          id: inputId,
          type: 'text',
          className: 'pkh-input',
          value: name,
          onChange: (event) => {
            setName(event.target.value);
            setCreateError(null);
          },
          placeholder: t('tags.namePlaceholder'),
          maxLength: 40,
          disabled: creating || undefined,
          autoComplete: 'off',
        }),
      ),
      h(
        Button,
        {
          type: 'submit',
          variant: 'primary',
          icon: h(IconPlus, { size: 15 }),
          disabled: creating || undefined,
        },
        creating ? t('common.creating') : t('tags.create'),
      ),
    ),
    createError ? h('p', { className: 'pkh-error-text', role: 'alert' }, createError) : null,
    h('p', { className: 'pkh-hint' }, t('tags.hint')),
  );

  if (!dirs.loaded && dirs.loading) {
    return h(
      'div',
      { className: 'pkh-page' },
      h('div', { className: 'pkh-page-inner' }, header, h('div', { className: 'pkh-page-loading' }, h(Loading, { label: t('tags.loading') }))),
    );
  }
  if (!dirs.loaded && dirs.error) {
    return h(
      'div',
      { className: 'pkh-page' },
      h(
        'div',
        { className: 'pkh-page-inner' },
        header,
        h(ErrorState, { title: t('tags.loadError'), message: dirs.error, onRetry: props.onRetry }),
      ),
    );
  }

  return h(
    'div',
    { className: 'pkh-page' },
    h(
      'div',
      { className: 'pkh-page-inner' },
      header,
      createForm,
      dirs.error
        ? h(Banner, {
            kind: 'error',
            extra: h(Button, { small: true, onClick: props.onRetry }, t('common.retry')),
          }, dirs.error ? `${t('tags.loadError')}：${dirs.error}` : t('tags.loadError'))
        : null,
      tags.length === 0
        ? h(
            'div',
            { className: 'pkh-card' },
            h(EmptyState, {
              icon: h(IconTags, { size: 22 }),
              title: t('tags.empty'),
              description: t('tags.emptyDesc'),
            }),
          )
        : h(
            'ul',
            { className: 'pkh-tag-grid', 'aria-label': t('tags.listAria') },
            tags.map((tag) => {
              const selected = selectedId === tag.id;
              return h(
                'li',
                { key: tag.id },
                h(
                  'button',
                  {
                    type: 'button',
                    className: cx('pkh-tag-item', selected && 'pkh-tag-item-selected'),
                    onClick: () => props.onSelect({ type: 'tag', id: tag.id }),
                    'aria-label': t('tags.select', { name: tag.name }),
                    'aria-pressed': selected ? 'true' : 'false',
                  },
                  h('span', { className: 'pkh-tag-item-icon' }, h(IconTags, { size: 15 })),
                  h('span', { className: 'pkh-tag-item-name' }, tag.name),
                  h('span', { className: 'pkh-tag-item-count' }, t('tags.count', { count: fmtCount(tag.count || 0) })),
                ),
              );
            }),
          ),
    ),
  );
}
