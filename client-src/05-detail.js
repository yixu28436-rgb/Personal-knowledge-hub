// Right-hand detail panel: document editor, entity editors and dialogs.

function docValues(doc) {
  return {
    title: doc.title || '',
    folderId: doc.folderId || '',
    categoryIds: asArray(doc.categories).map((entry) => entry.id),
    tagNames: asArray(doc.tags).slice(),
    keywords: asArray(doc.keywords).slice(),
    sourceNote: doc.sourceNote || '',
  };
}

function formValuesEqual(left, right) {
  if (!left || !right) return false;
  return (
    left.title.trim() === String(right.title || '').trim() &&
    (left.folderId || '') === (right.folderId || '') &&
    sameStringSet(left.categoryIds, right.categoryIds) &&
    sameStringSet(left.tagNames, right.tagNames) &&
    sameStringSet(left.keywords, right.keywords) &&
    left.sourceNote === right.sourceNote
  );
}

function buildDocumentPatch(form, baseline) {
  const patch = {};
  const title = form.title.trim();
  if (title !== String(baseline.title || '').trim()) patch.title = title;
  if ((form.folderId || null) !== (baseline.folderId || null)) patch.folderId = form.folderId || null;
  if (!sameStringSet(form.categoryIds, baseline.categoryIds)) patch.categoryIds = form.categoryIds.slice();
  if (!sameStringSet(form.tagNames, baseline.tagNames)) patch.tagNames = form.tagNames.slice();
  if (!sameStringSet(form.keywords, baseline.keywords)) patch.keywords = form.keywords.slice();
  if (form.sourceNote !== baseline.sourceNote) patch.sourceNote = form.sourceNote;
  return patch;
}

function detailActionLabel(t, action) {
  const key = `detail.action.${action}`;
  const label = t(key);
  return label === key ? action : label;
}

function detailAuditLabel(t, action) {
  const key = `detail.audit.${action}`;
  const label = t(key);
  return label === key ? action : label;
}

function detailFieldLabel(t, field) {
  const key = `detail.field.${field}`;
  const label = t(key);
  return label === key ? field : label;
}

function sourceKindLabel(t, kind) {
  if (!kind) return '';
  const key = `detail.sourceKind.${kind}`;
  const label = t(key);
  return label === key ? String(kind) : label;
}

function DetailSection(props) {
  return h(
    'section',
    { className: 'pkh-section' },
    h(
      'div',
      { className: 'pkh-section-head' },
      h('h3', { className: 'pkh-section-title' }, props.title),
      props.aside || null,
    ),
    props.children,
  );
}

function MetaRow(props) {
  return h(
    'div',
    { className: 'pkh-meta-row' },
    h('dt', null, props.label),
    h('dd', null, props.children),
  );
}

function DocPurgeDialog(props) {
  const t = useT();
  const detail = props.detail;
  const doc = detail.document;
  const [step, setStep] = useState('ack');
  const [typed, setTyped] = useState('');
  const [ticket, setTicket] = useState(null);
  const [expiresAt, setExpiresAt] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [errorCode, setErrorCode] = useState('');
  const confirmRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (step === 'confirm') {
      const node = confirmRef.current;
      if (node) {
        try {
          node.focus();
        } catch (failure) {
          /* best effort */
        }
      }
    }
  }, [step]);

  const canContinue = typed.trim() === '删除';
  const close = () => {
    if (busy) return;
    props.onClose();
  };

  const requestTicket = async () => {
    if (busy || !canContinue) return;
    setBusy(true);
    setError(null);
    setErrorCode('');
    try {
      const result = await props.api.call('documents.purge.request', {
        id: doc.id,
        expectedRevision: doc.revision,
      });
      setTicket(result && result.ticket ? result.ticket : null);
      setExpiresAt(result && result.expiresAt ? result.expiresAt : null);
      setStep('confirm');
    } catch (failure) {
      setError(errMessage(t, failure));
      setErrorCode(errorCodeOf(failure));
    } finally {
      setBusy(false);
    }
  };

  const confirmPurge = async () => {
    if (busy || !ticket) return;
    setBusy(true);
    setError(null);
    setErrorCode('');
    try {
      await props.api.call('documents.purge.confirm', { id: doc.id, ticket });
      setBusy(false);
      props.onPurged();
    } catch (failure) {
      setBusy(false);
      setError(errMessage(t, failure));
      setErrorCode(errorCodeOf(failure));
    }
  };

  const errorBlock = error
    ? h(
        'div',
        { className: 'pkh-modal-error' },
        h(Banner, { kind: 'error' }, error),
        errorCode === 'revision_conflict' || errorCode === 'ticket_invalid' || errorCode === 'ticket_expired'
          ? h(
              'div',
              { className: 'pkh-form-actions' },
              h(
                Button,
                {
                  small: true,
                  icon: h(IconRefresh, { size: 13 }),
                  onClick: () => {
                    if (busy) return;
                    props.onRefresh();
                  },
                },
                t('detail.doc.reload'),
              ),
            )
          : null,
      )
    : null;

  if (step === 'confirm') {
    return h(
      Modal,
      {
        title: t('detail.doc.purgeStep2Title'),
        onClose: close,
        closeDisabled: busy,
        footer: h(
          Fragment,
          null,
          h('button', { type: 'button', className: 'pkh-btn', onClick: close, disabled: busy || undefined }, t('common.cancel')),
          h(
            'button',
            {
              type: 'button',
              className: 'pkh-btn pkh-btn-danger-solid',
              onClick: confirmPurge,
              disabled: busy || undefined,
              ref: confirmRef,
            },
            busy ? t('detail.doc.purging') : t('detail.doc.purgeConfirm'),
          ),
        ),
      },
      h('p', { className: 'pkh-modal-text' }, t('detail.doc.purgeStep2Body', { title: doc.title })),
      h(
        'p',
        { className: 'pkh-hint' },
        expiresAt ? t('detail.doc.purgeTicket', { time: fmtDateTime(expiresAt) }) : t('detail.doc.purgeStep2Hint'),
      ),
      errorBlock,
    );
  }

  return h(
    Modal,
    {
      title: t('detail.doc.purgeTitle'),
      onClose: close,
      closeDisabled: busy,
      footer: h(
        Fragment,
        null,
        h('button', { type: 'button', className: 'pkh-btn', onClick: close, disabled: busy || undefined }, t('common.cancel')),
        h(
          'button',
          {
            type: 'button',
            className: 'pkh-btn pkh-btn-danger-solid',
            onClick: requestTicket,
            disabled: busy || !canContinue || undefined,
          },
          busy ? t('detail.doc.purgeRequesting') : t('detail.doc.purgeContinue'),
        ),
      ),
    },
    h('p', { className: 'pkh-modal-text' }, t('detail.doc.purgeExplain', { title: doc.title })),
    h(
      Field,
      { label: t('detail.doc.purgeTypeLabel'), htmlFor: 'pkh-purge-typed-input' },
      h('input', {
        id: 'pkh-purge-typed-input',
        ref: inputRef,
        type: 'text',
        className: 'pkh-input',
        value: typed,
        onChange: (event) => setTyped(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            if (canContinue) requestTicket();
          }
        },
        placeholder: t('detail.doc.purgeInputPlaceholder'),
        autoComplete: 'off',
        'data-autofocus': 'true',
        disabled: busy || undefined,
      }),
      canContinue ? null : h('p', { className: 'pkh-hint' }, t('detail.doc.purgeWrong')),
    ),
    errorBlock,
  );
}

