// Single scoped stylesheet (.pkh- prefix). All colors come from host theme
// tokens with sensible fallbacks; light and dark themes switch automatically.

const PKH_CSS = `
.pkh-root {
  --pkh-bg: var(--dsw-alias-bg-base, #ffffff);
  --pkh-layer1: var(--dsw-alias-bg-layer-1, #f7f7f8);
  --pkh-layer2: var(--dsw-alias-bg-layer-2, #ffffff);
  --pkh-layer3: var(--dsw-alias-bg-layer-3, #eef0f2);
  --pkh-border1: var(--dsw-alias-border-l1, rgba(15, 23, 42, 0.08));
  --pkh-border2: var(--dsw-alias-border-l2, rgba(15, 23, 42, 0.14));
  --pkh-border3: var(--dsw-alias-border-l3, rgba(15, 23, 42, 0.22));
  --pkh-border4: var(--dsw-alias-border-l4, rgba(15, 23, 42, 0.3));
  --pkh-text: var(--dsw-alias-label-primary, #1f2328);
  --pkh-text2: var(--dsw-alias-label-secondary, #4b5563);
  --pkh-text3: var(--dsw-alias-label-tertiary, #667085);
  --pkh-caption: var(--dsw-alias-label-caption, #8a8f98);
  --pkh-hover: var(--dsw-alias-interactive-bg-hover, rgba(15, 23, 42, 0.05));
  --pkh-active: var(--dsw-alias-interactive-bg-active, rgba(15, 23, 42, 0.08));
  --pkh-primary: var(--dsw-alias-button-primary-fill, #2563eb);
  --pkh-primary-hover: var(--dsw-alias-button-primary-hover, #1d4ed8);
  --pkh-on-primary: var(--dsw-alias-label-primary-foreground, #ffffff);
  --pkh-brand: var(--dsw-alias-brand-primary, #2563eb);
  --pkh-brand-text: var(--dsw-alias-brand-text, var(--dsw-alias-brand-primary, #2563eb));
  --pkh-error: var(--dsw-alias-state-error-primary, #dc2626);
  --pkh-success: var(--dsw-alias-state-success-primary, #16a34a);
  --pkh-warn: var(--dsw-alias-state-warn-primary, #d97706);
  --pkh-overlay: var(--dsw-alias-bg-overlay, rgba(15, 23, 42, 0.36));
  position: relative;
  display: flex;
  flex: 1 1 auto;
  height: 100%;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  background: var(--pkh-bg);
  color: var(--pkh-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.55;
  -webkit-font-smoothing: antialiased;
}
.pkh-root *,
.pkh-root *::before,
.pkh-root *::after { box-sizing: border-box; }
.pkh-root button { font: inherit; }
.pkh-root a.pkh-btn { text-decoration: none; }
.pkh-root ::placeholder { color: var(--pkh-caption); opacity: 0.85; }
.pkh-root :focus-visible { outline: 2px solid var(--pkh-brand); outline-offset: 2px; }
.pkh-root input:focus-visible,
.pkh-root select:focus-visible,
.pkh-root textarea:focus-visible,
.pkh-root .pkh-token-input:focus-visible { outline: none; }
.pkh-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

/* ---------- layout ---------- */
.pkh-nav {
  display: flex;
  flex-direction: column;
  flex: 0 0 208px;
  width: 208px;
  min-height: 0;
  background: var(--pkh-layer1);
  border-right: 1px solid var(--pkh-border1);
}
.pkh-root[data-mode="compact"] .pkh-nav {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  z-index: 30;
  width: min(288px, 86vw);
  flex: none;
  border-right: 1px solid var(--pkh-border2);
  box-shadow: 16px 0 44px rgba(0, 0, 0, 0.22);
  transform: translateX(-104%);
  transition: transform 0.18s ease;
  visibility: hidden;
}
.pkh-root[data-mode="compact"] .pkh-nav[data-open="true"] {
  transform: none;
  visibility: visible;
}
.pkh-backdrop {
  position: absolute;
  inset: 0;
  z-index: 25;
  padding: 0;
  border: 0;
  background: var(--pkh-overlay);
  cursor: pointer;
}
.pkh-backdrop-detail { z-index: 35; }
.pkh-main {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--pkh-bg);
}
.pkh-mobilebar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  padding: 7px 10px;
  border-bottom: 1px solid var(--pkh-border1);
  background: var(--pkh-layer1);
}
.pkh-mobilebar-title { font-size: 13px; font-weight: 600; }
.pkh-mobilebar .pkh-chip { margin-left: auto; }
.pkh-page {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 22px 24px 36px;
  background: var(--pkh-bg);
  scrollbar-width: thin;
}
.pkh-page-inner { width: 100%; max-width: 1040px; margin: 0 auto; }
.pkh-page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.pkh-h1 { margin: 0; font-size: 20px; line-height: 1.3; font-weight: 650; letter-spacing: -0.01em; }
.pkh-sub { margin: 4px 0 0; font-size: 12.5px; color: var(--pkh-text2); }
.pkh-page-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pkh-page-loading { display: flex; justify-content: center; padding: 36px 0; }
.pkh-page-inner > .pkh-banner,
.pkh-page-inner > .pkh-stack { margin-bottom: 10px; }
.pkh-page-inner > .pkh-card { margin-bottom: 12px; }
.pkh-settings-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 12px; }
.pkh-settings-wide { grid-column: 1 / -1; }

/* ---------- navigation ---------- */
.pkh-nav-brand { display: flex; align-items: center; gap: 9px; flex: none; padding: 14px 12px 10px; }
.pkh-nav-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  flex: none;
  border-radius: 9px;
  color: var(--pkh-brand);
  background: color-mix(in srgb, var(--pkh-brand) 12%, transparent);
}
.pkh-nav-brand-text { flex: 1; min-width: 0; }
.pkh-nav-name { display: block; font-size: 13.5px; font-weight: 650; line-height: 1.3; }
.pkh-nav-tagline { display: block; margin-top: 1px; font-size: 10.5px; color: var(--pkh-caption); }
.pkh-nav-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 4px 8px 10px; scrollbar-width: thin; }
.pkh-nav-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.pkh-nav-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 8px 9px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--pkh-text2);
  font-size: 12.5px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}
.pkh-nav-item:hover { background: var(--pkh-hover); color: var(--pkh-text); }
.pkh-nav-item-active { background: var(--pkh-active); color: var(--pkh-text); font-weight: 600; }
.pkh-nav-icon { display: inline-flex; flex: none; opacity: 0.9; }
.pkh-nav-item-active .pkh-nav-icon { color: var(--pkh-brand); opacity: 1; }
.pkh-nav-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pkh-nav-phase {
  flex: none;
  padding: 1px 5px;
  border: 1px solid var(--pkh-border1);
  border-radius: 999px;
  background: var(--pkh-layer3);
  color: var(--pkh-caption);
  font-size: 9.5px;
  font-weight: 500;
}
.pkh-nav-item-soon { color: var(--pkh-text3); }
.pkh-nav-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  padding: 9px 14px;
  border-top: 1px solid var(--pkh-border1);
  color: var(--pkh-caption);
  font-size: 10.5px;
}
.pkh-folders { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--pkh-border1); }
.pkh-folders-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 0 4px 6px; }
.pkh-folders-title { margin: 0; font-size: 11px; font-weight: 600; color: var(--pkh-caption); letter-spacing: 0.03em; }
.pkh-folder-new {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 5px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--pkh-brand-text);
  font-size: 11px;
  cursor: pointer;
}
.pkh-folder-new:hover { background: var(--pkh-hover); }
.pkh-folder-list, .pkh-folder-children { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; }
.pkh-folder-node { display: flex; align-items: center; }
.pkh-folder-caret {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 24px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--pkh-caption);
  cursor: pointer;
}
.pkh-folder-caret:hover { background: var(--pkh-hover); }
.pkh-folder-caret-closed svg { transform: rotate(-90deg); }
.pkh-folder-caret-empty { pointer-events: none; opacity: 0; }
.pkh-folder-item {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 1;
  min-width: 0;
  padding: 5px 6px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--pkh-text2);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.pkh-folder-item:hover { background: var(--pkh-hover); color: var(--pkh-text); }
.pkh-folder-item-active { background: var(--pkh-active); color: var(--pkh-text); font-weight: 600; }
.pkh-folder-icon { display: inline-flex; flex: none; color: var(--pkh-caption); }
.pkh-folder-item-active .pkh-folder-icon { color: var(--pkh-brand); }
.pkh-folder-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pkh-folder-count { flex: none; font-size: 10.5px; color: var(--pkh-caption); }
.pkh-folder-empty { margin: 7px 6px 0; font-size: 11px; line-height: 1.55; color: var(--pkh-caption); }
.pkh-folders-state { display: flex; align-items: center; gap: 6px; padding: 6px; font-size: 11px; color: var(--pkh-caption); }
.pkh-folders-state-error { color: var(--pkh-error); justify-content: space-between; }
.pkh-link-btn {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--pkh-brand-text);
  font: inherit;
  font-size: 11px;
  text-decoration: underline;
  cursor: pointer;
}

/* ---------- shared controls ---------- */
.pkh-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 5px 12px;
  border: 1px solid var(--pkh-border2);
  border-radius: 8px;
  background: var(--pkh-layer2);
  color: var(--pkh-text);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  text-decoration: none;
  cursor: pointer;
  transition: background 0.12s ease, border-color 0.12s ease, color 0.12s ease;
}
.pkh-btn:hover { background: var(--pkh-hover); }
.pkh-btn:active { background: var(--pkh-active); }
.pkh-btn:disabled { opacity: 0.48; cursor: not-allowed; }
.pkh-btn-primary { background: var(--pkh-primary); border-color: transparent; color: var(--pkh-on-primary); }
.pkh-btn-primary:hover { background: var(--pkh-primary-hover); }
.pkh-btn-primary:active { background: var(--pkh-primary-hover); }
.pkh-btn-danger {
  border-color: color-mix(in srgb, var(--pkh-error) 36%, var(--pkh-border2));
  background: transparent;
  color: var(--pkh-error);
}
.pkh-btn-danger:hover { background: color-mix(in srgb, var(--pkh-error) 9%, transparent); }
.pkh-btn-danger-solid { background: var(--pkh-error); border-color: transparent; color: var(--pkh-on-primary); }
.pkh-btn-danger-solid:hover { background: color-mix(in srgb, var(--pkh-error) 88%, #000000); }
.pkh-btn-ghost { border-color: transparent; background: transparent; color: var(--pkh-text2); }
.pkh-btn-ghost:hover { background: var(--pkh-hover); color: var(--pkh-text); }
.pkh-btn-sm { min-height: 26px; padding: 3px 8px; border-radius: 7px; font-size: 11.5px; gap: 4px; }
.pkh-btn-icon { display: inline-flex; align-items: center; flex: none; }
.pkh-btn-label { display: inline-block; }
.pkh-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  flex: none;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--pkh-text2);
  cursor: pointer;
}
.pkh-icon-btn:hover { background: var(--pkh-hover); color: var(--pkh-text); }
.pkh-icon-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.pkh-spinner {
  display: inline-block;
  flex: none;
  border: 2px solid color-mix(in srgb, currentColor 22%, transparent);
  border-top-color: currentColor;
  border-radius: 50%;
  animation: pkh-spin 0.8s linear infinite;
}
@keyframes pkh-spin { to { transform: rotate(360deg); } }
.pkh-loading-inline { display: inline-flex; align-items: center; gap: 7px; font-size: 12.5px; color: var(--pkh-text2); }
.pkh-refreshing { display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--pkh-caption); }
.pkh-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  min-height: 20px;
  padding: 1px 7px;
  overflow: hidden;
  border-radius: 6px;
  background: var(--pkh-layer3);
  color: var(--pkh-text2);
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.pkh-chip-brand { background: color-mix(in srgb, var(--pkh-brand) 11%, transparent); color: var(--pkh-brand-text); }
.pkh-chip-success { background: color-mix(in srgb, var(--pkh-success) 13%, transparent); color: var(--pkh-success); }
.pkh-chip-warn { background: color-mix(in srgb, var(--pkh-warn) 14%, transparent); color: var(--pkh-warn); }
.pkh-chip-error { background: color-mix(in srgb, var(--pkh-error) 12%, transparent); color: var(--pkh-error); }
.pkh-chip-muted { background: var(--pkh-layer3); color: var(--pkh-text3); }
.pkh-ext {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 34px;
  height: 22px;
  padding: 0 5px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--pkh-brand) 10%, transparent);
  color: var(--pkh-brand-text);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.02em;
  flex: none;
}
.pkh-status-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: currentColor; }
.pkh-status-pending { background: color-mix(in srgb, var(--pkh-warn) 13%, transparent); color: var(--pkh-warn); }
.pkh-status-processing { background: color-mix(in srgb, var(--pkh-brand) 12%, transparent); color: var(--pkh-brand-text); }
.pkh-status-ready { background: color-mix(in srgb, var(--pkh-success) 13%, transparent); color: var(--pkh-success); }
.pkh-status-failed { background: color-mix(in srgb, var(--pkh-error) 12%, transparent); color: var(--pkh-error); }
.pkh-status-deferred { background: var(--pkh-layer3); color: var(--pkh-text3); }
.pkh-status-empty { background: var(--pkh-layer3); color: var(--pkh-text3); }
.pkh-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border: 1px solid var(--pkh-border1);
  border-radius: 10px;
  background: var(--pkh-layer2);
  color: var(--pkh-text2);
  font-size: 12px;
  line-height: 1.6;
}
.pkh-banner-icon { display: inline-flex; flex: none; margin-top: 2px; }
.pkh-banner-body { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.pkh-banner-extra { display: flex; align-items: center; gap: 6px; flex: none; }
.pkh-banner-info { border-color: color-mix(in srgb, var(--pkh-brand) 22%, transparent); background: color-mix(in srgb, var(--pkh-brand) 6%, var(--pkh-layer2)); }
.pkh-banner-info .pkh-banner-icon { color: var(--pkh-brand); }
.pkh-banner-success { border-color: color-mix(in srgb, var(--pkh-success) 26%, transparent); background: color-mix(in srgb, var(--pkh-success) 7%, var(--pkh-layer2)); }
.pkh-banner-success .pkh-banner-icon { color: var(--pkh-success); }
.pkh-banner-warn { border-color: color-mix(in srgb, var(--pkh-warn) 28%, transparent); background: color-mix(in srgb, var(--pkh-warn) 8%, var(--pkh-layer2)); color: var(--pkh-text); }
.pkh-banner-warn .pkh-banner-icon { color: var(--pkh-warn); }
.pkh-banner-error { border-color: color-mix(in srgb, var(--pkh-error) 28%, transparent); background: color-mix(in srgb, var(--pkh-error) 8%, var(--pkh-layer2)); color: var(--pkh-text); }
.pkh-banner-error .pkh-banner-icon { color: var(--pkh-error); }
.pkh-stack { display: flex; flex-direction: column; gap: 10px; }
.pkh-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 30px 16px;
  text-align: center;
  color: var(--pkh-text2);
}
.pkh-empty-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  margin-bottom: 6px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--pkh-brand) 9%, transparent);
  color: var(--pkh-brand);
}
.pkh-empty-title { margin: 0; font-size: 13.5px; font-weight: 600; color: var(--pkh-text); }
.pkh-empty-desc { max-width: 380px; margin: 2px 0 0; font-size: 12px; line-height: 1.65; color: var(--pkh-text2); }
.pkh-empty-action { margin-top: 12px; }
.pkh-empty-error .pkh-empty-icon { background: color-mix(in srgb, var(--pkh-error) 10%, transparent); color: var(--pkh-error); }
.pkh-hint { margin: 0; font-size: 11.5px; line-height: 1.6; color: var(--pkh-caption); }
.pkh-error-text { margin: 2px 0 0; font-size: 11.5px; line-height: 1.5; color: var(--pkh-error); }
.pkh-label { display: block; font-size: 11.5px; font-weight: 500; color: var(--pkh-text2); }
.pkh-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.pkh-input, .pkh-select, .pkh-textarea {
  width: 100%;
  min-height: 32px;
  padding: 6px 9px;
  border: 1px solid var(--pkh-border2);
  border-radius: 8px;
  background: var(--pkh-bg);
  color: var(--pkh-text);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.45;
  transition: border-color 0.12s ease, box-shadow 0.12s ease;
}
.pkh-textarea { min-height: 76px; resize: vertical; }
.pkh-input:focus, .pkh-select:focus, .pkh-textarea:focus {
  border-color: var(--pkh-brand);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--pkh-brand) 20%, transparent);
}
.pkh-input:disabled, .pkh-select:disabled, .pkh-textarea:disabled { opacity: 0.6; cursor: not-allowed; }
.pkh-select-sm { min-height: 30px; padding: 3px 8px; font-size: 12px; }
.pkh-date-input { width: 132px; }
.pkh-search { position: relative; display: flex; align-items: center; }
.pkh-search-grow { flex: 1 1 220px; min-width: 0; }
.pkh-search-icon { position: absolute; left: 10px; display: inline-flex; color: var(--pkh-caption); pointer-events: none; }
.pkh-input.pkh-search-input { height: 34px; padding-left: 32px; padding-right: 30px; }
.pkh-search-input::-webkit-search-cancel-button { display: none; }
.pkh-search-clear {
  position: absolute;
  right: 5px;
  top: 50%;
  transform: translateY(-50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--pkh-caption);
  cursor: pointer;
}
.pkh-search-clear:hover { background: var(--pkh-hover); color: var(--pkh-text); }
.pkh-check { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 3px 5px; border-radius: 6px; font-size: 12px; color: var(--pkh-text2); cursor: pointer; }
.pkh-check:hover { background: var(--pkh-hover); }
.pkh-check input { flex: none; margin: 0; accent-color: var(--pkh-brand); }
.pkh-check-text { min-width: 0; overflow-wrap: anywhere; }
.pkh-form { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.pkh-form-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 2px; }
.pkh-dirty { display: inline-flex; align-items: center; gap: 5px; margin-right: auto; font-size: 11px; color: var(--pkh-warn); }
.pkh-dirty-dot { width: 6px; height: 6px; flex: none; border-radius: 50%; background: var(--pkh-warn); }
.pkh-card { min-width: 0; padding: 14px 16px; border: 1px solid var(--pkh-border1); border-radius: 12px; background: var(--pkh-layer2); }
.pkh-card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.pkh-card-title { margin: 0; font-size: 13px; font-weight: 600; }
.pkh-card-hint { margin: 2px 0 8px; }
.pkh-card > .pkh-banner { margin-top: 8px; }
.pkh-card > .pkh-hint:last-child { margin-top: 8px; }

/* ---------- overview ---------- */
.pkh-stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; margin-bottom: 10px; }
.pkh-stat-card { display: flex; flex-direction: column; gap: 2px; padding: 12px 14px; }
.pkh-stat-label { font-size: 11.5px; color: var(--pkh-text2); }
.pkh-stat-value { font-size: 24px; font-weight: 650; line-height: 1.25; letter-spacing: -0.01em; }
.pkh-stat-caption { font-size: 10.5px; color: var(--pkh-caption); }
.pkh-home-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 2px 0 14px; font-size: 11px; color: var(--pkh-caption); }
.pkh-home-empty { margin-bottom: 12px; padding: 4px; }
.pkh-quick-search { margin-bottom: 12px; }
.pkh-quick-form { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 6px; }
.pkh-grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; margin-bottom: 12px; align-items: start; }
.pkh-recent-list { display: flex; flex-direction: column; gap: 2px; margin: 2px -6px -4px; }
.pkh-recent-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--pkh-text);
  text-align: left;
  cursor: pointer;
}
.pkh-recent-item:hover { background: var(--pkh-hover); }
.pkh-recent-item > svg { flex: none; color: var(--pkh-caption); }
.pkh-recent-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.pkh-recent-title { overflow: hidden; font-size: 12.5px; font-weight: 500; white-space: nowrap; text-overflow: ellipsis; }
.pkh-recent-meta { overflow: hidden; font-size: 10.5px; color: var(--pkh-caption); white-space: nowrap; text-overflow: ellipsis; }
.pkh-bars { display: flex; flex-direction: column; gap: 8px; }
.pkh-bar-row { display: flex; flex-direction: column; gap: 4px; width: 100%; padding: 2px 0; border: 0; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.pkh-bar-row:hover .pkh-bar-name { color: var(--pkh-brand-text); }
.pkh-bar-head { display: flex; justify-content: space-between; gap: 8px; font-size: 12px; }
.pkh-bar-name { font-weight: 500; overflow-wrap: anywhere; }
.pkh-bar-count { flex: none; font-size: 11px; color: var(--pkh-caption); }
.pkh-bar-track { height: 6px; overflow: hidden; border-radius: 999px; background: var(--pkh-layer3); }
.pkh-bar-fill { display: block; height: 100%; border-radius: 999px; background: var(--pkh-brand); opacity: 0.82; }
.pkh-learning-card { display: flex; align-items: flex-start; gap: 12px; }
.pkh-learning-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: 11px;
  background: var(--pkh-layer3);
  color: var(--pkh-text3);
}
.pkh-learning-main { flex: 1; min-width: 0; }
.pkh-learning-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 3px; }
.pkh-learning-soon { flex: none; padding: 3px 8px; border: 1px dashed var(--pkh-border2); border-radius: 7px; color: var(--pkh-caption); font-size: 11px; white-space: nowrap; }

/* ---------- library ---------- */
.pkh-toolbar { margin-bottom: 10px; }
.pkh-toolbar-top { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 10px; }
.pkh-seg { display: inline-flex; flex: none; gap: 2px; padding: 2px; border-radius: 9px; background: var(--pkh-layer3); }
.pkh-seg-btn { padding: 5px 10px; border: 0; border-radius: 7px; background: transparent; color: var(--pkh-text2); font-size: 12px; cursor: pointer; }
.pkh-seg-btn:hover { color: var(--pkh-text); }
.pkh-seg-btn-active { background: var(--pkh-layer2); color: var(--pkh-text); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08); }
.pkh-filters { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px 10px; }
.pkh-filter { display: flex; flex-direction: column; gap: 3px; min-width: 112px; }
.pkh-filter .pkh-label { margin: 0; font-size: 11px; }
.pkh-filter-check { align-self: flex-end; height: 30px; }
.pkh-filter-actions { display: flex; align-items: center; align-self: flex-end; gap: 6px; margin-left: auto; }
.pkh-active-filters { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.pkh-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 4px 2px 7px;
  border: 1px solid color-mix(in srgb, var(--pkh-brand) 22%, transparent);
  border-radius: 7px;
  background: color-mix(in srgb, var(--pkh-brand) 8%, transparent);
  color: var(--pkh-text);
  font-size: 11px;
}
.pkh-filter-chip-x { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--pkh-text3); cursor: pointer; }
.pkh-filter-chip-x:hover { background: var(--pkh-hover); }
.pkh-toolbar-hint { margin: 8px 0 0; }
.pkh-list-meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin: 4px 2px 8px; min-height: 18px; font-size: 11.5px; color: var(--pkh-caption); }
.pkh-doc-list { list-style: none; display: flex; flex-direction: column; gap: 8px; margin: 0; padding: 0; }
.pkh-doc-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--pkh-border1);
  border-radius: 10px;
  background: var(--pkh-layer2);
  color: var(--pkh-text);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.12s ease, background 0.12s ease;
}
.pkh-doc-row:hover { border-color: var(--pkh-border2); background: color-mix(in srgb, var(--pkh-hover) 55%, var(--pkh-layer2)); }
.pkh-doc-row-selected {
  border-color: color-mix(in srgb, var(--pkh-brand) 55%, var(--pkh-border2));
  background: color-mix(in srgb, var(--pkh-brand) 5%, var(--pkh-layer2));
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--pkh-brand) 26%, transparent);
}
.pkh-doc-row-tile { flex: none; padding-top: 1px; }
.pkh-doc-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.pkh-doc-row-titleline { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.pkh-doc-row-title { font-size: 13.5px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.pkh-doc-row-meta { font-size: 11px; color: var(--pkh-caption); overflow-wrap: anywhere; }
.pkh-doc-row-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 1px; }
.pkh-doc-row-matched { font-size: 10.5px; color: var(--pkh-caption); }
.pkh-doc-row-side { flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 2px; text-align: right; }
.pkh-doc-row-time { font-size: 10.5px; color: var(--pkh-text3); white-space: nowrap; }
.pkh-doc-row-time-quiet { color: var(--pkh-caption); }
.pkh-snippet {
  display: block;
  margin-top: 4px;
  padding: 4px 8px;
  border-left: 2px solid color-mix(in srgb, var(--pkh-brand) 45%, transparent);
  border-radius: 0 6px 6px 0;
  background: var(--pkh-layer1);
  color: var(--pkh-text2);
  font-size: 11.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.pkh-snippet mark { padding: 0 1px; border-radius: 2px; background: color-mix(in srgb, var(--pkh-warn) 30%, transparent); color: inherit; }
.pkh-snippet-lines { display: inline-block; margin-left: 6px; font-size: 10px; color: var(--pkh-caption); white-space: nowrap; }
.pkh-pagination { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 10px; margin: 16px 0 4px; }
.pkh-page-info { font-size: 11.5px; color: var(--pkh-text2); }

/* ---------- detail panel ---------- */
.pkh-detail { display: flex; flex-direction: column; min-height: 0; background: var(--pkh-layer1); }
.pkh-root[data-mode="wide"] .pkh-detail {
  flex: 0 0 336px;
  width: 336px;
  border-left: 1px solid var(--pkh-border1);
}
.pkh-root[data-mode="compact"] .pkh-detail {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 40;
  width: min(440px, 100vw);
  border-left: 1px solid var(--pkh-border2);
  background: var(--pkh-bg);
  box-shadow: -18px 0 46px rgba(0, 0, 0, 0.22);
  animation: pkh-slide-in 0.16s ease-out;
}
@keyframes pkh-slide-in { from { opacity: 0.6; transform: translateX(18px); } to { opacity: 1; transform: none; } }
.pkh-detail-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex: none; padding: 9px 10px 9px 16px; border-bottom: 1px solid var(--pkh-border1); }
.pkh-detail-heading { font-size: 12px; font-weight: 600; color: var(--pkh-text2); }
.pkh-detail-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; scrollbar-width: thin; }
.pkh-detail-body { display: flex; flex-direction: column; gap: 16px; padding: 14px 16px 28px; }
.pkh-detail-state { display: flex; justify-content: center; padding: 24px 16px; }
.pkh-detail-empty { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 34px 18px; text-align: center; color: var(--pkh-text2); }
.pkh-doc-head { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.pkh-doc-badges { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; }
.pkh-doc-title { margin: 2px 0 0; font-size: 16px; font-weight: 650; line-height: 1.4; overflow-wrap: anywhere; }
.pkh-doc-sub { margin: 0; font-size: 11.5px; color: var(--pkh-caption); overflow-wrap: anywhere; }
.pkh-doc-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.pkh-section { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.pkh-section-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pkh-section-title { margin: 0; font-size: 11.5px; font-weight: 600; letter-spacing: 0.02em; color: var(--pkh-text2); }
.pkh-meta { display: flex; flex-direction: column; margin: 0; }
.pkh-meta-row { display: grid; grid-template-columns: 86px minmax(0, 1fr); gap: 8px; padding: 4px 0; border-bottom: 1px dashed var(--pkh-border1); font-size: 11.5px; }
.pkh-meta-row:last-child { border-bottom: 0; }
.pkh-meta-row dt { color: var(--pkh-caption); }
.pkh-meta-row dd { margin: 0; color: var(--pkh-text2); overflow-wrap: anywhere; }
.pkh-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10.5px; color: var(--pkh-text2); word-break: break-all; }
.pkh-parse { display: flex; flex-direction: column; gap: 5px; padding-top: 2px; }
.pkh-parse-head { display: flex; align-items: center; gap: 6px; }
.pkh-excerpt {
  max-height: 260px;
  margin: 0;
  padding: 9px 10px;
  overflow-y: auto;
  border: 1px solid var(--pkh-border1);
  border-radius: 8px;
  background: var(--pkh-layer2);
  color: var(--pkh-text2);
  font-size: 12px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  scrollbar-width: thin;
}
.pkh-history-block { display: flex; flex-direction: column; gap: 4px; }
.pkh-history-title { margin: 0; font-size: 11px; font-weight: 500; color: var(--pkh-text3); }
.pkh-history { display: flex; flex-direction: column; max-height: 180px; margin: 0; padding: 2px 8px; overflow-y: auto; list-style: none; border: 1px solid var(--pkh-border1); border-radius: 8px; background: var(--pkh-layer2); scrollbar-width: thin; }
.pkh-history-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 5px 0; border-bottom: 1px dashed var(--pkh-border1); font-size: 11px; }
.pkh-history-row:last-child { border-bottom: 0; }
.pkh-history-main { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.pkh-history-lead { color: var(--pkh-text); }
.pkh-history-sub { font-size: 10.5px; color: var(--pkh-caption); overflow-wrap: anywhere; }
.pkh-history-time { flex: none; font-size: 10px; color: var(--pkh-caption); white-space: nowrap; }
.pkh-danger-zone { display: flex; padding-top: 12px; border-top: 1px dashed var(--pkh-border2); }
.pkh-token-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.pkh-tokens { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; min-height: 34px; padding: 4px 6px; border: 1px solid var(--pkh-border2); border-radius: 8px; background: var(--pkh-bg); }
.pkh-tokens:focus-within { border-color: var(--pkh-brand); box-shadow: 0 0 0 2px color-mix(in srgb, var(--pkh-brand) 20%, transparent); }
.pkh-tokens-invalid { border-color: var(--pkh-error); }
.pkh-tokens-disabled { opacity: 0.65; }
.pkh-token { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; padding: 1px 2px 1px 7px; border-radius: 6px; background: var(--pkh-layer3); color: var(--pkh-text2); font-size: 11px; }
.pkh-token-text { overflow-wrap: anywhere; }
.pkh-token-x { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; flex: none; padding: 0; border: 0; border-radius: 4px; background: transparent; color: var(--pkh-caption); cursor: pointer; }
.pkh-token-x:hover { background: var(--pkh-hover); color: var(--pkh-text); }
.pkh-token-input { flex: 1 1 100px; min-width: 100px; padding: 3px 2px; border: 0; background: transparent; color: var(--pkh-text); font: inherit; font-size: 12px; outline: none; }
.pkh-suggestions { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.pkh-suggestions-label { font-size: 10.5px; color: var(--pkh-caption); }
.pkh-suggestion { padding: 1px 7px; border: 1px solid var(--pkh-border1); border-radius: 999px; background: var(--pkh-layer2); color: var(--pkh-text2); font: inherit; font-size: 10.5px; cursor: pointer; }
.pkh-suggestion:hover { border-color: var(--pkh-brand); color: var(--pkh-text); }
.pkh-cat-picker-wrap { min-width: 0; }
.pkh-cat-picker { display: flex; flex-direction: column; gap: 1px; max-height: 170px; padding: 4px; overflow-y: auto; border: 1px solid var(--pkh-border1); border-radius: 8px; background: var(--pkh-layer2); scrollbar-width: thin; }
.pkh-cat-check-on { color: var(--pkh-text); }

/* ---------- category tree / tags ---------- */
.pkh-tree { display: flex; flex-direction: column; gap: 1px; margin: 0; padding: 0; list-style: none; }
.pkh-tree-children { margin: 0; padding: 0; list-style: none; }
.pkh-tree-row { display: flex; align-items: center; gap: 2px; min-height: 32px; padding: 1px 4px 1px 0; border-radius: 8px; }
.pkh-tree-row:hover { background: var(--pkh-hover); }
.pkh-tree-row-selected { background: color-mix(in srgb, var(--pkh-brand) 8%, transparent); }
.pkh-tree-caret { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 26px; flex: none; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--pkh-caption); cursor: pointer; }
.pkh-tree-caret:hover { background: var(--pkh-hover); }
.pkh-tree-caret-closed svg { transform: rotate(-90deg); }
.pkh-tree-caret-empty { pointer-events: none; opacity: 0; }
.pkh-tree-select { display: flex; align-items: center; gap: 7px; flex: 1; min-width: 0; padding: 5px 4px; border: 0; border-radius: 7px; background: transparent; color: var(--pkh-text); font-size: 12.5px; text-align: left; cursor: pointer; }
.pkh-tree-row-selected .pkh-tree-select { font-weight: 600; }
.pkh-tree-icon { display: inline-flex; flex: none; color: var(--pkh-caption); }
.pkh-tree-row-selected .pkh-tree-icon { color: var(--pkh-brand); }
.pkh-tree-name { min-width: 0; overflow-wrap: anywhere; }
.pkh-tree-preset { flex: none; padding: 0 5px; border: 1px solid var(--pkh-border1); border-radius: 999px; color: var(--pkh-caption); font-size: 9.5px; }
.pkh-tree-count { flex: none; margin-left: auto; color: var(--pkh-caption); font-size: 10.5px; white-space: nowrap; }
.pkh-tree-add { flex: none; width: 26px; height: 26px; }
.pkh-tree-hint { margin-top: 10px; }
.pkh-tag-create { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; }
.pkh-tag-create-field { display: flex; flex-direction: column; flex: 1 1 220px; gap: 4px; min-width: 0; }
.pkh-tag-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.pkh-tag-item { display: flex; align-items: center; gap: 7px; width: 100%; padding: 9px 10px; border: 1px solid var(--pkh-border1); border-radius: 10px; background: var(--pkh-layer2); color: var(--pkh-text); text-align: left; cursor: pointer; }
.pkh-tag-item:hover { border-color: var(--pkh-border2); }
.pkh-tag-item-selected { border-color: color-mix(in srgb, var(--pkh-brand) 55%, var(--pkh-border2)); background: color-mix(in srgb, var(--pkh-brand) 5%, var(--pkh-layer2)); }
.pkh-tag-item-icon { display: inline-flex; flex: none; color: var(--pkh-caption); }
.pkh-tag-item-selected .pkh-tag-item-icon { color: var(--pkh-brand); }
.pkh-tag-item-name { flex: 1; min-width: 0; font-size: 12.5px; font-weight: 500; overflow-wrap: anywhere; }
.pkh-tag-item-count { flex: none; font-size: 10.5px; color: var(--pkh-caption); white-space: nowrap; }

/* ---------- settings / placeholders ---------- */
.pkh-kv { display: flex; flex-direction: column; margin: 8px 0 0; }
.pkh-kv-row { display: grid; grid-template-columns: minmax(90px, 34%) minmax(0, 1fr); gap: 10px; padding: 6px 0; border-bottom: 1px dashed var(--pkh-border1); font-size: 12px; }
.pkh-kv-row:last-child { border-bottom: 0; }
.pkh-kv-row dt { color: var(--pkh-caption); }
.pkh-kv-row dd { margin: 0; color: var(--pkh-text); overflow-wrap: anywhere; }
.pkh-feature-list { display: flex; flex-direction: column; margin: 8px 0 0; padding: 0; list-style: none; }
.pkh-feature-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 9px 0; border-bottom: 1px dashed var(--pkh-border1); }
.pkh-feature-row:last-child { border-bottom: 0; }
.pkh-feature-main { flex: 1; min-width: 0; }
.pkh-feature-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pkh-feature-name { font-size: 12.5px; font-weight: 600; }
.pkh-feature-row .pkh-hint { margin-top: 3px; }
.pkh-offline-note { display: flex; align-items: flex-start; gap: 7px; margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--pkh-border1); color: var(--pkh-text2); font-size: 11.5px; line-height: 1.55; }
.pkh-offline-note svg { flex: none; margin-top: 2px; color: var(--pkh-brand); }
.pkh-placeholder { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 36px 22px; text-align: center; }
.pkh-placeholder-icon { display: flex; align-items: center; justify-content: center; width: 58px; height: 58px; border-radius: 17px; background: color-mix(in srgb, var(--pkh-brand) 9%, transparent); color: var(--pkh-brand); }
.pkh-placeholder-title { margin: 2px 0 0; font-size: 17px; font-weight: 650; }
.pkh-placeholder-desc { max-width: 520px; margin: 0; font-size: 12.5px; line-height: 1.7; color: var(--pkh-text2); }
.pkh-placeholder-notice { display: flex; align-items: flex-start; gap: 6px; max-width: 520px; padding: 8px 12px; border-radius: 8px; background: var(--pkh-layer1); color: var(--pkh-text2); font-size: 11.5px; line-height: 1.55; text-align: left; }
.pkh-placeholder-notice svg { flex: none; margin-top: 1px; color: var(--pkh-caption); }
.pkh-placeholder-available { width: 100%; max-width: 520px; margin-top: 12px; padding-top: 14px; border-top: 1px dashed var(--pkh-border1); }
.pkh-placeholder-available-title { display: block; margin-bottom: 2px; font-size: 12px; font-weight: 600; }
.pkh-placeholder-available .pkh-form-actions { justify-content: center; margin-top: 10px; }

/* ---------- modal / dialogs ---------- */
.pkh-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--pkh-overlay);
}
.pkh-modal {
  display: flex;
  flex-direction: column;
  width: min(480px, 100%);
  max-height: min(86vh, 720px);
  border: 1px solid var(--pkh-border2);
  border-radius: 14px;
  background: var(--pkh-bg);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.28);
  outline: none;
}
.pkh-modal-wide { width: min(600px, 100%); }
.pkh-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex: none; padding: 14px 12px 8px 18px; }
.pkh-modal-title { margin: 0; font-size: 15px; font-weight: 650; line-height: 1.4; }
.pkh-modal-body { display: flex; flex-direction: column; gap: 10px; min-height: 0; padding: 4px 18px 12px; overflow-y: auto; scrollbar-width: thin; }
.pkh-modal-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; flex: none; padding: 10px 18px 16px; }
.pkh-modal-text { margin: 0; font-size: 12.5px; line-height: 1.65; color: var(--pkh-text2); }
.pkh-modal-error { display: flex; flex-direction: column; gap: 6px; margin-top: 2px; }

/* ---------- import dialog ---------- */
.pkh-dropzone {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 16px;
  border: 1.5px dashed var(--pkh-border3);
  border-radius: 12px;
  background: var(--pkh-layer1);
  text-align: center;
  transition: border-color 0.12s ease, background 0.12s ease;
}
.pkh-dropzone[data-drag="true"] { border-color: var(--pkh-brand); background: color-mix(in srgb, var(--pkh-brand) 7%, var(--pkh-layer1)); }
.pkh-dropzone[data-disabled="true"] { opacity: 0.65; }
.pkh-dropzone-icon { display: inline-flex; color: var(--pkh-brand); }
.pkh-dropzone-text { margin: 0; font-size: 12px; color: var(--pkh-text2); }
.pkh-import-target { display: flex; flex-direction: column; gap: 4px; }
.pkh-import-limits { margin-top: -2px; }
.pkh-import-rejections { display: flex; flex-direction: column; gap: 4px; }
.pkh-import-reject-list { display: flex; flex-direction: column; gap: 2px; margin: 0; padding: 0; list-style: none; font-size: 11.5px; }
.pkh-import-reject-name { color: var(--pkh-text2); overflow-wrap: anywhere; }
.pkh-import-reject-reason { margin-left: 6px; color: var(--pkh-error); }
.pkh-import-queue { display: flex; flex-direction: column; gap: 6px; }
.pkh-import-queue-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 11.5px; color: var(--pkh-caption); }
.pkh-import-queue-title { font-weight: 500; color: var(--pkh-text2); }
.pkh-progress { height: 5px; overflow: hidden; border-radius: 999px; background: var(--pkh-layer3); }
.pkh-progress-fill { height: 100%; border-radius: 999px; background: var(--pkh-brand); transition: width 0.2s ease; }
.pkh-import-list { display: flex; flex-direction: column; margin: 0; padding: 0; list-style: none; }
.pkh-import-item { display: flex; align-items: flex-start; gap: 8px; padding: 6px 2px; border-bottom: 1px dashed var(--pkh-border1); }
.pkh-import-item:last-child { border-bottom: 0; }
.pkh-import-item-tile { flex: none; }
.pkh-import-item-main { display: flex; flex-direction: column; flex: 1; gap: 1px; min-width: 0; }
.pkh-import-item-name { font-size: 12px; font-weight: 500; overflow-wrap: anywhere; }
.pkh-import-item-meta { font-size: 10.5px; color: var(--pkh-caption); overflow-wrap: anywhere; }
.pkh-import-item-message { font-size: 11px; color: var(--pkh-text2); overflow-wrap: anywhere; }
.pkh-import-status { display: inline-flex; align-items: center; gap: 4px; flex: none; padding-top: 2px; color: var(--pkh-caption); font-size: 10.5px; white-space: nowrap; }
.pkh-import-status-ok { color: var(--pkh-success); }
.pkh-import-status-busy { color: var(--pkh-brand-text); }
.pkh-import-status-warn { color: var(--pkh-warn); }
.pkh-import-status-error { color: var(--pkh-error); }
.pkh-import-running { display: inline-flex; align-items: center; gap: 6px; margin-right: auto; color: var(--pkh-text2); font-size: 12px; }
.pkh-import-progress-text { font-size: 11.5px; color: var(--pkh-caption); }
.pkh-import-summary { margin-top: 2px; }

/* ---------- toasts ---------- */
.pkh-toasts {
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 120;
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: min(360px, calc(100% - 32px));
  pointer-events: none;
}
.pkh-toast {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px 9px 12px;
  border: 1px solid var(--pkh-border2);
  border-radius: 10px;
  background: var(--pkh-layer2);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.16);
  color: var(--pkh-text);
  font-size: 12px;
  line-height: 1.5;
  pointer-events: auto;
  animation: pkh-toast-in 0.16s ease-out;
}
@keyframes pkh-toast-in { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
.pkh-toast-icon { display: inline-flex; flex: none; margin-top: 2px; color: var(--pkh-brand); }
.pkh-toast-success .pkh-toast-icon { color: var(--pkh-success); }
.pkh-toast-warn .pkh-toast-icon { color: var(--pkh-warn); }
.pkh-toast-error .pkh-toast-icon { color: var(--pkh-error); }
.pkh-toast-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.pkh-toast-x { display: inline-flex; align-items: center; justify-content: center; flex: none; padding: 2px; border: 0; border-radius: 4px; background: transparent; color: var(--pkh-caption); cursor: pointer; }
.pkh-toast-x:hover { background: var(--pkh-hover); color: var(--pkh-text); }

/* ---------- responsive tweaks ---------- */
@media (max-width: 767px) {
  .pkh-page { padding: 14px 12px 28px; }
  .pkh-h1 { font-size: 18px; }
  .pkh-page-head { margin-bottom: 12px; }
  .pkh-stat-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .pkh-stat-value { font-size: 21px; }
  .pkh-filter { flex: 1 1 130px; }
  .pkh-filter-actions { margin-left: 0; }
  .pkh-date-input { width: 100%; }
  .pkh-learning-card { flex-wrap: wrap; }
  .pkh-learning-soon { margin-left: auto; }
  .pkh-modal-backdrop { align-items: flex-end; padding: 10px; }
  .pkh-modal { width: 100%; max-height: 90vh; border-radius: 14px 14px 10px 10px; }
  .pkh-modal-wide { width: 100%; }
  .pkh-modal-head { padding: 12px 8px 6px 14px; }
  .pkh-modal-body { padding: 4px 14px 10px; }
  .pkh-modal-foot { padding: 10px 14px 14px; }
  .pkh-toasts { right: 10px; bottom: 10px; left: 10px; width: auto; }
  .pkh-doc-row { flex-wrap: wrap; }
  .pkh-doc-row-side { flex-direction: row; flex-basis: 100%; align-items: center; justify-content: flex-start; gap: 8px; padding-left: 44px; text-align: left; }
  .pkh-detail-body { padding: 14px 12px 26px; }
  .pkh-tag-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  .pkh-placeholder { padding: 24px 14px; }
  .pkh-toolbar-top { gap: 8px; }
}
@media (max-width: 480px) {
  .pkh-page-head { flex-direction: column; align-items: stretch; }
  .pkh-page-actions { justify-content: flex-start; }
  .pkh-quick-form .pkh-btn { flex: 1 1 100%; }
  .pkh-stat-card { padding: 10px 12px; }
  .pkh-doc-row { padding: 9px 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .pkh-root *, .pkh-root *::before, .pkh-root *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }
}
`;
