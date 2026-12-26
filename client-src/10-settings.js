// 系统设置: read-only status for data root, limits, search, phases and the
// explicit rebuild-index maintenance action. No fake backup or AI controls.

const FEATURE_ROWS = [
  { key: 'ai', phaseKey: 'settings.features.phase2', descKey: 'settings.features.aiDesc' },
  { key: 'graph', phaseKey: 'settings.features.phase3', descKey: 'settings.features.graphDesc' },
  { key: 'review', phaseKey: 'settings.features.phase3', descKey: 'settings.features.reviewDesc' },
  { key: 'backup', phaseKey: 'settings.features.phase4', descKey: 'settings.features.backupDesc' },
];

function SettingsPage(props) {
  const t = useT();
  const tRef = useLatest(t);
  const [state, setState] = useState({ data: null, loading: true, error: null });
  const [reloadToken, setReloadToken] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildError, setRebuildError] = useState(null);
  const [rebuildResult, setRebuildResult] = useState(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setState((prev) => ({ ...prev, loading: true, error: null }));
    (async () => {
      try {
        const value = await props.api.call('settings.get', {}, controller.signal);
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
  }, [props.api, props.dataVersion, reloadToken]);

  const rebuild = async () => {
    if (rebuilding) return;
    setRebuilding(true);
    setRebuildError(null);
    try {
      const result = await props.api.call('maintenance.rebuildIndex', {});
      const indexed = Number(result && result.indexed) || 0;
      const failed = Number(result && result.failed) || 0;
      setRebuildResult({ indexed, failed });
      setConfirmOpen(false);
      props.notify(failed > 0 ? 'warn' : 'success', tRef.current('settings.search.rebuilt', { indexed, failed }));
      setReloadToken((value) => value + 1);
    } catch (failure) {
      setRebuildError(errMessage(tRef.current, failure));
      props.notify('error', tRef.current('settings.search.rebuildError', { message: errMessage(tRef.current, failure) }));
    } finally {
      setRebuilding(false);
    }
  };

  const data = state.data;
  const limits = data && data.limits ? { ...DEFAULT_LIMITS, ...data.limits } : DEFAULT_LIMITS;
  const search = data && data.search ? data.search : { ok: false, engine: 'fts5-trigram', fallback: 'like-short-terms' };
  const features = data && data.features ? data.features : { ai: false, graph: false, review: false, backup: false };

  const header = h(
    'header',
    { className: 'pkh-page-head' },
    h(
      'div',
      null,
      h('h1', { className: 'pkh-h1' }, t('settings.title')),
      h('p', { className: 'pkh-sub' }, t('settings.subtitle')),
    ),
    h(
      'div',
      { className: 'pkh-page-actions' },
      h(
        Button,
        {
          icon: h(IconRefresh, { size: 15 }),
          onClick: () => setReloadToken((value) => value + 1),
          disabled: state.loading,
        },
        t('common.refresh'),
      ),
    ),
  );

  if (!data && state.loading) {
    return h(
      'div',
      { className: 'pkh-page' },
      h('div', { className: 'pkh-page-inner' }, header, h('div', { className: 'pkh-page-loading' }, h(Loading, { label: t('settings.loading') }))),
    );
  }
  if (!data && state.error) {
    return h(
      'div',
      { className: 'pkh-page' },
      h(
        'div',
        { className: 'pkh-page-inner' },
        header,
        h(ErrorState, {
          title: t('settings.loadError'),
          message: state.error,
          onRetry: () => setReloadToken((value) => value + 1),
        }),
      ),
    );
  }
  if (!data) return null;

  return h(
    'div',
    { className: 'pkh-page' },
    h(
      'div',
      { className: 'pkh-page-inner' },
      header,
      state.error
        ? h(Banner, {
            kind: 'error',
            extra: h(Button, { small: true, onClick: () => setReloadToken((value) => value + 1) }, t('common.retry')),
          }, state.error ? `${t('settings.loadError')}：${state.error}` : t('settings.loadError'))
        : null,
      h(Banner, { kind: 'info' }, t('settings.privacy.body')),
      h(
        'div',
        { className: 'pkh-settings-grid' },
        h(
          'section',
          { className: 'pkh-card', 'aria-labelledby': 'pkh-settings-data-title' },
          h('h2', { className: 'pkh-card-title', id: 'pkh-settings-data-title' }, t('settings.data.title')),
          h(
            'dl',
            { className: 'pkh-kv' },
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.data.root')),
              h('dd', null, h('code', { className: 'pkh-mono pkh-mono-wrap' }, String(data.dataDir || '—'))),
            ),
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.data.version')),
              h('dd', null, t('settings.versionValue', { version: String(data.version || '—') })),
            ),
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.data.phase')),
              h('dd', null, t('settings.data.phaseValue')),
            ),
          ),
          h('p', { className: 'pkh-hint' }, t('settings.data.local')),
        ),
        h(
          'section',
          { className: 'pkh-card', 'aria-labelledby': 'pkh-settings-limits-title' },
          h('h2', { className: 'pkh-card-title', id: 'pkh-settings-limits-title' }, t('settings.limits.title')),
          h(
            'dl',
            { className: 'pkh-kv' },
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.limits.file')),
              h('dd', null, fmtBytes(limits.maxFileBytes)),
            ),
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.limits.image')),
              h('dd', null, fmtBytes(limits.maxImageBytes)),
            ),
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.limits.batchFiles')),
              h('dd', null, t('settings.limits.countValue', { count: limits.maxBatchFiles })),
            ),
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.limits.batchBytes')),
              h('dd', null, fmtBytes(limits.maxBatchBytes)),
            ),
          ),
          h('p', { className: 'pkh-hint' }, t('settings.limits.note')),
        ),
        h(
          'section',
          { className: 'pkh-card pkh-settings-wide', 'aria-labelledby': 'pkh-settings-search-title' },
          h(
            'div',
            { className: 'pkh-card-head' },
            h('h2', { className: 'pkh-card-title', id: 'pkh-settings-search-title' }, t('settings.search.title')),
            h(
              'span',
              { className: cx('pkh-chip', search.ok ? 'pkh-chip-success' : 'pkh-chip-error') },
              search.ok ? t('settings.search.ok') : t('settings.search.bad'),
            ),
          ),
          h(
            'dl',
            { className: 'pkh-kv' },
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.search.engine')),
              h(
                'dd',
                null,
                search.engine === 'fts5-trigram'
                  ? t('settings.search.engineValue')
                  : String(search.engine || '—'),
              ),
            ),
            h(
              'div',
              { className: 'pkh-kv-row' },
              h('dt', null, t('settings.search.fallback')),
              h(
                'dd',
                null,
                search.fallback === 'like-short-terms'
                  ? t('settings.search.fallbackValue')
                  : String(search.fallback || '—'),
              ),
            ),
          ),
          h('p', { className: 'pkh-hint' }, t('settings.search.note')),
          rebuildResult
            ? h(
                Banner,
                { kind: rebuildResult.failed > 0 ? 'warn' : 'success' },
                t('settings.search.rebuilt', { indexed: rebuildResult.indexed, failed: rebuildResult.failed }),
                rebuildResult.failed > 0
                  ? h('p', { className: 'pkh-hint' }, t('settings.search.rebuildWarn', { failed: rebuildResult.failed }))
                  : null,
              )
            : null,
          h(
            'div',
            { className: 'pkh-form-actions' },
            h(
              Button,
              {
                icon: h(IconRefresh, { size: 15 }),
                onClick: () => {
                  setRebuildError(null);
                  setConfirmOpen(true);
                },
                disabled: rebuilding,
              },
              rebuilding ? t('settings.search.rebuilding') : t('settings.search.rebuild'),
            ),
          ),
        ),
        h(
          'section',
          { className: 'pkh-card pkh-settings-wide', 'aria-labelledby': 'pkh-settings-features-title' },
          h('h2', { className: 'pkh-card-title', id: 'pkh-settings-features-title' }, t('settings.features.title')),
          h('p', { className: 'pkh-hint pkh-card-hint' }, t('settings.features.note')),
          h(
            'ul',
            { className: 'pkh-feature-list' },
            FEATURE_ROWS.map((row) => {
              const enabled = features[row.key] === true;
              return h(
                'li',
                { className: 'pkh-feature-row', key: row.key },
                h(
                  'div',
                  { className: 'pkh-feature-main' },
                  h(
                    'div',
                    { className: 'pkh-feature-head' },
                    h('span', { className: 'pkh-feature-name' }, t(`settings.features.${row.key}`)),
                    h('span', { className: 'pkh-chip' }, t(row.phaseKey)),
                  ),
                  h('p', { className: 'pkh-hint' }, t(row.descKey)),
                ),
                h(
                  'span',
                  { className: cx('pkh-chip', enabled ? 'pkh-chip-success' : 'pkh-chip-muted') },
                  enabled ? t('settings.features.on') : t('settings.features.off'),
                ),
              );
            }),
          ),
          h(
            'div',
            { className: 'pkh-offline-note' },
            h(IconShield, { size: 16 }),
            h('span', null, t('settings.offlineNote')),
          ),
        ),
      ),
      confirmOpen
        ? h(ConfirmDialog, {
            title: t('settings.search.rebuildTitle'),
            body: t('settings.search.rebuildBody'),
            confirmLabel: t('settings.search.rebuildConfirm'),
            danger: false,
            busy: rebuilding,
            error: rebuildError,
            onConfirm: rebuild,
            onClose: () => {
              if (rebuilding) return;
              setConfirmOpen(false);
              setRebuildError(null);
            },
          })
        : null,
    ),
  );
}
