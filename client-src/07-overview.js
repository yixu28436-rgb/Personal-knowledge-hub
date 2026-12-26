// 知识库首页: statistics, quick search, recent items, category bars, pending
// classification and the clearly labelled phase-four learning placeholder.

function RecentDocButton(props) {
  const t = useT();
  const doc = props.doc;
  const timeKey = props.timeKind === 'updated' ? 'home.updatedAt' : 'home.importedAt';
  const timeValue = props.timeKind === 'updated' ? doc.updatedAt : doc.importedAt;
  return h(
    'button',
    {
      type: 'button',
      className: 'pkh-recent-item',
      onClick: () => props.onOpen(doc.id),
      'aria-label': t('home.openDocAria', { title: doc.title || doc.originalName || '' }),
    },
    h(ExtBadge, { ext: doc.ext }),
    h(
      'span',
      { className: 'pkh-recent-main' },
      h('span', { className: 'pkh-recent-title' }, doc.title || doc.originalName || '—'),
      h(
        'span',
        { className: 'pkh-recent-meta' },
        t(timeKey, { time: fmtDateTime(timeValue) }),
        doc.folderName ? ` · ${doc.folderName}` : '',
        doc.categories && doc.categories.length > 0 ? ` · ${doc.categories.map((entry) => entry.name).join(' / ')}` : '',
      ),
    ),
    h(IconChevronRight, { size: 15 }),
  );
}

