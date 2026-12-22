import { describe, expect, it } from 'vitest';
import { iosBrowser } from './install-guide';

const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';

describe('iosBrowser', () => {
  it('tells Safari on iPhone from iPad', () => {
    expect(iosBrowser(`${iphone} Version/18.5 Mobile/15E148 Safari/604.1`)).toBe('safari-iphone');
    expect(
      iosBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15'),
    ).toBe('safari-ipad');
  });
  it('knows other browsers, which keep Share elsewhere', () => {
    expect(iosBrowser(`${iphone} CriOS/138.0 Mobile/15E148 Safari/604.1`)).toBe('other-browser');
    expect(iosBrowser(`${iphone} EdgiOS/138.0 Version/18.0 Mobile/15E148 Safari/604.1`)).toBe('other-browser');
  });
  it('knows a page opened inside another app, where installing is impossible', () => {
    expect(iosBrowser(`${iphone} Mobile/15E148`)).toBe('in-app');
    expect(iosBrowser(`${iphone} GSA/300.0 Mobile/15E148 Safari/604.1`)).toBe('in-app');
  });
});
