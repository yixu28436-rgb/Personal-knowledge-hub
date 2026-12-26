// Application shell: in-page navigation, responsive drawers, folder tree,
// page switching, toasts, import dialog and the detail panel.

const NAV_ITEMS = [
  { key: 'home', labelKey: 'nav.home', icon: IconHome },
  { key: 'library', labelKey: 'nav.library', icon: IconLibrary },
  { key: 'categories', labelKey: 'nav.categories', icon: IconCategories },
  { key: 'tags', labelKey: 'nav.tags', icon: IconTags },
  { key: 'graph', labelKey: 'nav.graph', icon: IconGraph, phaseKey: 'nav.phase3' },
  { key: 'assistant', labelKey: 'nav.assistant', icon: IconAssistant, phaseKey: 'nav.phase2' },
  { key: 'review', labelKey: 'nav.review', icon: IconReview, phaseKey: 'nav.phase3' },
  { key: 'settings', labelKey: 'nav.settings', icon: IconSettings },
];

function FolderTree(props) {
  const t = useT();
  const { dirs } = props;
  const folders = asArray(dirs.folders);
  const forest = useMemo(() => buildForest(folders), [folders]);
  const [collapsed, setCollapsed] = useState(function () {
    return new Set();
  });
  const activeId = props.folderId || null;

  const toggle = (id) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNodes = (nodes, depth) =>
    nodes.map((node) => {
      const item = node.item;
      const hasChildren = node.children.length > 0;
      const isCollapsed = collapsed.has(item.id);
      const active = activeId === item.id;
      return h(
        'li',
        { key: item.id },
        h(
          'div',
          { className: 'pkh-folder-node' },
          hasChildren
            ? h(
                'button',
                {
                  type: 'button',
                  className: cx('pkh-folder-caret', isCollapsed && 'pkh-folder-caret-closed'),
                  'aria-label': isCollapsed
                    ? t('categories.expand', { name: item.name })
                    : t('categories.collapse', { name: item.name }),
                  'aria-expanded': isCollapsed ? 'false' : 'true',
                  onClick: () => toggle(item.id),
                },
                h(IconChevronDown, { size: 12 }),
              )
            : h('span', { className: 'pkh-folder-caret pkh-folder-caret-empty', 'aria-hidden': 'true' }),
          h(
            'button',
            {
              type: 'button',
              className: cx('pkh-folder-item', active && 'pkh-folder-item-active'),
              style: { paddingLeft: `${4 + depth * 12}px` },
              onClick: () => props.onSelect(item.id),
              title: t('library.folderSelect', { name: item.name }),
              'aria-current': active ? 'true' : undefined,
            },
            h('span', { className: 'pkh-folder-icon' }, h(IconFolder, { size: 14 })),
            h('span', { className: 'pkh-folder-name' }, item.name),
            h('span', { className: 'pkh-folder-count' }, fmtCount(item.count || 0)),
          ),
        ),
        hasChildren && !isCollapsed ? h('ul', { className: 'pkh-folder-children' }, renderNodes(node.children, depth + 1)) : null,
      );
    });

  return h(
    'section',
    { className: 'pkh-folders', 'aria-label': t('library.folderTree') },
    h(
      'div',
      { className: 'pkh-folders-head' },
      h('h2', { className: 'pkh-folders-title' }, t('library.folderTree')),
      h(
        'button',
        {
          type: 'button',
          className: 'pkh-folder-new',
          onClick: props.onNew,
          'aria-label': t('library.folderNew'),
        },
        h(IconFolderPlus, { size: 14 }),
        h('span', null, t('library.folderNew')),
      ),
    ),
    dirs.loading && !dirs.loaded
      ? h('div', { className: 'pkh-folders-state' }, h(Spinner, { size: 12 }), t('common.loading'))
      : dirs.error && !dirs.loaded
        ? h(
            'div',
            { className: 'pkh-folders-state pkh-folders-state-error' },
            h('span', null, t('library.foldersError')),
            h(
              'button',
              { type: 'button', className: 'pkh-link-btn', onClick: props.onRetry },
              t('common.retry'),
            ),
          )
        : h(
            Fragment,
            null,
            h(
              'ul',
              { className: 'pkh-folder-list' },
              h(
                'li',
                null,
                h(
                  'button',
                  {
                    type: 'button',
                    className: cx('pkh-folder-item', 'pkh-folder-root', activeId === null && 'pkh-folder-item-active'),
                    onClick: () => props.onSelect(null),
                    'aria-current': activeId === null ? 'true' : undefined,
                  },
                  h('span', { className: 'pkh-folder-icon' }, h(IconLibrary, { size: 14 })),
                  h('span', { className: 'pkh-folder-name' }, t('library.folderAll')),
                ),
              ),
              renderNodes(forest, 0),
            ),
            folders.length === 0
              ? h('p', { className: 'pkh-folder-empty' }, t('library.folderEmpty'))
              : null,
            dirs.error
              ? h(
                  'div',
                  { className: 'pkh-folders-state pkh-folders-state-error' },
                  h('span', null, t('library.foldersStale')),
                  h(
                    'button',
                    { type: 'button', className: 'pkh-link-btn', onClick: props.onRetry },
                    t('common.retry'),
                  ),
                )
              : null,
          ),
  );
}

