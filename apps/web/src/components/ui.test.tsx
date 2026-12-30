import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MouseEvent } from 'react';
import { cardLabel, isBlankCell, markCardCell, useRowOpen } from './ui';

const navigate = vi.fn();
vi.mock('react-router-dom', async (original) => ({
  ...(await original<typeof import('react-router-dom')>()),
  useNavigate: () => navigate,
}));

// The tests run without a browser, so rows and cells are small stand-ins.
let openRow: ReturnType<typeof useRowOpen>;
function Probe() {
  openRow = useRowOpen();
  return null;
}

describe('useRowOpen', () => {
  const open = vi.fn();
  let selected = '';
  beforeEach(() => {
    navigate.mockClear();
    open.mockClear();
    selected = '';
    vi.stubGlobal('window', { open, getSelection: () => ({ toString: () => selected }) });
    renderToStaticMarkup(<Probe />);
  });
  const inside = {};
  const outside = {};
  /** Clicks a row; `control` is what target.closest() finds. */
  const click = (options: { control?: object; target?: object; ctrlKey?: boolean; metaKey?: boolean } = {}) => {
    const target = options.target ?? inside;
    Object.assign(target, { closest: () => options.control ?? null });
    openRow('/people/1').onClick({
      ctrlKey: false,
      metaKey: false,
      ...options,
      target,
      currentTarget: { contains: (el: object) => el !== outside },
    } as unknown as MouseEvent);
  };

  it('opens the page from anywhere in the row', () => {
    expect(openRow('/people/1').className).toBe('cursor-pointer');
    click();
    expect(navigate).toHaveBeenCalledWith('/people/1');
  });
  it('leaves controls, selected text and pop-ups outside the row alone', () => {
    click({ control: {} });
    click({ target: outside });
    selected = 'IAC-IT-000123';
    click();
    expect(navigate).not.toHaveBeenCalled();
  });
  it.each(['defaultPrevented', 'shiftKey', 'altKey'])('does nothing with %s', (key) => {
    click({ [key]: true });
    expect(navigate).not.toHaveBeenCalled();
  });
  it('still opens when the only control found is around the table', () => {
    click({ control: outside });
    expect(navigate).toHaveBeenCalledOnce();
  });
  it.each(['ctrlKey', 'metaKey'])('opens a new tab with %s', (key) => {
    click({ [key]: true });
    expect(open).toHaveBeenCalledWith('/people/1', '_blank', 'noopener');
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe('phone card marking', () => {
  const cell = (textContent: string, attributes: Record<string, string> = {}, control = false) => {
    const attrs = new Map(Object.entries(attributes));
    return {
      textContent,
      attrs,
      querySelector: () => (control ? {} : null),
      hasAttribute: (name: string) => attrs.has(name),
      getAttribute: (name: string) => attrs.get(name) ?? null,
      setAttribute: (name: string, value: string) => attrs.set(name, value),
      toggleAttribute: (name: string, on: boolean) => (on ? attrs.set(name, '') : attrs.delete(name)),
    };
  };
  const mark = (c: ReturnType<typeof cell>, index: number, headings: string[]) =>
    markCardCell(c as unknown as Element, index, headings);

  it('gives button columns no heading', () => {
    expect(['Actions', 'Action', 'Open', ' '].map(cardLabel)).toEqual(['', '', '', '']);
    expect(cardLabel('Opened')).toBe('Opened');
  });
  it('knows a blank cell from a real value or a control', () => {
    const blank = (text: string, control = false) =>
      isBlankCell(cell(text, {}, control) as unknown as Element);
    expect(['', ' \n', '—', '-', '–'].every((text) => blank(text))).toBe(true);
    expect(blank('0')).toBe(false);
    expect(blank('-5')).toBe(false);
    expect(blank('', true)).toBe(false);
  });
  it('marks a blank cell, and clears the mark when it gets a value', () => {
    const c = cell('—');
    mark(c, 1, ['Asset', 'Brand']);
    expect(c.attrs.has('data-empty')).toBe(true);
    expect(c.attrs.get('data-label')).toBe('Brand');
    c.textContent = 'Dell';
    mark(c, 1, ['Asset', 'Brand']);
    expect(c.attrs.has('data-empty')).toBe(false);
  });
  it('never marks the first cell, and keeps the label a page set', () => {
    const first = cell('—');
    mark(first, 0, ['Asset']);
    expect(first.attrs.has('data-empty')).toBe(false);
    const own = cell('x', { 'data-label': 'Decision' });
    mark(own, 1, ['Asset', 'Actions']);
    expect(own.attrs.get('data-label')).toBe('Decision');
  });
});
