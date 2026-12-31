import { describe, expect, it } from 'vitest';
import { renderQrSvg } from './qr.js';

describe('renderQrSvg', () => {
  it('names the image for a screen reader, and escapes the name', () => {
    const svg = renderQrSvg('0x1111', { label: `"><script>'&` });

    expect(svg).toContain('role="img" aria-label="&quot;&gt;&lt;script&gt;&#39;&amp;"');
  });

  it('leaves the border empty', () => {
    const [size] = [/viewBox="0 0 (\d+) \1"/.exec(renderQrSvg('0x1111', { label: 'QR' }))?.[1]];
    const [wide] = [
      /viewBox="0 0 (\d+) \1"/.exec(renderQrSvg('0x1111', { label: 'QR', border: 4 }))?.[1],
    ];

    expect(Number(wide) - Number(size)).toBe(4);
  });
});