function DocDetail(props) {
  const t = useT();
  const tRef = useLatest(t);
  const { id, api, dirs, notify } = props;
  const [state, setState] = useState({ status: 'loading', detail: null, error: null });
  const [form, setForm] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [actionBusy, setActionBusy] = useState('');
  const [actionError, setActionError] = useState(null);
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [purgeOpen, setPurgeOpen] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  const adopt = useCallback((detail, keepForm) => {
    if (!detail || !detail.document) return;
    const values = docValues(detail.document);
    setState({ status: 'ready', detail, error: null });
    setBaseline(values);
    if (keepForm !== true) setForm(values);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setState({ status: 'loading', detail: null, error: null });
    setForm(null);
    setBaseline(null);
    setConflict(null);
    setSaveError(null);
    setActionError(null);
    setActionBusy('');
    (async () => {
      try {
        const detail = await api.call('documents.get', { id }, controller.signal);
        if (cancelled) return;
        adopt(detail, false);
      } catch (failure) {
        if (cancelled || isAbortFailure(failure, controller.signal)) return;
        setState({ status: 'error', detail: null, error: errMessage(tRef.current, failure) });
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [id, reloadToken, api, adopt]);

  const detail = state.detail;
  const doc = detail ? detail.document : null;
  const dirty = Boolean(form && baseline && !formValuesEqual(form, baseline));
  const savingRef = useLatest(saving);
  const dirtyRef = useLatest(dirty);

  useEffect(() => {
    if (!doc || (doc.contentStatus !== 'pending' && doc.contentStatus !== 'processing')) return undefined;
    if (saving || dirty) return undefined;
    const timer = setTimeout(async () => {
      try {
        const fresh = await api.call('documents.get', { id });
        if (!savingRef.current && !dirtyRef.current) adopt(fresh, false);
      } catch (failure) {
        /* quiet polling keeps the last good snapshot */
      }
    }, 2500);
    return () => clearTimeout(timer);
  }, [doc, saving, dirty, api, id, adopt, savingRef, dirtyRef]);

  const updateForm = (patch) => {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
    setSaveError(null);
  };

  const reload = () => setReloadToken((value) => value + 1);

  if (state.status === 'loading') {
    return h('div', { className: 'pkh-detail-state' }, h(Loading, { label: t('detail.loading') }));
  }
  if (state.status === 'error' || !doc || !form || !baseline) {
    return h(
      'div',
      { className: 'pkh-detail-state' },
      h(ErrorState, {
        title: t('detail.loadError'),
        message: state.error || t('error.unknown'),
        onRetry: reload,
      }),
    );
  }

  const readOnly = Boolean(doc.trashedAt);
  const download = downloadUrlFor(detail, doc.id);
  const folderHierarchy = buildHierarchy(dirs.folders);
  const folderOptions = folderHierarchy.map((entry) => ({
    value: entry.item.id,
    label: `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.item.name}`,
  }));
  if (doc.folderId && !folderOptions.some((option) => option.value === doc.folderId)) {
    folderOptions.unshift({ value: doc.folderId, label: doc.folderName || doc.folderId });
  }
  const tagNames = asArray(dirs.tags).map((tag) => tag.name);
  const sourceText = [sourceKindLabel(t, doc.sourceKind), doc.sourceLabel].filter(Boolean).join(' · ') || '—';
  const excerpt = typeof detail.excerpt === 'string' ? detail.excerpt : '';
  let excerptHintKey = 'detail.doc.excerptEmpty';
  if (doc.contentStatus === 'deferred') excerptHintKey = 'detail.doc.excerptEmptyDeferred';
  else if (doc.contentStatus === 'pending' || doc.contentStatus === 'processing') excerptHintKey = 'detail.doc.excerptEmptyPending';
  else if (doc.contentStatus === 'failed') excerptHintKey = 'detail.doc.excerptEmptyFailed';
  else if (doc.contentStatus === 'empty') excerptHintKey = 'detail.doc.excerptEmptyEmpty';
  const canRetryExtract = isTextExt(doc.ext) && doc.contentStatus === 'failed';
  const revisions = asArray(detail.revisions);
  const audits = asArray(detail.audit);
  const versions = asArray(detail.versions);

  const save = async () => {
    if (saving || readOnly || actionBusy) return;
    const title = form.title.trim();
    if (!title) {
      setSaveError(t('detail.doc.titleRequired'));
      return;
    }
    if (title.length > 300) {
      setSaveError(t('detail.doc.titleTooLong'));
      return;
    }
    if (form.sourceNote.length > 500) {
      setSaveError(t('detail.doc.sourceNoteTooLong'));
      return;
    }
    const patch = buildDocumentPatch(form, baseline);
    if (Object.keys(patch).length === 0) {
      setSaveError(t('detail.doc.noChanges'));
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const fresh = await api.call('documents.update', {
        id: doc.id,
        expectedRevision: doc.revision,
        patch,
      });
      adopt(fresh, false);
      setConflict(null);
      notify('success', t('detail.doc.savedToast'));
      props.onChanged();
    } catch (failure) {
      if (errorCodeOf(failure) === 'revision_conflict') {
        try {
          const fresh = await api.call('documents.get', { id: doc.id });
          setState({ status: 'ready', detail: fresh, error: null });
          setBaseline(docValues(fresh.document));
          setConflict({ revision: fresh.document.revision });
          setSaveError(null);
        } catch (refreshFailure) {
          setConflict({ revision: null });
          setSaveError(errMessage(tRef.current, failure));
        }
      } else {
        const message = errMessage(tRef.current, failure);
        setSaveError(message);
        notify('error', t('detail.doc.saveError', { message }));
      }
    } finally {
      setSaving(false);
    }
  };

  const retryExtract = async () => {
    if (actionBusy) return;
    setActionBusy('retry');
    setActionError(null);
    try {
      const fresh = await api.call('documents.retryExtract', { id: doc.id });
      adopt(fresh, true);
      notify('success', t('status.retrySuccess'));
      props.onChanged();
    } catch (failure) {
      setActionError(errMessage(tRef.current, failure));
      notify('error', t('status.retryFailed', { message: errMessage(tRef.current, failure) }));
    } finally {
      setActionBusy('');
    }
  };

  const trash = async () => {
    if (actionBusy === 'trash' || actionBusy === 'restore') return;
    setActionBusy('trash');
    setActionError(null);
    try {
      const fresh = await api.call('documents.trash', {
        id: doc.id,
        expectedRevision: doc.revision,
      });
      adopt(fresh, false);
      setConfirmTrash(false);
      notify('success', t('detail.doc.trashSuccess'));
      props.onChanged();
    } catch (failure) {
      if (errorCodeOf(failure) === 'revision_conflict') {
        setConfirmTrash(false);
        notify('warn', errMessage(tRef.current, failure));
        reload();
      } else {
        setActionError(errMessage(tRef.current, failure));
        notify('error', t('detail.doc.trashError', { message: errMessage(tRef.current, failure) }));
      }
    } finally {
      setActionBusy('');
    }
  };

  const restore = async () => {
    if (actionBusy) return;
    setActionBusy('restore');
    setActionError(null);
    try {
      const fresh = await api.call('documents.restore', {
        id: doc.id,
        expectedRevision: doc.revision,
      });
      adopt(fresh, false);
      notify('success', t('detail.doc.restoreSuccess'));
      props.onChanged();
    } catch (failure) {
      if (errorCodeOf(failure) === 'revision_conflict') {
        notify('warn', errMessage(tRef.current, failure));
        reload();
      } else {
        const message = errMessage(tRef.current, failure);
        setActionError(message);
        notify('error', t('detail.doc.restoreError', { message }));
      }
    } finally {
      setActionBusy('');
    }
  };

  const handlePurged = () => {
    setPurgeOpen(false);
    notify('success', t('detail.doc.purgeSuccess', { title: doc.title }));
    props.onChanged();
    props.onClose();
  };

  return h(
    Fragment,
    null,
    h(
      'div',
      { className: 'pkh-detail-body' },
      h(
        'header',
        { className: 'pkh-doc-head' },
        h(
          'div',
          { className: 'pkh-doc-badges' },
          h(ExtBadge, { ext: doc.ext }),
          h(StatusChip, { status: doc.contentStatus }),
          readOnly ? h('span', { className: 'pkh-chip pkh-chip-warn' }, t('detail.doc.inTrash')) : null,
        ),
        h('h2', { className: 'pkh-doc-title' }, doc.title),
        h('p', { className: 'pkh-doc-sub' }, doc.originalName),
        h(
          'div',
          { className: 'pkh-doc-actions' },
          h(
            'a',
            {
              className: 'pkh-btn pkh-btn-primary',
              href: download,
              download: '',
              'aria-label': t('detail.doc.downloadAria', { title: doc.title }),
            },
            h('span', { className: 'pkh-btn-icon' }, h(IconDownload, { size: 15 })),
            h('span', { className: 'pkh-btn-label' }, t('detail.doc.download')),
          ),
          readOnly
            ? h(
                Button,
                {
                  icon: h(IconRestore, { size: 15 }),
                  onClick: restore,
                  disabled: Boolean(actionBusy),
                },
                actionBusy === 'restore' ? t('common.processing') : t('detail.doc.restore'),
              )
            : h(
                Button,
                {
                  icon: h(IconTrash, { size: 15 }),
                  onClick: () => {
                    setActionError(null);
                    setConfirmTrash(true);
                  },
                  disabled: Boolean(actionBusy),
                },
                t('detail.doc.trash'),
              ),
          readOnly
            ? h(
                Button,
                {
                  variant: 'danger',
                  icon: h(IconTrash, { size: 15 }),
                  onClick: () => setPurgeOpen(true),
                  disabled: Boolean(actionBusy),
                },
                t('detail.doc.purge'),
              )
            : null,
        ),
        readOnly ? h(Banner, { kind: 'warn' }, t('detail.doc.trashedBanner')) : null,
        actionError ? h(Banner, { kind: 'error' }, actionError) : null,
      ),
      h(
        DetailSection,
        { title: t('detail.section.meta') },
        h(
          'dl',
          { className: 'pkh-meta' },
          h(MetaRow, { label: t('detail.doc.originalName') }, doc.originalName),
          h(MetaRow, { label: t('detail.doc.type') }, `${String(doc.ext || '').toUpperCase()} · ${doc.mime || '—'}`),
          h(MetaRow, { label: t('detail.doc.size') }, fmtBytes(doc.sizeBytes)),
          h(MetaRow, { label: t('detail.doc.folder') }, doc.folderName || t('detail.doc.noFolder')),
          h(MetaRow, { label: t('detail.doc.source') }, sourceText),
          doc.sourceNote ? h(MetaRow, { label: t('detail.doc.sourceNote') }, doc.sourceNote) : null,
          h(MetaRow, { label: t('detail.doc.sha') }, h('code', { className: 'pkh-mono' }, String(doc.sha256 || ''))),
          h(MetaRow, { label: t('detail.doc.importedAt') }, h('span', { title: doc.importedAt || '' }, fmtDateTime(doc.importedAt))),
          h(MetaRow, { label: t('detail.doc.fileCreatedAt') }, doc.fileCreatedAt ? h('span', { title: doc.fileCreatedAt }, fmtDateTime(doc.fileCreatedAt)) : '—'),
          h(MetaRow, { label: t('detail.doc.updatedAt') }, h('span', { title: doc.updatedAt || '' }, fmtDateTime(doc.updatedAt))),
          h(MetaRow, { label: t('detail.doc.revision') }, t('detail.doc.revisionValue', { n: doc.revision })),
        ),
        h(
          'div',
          { className: 'pkh-parse' },
          h('div', { className: 'pkh-parse-head' }, h(StatusChip, { status: doc.contentStatus })),
          h('p', { className: 'pkh-hint' }, t(contentStatusHintKey(doc.contentStatus))),
          doc.contentError ? h('p', { className: 'pkh-error-text' }, doc.contentError) : null,
          canRetryExtract
            ? h(
                Button,
                {
                  small: true,
                  icon: h(IconRefresh, { size: 13 }),
                  onClick: retryExtract,
                  disabled: actionBusy === 'retry',
                },
                actionBusy === 'retry' ? t('detail.doc.retrying') : t('detail.doc.retry'),
              )
            : null,
        ),
      ),
      h(
        DetailSection,
        { title: t('detail.section.edit') },
        conflict
          ? h(
              Banner,
              {
                kind: 'warn',
                extra: h(Button, { small: true, onClick: reload }, t('detail.doc.reload')),
              },
              t('detail.doc.conflict', {
                revision: conflict.revision === null ? '—' : conflict.revision,
              }),
            )
          : null,
        readOnly ? h(Banner, { kind: 'info' }, t('detail.doc.trashReadOnly')) : null,
        h(
          'form',
          {
            className: 'pkh-form',
            onSubmit: (event) => {
              event.preventDefault();
              save();
            },
            noValidate: true,
          },
          h(
            Field,
            { label: t('detail.doc.titleLabel'), htmlFor: 'pkh-doc-title-input' },
            h('input', {
              id: 'pkh-doc-title-input',
              type: 'text',
              className: 'pkh-input',
              value: form.title,
              onChange: (event) => updateForm({ title: event.target.value }),
              placeholder: t('detail.doc.titlePlaceholder'),
              maxLength: 300,
              disabled: readOnly || undefined,
              autoComplete: 'off',
              'aria-invalid': form.title.trim() ? undefined : 'true',
            }),
          ),
          h(
            Field,
            { label: t('detail.doc.folderLabel'), htmlFor: 'pkh-doc-folder-input' },
            h(
              'select',
              {
                id: 'pkh-doc-folder-input',
                className: 'pkh-select',
                value: form.folderId || '',
                onChange: (event) => updateForm({ folderId: event.target.value }),
                disabled: readOnly || undefined,
              },
              h('option', { value: '' }, t('detail.doc.noFolder')),
              folderOptions.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
            ),
          ),
          h(
            DetailSection,
            { title: t('detail.doc.categories'), className: 'pkh-subsection' },
            h(CategoryPicker, {
              categories: dirs.categories,
              selected: form.categoryIds,
              disabled: readOnly,
              onChange: (next) => updateForm({ categoryIds: next }),
            }),
            h('p', { className: 'pkh-hint' }, t('detail.doc.categoriesHint')),
          ),
          h(
            Field,
            { label: t('detail.doc.tags'), hint: t('detail.doc.tagsHint') },
            h(TokenInput, {
              values: form.tagNames,
              onChange: (next) => updateForm({ tagNames: next }),
              placeholder: t('detail.doc.tagPlaceholder'),
              ariaLabel: t('detail.doc.tags'),
              maxItems: 32,
              maxLen: 40,
              suggestions: tagNames,
              disabled: readOnly,
            }),
          ),
          h(
            Field,
            { label: t('detail.doc.keywords'), hint: t('detail.doc.keywordsHint') },
            h(TokenInput, {
              values: form.keywords,
              onChange: (next) => updateForm({ keywords: next }),
              placeholder: t('detail.doc.keywordPlaceholder'),
              ariaLabel: t('detail.doc.keywords'),
              maxItems: 50,
              maxLen: 80,
              disabled: readOnly,
            }),
          ),
          h(
            Field,
            { label: t('detail.doc.sourceNote'), htmlFor: 'pkh-doc-source-note' },
            h('textarea', {
              id: 'pkh-doc-source-note',
              className: 'pkh-textarea',
              value: form.sourceNote,
              onChange: (event) => updateForm({ sourceNote: event.target.value }),
              placeholder: t('detail.doc.sourceNotePlaceholder'),
              maxLength: 500,
              rows: 3,
              disabled: readOnly || undefined,
            }),
          ),
          saveError ? h(Banner, { kind: 'error' }, saveError) : null,
          readOnly
            ? null
            : h(
                'div',
                { className: 'pkh-form-actions' },
                dirty
                  ? h(
                      'span',
                      { className: 'pkh-dirty' },
                      h('span', { className: 'pkh-dirty-dot', 'aria-hidden': 'true' }),
                      t('detail.doc.unsaved'),
                    )
                  : null,
                h(
                  Button,
                  {
                    onClick: () => {
                      if (baseline) {
                        setForm({ ...baseline, categoryIds: baseline.categoryIds.slice(), tagNames: baseline.tagNames.slice(), keywords: baseline.keywords.slice() });
                        setSaveError(null);
                      }
                    },
                    disabled: !dirty || saving,
                  },
                  t('detail.doc.discard'),
                ),
                h(
                  Button,
                  {
                    type: 'submit',
                    variant: 'primary',
                    icon: h(IconCheck, { size: 15 }),
                    disabled: !dirty || saving,
                  },
                  saving ? t('common.saving') : t('detail.doc.saveChanges'),
                ),
              ),
        ),
      ),
      h(
        DetailSection,
        { title: t('detail.section.excerpt') },
        excerpt
          ? h(
              Fragment,
              null,
              h('div', { className: 'pkh-excerpt' }, excerpt),
              excerpt.length >= 1400 ? h('p', { className: 'pkh-hint' }, t('detail.doc.excerptTruncated')) : null,
            )
          : h('p', { className: 'pkh-hint' }, t(excerptHintKey)),
      ),
      h(
        DetailSection,
        { title: t('detail.section.history') },
        h(
          'div',
          { className: 'pkh-history-block' },
          h('h4', { className: 'pkh-history-title' }, t('detail.doc.versions')),
          versions.length === 0
            ? h('p', { className: 'pkh-hint' }, t('detail.doc.versionsEmpty'))
            : h(
                'ul',
                { className: 'pkh-history' },
                versions.map((version) =>
                  h(
                    'li',
                    { className: 'pkh-history-row', key: String(version.id || version.versionNo) },
                    h(
                      'span',
                      { className: 'pkh-history-main' },
                      t('detail.doc.versionItem', {
                        n: version.versionNo,
                        size: fmtBytes(version.sizeBytes),
                        time: fmtDateTime(version.createdAt),
                      }),
                      version.note ? ` · ${version.note}` : '',
                    ),
                  ),
                ),
              ),
        ),
        h(
          'div',
          { className: 'pkh-history-block' },
          h('h4', { className: 'pkh-history-title' }, t('detail.doc.revisions')),
          revisions.length === 0
            ? h('p', { className: 'pkh-hint' }, t('detail.doc.noRevisions'))
            : h(
                'ul',
                { className: 'pkh-history' },
                revisions.map((revision) =>
                  h(
                    'li',
                    { className: 'pkh-history-row', key: `${revision.revision}-${revision.createdAt}` },
                    h(
                      'span',
                      { className: 'pkh-history-main' },
                      h(
                        'span',
                        { className: 'pkh-history-lead' },
                        t('detail.doc.revisionItem', {
                          revision: revision.revision,
                          action: detailActionLabel(t, revision.action),
                        }),
                      ),
                      asArray(revision.changedFields).length > 0
                        ? h(
                            'span',
                            { className: 'pkh-history-sub' },
                            t('detail.field.changed', {
                              fields: asArray(revision.changedFields)
                                .map((field) => detailFieldLabel(t, field))
                                .join('、'),
                            }),
                          )
                        : null,
                      revision.actor ? h('span', { className: 'pkh-history-sub' }, revision.actor) : null,
                    ),
                    h('time', { className: 'pkh-history-time', dateTime: revision.createdAt || '', title: revision.createdAt || '' }, fmtDateTime(revision.createdAt)),
                  ),
                ),
              ),
        ),
        h(
          'div',
          { className: 'pkh-history-block' },
          h('h4', { className: 'pkh-history-title' }, t('detail.doc.audit')),
          audits.length === 0
            ? h('p', { className: 'pkh-hint' }, t('detail.doc.noAudit'))
            : h(
                'ul',
                { className: 'pkh-history' },
                audits.map((entry, index) =>
                  h(
                    'li',
                    { className: 'pkh-history-row', key: `${entry.at || 'at'}-${index}` },
                    h(
                      'span',
                      { className: 'pkh-history-main' },
                      h('span', { className: 'pkh-history-lead' }, detailAuditLabel(t, entry.action)),
                      entry.actor ? h('span', { className: 'pkh-history-sub' }, entry.actor) : null,
                    ),
                    h('time', { className: 'pkh-history-time', dateTime: entry.at || '', title: entry.at || '' }, fmtDateTime(entry.at)),
                  ),
                ),
              ),
        ),
      ),
    ),
    confirmTrash
      ? h(ConfirmDialog, {
          title: t('detail.doc.trashConfirmTitle'),
          body: t('detail.doc.trashConfirmBody', { title: doc.title }),
          confirmLabel: t('detail.doc.trashConfirmAction'),
          busy: actionBusy === 'trash',
          error: actionError,
          onConfirm: trash,
          onClose: () => {
            if (actionBusy === 'trash') return;
            setConfirmTrash(false);
            setActionError(null);
          },
        })
      : null,
    purgeOpen
      ? h(DocPurgeDialog, {
          detail,
          api,
          onClose: () => setPurgeOpen(false),
          onPurged: handlePurged,
          onRefresh: () => {
            setPurgeOpen(false);
            reload();
          },
        })
      : null,
  );
}

function FolderDialog(props) {
  const t = useT();
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const formId = useId();
  const hierarchy = buildHierarchy(props.folders);

  const submit = async (event) => {
    if (event) event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('detail.folder.nameRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = { name: trimmed };
      if (parentId) payload.parentId = parentId;
      const result = await props.api.call('folders.create', payload);
      props.onCreated(result.folder);
    } catch (failure) {
      setError(errMessage(t, failure));
      setBusy(false);
    }
  };

  return h(
    Modal,
    {
      title: t('library.folderNewTitle'),
      onClose: busy ? undefined : props.onClose,
      closeDisabled: busy,
      footer: h(
        Fragment,
        null,
        h('button', { type: 'button', className: 'pkh-btn', onClick: props.onClose, disabled: busy || undefined }, t('common.cancel')),
        h('button', { type: 'submit', form: formId, className: 'pkh-btn pkh-btn-primary', disabled: busy || undefined }, busy ? t('common.creating') : t('library.folderCreate')),
      ),
    },
    h(
      'form',
      { id: formId, className: 'pkh-form', onSubmit: submit, noValidate: true },
      h(
        Field,
        { label: t('library.folderName'), htmlFor: 'pkh-folder-create-name' },
        h('input', {
          id: 'pkh-folder-create-name',
          type: 'text',
          className: 'pkh-input',
          value: name,
          onChange: (event) => setName(event.target.value),
          placeholder: t('library.folderNamePlaceholder'),
          maxLength: 80,
          disabled: busy || undefined,
          autoComplete: 'off',
          'data-autofocus': 'true',
        }),
      ),
      h(
        Field,
        { label: t('library.folderParent'), htmlFor: 'pkh-folder-create-parent' },
        h(
          'select',
          {
            id: 'pkh-folder-create-parent',
            className: 'pkh-select',
            value: parentId,
            onChange: (event) => setParentId(event.target.value),
            disabled: busy || undefined,
          },
          h('option', { value: '' }, t('library.folderParentRoot')),
          hierarchy.map((entry) =>
            h('option', { key: entry.item.id, value: entry.item.id }, `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.item.name}`),
          ),
        ),
      ),
      error ? h(Banner, { kind: 'error' }, error) : null,
    ),
  );
}

function CategoryDialog(props) {
  const t = useT();
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState(props.defaultParentId || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const formId = useId();
  const hierarchy = buildHierarchy(props.categories);
  const parentItem = props.categories.find((entry) => entry.id === (props.defaultParentId || ''));

  const submit = async (event) => {
    if (event) event.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError(t('detail.category.nameRequired'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = { name: trimmed };
      if (parentId) payload.parentId = parentId;
      const result = await props.api.call('categories.create', payload);
      props.onCreated(result.category);
    } catch (failure) {
      setError(errMessage(t, failure));
      setBusy(false);
    }
  };

  const title = props.defaultParentId
    ? t('categories.newChildTitle', { name: parentItem ? parentItem.name : t('categories.parentRoot') })
    : t('categories.newRootTitle');

  return h(
    Modal,
    {
      title,
      onClose: busy ? undefined : props.onClose,
      closeDisabled: busy,
      footer: h(
        Fragment,
        null,
        h('button', { type: 'button', className: 'pkh-btn', onClick: props.onClose, disabled: busy || undefined }, t('common.cancel')),
        h('button', { type: 'submit', form: formId, className: 'pkh-btn pkh-btn-primary', disabled: busy || undefined }, busy ? t('common.creating') : t('categories.create')),
      ),
    },
    h(
      'form',
      { id: formId, className: 'pkh-form', onSubmit: submit, noValidate: true },
      h(
        Field,
        { label: t('categories.name'), htmlFor: 'pkh-category-create-name', hint: t('categories.createHint') },
        h('input', {
          id: 'pkh-category-create-name',
          type: 'text',
          className: 'pkh-input',
          value: name,
          onChange: (event) => setName(event.target.value),
          placeholder: t('categories.namePlaceholder'),
          maxLength: 80,
          disabled: busy || undefined,
          autoComplete: 'off',
          'data-autofocus': 'true',
        }),
      ),
      h(
        Field,
        { label: t('categories.parent'), htmlFor: 'pkh-category-create-parent' },
        h(
          'select',
          {
            id: 'pkh-category-create-parent',
            className: 'pkh-select',
            value: parentId,
            onChange: (event) => setParentId(event.target.value),
            disabled: busy || undefined,
          },
          h('option', { value: '' }, t('categories.parentRoot')),
          hierarchy.map((entry) =>
            h('option', { key: entry.item.id, value: entry.item.id }, `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.item.name}`),
          ),
        ),
      ),
      error ? h(Banner, { kind: 'error' }, error) : null,
    ),
  );
}

function EntityDetail(props) {
  const t = useT();
  const tRef = useLatest(t);
  const { kind, id, api, notify } = props;
  const isTag = kind === 'tag';
  const listEndpoint = kind === 'folder' ? 'folders.list' : kind === 'category' ? 'categories.list' : 'tags.list';
  const listKey = kind === 'folder' ? 'folders' : kind === 'category' ? 'categories' : 'tags';
  const updateEndpoint = kind === 'folder' ? 'folders.update' : kind === 'category' ? 'categories.update' : 'tags.rename';
  const deleteEndpoint = kind === 'folder' ? 'folders.delete' : kind === 'category' ? 'categories.delete' : 'tags.delete';
  const responseKey = kind === 'folder' ? 'folder' : kind === 'category' ? 'category' : 'tag';
  const [state, setState] = useState({ status: 'loading', list: [], item: null, error: null });
  const [form, setForm] = useState(null);
  const [baseline, setBaseline] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(null);

  const valuesFor = (item) => (isTag ? { name: item.name } : { name: item.name, parentId: item.parentId || '' });

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setState({ status: 'loading', list: [], item: null, error: null });
    setForm(null);
    setBaseline(null);
    setSaveError(null);
    setDeleteOpen(false);
    setDeleteError(null);
    (async () => {
      try {
        const result = await api.call(listEndpoint, {}, controller.signal);
        if (cancelled) return;
        const list = asArray(result && result[listKey]);
        const item = list.find((entry) => entry.id === id) || null;
        if (!item) {
          setState({ status: 'missing', list, item: null, error: tRef.current('detail.notFound') });
          return;
        }
        const values = valuesFor(item);
        setState({ status: 'ready', list, item, error: null });
        setForm(values);
        setBaseline(values);
      } catch (failure) {
        if (cancelled || isAbortFailure(failure, controller.signal)) return;
        setState({ status: 'error', list: [], item: null, error: errMessage(tRef.current, failure) });
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [kind, id, reloadToken, listEndpoint, listKey, api]);

  const parentOptions = useMemo(() => {
    if (isTag) return [];
    const blocked = descendantIds(state.list, id);
    blocked.add(id);
    return buildHierarchy(state.list).filter((entry) => !blocked.has(entry.item.id));
  }, [isTag, state.list, id]);

  if (state.status === 'loading') {
    return h('div', { className: 'pkh-detail-state' }, h(Loading, { label: t('detail.loading') }));
  }
  if (state.status === 'error' || state.status === 'missing' || !state.item || !form || !baseline) {
    return h(
      'div',
      { className: 'pkh-detail-state' },
      h(ErrorState, {
        title: state.status === 'missing' ? t('detail.notFound') : t('detail.loadError'),
        message: state.error || t('error.unknown'),
        onRetry: () => setReloadToken((value) => value + 1),
      }),
    );
  }

  const item = state.item;
  const dirty = isTag
    ? form.name.trim() !== String(baseline.name || '')
    : form.name.trim() !== String(baseline.name || '') || (form.parentId || null) !== (item.parentId || null);
  const maxLen = isTag ? 40 : 80;

  const save = async (event) => {
    if (event) event.preventDefault();
    if (saving) return;
    const name = form.name.trim();
    if (!name) {
      setSaveError(t('detail.nameRequired'));
      return;
    }
    let patch;
    if (isTag) {
      if (name === item.name) return;
      patch = { name };
    } else {
      patch = {};
      if (name !== item.name) patch.name = name;
      const parentId = form.parentId || null;
      if (parentId !== (item.parentId || null)) patch.parentId = parentId;
      if (Object.keys(patch).length === 0) {
        setSaveError(t('detail.noChanges'));
        return;
      }
    }
    setSaving(true);
    setSaveError(null);
    try {
      const result = await api.call(updateEndpoint, { id: item.id, ...patch });
      const fresh = result && result[responseKey] ? result[responseKey] : null;
      if (fresh) {
        const list = state.list.map((entry) => (entry.id === fresh.id ? fresh : entry));
        setState({ status: 'ready', list, item: fresh, error: null });
        const values = valuesFor(fresh);
        setForm(values);
        setBaseline(values);
      }
      notify('success', t(kind === 'folder' ? 'detail.folder.saved' : kind === 'category' ? 'detail.category.saved' : 'detail.tag.saved'));
      props.onChanged();
    } catch (failure) {
      const message = errMessage(tRef.current, failure);
      setSaveError(message);
      notify('error', message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.call(deleteEndpoint, { id: item.id });
      notify('success', t(`detail.${kind}.deleted`, { name: item.name }));
      setDeleting(false);
      setDeleteOpen(false);
      props.onDeleted();
    } catch (failure) {
      setDeleting(false);
      setDeleteError(errMessage(tRef.current, failure));
    }
  };

  const countText = isTag
    ? t('detail.tag.count', { count: item.count || 0 })
    : kind === 'folder'
      ? t('detail.folder.count', { count: item.count || 0 })
      : t('detail.category.count', { count: item.count || 0, total: item.totalCount || 0 });

  const openDocs =
    kind === 'folder' ? { folderId: item.id } : kind === 'category' ? { categoryId: item.id } : { tagId: item.id };

  return h(
    'div',
    { className: 'pkh-detail-body' },
    h(
      'header',
      { className: 'pkh-doc-head' },
      h(
        'div',
        { className: 'pkh-doc-badges' },
        h('span', { className: 'pkh-chip pkh-chip-brand' }, t(`detail.${kind}.title`)),
        kind === 'category'
          ? h('span', { className: 'pkh-chip' }, item.preset ? t('detail.category.preset') : t('detail.category.custom'))
          : null,
        kind === 'folder' && item.parentId === null
          ? h('span', { className: 'pkh-chip' }, t('library.folderParentRoot'))
          : null,
      ),
      h('h2', { className: 'pkh-doc-title' }, item.name),
      h('p', { className: 'pkh-hint' }, countText),
      props.onOpenLibrary
        ? h(
            'div',
            { className: 'pkh-doc-actions' },
            h(
              Button,
              {
                icon: h(IconLibrary, { size: 15 }),
                onClick: () => props.onOpenLibrary(openDocs),
                disabled: (item.count || 0) === 0 && (item.totalCount || 0) === 0,
              },
              t(`detail.${kind}.openDocs`),
            ),
          )
        : null,
    ),
    kind === 'category' ? h(Banner, { kind: 'info' }, t('detail.category.protected')) : null,
    h(
      'form',
      { className: 'pkh-form', onSubmit: save, noValidate: true },
      h(
        Field,
        { label: t('detail.nameLabel'), htmlFor: 'pkh-entity-name-input' },
        h('input', {
          id: 'pkh-entity-name-input',
          type: 'text',
          className: 'pkh-input',
          value: form.name,
          onChange: (event) => {
            setForm((prev) => ({ ...prev, name: event.target.value }));
            setSaveError(null);
          },
          maxLength: maxLen,
          autoComplete: 'off',
          disabled: saving || undefined,
        }),
      ),
      isTag
        ? h('p', { className: 'pkh-hint' }, t('detail.tag.hint'))
        : h(
            Fragment,
            null,
            h(
              Field,
              { label: t(kind === 'folder' ? 'detail.folder.parent' : 'detail.category.parent'), htmlFor: 'pkh-entity-parent-input' },
              h(
                'select',
                {
                  id: 'pkh-entity-parent-input',
                  className: 'pkh-select',
                  value: form.parentId || '',
                  onChange: (event) => {
                    setForm((prev) => ({ ...prev, parentId: event.target.value }));
                    setSaveError(null);
                  },
                  disabled: saving || undefined,
                },
                h('option', { value: '' }, t(kind === 'folder' ? 'detail.folder.root' : 'detail.category.root')),
                parentOptions.map((entry) =>
                  h(
                    'option',
                    { key: entry.item.id, value: entry.item.id },
                    `${'\u00a0\u00a0'.repeat(entry.depth)}${entry.item.name}`,
                  ),
                ),
              ),
            ),
            h(
              'p',
              { className: 'pkh-hint' },
              t(kind === 'folder' ? 'detail.folder.hint' : 'detail.category.hint'),
            ),
          ),
      saveError ? h(Banner, { kind: 'error' }, saveError) : null,
      h(
        'div',
        { className: 'pkh-form-actions' },
        dirty
          ? h(
              'span',
              { className: 'pkh-dirty' },
              h('span', { className: 'pkh-dirty-dot', 'aria-hidden': 'true' }),
              t('detail.doc.unsaved'),
            )
          : null,
        h(
          Button,
          { variant: 'primary', type: 'submit', icon: h(IconCheck, { size: 15 }), disabled: !dirty || saving },
          saving ? t('common.saving') : t(`detail.${kind}.rename`),
        ),
      ),
    ),
    h(
      'div',
      { className: 'pkh-danger-zone' },
      h(
        Button,
        {
          variant: 'danger',
          icon: h(IconTrash, { size: 15 }),
          onClick: () => {
            setDeleteError(null);
            setDeleteOpen(true);
          },
        },
        t(`detail.${kind}.delete`),
      ),
    ),
    deleteOpen
      ? h(ConfirmDialog, {
          title: t(`detail.${kind}.deleteTitle`, { name: item.name }),
          body: t(`detail.${kind}.deleteBody`),
          confirmLabel: t(`detail.${kind}.delete`),
          busy: deleting,
          error: deleteError,
          onConfirm: remove,
          onClose: () => {
            if (deleting) return;
            setDeleteOpen(false);
            setDeleteError(null);
          },
        })
      : null,
  );
}

function EmptyDetail() {
  const t = useT();
  return h(
    'div',
    { className: 'pkh-detail-empty' },
    h('div', { className: 'pkh-empty-icon' }, h(IconBook, { size: 22 })),
    h('h3', { className: 'pkh-empty-title' }, t('detail.empty.title')),
    h('p', { className: 'pkh-empty-desc' }, t('detail.empty.desc')),
    h('p', { className: 'pkh-hint' }, t('detail.empty.folderHint')),
  );
}

function DetailPanel(props) {
  const t = useT();
  const selection = props.selection;
  let heading = t('detail.title');
  if (selection) {
    if (selection.type === 'folder') heading = t('detail.folder.title');
    else if (selection.type === 'category') heading = t('detail.category.title');
    else if (selection.type === 'tag') heading = t('detail.tag.title');
  }
  return h(
    'aside',
    { className: 'pkh-detail', 'aria-label': t('detail.region'), 'data-open': selection ? 'true' : 'false' },
    h(
      'div',
      { className: 'pkh-detail-head' },
      h('span', { className: 'pkh-detail-heading' }, heading),
      selection
        ? h(IconButton, { label: t('detail.close'), icon: h(IconX, { size: 16 }), onClick: props.onClose })
        : null,
    ),
    h(
      'div',
      { className: 'pkh-detail-scroll' },
      !selection
        ? h(EmptyDetail)
        : selection.type === 'doc'
          ? h(DocDetail, {
              key: `doc:${selection.id}`,
              id: selection.id,
              api: props.api,
              dirs: props.dirs,
              notify: props.notify,
              onClose: props.onClose,
              onChanged: props.onChanged,
            })
          : h(EntityDetail, {
              key: `${selection.type}:${selection.id}`,
              kind: selection.type,
              id: selection.id,
              api: props.api,
              notify: props.notify,
              onDeleted: props.onDeleted,
              onChanged: props.onChanged,
              onOpenLibrary: props.onOpenLibrary,
            }),
    ),
  );
}
