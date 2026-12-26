// 全部资料: unified search, filters, pagination, list and recycling bin.

const LIBRARY_TYPE_KEYS = ['pdf', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'csv', 'png', 'jpg'];
const LIBRARY_SORT_KEYS = ['relevance', 'imported', 'updated', 'title'];

function libraryMatchedFields(t, fields) {
  return asArray(fields)
    .map((field) => {
      const key = `library.match.${field}`;
      const label = t(key);
      return label === key ? field : label;
    })
    .join('、');
}

function LibraryRow(props) {
  const t = useT();
  const doc = props.doc;
  const selected = props.selected;
  const matched = libraryMatchedFields(t, doc.matchedFields);
  const showStatus = doc.contentStatus && doc.contentStatus !== 'ready';
  return h(
    'li',
    null,
    h(
      'button',
      {
        type: 'button',
        className: cx('pkh-doc-row', selected && 'pkh-doc-row-selected'),
        onClick: () => props.onOpen(doc.id),
        'aria-label': t('library.rowOpen', { title: doc.title || doc.originalName || '' }),
        'aria-current': selected ? 'true' : undefined,
      },
      h('span', { className: 'pkh-doc-row-tile' }, h(ExtBadge, { ext: doc.ext })),
      h(
        'span',
        { className: 'pkh-doc-row-main' },
        h(
          'span',
          { className: 'pkh-doc-row-titleline' },
          h('span', { className: 'pkh-doc-row-title' }, doc.title || doc.originalName || '—'),
          showStatus ? h(StatusChip, { status: doc.contentStatus }) : null,
        ),
        h(
          'span',
          { className: 'pkh-doc-row-meta' },
          t('library.originalName', { name: doc.originalName || '—' }),
          ' · ',
          doc.folderName ? t('library.folder', { name: doc.folderName }) : t('library.noFolder'),
        ),
        doc.categories && doc.categories.length > 0 || doc.tags && doc.tags.length > 0
          ? h(
              'span',
              { className: 'pkh-doc-row-chips' },
              asArray(doc.categories).map((entry) =>
                h('span', { className: 'pkh-chip pkh-chip-brand', key: `c-${entry.id}` }, entry.name),
              ),
              asArray(doc.tags).map((entry) =>
                h('span', { className: 'pkh-chip', key: `t-${entry}` }, `#${entry}`),
              ),
            )
          : null,
        doc.snippet
          ? h(
              'span',
              { className: 'pkh-snippet' },
              h(MarkedText, { text: doc.snippet }),
              doc.lineStart && doc.lineEnd
                ? h('span', { className: 'pkh-snippet-lines' }, t('library.lines', { start: doc.lineStart, end: doc.lineEnd }))
                : null,
            )
          : null,
        matched
          ? h('span', { className: 'pkh-doc-row-matched' }, t('library.matchFields', { fields: matched }))
          : null,
      ),
      h(
        'span',
        { className: 'pkh-doc-row-side' },
        h('span', { className: 'pkh-doc-row-time', title: doc.updatedAt || '' }, t('library.updatedAt', { time: fmtDateTime(doc.updatedAt) })),
        h('span', { className: 'pkh-doc-row-time pkh-doc-row-time-quiet', title: doc.importedAt || '' }, t('library.importedAt', { time: fmtDateTime(doc.importedAt) })),
      ),
    ),
  );
}

