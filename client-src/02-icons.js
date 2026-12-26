// Original inline SVG icons (24px grid, currentColor strokes). No external
// assets, fonts or icon packages.

function SvgIcon(props) {
  const size = props.size || 18;
  const children = props.children;
  const extra = props.extra || {};
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
      style: { display: 'block', flex: 'none' },
      ...extra,
    },
    children,
  );
}

function IconHome(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M3.5 10.6 12 3.6l8.5 7' }),
    h('path', { key: 'b', d: 'M5.6 9.4V20h12.8V9.4' }),
    h('path', { key: 'c', d: 'M9.8 20v-5.6h4.4V20' }),
  );
}

function IconLibrary(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M7.6 3.6h10a1.8 1.8 0 0 1 1.8 1.8v11.2' }),
    h('rect', { key: 'b', x: 4.6, y: 7.4, width: 12.6, height: 12.9, rx: 1.9 }),
    h('path', { key: 'c', d: 'M7.8 12h6.2M7.8 15.6h4.2' }),
  );
}

function IconCategories(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('rect', { key: 'a', x: 9, y: 3.2, width: 6, height: 4.2, rx: 1.1 }),
    h('rect', { key: 'b', x: 3, y: 16.4, width: 6, height: 4.2, rx: 1.1 }),
    h('rect', { key: 'c', x: 15, y: 16.4, width: 6, height: 4.2, rx: 1.1 }),
    h('path', { key: 'd', d: 'M12 7.4v3.4M6 16.4v-2.6h12v2.6' }),
  );
}

function IconTags(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', {
      key: 'a',
      d: 'M20.4 13.1l-7.2 7.2a1.8 1.8 0 0 1-2.5 0L3.5 13.1V4.6a1.1 1.1 0 0 1 1.1-1.1h8.5l7.3 7.3a1.6 1.6 0 0 1 0 2.3Z',
    }),
    h('circle', { key: 'b', cx: 7.9, cy: 8.3, r: 1.3 }),
  );
}

function IconGraph(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('circle', { key: 'n1', cx: 5.2, cy: 6.5, r: 2 }),
    h('circle', { key: 'n2', cx: 12, cy: 4.2, r: 2 }),
    h('circle', { key: 'n3', cx: 18.8, cy: 6.5, r: 2 }),
    h('circle', { key: 'n4', cx: 8, cy: 18.2, r: 2 }),
    h('circle', { key: 'n5', cx: 16, cy: 18.2, r: 2 }),
    h('path', { key: 'e1', d: 'M5.2 8.5v0M7.1 7.8l3.1-2.1M16.9 7.8l-3.1-2.1M6.6 9.6l1 6.6M17.4 9.6l-1 6.6M10 18.2h4' }),
  );
}

function IconAssistant(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M10.2 3.4l1.9 5 5 1.9-5 1.9-1.9 5-1.9-5-5-1.9 5-1.9Z' }),
    h('path', { key: 'b', d: 'M18.4 13.2l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9Z' }),
  );
}

function IconReview(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M3.6 12a8.4 8.4 0 1 0 2.4-5.9' }),
    h('path', { key: 'b', d: 'M3.6 4.4v4.4h4.4' }),
    h('path', { key: 'c', d: 'M8.8 12.2l2.3 2.3 4.2-4.5' }),
  );
}

function IconSettings(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M4 6.6h8.6M17.4 6.6H20M4 12h2.6M11.4 12H20M4 17.4h8.6M17.4 17.4H20' }),
    h('circle', { key: 'b', cx: 15.2, cy: 6.6, r: 1.9 }),
    h('circle', { key: 'c', cx: 9.2, cy: 12, r: 1.9 }),
    h('circle', { key: 'd', cx: 15.2, cy: 17.4, r: 1.9 }),
  );
}

function IconSearch(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('circle', { key: 'a', cx: 10.8, cy: 10.8, r: 6.6 }),
    h('path', { key: 'b', d: 'M15.7 15.7l4.6 4.6' }),
  );
}

function IconPlus(props) {
  return h(SvgIcon, { size: props.size }, h('path', { key: 'a', d: 'M12 5.4v13.2M5.4 12h13.2' }));
}

function IconFolder(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', {
      key: 'a',
      d: 'M3.5 6.9a1.8 1.8 0 0 1 1.8-1.8h3.3l2.1 2.2h7.9a1.8 1.8 0 0 1 1.8 1.8v8.1a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8Z',
    }),
  );
}

function IconFolderPlus(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', {
      key: 'a',
      d: 'M3.5 6.9a1.8 1.8 0 0 1 1.8-1.8h3.3l2.1 2.2h7.9a1.8 1.8 0 0 1 1.8 1.8v8.1a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8Z',
    }),
    h('path', { key: 'b', d: 'M12 11.4v5M9.5 13.9h5' }),
  );
}

function IconTrash(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M4.5 7.3h15M9.5 7.3V5.1h5v2.2' }),
    h('path', { key: 'b', d: 'M6.7 7.3l.8 11.4a1.8 1.8 0 0 0 1.8 1.7h5.4a1.8 1.8 0 0 0 1.8-1.7l.8-11.4' }),
    h('path', { key: 'c', d: 'M10.2 11v5.4M13.8 11v5.4' }),
  );
}

function IconRestore(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M3.6 12a8.4 8.4 0 1 0 2.6-6.1' }),
    h('path', { key: 'b', d: 'M3.6 4.2v4.4h4.4' }),
  );
}

