import { describe, expect, it } from 'vitest';
import { renderQrSvg } from './qr.js';

describe('renderQrSvg', () => {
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