function App(props) {
  const t = typeof props.t === 'function' ? props.t : function fallbackTranslate(key) { return key; };
  const tRef = useLatest(t);
  const api = props.pkhApi || createApi(null);
  const wide = useWideLayout();
  const [view, setView] = useState('home');
  const [selection, setSelection] = useState(null);
  const [lib, setLib] = useState(function () {
    return { ...DEFAULT_LIBRARY };
  });
  const [dataVersion, setDataVersion] = useState(0);
  const [dirs, setDirs] = useState({ folders: [], categories: [], tags: [], loaded: false, loading: true, error: null });
  const [navOpen, setNavOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFolderId, setImportFolderId] = useState(null);
  const [folderDialogOpen, setFolderDialogOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  const navRef = useRef(null);
  const menuButtonRef = useRef(null);
  const navWasOpenRef = useRef(false);
  const toastTimersRef = useRef(new Map());

  const notify = useCallback((kind, message) => {
    if (!message) return;
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => prev.slice(-2).concat([{ id, kind: kind || 'info', message: String(message) }]));
    const timer = setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, kind === 'error' ? 7000 : 4500);
    toastTimersRef.current.set(id, timer);
  }, []);

  const dismissToast = useCallback((id) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const refreshDirs = useCallback(async () => {
    setDirs((prev) => ({ ...prev, loading: true }));
    try {
      const [folderResult, categoryResult, tagResult] = await Promise.all([
        api.call('folders.list', {}),
        api.call('categories.list', {}),
        api.call('tags.list', {}),
      ]);
      setDirs({
        folders: asArray(folderResult && folderResult.folders),
        categories: asArray(categoryResult && categoryResult.categories),
        tags: asArray(tagResult && tagResult.tags),
        loaded: true,
        loading: false,
        error: null,
      });
    } catch (failure) {
      setDirs((prev) => ({ ...prev, loading: false, error: errMessage(tRef.current, failure) }));
    }
  }, [api, tRef]);

  useEffect(() => {
    refreshDirs();
  }, [refreshDirs]);

  const bumpData = useCallback(() => {
    setDataVersion((value) => value + 1);
    refreshDirs();
  }, [refreshDirs]);

  useEffect(() => {
    if (wide) setNavOpen(false);
  }, [wide]);

  useEffect(() => {
    if (wide || !navOpen) {
      if (!wide && !navOpen && navWasOpenRef.current) {
        navWasOpenRef.current = false;
        const button = menuButtonRef.current;
        if (button && typeof button.focus === 'function') {
          try {
            button.focus();
          } catch (failure) {
            /* focus is best effort */
          }
        }
      }
      return undefined;
    }
    navWasOpenRef.current = true;
    const focusTimer = setTimeout(() => {
      const nav = navRef.current;
      if (!nav) return;
      const target =
        nav.querySelector('.pkh-nav-item[aria-current="page"]') || nav.querySelector('.pkh-nav-item');
      if (target && typeof target.focus === 'function') {
        try {
          target.focus();
        } catch (failure) {
          /* focus is best effort */
        }
      }
    }, 0);
    const handleEscape = (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) setNavOpen(false);
    };
    document.addEventListener('keydown', handleEscape);
    return () => {
      clearTimeout(focusTimer);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [navOpen, wide]);

  const updateLib = useCallback((patch, options) => {
    setLib((prev) => {
      const next = { ...prev, ...patch };
      if (!options || options.keepPage !== true) {
        if (!Object.prototype.hasOwnProperty.call(patch, 'page')) next.page = 1;
      }
      return next;
    });
  }, []);

  const navigate = (key) => {
    setNavOpen(false);
    if (key === 'library') {
      // The "All documents" nav entry always opens an unfiltered active view;
      // folder/search filters stay while browsing inside the library page.
      setLib({ ...DEFAULT_LIBRARY });
      setView('library');
      setSelection(null);
      return;
    }
    if (key === view) return;
    setView(key);
    setSelection(null);
  };

  const openLibrary = (patch) => {
    setLib({ ...DEFAULT_LIBRARY, ...(patch || {}) });
    setView('library');
    setSelection(null);
    setNavOpen(false);
  };

  const openImport = (folderId) => {
    setImportFolderId(folderId || null);
    setImportOpen(true);
  };

  const selectDoc = (id) => setSelection({ type: 'doc', id });

  const selectNode = (folderId) => {
    setLib((prev) => ({ ...prev, folderId: folderId || null, page: 1 }));
    setSelection(folderId ? { type: 'folder', id: folderId } : null);
    setNavOpen(false);
  };

  const handleFolderCreated = (folder) => {
    setFolderDialogOpen(false);
    notify('success', t('library.folderCreated', { name: folder.name }));
    setView('library');
    setLib((prev) => ({ ...prev, folderId: folder.id, page: 1 }));
    setSelection({ type: 'folder', id: folder.id });
    setNavOpen(false);
    refreshDirs();
  };

  const handleDeleted = () => {
    const deleted = selection;
    setSelection(null);
    if (deleted) {
      setLib((prev) => {
        let next = prev;
        if (deleted.type === 'folder' && prev.folderId === deleted.id) next = { ...next, folderId: null, page: 1 };
        if (deleted.type === 'category' && prev.categoryId === deleted.id) next = { ...next, categoryId: null, page: 1 };
        if (deleted.type === 'tag' && prev.tagId === deleted.id) next = { ...next, tagId: null, page: 1 };
        return next;
      });
    }
    bumpData();
  };

  const openCategories = () => {
    setView('categories');
    setSelection(null);
    setNavOpen(false);
  };

  let page;
  if (view === 'home') {
    page = h(OverviewPage, {
      api,
      dataVersion,
      onOpenDoc: selectDoc,
      onSearch: (query) => openLibrary({ q: query }),
      onImport: () => openImport(null),
      onOpenLibrary: () => openLibrary({}),
      onOpenCategory: (categoryId) => openLibrary({ categoryId }),
      onOpenUnclassified: () => openLibrary({ unclassified: true }),
      onOpenCategories: openCategories,
    });
  } else if (view === 'library') {
    page = h(LibraryPage, {
      api,
      dirs,
      lib,
      updateLib,
      dataVersion,
      selection,
      onImport: (folderId) => openImport(folderId),
      onSelectDoc: selectDoc,
    });
  } else if (view === 'categories') {
    page = h(CategoriesPage, {
      api,
      dirs,
      notify,
      selection,
      onSelect: setSelection,
      onChanged: bumpData,
      onRetry: refreshDirs,
    });
  } else if (view === 'tags') {
    page = h(TagsPage, {
      api,
      dirs,
      notify,
      selection,
      onSelect: setSelection,
      onChanged: bumpData,
      onRetry: refreshDirs,
    });
  } else if (view === 'settings') {
    page = h(SettingsPage, { api, dataVersion, notify });
  } else {
    page = h(PlaceholderPage, {
      view,
      onOpenLibrary: () => openLibrary({}),
      onOpenCategories: openCategories,
    });
  }

  const showDetail = wide || Boolean(selection);

  return h(
    'div',
    { className: 'pkh-root', 'data-mode': wide ? 'wide' : 'compact', 'data-view': view },
    h('style', null, PKH_CSS),
    !wide && navOpen
      ? h('button', {
          type: 'button',
          className: 'pkh-backdrop',
          'aria-label': t('common.close'),
          'aria-hidden': 'true',
          tabIndex: -1,
          onClick: () => setNavOpen(false),
        })
      : null,
    h(
      'nav',
      {
        id: 'pkh-nav',
        ref: navRef,
        className: 'pkh-nav',
        'aria-label': t('nav.label'),
        'data-open': navOpen ? 'true' : 'false',
        inert: !wide && !navOpen ? '' : undefined,
        'aria-hidden': !wide && !navOpen ? 'true' : undefined,
      },
      h(
        'div',
        { className: 'pkh-nav-brand' },
        h('span', { className: 'pkh-nav-logo' }, h(IconBook, { size: 20 })),
        h(
          'span',
          { className: 'pkh-nav-brand-text' },
          h('span', { className: 'pkh-nav-name' }, t('app.name')),
          h('span', { className: 'pkh-nav-tagline' }, t('app.phase')),
        ),
        !wide
          ? h(IconButton, {
              label: t('nav.close'),
              icon: h(IconX, { size: 16 }),
              onClick: () => setNavOpen(false),
            })
          : null,
      ),
      h(
        'div',
        { className: 'pkh-nav-scroll' },
        h(
          'ul',
          { className: 'pkh-nav-list' },
          NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = view === item.key;
            return h(
              'li',
              { key: item.key },
              h(
                'button',
                {
                  type: 'button',
                  className: cx('pkh-nav-item', active && 'pkh-nav-item-active', item.phaseKey && 'pkh-nav-item-soon'),
                  'aria-current': active ? 'page' : undefined,
                  onClick: () => navigate(item.key),
                  title: item.phaseKey ? `${t(item.labelKey)} · ${t(item.phaseKey)}` : t(item.labelKey),
                },
                h('span', { className: 'pkh-nav-icon' }, h(Icon, { size: 18 })),
                h('span', { className: 'pkh-nav-label' }, t(item.labelKey)),
                item.phaseKey ? h('span', { className: 'pkh-nav-phase' }, t(item.phaseKey)) : null,
              ),
            );
          }),
        ),
        view === 'library'
          ? h(FolderTree, {
              dirs,
              folderId: lib.folderId,
              onSelect: selectNode,
              onNew: () => setFolderDialogOpen(true),
              onRetry: refreshDirs,
            })
          : null,
      ),
      h(
        'div',
        { className: 'pkh-nav-foot' },
        h(IconShield, { size: 14 }),
        h('span', null, t('app.localOnly')),
      ),
    ),
    h(
      'main',
      { className: 'pkh-main' },
      !wide
        ? h(
            'div',
            { className: 'pkh-mobilebar' },
            h(
              'button',
              {
                type: 'button',
                ref: menuButtonRef,
                className: 'pkh-icon-btn pkh-menu-btn',
                'aria-label': t('nav.open'),
                'aria-expanded': navOpen ? 'true' : 'false',
                'aria-controls': 'pkh-nav',
                onClick: () => setNavOpen(true),
              },
              h(IconMenu, { size: 18 }),
            ),
            h('span', { className: 'pkh-mobilebar-title' }, t('app.name')),
            h('span', { className: 'pkh-chip pkh-chip-muted' }, t('app.phase')),
          )
        : null,
      page,
    ),
    !wide && selection
      ? h('button', {
          type: 'button',
          className: 'pkh-backdrop pkh-backdrop-detail',
          'aria-label': t('detail.close'),
          'aria-hidden': 'true',
          tabIndex: -1,
          onClick: () => setSelection(null),
        })
      : null,
    showDetail
      ? h(DetailPanel, {
          selection,
          api,
          dirs,
          notify,
          onClose: () => setSelection(null),
          onChanged: bumpData,
          onDeleted: handleDeleted,
          onOpenLibrary: openLibrary,
        })
      : null,
    h(Toasts, { items: toasts, onDismiss: dismissToast }),
    importOpen
      ? h(ImportDialog, {
          api,
          folders: dirs.folders,
          initialFolderId: importFolderId,
          onClose: () => setImportOpen(false),
          onImported: bumpData,
          notify,
        })
      : null,
    folderDialogOpen
      ? h(FolderDialog, {
          api,
          folders: dirs.folders,
          onClose: () => setFolderDialogOpen(false),
          onCreated: handleFolderCreated,
        })
      : null,
  );
}
