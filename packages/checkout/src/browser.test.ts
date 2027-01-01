// @vitest-environment happy-dom
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as browserBuild from './browser.js';

describe('the browser build', () => {
  it('registers the elements and offers the functions to a page without a bundler', () => {
    expect(customElements.get('zkpay-channel')).toBe(browserBuild.ZkpayChannelElement);
    expect(customElements.get('zkpay-pay-button')).toBe(browserBuild.ZkpayPayButtonElement);
    expect(globalThis).toMatchObject({
      zkpayCheckout: {
        openZkpayCheckout: browserBuild.openZkpayCheckout,
        watchZkpayPayment: browserBuild.watchZkpayPayment,
        registerZkpayElements: browserBuild.registerZkpayElements,
      },
    });
  });

  it('leaves the elements alone when the page registers them again', () => {
    browserBuild.registerZkpayElements();

    expect(customElements.get('zkpay-channel')).toBe(browserBuild.ZkpayChannelElement);
  });

  describe('in an app with a bundler', () => {
    let app: string;

    const bundle = (contents: string): string => {
      const { outputFiles } = buildSync({
        stdin: { contents, resolveDir: app },
        bundle: true,
        format: 'esm',
        logLevel: 'silent',
        write: false,
      });
      return outputFiles.map(({ text }) => text).join('');
    };

    beforeAll(() => {
      app = mkdtempSync(path.join(tmpdir(), 'zkpay-checkout-'));
      const installed = path.join(app, 'node_modules', '@zkpay', 'checkout');
      mkdirSync(path.join(installed, 'dist'), { recursive: true });
      const manifest = path.join(import.meta.dirname, '..', 'package.json');
      copyFileSync(manifest, path.join(installed, 'package.json'));
      for (const name of ['browser', 'index']) {
        writeFileSync(path.join(installed, 'dist', `${name}.js`), `console.log('${name} runs');`);
      }
    });

    afterAll(() => {
      rmSync(app, { recursive: true, force: true });
    });

    it('runs when it is imported for its effect', () => {
      expect(bundle("import '@zkpay/checkout/browser';")).toContain('browser runs');
    });

    it('costs nothing in an app that uses nothing of the main entry', () => {
      expect(bundle("import '@zkpay/checkout';")).not.toContain('index runs');
    });
  });
});
