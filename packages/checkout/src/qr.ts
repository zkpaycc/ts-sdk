import { encode } from 'uqr';
import { escapeHtml } from './html.js';

function rowToPath(row: readonly boolean[], y: number): string {
  let path = '';
  let start = 0;
  while (start < row.length) {
    let end = start;
    while (row[end] === true) end += 1;
    if (end > start) {
      path += `M${String(start)} ${String(y)}h${String(end - start)}v1H${String(start)}z`;
    }
    start = end + 1;
  }
  return path;
}

export function renderQrSvg(
  payload: string,
  options: { readonly label: string; readonly ecc?: 'L' | 'M' | 'H'; readonly border?: number },
): string {
  const { data, size } = encode(payload, {
    ecc: options.ecc ?? 'M',
    border: options.border ?? 2,
  });
  const path = data.map(rowToPath).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(size)} ${String(size)}" role="img" aria-label="${escapeHtml(options.label)}" shape-rendering="crispEdges"><rect width="${String(size)}" height="${String(size)}" fill="#ffffff"/><path d="${path}" fill="#0a0a0a"/></svg>`;
}
