const CSS = `
:host {
  --zkpay-bg: #ffffff;
  --zkpay-surface: #f7f7f8;
  --zkpay-fg: #09090b;
  --zkpay-muted: #52525b;
  --zkpay-border: #e4e4e7;
  --zkpay-primary: #18181b;
  --zkpay-primary-fg: #fafafa;
  --zkpay-success: #15803d;
  --zkpay-success-bg: #dcfce7;
  --zkpay-warning: #a16207;
  --zkpay-warning-bg: #fef9c3;
  --zkpay-danger: #b91c1c;
  --zkpay-danger-bg: #fee2e2;
  --zkpay-radius: 14px;
  --zkpay-font: ui-sans-serif, system-ui, -apple-system, sans-serif;
  display: block;
  font-family: var(--zkpay-font);
  color: var(--zkpay-fg);
}
:host([theme="dark"]) {
  --zkpay-bg: #0f0f12;
  --zkpay-surface: #18181d;
  --zkpay-fg: #f4f4f5;
  --zkpay-muted: #a1a1aa;
  --zkpay-border: #27272a;
  --zkpay-primary: #f4f4f5;
  --zkpay-primary-fg: #09090b;
  --zkpay-success: #4ade80;
  --zkpay-success-bg: rgba(21,128,61,0.22);
  --zkpay-warning: #facc15;
  --zkpay-warning-bg: rgba(161,98,7,0.22);
  --zkpay-danger: #f87171;
  --zkpay-danger-bg: rgba(185,28,28,0.22);
}
@media (prefers-color-scheme: dark) {
  :host([theme="auto"]), :host(:not([theme])) {
    --zkpay-bg: #0f0f12;
    --zkpay-surface: #18181d;
    --zkpay-fg: #f4f4f5;
    --zkpay-muted: #a1a1aa;
    --zkpay-border: #27272a;
    --zkpay-primary: #f4f4f5;
    --zkpay-primary-fg: #09090b;
    --zkpay-success: #4ade80;
    --zkpay-success-bg: rgba(21,128,61,0.22);
    --zkpay-warning: #facc15;
    --zkpay-warning-bg: rgba(161,98,7,0.22);
    --zkpay-danger: #f87171;
    --zkpay-danger-bg: rgba(185,28,28,0.22);
  }
}
* { box-sizing: border-box; }
.card {
  background: var(--zkpay-bg);
  border: 1px solid var(--zkpay-border);
  border-radius: var(--zkpay-radius);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.tab {
  appearance: none;
  border: 1px solid var(--zkpay-border);
  background: var(--zkpay-surface);
  color: var(--zkpay-muted);
  border-radius: 999px;
  padding: 6px 12px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.tab[aria-pressed="true"] {
  background: var(--zkpay-primary);
  color: var(--zkpay-primary-fg);
  border-color: var(--zkpay-primary);
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  background: var(--zkpay-surface);
  border: 1px solid var(--zkpay-border);
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--zkpay-muted);
}
.dot.live { background: var(--zkpay-success); }
.dot.confirming { background: var(--zkpay-warning); }
.body {
  display: grid;
  grid-template-columns: 140px minmax(0, 1fr);
  gap: 16px;
  align-items: center;
}
@media (max-width: 480px) {
  .body { grid-template-columns: 1fr; }
  .qr { max-width: 168px; margin: 0 auto; }
}
.qr {
  width: 100%;
  aspect-ratio: 1;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid var(--zkpay-border);
  background: #ffffff;
}
.qr svg { display: block; width: 100%; height: 100%; }
.addr-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.label { font-size: 12px; font-weight: 500; color: var(--zkpay-muted); margin: 0; }
.address {
  margin: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  line-height: 1.6;
  background: var(--zkpay-surface);
  border: 1px solid var(--zkpay-border);
  border-radius: 10px;
  padding: 10px 12px;
  overflow-wrap: anywhere;
}
.mark {
  background: color-mix(in srgb, var(--zkpay-primary) 12%, transparent);
  border-bottom: 2px solid var(--zkpay-primary);
  border-radius: 3px;
  padding: 0 2px;
  font-weight: 700;
}
.row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.btn {
  appearance: none;
  border: 1px solid var(--zkpay-primary);
  background: var(--zkpay-primary);
  color: var(--zkpay-primary-fg);
  border-radius: 10px;
  padding: 9px 14px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 40px;
}
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn.outline {
  background: transparent;
  color: var(--zkpay-fg);
  border-color: var(--zkpay-border);
}
.link {
  color: var(--zkpay-fg);
  font-size: 13px;
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 3px;
}
.note { margin: 0; font-size: 12px; color: var(--zkpay-muted); }
.error {
  border-radius: 10px;
  background: var(--zkpay-danger-bg);
  color: var(--zkpay-danger);
  padding: 12px;
  font-size: 13px;
  font-weight: 500;
}
.transfers {
  border-top: 1px solid var(--zkpay-border);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.transfers:empty { display: none; }
.tx {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--zkpay-surface);
}
.pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
}
.pill.ok { background: var(--zkpay-success-bg); color: var(--zkpay-success); }
.pill.pending { background: var(--zkpay-warning-bg); color: var(--zkpay-warning); }
dialog {
  border: 1px solid var(--zkpay-border);
  border-radius: var(--zkpay-radius);
  background: var(--zkpay-bg);
  color: var(--zkpay-fg);
  padding: 18px;
  max-width: 380px;
  width: calc(100% - 32px);
}
dialog::backdrop { background: rgba(0, 0, 0, 0.45); }
.dialog-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 12px;
}
.dialog-title { font-size: 16px; font-weight: 600; margin: 0; }
.opt-list { display: flex; flex-direction: column; gap: 8px; }
.opt {
  appearance: none;
  width: 100%;
  text-align: start;
  border: 1px solid var(--zkpay-border);
  background: var(--zkpay-surface);
  color: var(--zkpay-fg);
  border-radius: 10px;
  padding: 12px;
  font: inherit;
  cursor: pointer;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.opt strong { font-size: 14px; }
.opt span { font-size: 12px; color: var(--zkpay-muted); }
`;

let sharedSheet: CSSStyleSheet | undefined;

function getSheet(): CSSStyleSheet {
  if (sharedSheet === undefined) {
    sharedSheet = new CSSStyleSheet();
    sharedSheet.replaceSync(CSS);
  }
  return sharedSheet;
}

/** A `<style>` element would need `'unsafe-inline'` in the Content Security Policy of the page. */
export function applyStyles(root: ShadowRoot): void {
  root.adoptedStyleSheets = [getSheet()];
}
