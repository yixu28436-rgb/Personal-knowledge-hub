// Accessible presentational primitives shared by every page.

function Spinner(props) {
  const size = props.size || 16;
  return h('span', {
    className: cx('pkh-spinner', props.className),
    style: { width: `${size}px`, height: `${size}px` },
    'aria-hidden': 'true',
  });
}

function Button(props) {
  const variant = props.variant || 'default';
  const small = props.small === true;
  const icon = props.icon || null;
  const children = props.children;
  const className = props.className;
  const type = props.type || 'button';
  const rest = {};
  for (const key of Object.keys(props)) {
    if (['variant', 'small', 'icon', 'children', 'className', 'type'].indexOf(key) === -1) rest[key] = props[key];
  }
  return h(
    'button',
    { type, className: cx('pkh-btn', `pkh-btn-${variant}`, small && 'pkh-btn-sm', className), ...rest },
    icon ? h('span', { className: 'pkh-btn-icon' }, icon) : null,
    children ? h('span', { className: 'pkh-btn-label' }, children) : null,
  );
}

function IconButton(props) {
  const label = props.label;
  const icon = props.icon;
  const className = props.className;
  const rest = {};
  for (const key of Object.keys(props)) {
    if (['label', 'icon', 'className'].indexOf(key) === -1) rest[key] = props[key];
  }
  return h(
    'button',
    {
      type: 'button',
      className: cx('pkh-icon-btn', className),
      'aria-label': label,
      title: label,
      ...rest,
    },
    icon,
  );
}

function Banner(props) {
  const kind = props.kind || 'info';
  const icon =
    kind === 'error' || kind === 'warn'
      ? h(IconAlertTriangle, { size: 16 })
      : kind === 'success'
        ? h(IconCheckCircle, { size: 16 })
        : h(IconInfo, { size: 16 });
  return h(
    'div',
    {
      className: cx('pkh-banner', `pkh-banner-${kind}`, props.className),
      role: kind === 'error' ? 'alert' : 'status',
    },
    h('span', { className: 'pkh-banner-icon' }, icon),
    h('div', { className: 'pkh-banner-body' }, props.children),
    props.extra ? h('div', { className: 'pkh-banner-extra' }, props.extra) : null,
  );
}

function Loading(props) {
  const t = useT();
  return h(
    'div',
    { className: cx('pkh-loading-inline', props.className), role: 'status' },
    h(Spinner, { size: 14 }),
    h('span', null, props.label || t('common.loading')),
  );
}

function EmptyState(props) {
  const icon = props.icon || h(IconInbox, { size: 22 });
  return h(
    'div',
    { className: cx('pkh-empty', props.className) },
    h('div', { className: 'pkh-empty-icon' }, icon),
    h('h3', { className: 'pkh-empty-title' }, props.title),
    props.description ? h('p', { className: 'pkh-empty-desc' }, props.description) : null,
    props.action ? h('div', { className: 'pkh-empty-action' }, props.action) : null,
  );
}

function ErrorState(props) {
  const t = useT();
  return h(
    'div',
    { className: 'pkh-empty pkh-empty-error', role: 'alert' },
    h('div', { className: 'pkh-empty-icon' }, h(IconAlertTriangle, { size: 22 })),
    h('h3', { className: 'pkh-empty-title' }, props.title || t('common.loadFailed')),
    h('p', { className: 'pkh-empty-desc' }, props.message),
    props.onRetry
      ? h(
          'div',
          { className: 'pkh-empty-action' },
          h(Button, { onClick: props.onRetry, icon: h(IconRefresh, { size: 14 }) }, t('common.retry')),
        )
      : null,
  );
}

function Chip(props) {
  return h('span', { className: cx('pkh-chip', props.tone && `pkh-chip-${props.tone}`, props.className) }, props.children);
}

function ExtBadge(props) {
  const ext = String(props.ext || '').toLowerCase();
  return h('span', { className: 'pkh-ext', title: ext ? `.${ext}` : undefined }, ext ? ext.toUpperCase() : '?');
}

