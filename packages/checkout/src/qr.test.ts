import { encode } from 'uqr';
import { describe, expect, it } from 'vitest';
import { renderQrSvg } from './qr.js';

/** The squares that the image paints dark, row by row. */
function readSquares(svg: string): boolean[][] {
  const size = Number(/viewBox="0 0 (\d+) /.exec(svg)?.[1]);
  const rows = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  for (const [, x, y, width] of svg.matchAll(/M(\d+) (\d+)h(\d+)v1H\1z/g)) {
    rows[Number(y)]?.fill(true, Number(x), Number(x) + Number(width));
  }
  return rows;
}

describe('renderQrSvg', () => {
  it('paints the dark squares of the code and no others', () => {
    const address = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

    expect(readSquares(renderQrSvg(address, { label: 'QR' }))).toEqual(
      encode(address, { ecc: 'M', border: 2 }).data,
    );
  });

  it('names the image for a screen reader, and escapes the name', () => {
    const svg = renderQrSvg('0x1111', { label: `"><script>'&` });

    expect(svg).toContain('role="img" aria-label="&quot;&gt;&lt;script&gt;&#39;&amp;"');
  });

  it('puts the border on both sides, 2 wide by default', () => {
    const sizeOf = (svg: string) => Number(/viewBox="0 0 (\d+) \1"/.exec(svg)?.[1]);
    const narrow = renderQrSvg('0x1111', { label: 'QR' });
    const wide = renderQrSvg('0x1111', { label: 'QR', border: 4 });

    expect(sizeOf(wide) - sizeOf(narrow)).toBe(4);
  });
});