function IconDownload(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M12 3.9v11.2M7.5 10.9l4.5 4.5 4.5-4.5M5 20h14' }),
  );
}

function IconX(props) {
  return h(SvgIcon, { size: props.size }, h('path', { key: 'a', d: 'M6 6l12 12M18 6 6 18' }));
}

function IconChevronLeft(props) {
  return h(SvgIcon, { size: props.size }, h('path', { key: 'a', d: 'M14.5 5.5 8 12l6.5 6.5' }));
}

function IconChevronRight(props) {
  return h(SvgIcon, { size: props.size }, h('path', { key: 'a', d: 'M9.5 5.5 16 12l-6.5 6.5' }));
}

function IconChevronDown(props) {
  return h(SvgIcon, { size: props.size }, h('path', { key: 'a', d: 'M5.5 9.5 12 16l6.5-6.5' }));
}

function IconCheck(props) {
  return h(SvgIcon, { size: props.size }, h('path', { key: 'a', d: 'M5 12.6l4.6 4.6L19 6.6' }));
}

function IconCheckCircle(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('circle', { key: 'a', cx: 12, cy: 12, r: 8.6 }),
    h('path', { key: 'b', d: 'M8 12.3l2.8 2.8 5.3-5.7' }),
  );
}

function IconAlertTriangle(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', {
      key: 'a',
      d: 'M10.3 4.9 3 17.7a1.8 1.8 0 0 0 1.6 2.7h14.8a1.8 1.8 0 0 0 1.6-2.7L13.7 4.9a1.9 1.9 0 0 0-3.4 0Z',
    }),
    h('path', { key: 'b', d: 'M12 9.6v4.5M12 17.2v.1' }),
  );
}

function IconInfo(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('circle', { key: 'a', cx: 12, cy: 12, r: 8.6 }),
    h('path', { key: 'b', d: 'M12 11v5.2M12 7.6v.2' }),
  );
}

function IconMenu(props) {
  return h(SvgIcon, { size: props.size }, h('path', { key: 'a', d: 'M4 7h16M4 12h16M4 17h16' }));
}

function IconUpload(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M12 16V4.6M7.5 9.1 12 4.6l4.5 4.5M5 20h14' }),
  );
}

function IconRefresh(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M20 11a8 8 0 0 0-14.4-4.3M4 5.4V10h4.6' }),
    h('path', { key: 'b', d: 'M4 13a8 8 0 0 0 14.4 4.3M20 18.6V14h-4.6' }),
  );
}

function IconEdit(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M4.5 19.5l.9-4L16 4.9a1.6 1.6 0 0 1 2.3 0l.8.8a1.6 1.6 0 0 1 0 2.3L8.5 18.6Z' }),
    h('path', { key: 'b', d: 'M14 6.9l3.1 3.1' }),
  );
}

function IconBook(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', {
      key: 'a',
      d: 'M12 6.6C10.3 5.3 7.8 4.8 4.5 5.1v13c3.3-.3 5.8.2 7.5 1.5 1.7-1.3 4.2-1.8 7.5-1.5v-13c-3.3-.3-5.8.2-7.5 1.5Z',
    }),
    h('path', { key: 'b', d: 'M12 6.6v13' }),
  );
}

function IconShield(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M12 3.4 19 6v5.5c0 4.2-2.8 7.4-7 9-4.2-1.6-7-4.8-7-9V6Z' }),
    h('path', { key: 'b', d: 'M8.8 11.8l2.2 2.2 4.2-4.4' }),
  );
}

function IconInbox(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', {
      key: 'a',
      d: 'M4 13.4 6.2 5.8a1.8 1.8 0 0 1 1.7-1.3h8.2a1.8 1.8 0 0 1 1.7 1.3L20 13.4v4a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 17.4Z',
    }),
    h('path', { key: 'b', d: 'M4 13.4h4.5l1 2.6h5l1-2.6H20' }),
  );
}

function IconFile(props) {
  return h(
    SvgIcon,
    { size: props.size },
    h('path', { key: 'a', d: 'M6 3.6h7.4L18 8.2v12.2H6Z' }),
    h('path', { key: 'b', d: 'M13.3 3.7v4.6h4.6M9 12.3h6M9 15.8h4' }),
  );
}

function IconSidebarBrand(props) {
  const size = props.size || 20;
  const active = Boolean(props.active);
  return h(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
      focusable: 'false',
      style: { display: 'block', flex: 'none' },
    },
    h('path', {
      key: 'book',
      d: 'M12 6.8C10.2 5.4 7.6 4.9 4.4 5.2v12.9c3.2-.3 5.8.2 7.6 1.5 1.8-1.3 4.4-1.8 7.6-1.5V5.2c-3.2-.3-5.8.2-7.6 1.6Z',
    }),
    h('path', { key: 'spine', d: 'M12 6.8v12.8' }),
    h('circle', {
      key: 'dot',
      cx: 18.4,
      cy: 5.6,
      r: 2.1,
      fill: active ? 'currentColor' : 'none',
      stroke: 'currentColor',
      strokeWidth: 1.5,
    }),
  );
}

// Sidebar panellist entry icon. Props come from the host: { size, active }.
function PkhSidebarIcon(props) {
  return h(IconSidebarBrand, { size: props.size || 18, active: props.active });
}