function StatusChip(props) {
  const t = useT();
  const status = props.status || 'pending';
  return h(
    'span',
    {
      className: `pkh-chip pkh-status pkh-status-${status}`,
      title: t(contentStatusHintKey(status)),
    },
    h('span', { className: 'pkh-status-dot', 'aria-hidden': 'true' }),
    t(`status.${status}`),
  );
}

// Render search snippets safely: only the server's [[ ]] markers become
// <mark> elements; every other character stays a React text node.
function MarkedText(props) {
  const text = typeof props.text === 'string' ? props.text : '';
  if (!text) return null;
  const nodes = [];
  let buffer = '';
  let inMark = false;
  let key = 0;
  const flush = () => {
    if (!buffer) return;
    nodes.push(h(Fragment, { key: `t${key}` }, buffer));
    key += 1;
    buffer = '';
  };
  for (let index = 0; index < text.length; index += 1) {
    if (!inMark && text.startsWith('[[', index)) {
      flush();
      inMark = true;
      index += 1;
    } else if (inMark && text.startsWith(']]', index)) {
      if (buffer) {
        nodes.push(h('mark', { key: `m${key}` }, buffer));
        key += 1;
        buffer = '';
      }
      inMark = false;
      index += 1;
    } else {
      buffer += text[index];
    }
  }
  if (buffer) {
    if (inMark) nodes.push(h('mark', { key: `m${key}` }, buffer));
    else nodes.push(h(Fragment, { key: `t${key}` }, buffer));
  }
  return h(Fragment, null, nodes);
}

function Field(props) {
  const label = props.label;
  const htmlFor = props.htmlFor;
  const hint = props.hint;
  const error = props.error;
  const children = props.children;
  return h(
    'div',
    { className: cx('pkh-field', props.className) },
    label ? h('label', { className: 'pkh-label', htmlFor }, label) : null,
    children,
    hint ? h('p', { className: 'pkh-hint' }, hint) : null,
    error ? h('p', { className: 'pkh-error-text', role: 'alert' }, error) : null,
  );
}

