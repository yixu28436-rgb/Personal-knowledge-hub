// Shared constants, hooks and pure helpers. Every client-src file runs in one
// factory function scope, so declarations here are visible everywhere below.

const NS = 'personal-knowledge-hub';
const PANEL_ID = 'personal-knowledge-hub';
const PAGE_SIZE = 30;

const {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  useContext,
  useId,
  Fragment,
} = React;

const TContext = React.createContext(function translateWithoutProvider(key) {
  return key;
});

function useT() {
  return useContext(TContext);
}

const TEXT_EXTS = ['txt', 'md', 'csv'];
const IMAGE_EXTS = ['png', 'jpg'];
const ALLOWED_EXTS = ['pdf', 'docx', 'xlsx', 'pptx', 'txt', 'md', 'png', 'jpg', 'jpeg', 'csv'];
const DEFAULT_LIMITS = {
  maxFileBytes: 100 * 1024 * 1024,
  maxImageBytes: 30 * 1024 * 1024,
  maxBatchFiles: 50,
  maxBatchBytes: 500 * 1024 * 1024,
};

const DEFAULT_LIBRARY = {
  q: '',
  view: 'active',
  folderId: null,
  categoryId: null,
  tagId: null,
  ext: '',
  unclassified: false,
  dateFrom: '',
  dateTo: '',
  sort: '',
  page: 1,
};

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function cx() {
  const parts = [];
  for (let index = 0; index < arguments.length; index += 1) {
    const value = arguments[index];
    if (value) parts.push(value);
  }
  return parts.join(' ');
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function asString(value) {
  return typeof value === 'string' ? value : '';
}

function fileExt(name) {
  const match = /\.([A-Za-z0-9]+)\s*$/.exec(String(name || ''));
  return match ? match[1].toLowerCase() : '';
}

function isTextExt(ext) {
  return TEXT_EXTS.indexOf(String(ext || '').toLowerCase()) !== -1;
}

function isImageExt(ext) {
  return IMAGE_EXTS.indexOf(String(ext || '').toLowerCase()) !== -1;
}

function fmtCount(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  try {
    return new Intl.NumberFormat('zh-CN').format(number);
  } catch (error) {
    return String(number);
  }
}

function fmtBytes(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return '0 B';
  if (number < 1024) return `${Math.round(number)} B`;
  if (number < 1024 * 1024) return `${(number / 1024).toFixed(number >= 1024 * 100 ? 0 : 1)} KiB`;
  if (number < 1024 * 1024 * 1024) return `${(number / (1024 * 1024)).toFixed(number >= 1024 * 1024 * 100 ? 0 : 1)} MiB`;
  return `${(number / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

function parseDateValue(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function fmtDateTime(value) {
  const date = parseDateValue(value);
  if (!date) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch (error) {
    return String(value);
  }
}

function fmtDay(value) {
  const date = parseDateValue(value);
  if (!date) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch (error) {
    return String(value);
  }
}

function isoDay(value) {
  const date = parseDateValue(value);
  if (!date) return '';
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function toSortedStrings(values) {
  const list = asArray(values).map((value) => String(value));
  return list.slice().sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function sameStringSet(left, right) {
  return JSON.stringify(toSortedStrings(left)) === JSON.stringify(toSortedStrings(right));
}

function useDebouncedValue(value, delay) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

function useLatest(value) {
  const ref = useRef(value);
  useEffect(() => {
    ref.current = value;
  }, [value]);
  return ref;
}

function useWideLayout() {
  const query = '(min-width: 1280px)';
  const read = () => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return window.matchMedia(query).matches;
  };
  const [wide, setWide] = useState(read);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const media = window.matchMedia(query);
    const onChange = () => setWide(media.matches);
    onChange();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
    if (typeof media.addListener === 'function') {
      media.addListener(onChange);
      return () => media.removeListener(onChange);
    }
    return undefined;
  }, []);
  return wide;
}

function focusableIn(node) {
  if (!node || typeof node.querySelectorAll !== 'function') return [];
  return Array.from(node.querySelectorAll(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.hasAttribute && element.hasAttribute('disabled')) return false;
    if (element.getAttribute && element.getAttribute('aria-hidden') === 'true') return false;
    if (typeof element.getClientRects === 'function') {
      const rects = element.getClientRects();
      if (rects && rects.length === 0) return false;
    }
    return true;
  });
}

// Build a parent/child forest from flat rows carrying parentId. Missing parents
// and cycles fall back to top-level nodes so the UI never loses a row.
function buildForest(items) {
  const list = asArray(items);
  const nodes = new Map();
  for (const item of list) nodes.set(item.id, { item, children: [] });
  const roots = [];
  for (const node of nodes.values()) {
    const parentId = node.item.parentId;
    if (parentId && nodes.has(parentId) && parentId !== node.item.id) {
      nodes.get(parentId).children.push(node);
    } else {
      roots.push(node);
    }
  }
  const sortLevel = (level) => {
    level.sort((left, right) => {
      const diff = (Number(left.item.sort) || 0) - (Number(right.item.sort) || 0);
      if (diff !== 0) return diff;
      return String(left.item.name || '').localeCompare(String(right.item.name || ''), 'zh-Hans-CN');
    });
    for (const node of level) sortLevel(node.children);
  };
  sortLevel(roots);
  const seen = new Set();
  const visit = (node) => {
    if (seen.has(node.item.id)) return;
    seen.add(node.item.id);
    for (const child of node.children) visit(child);
  };
  for (const root of roots) visit(root);
  for (const node of nodes.values()) {
    if (!seen.has(node.item.id)) {
      seen.add(node.item.id);
      roots.push(node);
    }
  }
  return roots;
}

function buildHierarchy(items) {
  const out = [];
  const walk = (level, depth, trail) => {
    for (const node of level) {
      if (trail.has(node.item.id)) continue;
      out.push({ item: node.item, depth });
      const next = new Set(trail);
      next.add(node.item.id);
      walk(node.children, depth + 1, next);
    }
  };
  walk(buildForest(items), 0, new Set());
  return out;
}

function descendantIds(items, id) {
  const childrenByParent = new Map();
  for (const item of asArray(items)) {
    const key = item.parentId || null;
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(item.id);
  }
  const result = new Set();
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const child of childrenByParent.get(current) || []) {
      if (child !== id && !result.has(child)) {
        result.add(child);
        queue.push(child);
      }
    }
  }
  return result;
}

function contentStatusHintKey(status) {
  if (status === 'pending') return 'statusHint.pending';
  if (status === 'processing') return 'statusHint.processing';
  if (status === 'ready') return 'statusHint.ready';
  if (status === 'failed') return 'statusHint.failed';
  if (status === 'deferred') return 'statusHint.deferred';
  if (status === 'empty') return 'statusHint.empty';
  return 'statusHint.pending';
}

function errorCodeOf(error) {
  return error && typeof error.code === 'string' ? error.code : '';
}

function isAbortFailure(error, signal) {
  if (signal && signal.aborted) return true;
  return Boolean(error && (error.name === 'AbortError' || error.code === 20));
}