function LibraryPage(props) {
  const t = useT();
  const tRef = useLatest(t);
  const { api, dirs, lib, updateLib } = props;
  const debouncedQuery = useDebouncedValue(lib.q, 300);
  const [state, setState] = useState({ items: [], total: 0, page: 1, hasMore: false, loaded: false, loading: true, error: null });
  const [pollTick, setPollTick] = useState(0);
  const [reloadToken, setReloadToken] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const payload = useMemo(() => {
    const next = { pageSize: PAGE_SIZE };
    const trimmed = debouncedQuery.trim();
    if (trimmed) next.q = trimmed;
    if (lib.view === 'trash') next.view = 'trash';
    if (lib.folderId) next.folderId = lib.folderId;
    if (lib.categoryId) next.categoryId = lib.categoryId;
    if (lib.tagId) next.tagId = lib.tagId;
    if (lib.ext) next.ext = lib.ext;
    if (lib.unclassified && lib.view === 'active') next.unclassified = true;
    if (lib.dateFrom) next.dateFrom = lib.dateFrom;
    if (lib.dateTo) next.dateTo = lib.dateTo;
    if (lib.sort) next.sort = lib.sort;
    if (lib.page > 1) next.page = lib.page;
    return next;
  }, [debouncedQuery, lib.view, lib.folderId, lib.categoryId, lib.tagId, lib.ext, lib.unclassified, lib.dateFrom, lib.dateTo, lib.sort, lib.page]);
  const payloadKey = JSON.stringify(payload);
  const rangeInvalid = Boolean(lib.dateFrom && lib.dateTo && lib.dateFrom > lib.dateTo);

  useEffect(() => {
    if (rangeInvalid) {
      setState((prev) => ({ ...prev, loading: false, error: tRef.current('library.dateRangeInvalid') }));
      return undefined;
    }
    let cancelled = false;
    const controller = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: null }));
    (async () => {
      try {
        const result = await api.call('documents.list', payload, controller.signal);
        if (cancelled) return;
        const items = asArray(result && result.items);
        const total = Number(result && result.total) || 0;
        setState({
          items,
          total,
          page: Number(result && result.page) || lib.page,
          hasMore: Boolean(result && result.hasMore),
          loaded: true,
          loading: false,
          error: null,
        });
        const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
        if (items.length === 0 && total > 0 && lib.page > 1) {
          updateLib({ page: pages });
        }
      } catch (failure) {
        if (cancelled || isAbortFailure(failure, controller.signal)) return;
        setState((prev) => ({ ...prev, loading: false, loaded: true, error: errMessage(tRef.current, failure) }));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [payloadKey, rangeInvalid, api, props.dataVersion, pollTick, reloadToken]);

  useEffect(() => {
    if (!state.loading) setRefreshing(false);
  }, [state.loading]);

  const hasPendingText = state.items.some(
    (doc) => doc.contentStatus === 'pending' || doc.contentStatus === 'processing',
  );
  useEffect(() => {
    if (!hasPendingText) return undefined;
    const timer = setTimeout(() => {
      setRefreshing(true);
      setPollTick((value) => value + 1);
    }, 2500);
    return () => clearTimeout(timer);
  }, [hasPendingText, pollTick]);

  const setFilter = (patch) => updateLib(patch);

  const hasFilters = Boolean(
    lib.q.trim() ||
      lib.folderId ||
      lib.categoryId ||
      lib.tagId ||
      lib.ext ||
      lib.unclassified ||
      lib.dateFrom ||
      lib.dateTo ||
      lib.sort,
  );

  const clearFilters = () => {
    updateLib({
      q: '',
      folderId: null,
      categoryId: null,
      tagId: null,
      ext: '',
      unclassified: false,
      dateFrom: '',
      dateTo: '',
      sort: '',
    });
  };

  const folderName = lib.folderId
    ? (asArray(dirs.folders).find((entry) => entry.id === lib.folderId) || {}).name || lib.folderId
    : '';
  const categoryHierarchy = buildHierarchy(dirs.categories);
  const pages = Math.max(1, Math.ceil(state.total / PAGE_SIZE));
  const searchInputId = useId();
  const page = Number(state.page) || lib.page;

  return h(
    'div',
    { className: 'pkh-page' },
    h(
      'div',
      { className: 'pkh-page-inner' },
      h(
        'header',
        { className: 'pkh-page-head' },
        h(
          'div',
          null,
          h('h1', { className: 'pkh-h1' }, t('library.title')),
          h('p', { className: 'pkh-sub' }, t('library.subtitle')),
        ),
        h(
          'div',
          { className: 'pkh-page-actions' },
          h(
            Button,
            {
              variant: 'primary',
              icon: h(IconUpload, { size: 15 }),
              onClick: () => props.onImport(lib.folderId || null),
            },
            t('import.button'),
          ),
        ),
      ),
      h(
        'section',
        { className: 'pkh-card pkh-toolbar', 'aria-label': t('library.filters') },
        h(
          'div',
          { className: 'pkh-toolbar-top' },
          h(
            'div',
            { className: 'pkh-search pkh-search-grow' },
            h('span', { className: 'pkh-search-icon' }, h(IconSearch, { size: 16 })),
            h('input', {
              id: searchInputId,
              type: 'search',
              className: 'pkh-input pkh-search-input',
              value: lib.q,
              onChange: (event) => setFilter({ q: event.target.value }),
              placeholder: t('library.searchPlaceholder'),
              'aria-label': t('library.search'),
              autoComplete: 'off',
            }),
            lib.q
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'pkh-search-clear',
                    'aria-label': t('common.clear'),
                    onClick: () => {
                      setFilter({ q: '' });
                      const node = typeof document !== 'undefined' ? document.getElementById(searchInputId) : null;
                      if (node && typeof node.focus === 'function') node.focus();
                    },
                  },
                  h(IconX, { size: 14 }),
                )
              : null,
          ),
          h(
            'div',
            { className: 'pkh-seg', role: 'group', 'aria-label': t('library.view.label') },
            h(
              'button',
              {
                type: 'button',
                className: cx('pkh-seg-btn', lib.view === 'active' && 'pkh-seg-btn-active'),
                'aria-pressed': lib.view === 'active' ? 'true' : 'false',
                onClick: () => updateLib({ view: 'active' }),
              },
              t('library.view.active'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: cx('pkh-seg-btn', lib.view === 'trash' && 'pkh-seg-btn-active'),
                'aria-pressed': lib.view === 'trash' ? 'true' : 'false',
                onClick: () => updateLib({ view: 'trash' }),
              },
              t('library.view.trash'),
            ),
          ),
        ),
        h(
          'div',
          { className: 'pkh-filters' },
          h(
            'div',
            { className: 'pkh-filter' },
            h('label', { className: 'pkh-label', htmlFor: 'pkh-filter-ext' }, t('library.filter.type')),
            h(
              'select',
              {
                id: 'pkh-filter-ext',
                className: 'pkh-select pkh-select-sm',
                value: lib.ext,
                onChange: (event) => setFilter({ ext: event.target.value }),
              },
              h('option', { value: '' }, t('library.filter.allTypes')),
              LIBRARY_TYPE_KEYS.map((ext) =>
                h('option', { key: ext, value: ext }, t(`library.type.${ext}`)),
              ),
            ),
          ),
          h(
            'div',
            { className: 'pkh-filter' },
            h('label', { className: 'pkh-label', htmlFor: 'pkh-filter-category' }, t('library.filter.category')),
            h(
              'select',
              {
                id: 'pkh-filter-category',
                className: 'pkh-select pkh-select-sm',
                value: lib.categoryId || '',
                onChange: (event) => setFilter({ categoryId: event.target.value || null }),
              },
              h('option', { value: '' }, t('library.filter.allCategories')),
              categoryHierarchy.map((entry) =>
                h(
                  'option',
                  { key: entry.item.id, value: entry.item.id },
                  `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.item.name}`,
                ),
              ),
            ),
          ),
          h(
            'div',
            { className: 'pkh-filter' },
            h('label', { className: 'pkh-label', htmlFor: 'pkh-filter-tag' }, t('library.filter.tag')),
            h(
              'select',
              {
                id: 'pkh-filter-tag',
                className: 'pkh-select pkh-select-sm',
                value: lib.tagId || '',
                onChange: (event) => setFilter({ tagId: event.target.value || null }),
              },
              h('option', { value: '' }, t('library.filter.allTags')),
              asArray(dirs.tags).map((tag) => h('option', { key: tag.id, value: tag.id }, tag.name)),
            ),
          ),
          h(
            'div',
            { className: 'pkh-filter' },
            h('label', { className: 'pkh-label', htmlFor: 'pkh-filter-date-from' }, t('library.filter.dateFrom')),
            h('input', {
              id: 'pkh-filter-date-from',
              type: 'date',
              className: 'pkh-input pkh-select-sm pkh-date-input',
              value: lib.dateFrom,
              max: lib.dateTo || undefined,
              onChange: (event) => setFilter({ dateFrom: event.target.value }),
            }),
          ),
          h(
            'div',
            { className: 'pkh-filter' },
            h('label', { className: 'pkh-label', htmlFor: 'pkh-filter-date-to' }, t('library.filter.dateTo')),
            h('input', {
              id: 'pkh-filter-date-to',
              type: 'date',
              className: 'pkh-input pkh-select-sm pkh-date-input',
              value: lib.dateTo,
              min: lib.dateFrom || undefined,
              onChange: (event) => setFilter({ dateTo: event.target.value }),
            }),
          ),
          h(
            'div',
            { className: 'pkh-filter' },
            h('label', { className: 'pkh-label', htmlFor: 'pkh-filter-sort' }, t('library.filter.sort')),
            h(
              'select',
              {
                id: 'pkh-filter-sort',
                className: 'pkh-select pkh-select-sm',
                value: lib.sort,
                onChange: (event) => setFilter({ sort: event.target.value }),
              },
              h('option', { value: '' }, t('library.sort.default')),
              LIBRARY_SORT_KEYS.map((sort) => h('option', { key: sort, value: sort }, t(`library.sort.${sort}`))),
            ),
          ),
          lib.view === 'active'
            ? h(
                'label',
                { className: 'pkh-check pkh-filter-check' },
                h('input', {
                  type: 'checkbox',
                  checked: lib.unclassified,
                  onChange: (event) => setFilter({ unclassified: event.target.checked }),
                }),
                h('span', { className: 'pkh-check-text' }, t('library.filter.unclassified')),
              )
            : null,
          h(
            'div',
            { className: 'pkh-filter-actions' },
            h(
              Button,
              {
                small: true,
                icon: h(IconRefresh, { size: 13 }),
                onClick: () => setReloadToken((value) => value + 1),
                disabled: state.loading && state.loaded,
              },
              t('common.refresh'),
            ),
            hasFilters
              ? h(
                  Button,
                  { small: true, variant: 'ghost', icon: h(IconX, { size: 13 }), onClick: clearFilters },
                  t('library.clearFilters'),
                )
              : null,
          ),
        ),
        lib.folderId
          ? h(
              'div',
              { className: 'pkh-active-filters' },
              h(
                'span',
                { className: 'pkh-filter-chip' },
                h(IconFolder, { size: 13 }),
                h('span', null, t('library.folderFiltered', { name: folderName })),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'pkh-filter-chip-x',
                    'aria-label': t('library.removeFolderFilter'),
                    onClick: () => setFilter({ folderId: null }),
                  },
                  h(IconX, { size: 12 }),
                ),
              ),
            )
          : null,
        lib.view === 'trash' ? h('p', { className: 'pkh-hint pkh-toolbar-hint' }, t('library.trashHint')) : null,
      ),
      h(
        'div',
        { className: 'pkh-list-meta', role: 'status', 'aria-live': 'polite' },
        h(
          'span',
          null,
          lib.view === 'trash'
            ? t('library.totalTrash', { total: fmtCount(state.total) })
            : t('library.total', { total: fmtCount(state.total) }),
          debouncedQuery.trim() ? ` · ${t('library.searchFor', { q: debouncedQuery.trim() })}` : '',
        ),
        state.loading && state.loaded
          ? h('span', { className: 'pkh-refreshing' }, h(Spinner, { size: 12 }), t('library.refreshing'))
          : null,
      ),
      rangeInvalid || state.error
        ? h(
            'div',
            { className: 'pkh-stack' },
            h(Banner, {
              kind: rangeInvalid ? 'warn' : 'error',
              extra: rangeInvalid
                ? null
                : h(Button, { small: true, onClick: () => setReloadToken((value) => value + 1) }, t('common.retry')),
            }, rangeInvalid ? state.error : t('library.loadError', { message: state.error || t('error.unknown') })),
          )
        : null,
      !state.loaded && state.loading
        ? h('div', { className: 'pkh-page-loading' }, h(Loading, { label: t('library.loading') }))
        : !state.loaded && state.error
          ? h(ErrorState, {
              title: t('common.loadFailed'),
              message: state.error,
              onRetry: () => setReloadToken((value) => value + 1),
            })
          : state.items.length === 0
            ? rangeInvalid
              ? null
              : lib.view === 'trash'
                ? h(EmptyState, {
                    icon: h(IconTrash, { size: 22 }),
                    title: t('library.emptyTrash'),
                    description: t('library.emptyTrashDesc'),
                  })
                : hasFilters
                  ? h(EmptyState, {
                      icon: h(IconSearch, { size: 22 }),
                      title: t('library.noMatch'),
                      description: t('library.noMatchDesc'),
                      action: h(Button, { onClick: clearFilters }, t('library.clearFilters')),
                    })
                  : h(EmptyState, {
                      icon: h(IconInbox, { size: 22 }),
                      title: t('library.empty'),
                      description: t('library.emptyDesc'),
                      action: h(
                        Button,
                        {
                          variant: 'primary',
                          icon: h(IconUpload, { size: 15 }),
                          onClick: () => props.onImport(lib.folderId || null),
                        },
                        t('import.button'),
                      ),
                    })
            : h(
                Fragment,
                null,
                h(
                  'ul',
                  { className: 'pkh-doc-list', 'aria-busy': state.loading ? 'true' : undefined },
                  state.items.map((doc) =>
                    h(LibraryRow, {
                      key: doc.id,
                      doc,
                      selected: Boolean(props.selection && props.selection.type === 'doc' && props.selection.id === doc.id),
                      onOpen: props.onSelectDoc,
                    }),
                  ),
                ),
                pages > 1
                  ? h(
                      'nav',
                      { className: 'pkh-pagination', 'aria-label': t('library.pagination') },
                      h(
                        Button,
                        {
                          small: true,
                          icon: h(IconChevronLeft, { size: 14 }),
                          onClick: () => updateLib({ page: Math.max(1, page - 1) }),
                          disabled: page <= 1 || state.loading,
                        },
                        t('library.prev'),
                      ),
                      h('span', { className: 'pkh-page-info' }, t('library.pageInfo', { page, pages })),
                      h(
                        Button,
                        {
                          small: true,
                          onClick: () => updateLib({ page: Math.min(pages, page + 1) }),
                          disabled: page >= pages || !state.hasMore || state.loading,
                        },
                        t('library.next'),
                        h('span', { className: 'pkh-btn-icon pkh-btn-icon-after' }, h(IconChevronRight, { size: 14 })),
                      ),
                    )
                  : null,
              ),
    ),
  );
}