// Accessible modal dialog: focus enters the dialog, Tab wraps, Escape and
// backdrop click close it, and focus returns to the trigger on close.
function Modal(props) {
  const t = useT();
  const title = props.title;
  const onClose = props.onClose;
  const closeDisabled = props.closeDisabled === true;
  const wide = props.wide === true;
  const titleId = useId();
  const boxRef = useRef(null);
  const closeRef = useLatest(onClose);
  const disabledRef = useLatest(closeDisabled);

  useEffect(() => {
    const previous = typeof document !== 'undefined' ? document.activeElement : null;
    const node = boxRef.current;
    if (!node) return undefined;
    const preferred = node.querySelector('[data-autofocus]');
    const focusables = focusableIn(node);
    const target = preferred || focusables[0] || node;
    try {
      target.focus();
    } catch (error) {
      /* focus is best effort */
    }
    const handleKey = (event) => {
      if (event.key === 'Escape') {
        if (disabledRef.current) return;
        event.preventDefault();
        event.stopPropagation();
        const close = closeRef.current;
        if (typeof close === 'function') close();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusableIn(node);
      if (items.length === 0) {
        event.preventDefault();
        node.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || !node.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !node.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('keydown', handleKey, true);
      try {
        if (previous && typeof previous.focus === 'function') previous.focus();
      } catch (error) {
        /* restore focus is best effort */
      }
    };
  }, [closeRef, disabledRef]);

  const handleBackdrop = (event) => {
    if (event.target !== event.currentTarget) return;
    if (disabledRef.current) return;
    const close = closeRef.current;
    if (typeof close === 'function') close();
  };

  return h(
    'div',
    { className: 'pkh-modal-backdrop', onMouseDown: handleBackdrop },
    h(
      'div',
      {
        className: cx('pkh-modal', wide && 'pkh-modal-wide'),
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': titleId,
        ref: boxRef,
        tabIndex: -1,
      },
      h(
        'div',
        { className: 'pkh-modal-head' },
        h('h2', { className: 'pkh-modal-title', id: titleId }, title),
        onClose
          ? h(
              'button',
              {
                type: 'button',
                className: 'pkh-icon-btn',
                onClick: () => {
                  if (!disabledRef.current) onClose();
                },
                'aria-label': t('dialog.close'),
                disabled: closeDisabled || undefined,
              },
              h(IconX, { size: 16 }),
            )
          : null,
      ),
      h('div', { className: 'pkh-modal-body' }, props.children),
      props.footer ? h('div', { className: 'pkh-modal-foot' }, props.footer) : null,
    ),
  );
}

function ConfirmDialog(props) {
  const t = useT();
  const busy = props.busy === true;
  return h(
    Modal,
    {
      title: props.title,
      onClose: busy ? undefined : props.onClose,
      closeDisabled: busy,
      footer: h(
        Fragment,
        null,
        h(
          'button',
          {
            type: 'button',
            className: 'pkh-btn',
            onClick: props.onClose,
            disabled: busy || undefined,
            'data-autofocus': 'true',
          },
          props.cancelLabel || t('common.cancel'),
        ),
        h(
          'button',
          {
            type: 'button',
            className: cx('pkh-btn', props.danger === false ? 'pkh-btn-primary' : 'pkh-btn-danger-solid'),
            onClick: props.onConfirm,
            disabled: busy || undefined,
          },
          busy ? t('common.processing') : props.confirmLabel || t('common.confirm'),
        ),
      ),
    },
    h('p', { className: 'pkh-modal-text' }, props.body),
    props.error ? h('div', { className: 'pkh-modal-error' }, h(Banner, { kind: 'error' }, props.error)) : null,
  );
}

function Toasts(props) {
  const t = useT();
  const items = props.items || [];
  if (items.length === 0) return null;
  return h(
    'div',
    { className: 'pkh-toasts', 'aria-live': 'polite', 'aria-atomic': 'false' },
    items.map((item) => {
      const icon =
        item.kind === 'success'
          ? h(IconCheckCircle, { size: 16 })
          : item.kind === 'error' || item.kind === 'warn'
            ? h(IconAlertTriangle, { size: 16 })
            : h(IconInfo, { size: 16 });
      return h(
        'div',
        {
          key: item.id,
          className: cx('pkh-toast', `pkh-toast-${item.kind || 'info'}`),
          role: item.kind === 'error' ? 'alert' : 'status',
        },
        h('span', { className: 'pkh-toast-icon' }, icon),
        h('span', { className: 'pkh-toast-text' }, item.message),
        h(
          'button',
          {
            type: 'button',
            className: 'pkh-toast-x',
            'aria-label': t('toast.dismiss'),
            onClick: () => props.onDismiss(item.id),
          },
          h(IconX, { size: 13 }),
        ),
      );
    }),
  );
}

// Chips editor for tag names and keywords. Enter or comma commits an entry;
// Backspace on an empty input removes the last one.
function TokenInput(props) {
  const t = useT();
  const values = asArray(props.values);
  const onChange = props.onChange;
  const disabled = props.disabled === true;
  const maxItems = props.maxItems || 32;
  const maxLen = props.maxLen || 40;
  const suggestions = asArray(props.suggestions);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const errorId = useId();
  const suggestionsList = useMemo(() => {
    const needle = text.trim().toLowerCase();
    return suggestions
      .filter((entry) => {
        const name = String(entry);
        if (values.some((value) => String(value).toLowerCase() === name.toLowerCase())) return false;
        return needle === '' ? false : name.toLowerCase().indexOf(needle) !== -1;
      })
      .slice(0, 8);
  }, [suggestions, values, text]);

  const addMany = (parts) => {
    const next = values.slice();
    let nextError = '';
    for (const part of parts) {
      const name = String(part || '').trim();
      if (!name) continue;
      if (name.length > maxLen) {
        nextError = t('token.tooLong', { max: maxLen });
        continue;
      }
      if (next.some((value) => String(value).toLowerCase() === name.toLowerCase())) continue;
      if (next.length >= maxItems) {
        nextError = t('token.limitReached', { max: maxItems });
        break;
      }
      next.push(name);
    }
    setError(nextError);
    if (next.length !== values.length) onChange(next);
  };

  const commitText = () => {
    if (text.trim()) {
      addMany([text]);
      setText('');
    }
  };

  const handleChange = (event) => {
    const raw = event.target.value;
    if (/[,，]/.test(raw)) {
      const parts = raw.split(/[,，]/);
      const rest = parts.pop() || '';
      addMany(parts);
      setText(rest);
    } else {
      setText(raw);
    }
  };

  const handleKeyDown = (event) => {
    if (disabled) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      commitText();
    } else if (event.key === ',' || event.key === '，') {
      event.preventDefault();
      commitText();
    } else if (event.key === 'Backspace' && text === '' && values.length > 0) {
      onChange(values.slice(0, -1));
    }
  };

  const addSuggestion = (name) => {
    addMany([name]);
    setText('');
  };

  return h(
    'div',
    { className: 'pkh-token-field' },
    h(
      'div',
      { className: cx('pkh-tokens', disabled && 'pkh-tokens-disabled', error && 'pkh-tokens-invalid') },
      values.map((value, index) =>
        h(
          'span',
          { className: 'pkh-token', key: `${value}-${index}` },
          h('span', { className: 'pkh-token-text' }, value),
          disabled
            ? null
            : h(
                'button',
                {
                  type: 'button',
                  className: 'pkh-token-x',
                  'aria-label': t('token.remove', { name: value }),
                  onClick: () => onChange(values.filter((_, position) => position !== index)),
                },
                h(IconX, { size: 11 }),
              ),
        ),
      ),
      h('input', {
        type: 'text',
        className: 'pkh-token-input',
        value: text,
        onChange: handleChange,
        onKeyDown: handleKeyDown,
        onBlur: commitText,
        disabled: disabled || undefined,
        placeholder: disabled ? '' : props.placeholder || '',
        'aria-label': props.ariaLabel || props.placeholder || '',
        'aria-invalid': error ? 'true' : undefined,
        'aria-describedby': error ? errorId : undefined,
        autoComplete: 'off',
      }),
    ),
    error
      ? h('p', { className: 'pkh-error-text', id: errorId, role: 'alert' }, error)
      : null,
    suggestionsList.length > 0
      ? h(
          'div',
          { className: 'pkh-suggestions', 'aria-label': t('token.suggestions') },
          h('span', { className: 'pkh-suggestions-label' }, t('token.suggestions')),
          suggestionsList.map((name) =>
            h(
              'button',
              {
                type: 'button',
                key: name,
                className: 'pkh-suggestion',
                onMouseDown: (event) => event.preventDefault(),
                onClick: () => addSuggestion(name),
              },
              `+ ${name}`,
            ),
          ),
        )
      : null,
  );
}

function CategoryPicker(props) {
  const t = useT();
  const categories = asArray(props.categories);
  const selected = asArray(props.selected);
  const disabled = props.disabled === true;
  const hierarchy = useMemo(() => buildHierarchy(categories), [categories]);
  const groupId = useId();

  const toggle = (id, checked) => {
    if (disabled) return;
    if (checked) props.onChange(selected.includes(id) ? selected : selected.concat([id]));
    else props.onChange(selected.filter((value) => value !== id));
  };

  return h(
    'div',
    { className: 'pkh-cat-picker-wrap' },
    hierarchy.length === 0
      ? h('p', { className: 'pkh-hint' }, t('detail.doc.categoriesEmpty'))
      : h(
          'div',
          { className: 'pkh-cat-picker', role: 'group', 'aria-labelledby': groupId },
          h('span', { id: groupId, className: 'pkh-sr-only' }, t('detail.doc.categories')),
          hierarchy.map((entry) => {
            const id = `${groupId}-${entry.item.id}`;
            const checked = selected.includes(entry.item.id);
            return h(
              'label',
              {
                key: entry.item.id,
                className: cx('pkh-check pkh-cat-check', checked && 'pkh-cat-check-on'),
                style: { paddingLeft: `${6 + entry.depth * 16}px` },
                htmlFor: id,
              },
              h('input', {
                id,
                type: 'checkbox',
                checked,
                disabled: disabled || undefined,
                onChange: (event) => toggle(entry.item.id, event.target.checked),
              }),
              h('span', { className: 'pkh-check-text' }, entry.item.name),
            );
          }),
        ),
  );
}
