// Import dialog: client-side batch validation, sequential raw uploads, per-file
// results and quiet polling of pending text extraction.

const IMPORT_ACCEPT = '.pdf,.docx,.xlsx,.pptx,.txt,.md,.png,.jpg,.jpeg,.csv';

function importParseLabel(t, doc) {
  if (!doc) return '';
  const status = doc.contentStatus;
  if (status === 'pending' || status === 'processing') return t('import.itemParsing');
  if (status === 'ready') return t('import.itemIndexed');
  if (status === 'empty') return t('import.itemNoText');
  if (status === 'failed') return t('import.itemParseFailed');
  if (status === 'deferred') return t('import.itemParseDeferred');
  return '';
}

function ImportDialog(props) {
  const t = useT();
  const tRef = useLatest(t);
  const { api, notify } = props;
  const folders = asArray(props.folders);
  const initialFolderId = props.initialFolderId || '';
  const fileInputRef = useRef(null);
  const [limits, setLimits] = useState(DEFAULT_LIMITS);
  const [limitsFallback, setLimitsFallback] = useState(false);
  const [folderId, setFolderId] = useState(initialFolderId);
  const [files, setFiles] = useState([]);
  const [rejections, setRejections] = useState([]);
  const [phase, setPhase] = useState('idle');
  const [dragOver, setDragOver] = useState(false);
  const [summary, setSummary] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const settings = await api.call('settings.get', {});
        if (cancelled) return;
        if (settings && settings.limits) setLimits({ ...DEFAULT_LIMITS, ...settings.limits });
        setLimitsFallback(false);
      } catch (failure) {
        if (!cancelled) setLimitsFallback(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const pendingKey = files
    .filter((item) => item.doc && (item.doc.contentStatus === 'pending' || item.doc.contentStatus === 'processing'))
    .map((item) => item.doc.id)
    .join(',');

  useEffect(() => {
    if (!pendingKey) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      const updates = new Map();
      for (const docId of pendingKey.split(',')) {
        try {
          const detail = await api.call('documents.get', { id: docId });
          if (cancelled) return;
          if (detail && detail.document) {
            updates.set(docId, {
              contentStatus: detail.document.contentStatus,
              contentError: detail.document.contentError,
            });
          }
        } catch (failure) {
          /* quiet polling ignores transient failures */
        }
      }
      if (cancelled || updates.size === 0) return;
      setFiles((prev) =>
        prev.map((item) => {
          if (!item.doc || !updates.has(item.doc.id)) return item;
          const patch = updates.get(item.doc.id);
          return { ...item, doc: { ...item.doc, contentStatus: patch.contentStatus, contentError: patch.contentError } };
        }),
      );
    }, 2500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pendingKey, api]);

  const addFiles = (incomingLike) => {
    if (phase !== 'idle') return;
    const incoming = Array.from(incomingLike || []);
    if (incoming.length === 0) return;
    const accepted = [];
    const rejected = [];
    let count = files.length;
    let bytes = files.reduce((sum, item) => sum + item.size, 0);
    for (const file of incoming) {
      const ext = fileExt(file.name);
      const image = isImageExt(ext);
      let reason = '';
      if (ALLOWED_EXTS.indexOf(ext) === -1) {
        reason = tRef.current('import.unsupported');
      } else if (file.size > (image ? limits.maxImageBytes : limits.maxFileBytes)) {
        reason = tRef.current(image ? 'import.tooLargeImage' : 'import.tooLargeFile', {
          max: fmtBytes(image ? limits.maxImageBytes : limits.maxFileBytes),
        });
      } else if (count + 1 > limits.maxBatchFiles) {
        reason = tRef.current('import.tooMany', { max: limits.maxBatchFiles });
      } else if (bytes + file.size > limits.maxBatchBytes) {
        reason = tRef.current('import.tooLargeBatch', { name: file.name, max: fmtBytes(limits.maxBatchBytes) });
      }
      if (reason) {
        rejected.push({ key: `${file.name}-${file.size}-${rejected.length}-${Date.now()}`, name: file.name, reason });
      } else {
        accepted.push({
          id: `${Date.now()}-${accepted.length}-${Math.random().toString(36).slice(2, 8)}`,
          file,
          name: file.name,
          size: file.size,
          ext,
          status: 'queued',
          message: null,
          doc: null,
        });
        count += 1;
        bytes += file.size;
      }
    }
    if (accepted.length > 0) setFiles((prev) => prev.concat(accepted));
    if (rejected.length > 0) setRejections((prev) => prev.concat(rejected));
  };

  const removeFile = (itemId) => {
    if (phase !== 'idle') return;
    setFiles((prev) => prev.filter((item) => item.id !== itemId));
  };

  const handlePick = (event) => {
    addFiles(event.target.files);
    event.target.value = '';
  };

  const total = files.length;
  const finished = files.filter((item) => ['success', 'duplicate', 'error'].indexOf(item.status) !== -1).length;

  const start = async () => {
    if (phase !== 'idle') return;
    const queued = files.filter((item) => item.status === 'queued');
    if (queued.length === 0) return;
    setPhase('running');
    setSummary(null);
    let imported = 0;
    let duplicate = 0;
    let failed = 0;
    for (const item of queued) {
      setFiles((prev) => prev.map((entry) => (entry.id === item.id ? { ...entry, status: 'uploading', message: null } : entry)));
      try {
        const response = await uploadFile(item.file, folderId || null, undefined);
        const body = response && response.body ? response.body : {};
        if (response.ok && body.status === 'imported' && body.document) {
          imported += 1;
          setFiles((prev) =>
            prev.map((entry) =>
              entry.id === item.id ? { ...entry, status: 'success', message: null, doc: body.document } : entry,
            ),
          );
          props.onImported();
        } else if (response.ok && body.status === 'duplicate' && body.document) {
          duplicate += 1;
          const duplicateDoc = body.document;
          const message = duplicateDoc.trashedAt
            ? tRef.current('import.notice.trash')
            : tRef.current('import.notice.duplicate', { title: duplicateDoc.title || item.name });
          setFiles((prev) =>
            prev.map((entry) =>
              entry.id === item.id
                ? { ...entry, status: 'duplicate', message, doc: duplicateDoc }
                : entry,
            ),
          );
          props.onImported();
        } else {
          failed += 1;
          const bodyError = body && body.error && typeof body.error === 'object' ? body.error : null;
          const message =
            bodyError && bodyError.message
              ? String(bodyError.message)
              : tRef.current('import.error.http', { status: response.status });
          setFiles((prev) =>
            prev.map((entry) => (entry.id === item.id ? { ...entry, status: 'error', message, doc: null } : entry)),
          );
        }
      } catch (failure) {
        failed += 1;
        const detail = failure && failure.message ? String(failure.message) : tRef.current('error.unknown');
        setFiles((prev) =>
          prev.map((entry) =>
            entry.id === item.id
              ? { ...entry, status: 'error', message: tRef.current('import.error.network', { message: detail }), doc: null }
              : entry,
          ),
        );
      }
    }
    setPhase('done');
    setSummary({ imported, duplicate, failed });
    props.onImported();
    notify(
      failed > 0 && imported + duplicate === 0 ? 'error' : failed > 0 ? 'warn' : 'success',
      tRef.current('import.done', { imported, duplicate, failed }),
    );
  };

  const close = () => {
    if (phase === 'running') return;
    props.onClose();
  };

  let footer;
  if (phase === 'running') {
    footer = h(
      Fragment,
      null,
      h('span', { className: 'pkh-import-running', role: 'status' }, h(Spinner, { size: 14 }), t('import.importing')),
      h('span', { className: 'pkh-import-progress-text' }, t('import.starting', { done: finished, total })),
    );
  } else if (phase === 'done') {
    footer = h('button', { type: 'button', className: 'pkh-btn pkh-btn-primary', onClick: close }, t('common.done'));
  } else {
    footer = h(
      Fragment,
      null,
      h('button', { type: 'button', className: 'pkh-btn', onClick: close }, t('common.cancel')),
      h(
        Button,
        {
          variant: 'primary',
          icon: h(IconUpload, { size: 15 }),
          onClick: start,
          disabled: files.length === 0,
        },
        t('import.start'),
      ),
    );
  }

  return h(
    Modal,
    {
      title: t('import.title'),
      onClose: close,
      closeDisabled: phase === 'running',
      wide: true,
      footer,
    },
    h('p', { className: 'pkh-hint' }, t('import.desc')),
    h(
      'div',
      {
        className: 'pkh-dropzone',
        'data-drag': dragOver ? 'true' : 'false',
        'data-disabled': phase !== 'idle' ? 'true' : 'false',
        onDragOver: (event) => {
          event.preventDefault();
          if (phase === 'idle') setDragOver(true);
        },
        onDragLeave: (event) => {
          event.preventDefault();
          setDragOver(false);
        },
        onDrop: (event) => {
          event.preventDefault();
          setDragOver(false);
          if (phase !== 'idle') return;
          const dropped = event.dataTransfer && event.dataTransfer.files ? event.dataTransfer.files : [];
          addFiles(dropped);
        },
      },
      h('div', { className: 'pkh-dropzone-icon' }, h(IconUpload, { size: 24 })),
      h('p', { className: 'pkh-dropzone-text' }, dragOver ? t('import.dropHint') : t('import.dropTo')),
      h(
        'button',
        {
          type: 'button',
          className: 'pkh-btn',
          onClick: () => {
            if (fileInputRef.current) fileInputRef.current.click();
          },
          disabled: phase !== 'idle' || undefined,
          'data-autofocus': 'true',
        },
        t('import.pick'),
      ),
      h('input', {
        ref: fileInputRef,
        type: 'file',
        multiple: true,
        accept: IMPORT_ACCEPT,
        onChange: handlePick,
        style: { display: 'none' },
        tabIndex: -1,
        'aria-hidden': 'true',
      }),
    ),
    h(
      'p',
      { className: 'pkh-hint pkh-import-limits' },
      t('import.limits', {
        files: limits.maxBatchFiles,
        batch: fmtBytes(limits.maxBatchBytes),
        file: fmtBytes(limits.maxFileBytes),
        image: fmtBytes(limits.maxImageBytes),
      }),
    ),
    limitsFallback ? h(Banner, { kind: 'warn' }, t('import.limitsFallback')) : null,
    h(
      'div',
      { className: 'pkh-import-target' },
      h(
        'label',
        { className: 'pkh-label', htmlFor: 'pkh-import-folder' },
        t('import.folder'),
      ),
      h(
        'select',
        {
          id: 'pkh-import-folder',
          className: 'pkh-select',
          value: folderId,
          onChange: (event) => setFolderId(event.target.value),
          disabled: phase !== 'idle' || undefined,
        },
        h('option', { value: '' }, t('import.noFolder')),
        buildHierarchy(folders).map((entry) =>
          h('option', { key: entry.item.id, value: entry.item.id }, `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.item.name}`),
        ),
      ),
      h('p', { className: 'pkh-hint' }, t('import.duplicateHint')),
    ),
    rejections.length > 0
      ? h(
          'div',
          { className: 'pkh-import-rejections' },
          h(Banner, {
            kind: 'warn',
            extra: h(
              Button,
              { small: true, variant: 'ghost', onClick: () => setRejections([]) },
              t('import.clearRejected'),
            ),
          }, t('import.rejectedCount', { count: rejections.length })),
          h(
            'ul',
            { className: 'pkh-import-reject-list' },
            rejections.map((entry) =>
              h(
                'li',
                { key: entry.key },
                h('span', { className: 'pkh-import-reject-name' }, entry.name),
                h('span', { className: 'pkh-import-reject-reason' }, entry.reason),
              ),
            ),
          ),
        )
      : null,
    files.length > 0
      ? h(
          'div',
          { className: 'pkh-import-queue' },
          h(
            'div',
            { className: 'pkh-import-queue-head' },
            h('span', { className: 'pkh-import-queue-title' }, t('import.selected', { count: total })),
            phase === 'running'
              ? h(
                  'span',
                  { className: 'pkh-import-queue-progress' },
                  t('import.starting', { done: finished, total }),
                )
              : null,
          ),
          phase === 'running'
            ? h(
                'div',
                {
                  className: 'pkh-progress',
                  role: 'progressbar',
                  'aria-valuemin': 0,
                  'aria-valuemax': total,
                  'aria-valuenow': finished,
                  'aria-label': t('import.importing'),
                },
                h('div', {
                  className: 'pkh-progress-fill',
                  style: { width: `${total > 0 ? Math.round((finished / total) * 100) : 0}%` },
                }),
              )
            : null,
          h(
            'ul',
            { className: 'pkh-import-list' },
            files.map((item) => {
              const parseLabel = item.doc ? importParseLabel(t, item.doc) : '';
              let statusNode;
              if (item.status === 'uploading') {
                statusNode = h('span', { className: 'pkh-import-status pkh-import-status-busy' }, h(Spinner, { size: 12 }), t('import.itemUploading'));
              } else if (item.status === 'success') {
                statusNode = h(
                  'span',
                  { className: 'pkh-import-status pkh-import-status-ok' },
                  h(IconCheckCircle, { size: 13 }),
                  t('import.itemImported'),
                );
              } else if (item.status === 'duplicate') {
                statusNode = h(
                  'span',
                  { className: 'pkh-import-status pkh-import-status-warn' },
                  h(IconInfo, { size: 13 }),
                  t('import.itemDuplicate'),
                );
              } else if (item.status === 'error') {
                statusNode = h(
                  'span',
                  { className: 'pkh-import-status pkh-import-status-error' },
                  h(IconAlertTriangle, { size: 13 }),
                  t('import.itemError'),
                );
              } else {
                statusNode = h('span', { className: 'pkh-import-status' }, t('import.itemPending'));
              }
              return h(
                'li',
                { className: 'pkh-import-item', key: item.id },
                h('span', { className: 'pkh-import-item-tile' }, h(ExtBadge, { ext: item.ext })),
                h(
                  'span',
                  { className: 'pkh-import-item-main' },
                  h('span', { className: 'pkh-import-item-name' }, item.name),
                  h(
                    'span',
                    { className: 'pkh-import-item-meta' },
                    fmtBytes(item.size),
                    parseLabel ? ` · ${parseLabel}` : '',
                  ),
                  item.message ? h('span', { className: 'pkh-import-item-message' }, item.message) : null,
                ),
                statusNode,
                phase === 'idle' && item.status === 'queued'
                  ? h(IconButton, {
                      label: t('import.remove', { name: item.name }),
                      icon: h(IconX, { size: 14 }),
                      onClick: () => removeFile(item.id),
                    })
                  : null,
              );
            }),
          ),
        )
      : null,
    summary
      ? h(
          'p',
          { className: 'pkh-hint pkh-import-summary', role: 'status' },
          t('import.done', { imported: summary.imported, duplicate: summary.duplicate, failed: summary.failed }),
        )
      : null,
  );
}