function OverviewPage(props) {
  const t = useT();
  const tRef = useLatest(t);
  const { api } = props;
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [reloadToken, setReloadToken] = useState(0);
  const [tick, setTick] = useState(0);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: null }));
    (async () => {
      try {
        const value = await api.call('overview.get', {}, controller.signal);
        if (cancelled) return;
        setState({ data: value || {}, loading: false, error: null });
      } catch (failure) {
        if (cancelled || isAbortFailure(failure, controller.signal)) return;
        setState((prev) => ({ ...prev, loading: false, error: errMessage(tRef.current, failure) }));
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [api, props.dataVersion, reloadToken, tick]);

  const data = state.data;
  const stats = data && data.stats ? data.stats : null;
  const recentImports = asArray(data && data.recentImports);
  const recentUpdates = asArray(data && data.recentUpdates);
  const pendingDocs = asArray(data && data.pendingDocs);
  const categoryStats = asArray(data && data.categoryStats);
  const hasPending =
    Boolean(stats && Number(stats.processing) > 0) ||
    recentImports.some((doc) => doc.contentStatus === 'pending' || doc.contentStatus === 'processing') ||
    pendingDocs.some((doc) => doc.contentStatus === 'pending' || doc.contentStatus === 'processing');

  useEffect(() => {
    if (!hasPending || !data) return undefined;
    const timer = setTimeout(() => {
      setRefreshing(true);
      setTick((value) => value + 1);
    }, 3000);
    return () => clearTimeout(timer);
  }, [hasPending, data, tick]);

  useEffect(() => {
    if (!state.loading) setRefreshing(false);
  }, [state.loading]);

  const submitSearch = (event) => {
    event.preventDefault();
    const trimmed = query.trim();
    if (trimmed) props.onSearch(trimmed);
  };

  if (!data && state.loading) {
    return h(
      'div',
      { className: 'pkh-page' },
      h('div', { className: 'pkh-page-inner' }, h('div', { className: 'pkh-page-loading' }, h(Loading, { label: t('home.loading') }))),
    );
  }
  if (!data && state.error) {
    return h(
      'div',
      { className: 'pkh-page' },
      h(
        'div',
        { className: 'pkh-page-inner' },
        h(ErrorState, { title: t('common.loadFailed'), message: state.error, onRetry: () => setReloadToken((value) => value + 1) }),
      ),
    );
  }
  if (!data || !stats) return null;

  const active = Number(stats.active) || 0;
  const trashed = Number(stats.trashed) || 0;
  const categoryMax = categoryStats.reduce((max, entry) => Math.max(max, Number(entry.count) || 0), 0);

  return h(
    'div',
    { className: 'pkh-page', 'aria-busy': state.loading ? 'true' : undefined },
    h(
      'div',
      { className: 'pkh-page-inner' },
      h(
        'header',
        { className: 'pkh-page-head' },
        h(
          'div',
          null,
          h('h1', { className: 'pkh-h1' }, t('home.title')),
          h('p', { className: 'pkh-sub' }, t('home.subtitle')),
        ),
        h(
          'div',
          { className: 'pkh-page-actions' },
          h(Button, { icon: h(IconLibrary, { size: 15 }), onClick: props.onOpenLibrary }, t('home.openAll')),
          h(Button, { variant: 'primary', icon: h(IconUpload, { size: 15 }), onClick: props.onImport }, t('import.button')),
        ),
      ),
      state.error
        ? h(
            'div',
            { className: 'pkh-stack' },
            h(Banner, {
              kind: 'error',
              extra: h(Button, { small: true, onClick: () => setReloadToken((value) => value + 1) }, t('common.retry')),
            }, t('home.error', { message: state.error })),
          )
        : null,
      h(
        'div',
        { className: 'pkh-stat-grid' },
        h(
          'div',
          { className: 'pkh-card pkh-stat-card' },
          h('span', { className: 'pkh-stat-label' }, t('home.stats.total')),
          h('span', { className: 'pkh-stat-value' }, fmtCount(active)),
          h('span', { className: 'pkh-stat-caption' }, t('home.stats.totalCaption', { trashed: fmtCount(trashed) })),
        ),
        h(
          'div',
          { className: 'pkh-card pkh-stat-card' },
          h('span', { className: 'pkh-stat-label' }, t('home.stats.week')),
          h('span', { className: 'pkh-stat-value' }, fmtCount(stats.importedThisWeek)),
          h('span', { className: 'pkh-stat-caption' }, t('home.stats.weekCaption')),
        ),
        h(
          'div',
          { className: 'pkh-card pkh-stat-card' },
          h('span', { className: 'pkh-stat-label' }, t('home.stats.unclassified')),
          h('span', { className: 'pkh-stat-value' }, fmtCount(stats.unclassified)),
          h('span', { className: 'pkh-stat-caption' }, t('home.stats.unclassifiedCaption')),
        ),
        h(
          'div',
          { className: 'pkh-card pkh-stat-card' },
          h('span', { className: 'pkh-stat-label' }, t('home.stats.storage')),
          h('span', { className: 'pkh-stat-value' }, fmtBytes(stats.totalBytes)),
          h('span', { className: 'pkh-stat-caption' }, t('home.stats.storageCaption')),
        ),
      ),
      h(
        'div',
        { className: 'pkh-home-meta' },
        h(
          'span',
          { className: 'pkh-home-meta-text' },
          t('home.meta', {
            categories: fmtCount(stats.categories),
            tags: fmtCount(stats.tags),
            folders: fmtCount(stats.folders),
          }),
        ),
        Number(stats.processing) > 0
          ? h('span', { className: 'pkh-chip pkh-chip-brand' }, t('home.parse.processing', { count: fmtCount(stats.processing) }))
          : null,
        Number(stats.failed) > 0
          ? h('span', { className: 'pkh-chip pkh-chip-error' }, t('home.parse.failed', { count: fmtCount(stats.failed) }))
          : null,
        Number(stats.deferred) > 0
          ? h('span', { className: 'pkh-chip' }, t('home.parse.deferred', { count: fmtCount(stats.deferred) }))
          : null,
        refreshing || state.loading
          ? h('span', { className: 'pkh-refreshing', role: 'status' }, h(Spinner, { size: 12 }), t('home.refreshing'))
          : null,
      ),
      active === 0 && trashed === 0
        ? h(
            'div',
            { className: 'pkh-card pkh-home-empty' },
            h(EmptyState, {
              icon: h(IconInbox, { size: 22 }),
              title: t('home.empty'),
              description: t('home.emptyDesc'),
              action: h(
                Button,
                { variant: 'primary', icon: h(IconUpload, { size: 15 }), onClick: props.onImport },
                t('import.button'),
              ),
            }),
          )
        : null,
      h(
        'section',
        { className: 'pkh-card pkh-quick-search', 'aria-labelledby': 'pkh-home-quick-title' },
        h('h2', { className: 'pkh-card-title', id: 'pkh-home-quick-title' }, t('home.quick.title')),
        h(
          'form',
          { className: 'pkh-quick-form', onSubmit: submitSearch, role: 'search' },
          h(
            'span',
            { className: 'pkh-search pkh-search-grow' },
            h('span', { className: 'pkh-search-icon' }, h(IconSearch, { size: 16 })),
            h('input', {
              type: 'search',
              className: 'pkh-input pkh-search-input',
              value: query,
              onChange: (event) => setQuery(event.target.value),
              placeholder: t('home.quick.placeholder'),
              'aria-label': t('home.quick.title'),
              autoComplete: 'off',
            }),
          ),
          h(Button, { variant: 'primary', type: 'submit', icon: h(IconSearch, { size: 15 }), disabled: !query.trim() }, t('home.quick.action')),
        ),
        h('p', { className: 'pkh-hint' }, t('home.quick.hint')),
      ),
      h(
        'div',
        { className: 'pkh-grid-2' },
        h(
          'section',
          { className: 'pkh-card', 'aria-labelledby': 'pkh-home-imports-title' },
          h(
            'div',
            { className: 'pkh-card-head' },
            h('h2', { className: 'pkh-card-title', id: 'pkh-home-imports-title' }, t('home.recentImports')),
            h(Button, { small: true, variant: 'ghost', onClick: props.onOpenLibrary }, t('home.viewAll')),
          ),
          recentImports.length === 0
            ? h('p', { className: 'pkh-hint' }, t('home.recentEmptyImports'))
            : h(
                'div',
                { className: 'pkh-recent-list' },
                recentImports.map((doc) =>
                  h(RecentDocButton, { key: doc.id, doc, timeKind: 'imported', onOpen: props.onOpenDoc }),
                ),
              ),
        ),
        h(
          'section',
          { className: 'pkh-card', 'aria-labelledby': 'pkh-home-updates-title' },
          h(
            'div',
            { className: 'pkh-card-head' },
            h('h2', { className: 'pkh-card-title', id: 'pkh-home-updates-title' }, t('home.recentUpdates')),
            h(Button, { small: true, variant: 'ghost', onClick: props.onOpenLibrary }, t('home.viewAll')),
          ),
          recentUpdates.length === 0
            ? h('p', { className: 'pkh-hint' }, t('home.recentEmptyUpdates'))
            : h(
                'div',
                { className: 'pkh-recent-list' },
                recentUpdates.map((doc) =>
                  h(RecentDocButton, { key: doc.id, doc, timeKind: 'updated', onOpen: props.onOpenDoc }),
                ),
              ),
        ),
      ),
      h(
        'div',
        { className: 'pkh-grid-2' },
        h(
          'section',
          { className: 'pkh-card', 'aria-labelledby': 'pkh-home-categories-title' },
          h(
            'div',
            { className: 'pkh-card-head' },
            h('h2', { className: 'pkh-card-title', id: 'pkh-home-categories-title' }, t('home.categories')),
            h(Button, { small: true, variant: 'ghost', onClick: props.onOpenCategories }, t('home.categoriesManage')),
          ),
          h('p', { className: 'pkh-hint pkh-card-hint' }, t('home.categoriesHint')),
          categoryStats.length === 0
            ? h('p', { className: 'pkh-hint' }, t('home.categoriesEmpty'))
            : h(
                'div',
                { className: 'pkh-bars' },
                categoryStats.map((entry) => {
                  const count = Number(entry.count) || 0;
                  const percent = categoryMax > 0 ? Math.max(3, Math.round((count / categoryMax) * 100)) : 0;
                  return h(
                    'button',
                    {
                      type: 'button',
                      key: entry.id,
                      className: 'pkh-bar-row',
                      onClick: () => props.onOpenCategory(entry.id),
                      'aria-label': t('home.categoriesOpen', { name: entry.name, count }),
                    },
                    h(
                      'span',
                      { className: 'pkh-bar-head' },
                      h('span', { className: 'pkh-bar-name' }, entry.name),
                      h('span', { className: 'pkh-bar-count' }, fmtCount(count)),
                    ),
                    h(
                      'span',
                      { className: 'pkh-bar-track', 'aria-hidden': 'true' },
                      h('span', { className: 'pkh-bar-fill', style: { width: `${percent}%` } }),
                    ),
                  );
                }),
              ),
        ),
        h(
          'section',
          { className: 'pkh-card', 'aria-labelledby': 'pkh-home-pending-title' },
          h(
            'div',
            { className: 'pkh-card-head' },
            h('h2', { className: 'pkh-card-title', id: 'pkh-home-pending-title' }, t('home.pending')),
            h(Button, { small: true, variant: 'ghost', onClick: props.onOpenUnclassified }, t('home.pendingAll')),
          ),
          h('p', { className: 'pkh-hint pkh-card-hint' }, t('home.pendingHint')),
          pendingDocs.length === 0
            ? h('p', { className: 'pkh-hint' }, t('home.pendingEmpty'))
            : h(
                'div',
                { className: 'pkh-recent-list' },
                pendingDocs.map((doc) =>
                  h(RecentDocButton, { key: doc.id, doc, timeKind: 'updated', onOpen: props.onOpenDoc }),
                ),
              ),
        ),
      ),
      h(
        'section',
        { className: 'pkh-card pkh-learning-card', 'aria-labelledby': 'pkh-home-learning-title' },
        h(
          'div',
          { className: 'pkh-learning-icon' },
          h(IconReview, { size: 20 }),
        ),
        h(
          'div',
          { className: 'pkh-learning-main' },
          h(
            'div',
            { className: 'pkh-learning-head' },
            h('h2', { className: 'pkh-card-title', id: 'pkh-home-learning-title' }, t('home.learning')),
            h('span', { className: 'pkh-chip' }, t('home.learningPhase')),
          ),
          h('p', { className: 'pkh-hint' }, t('home.learningDesc')),
        ),
        h('span', { className: 'pkh-learning-soon' }, t('home.learningSoon')),
      ),
    ),
  );
}
