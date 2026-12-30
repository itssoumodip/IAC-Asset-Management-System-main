import { describe, expect, it } from 'vitest';
import { defaultCatalogColumns, savedCatalogColumns } from './Assets';

const old = ['asset', 'manufacturer', 'category', 'assetType', 'departmentId', 'holderId', 'status', 'model', 'serialNumber', 'locationId', 'verified'];
const columns = (saved: Record<string, unknown>) =>
  savedCatalogColumns((key) => {
    const value = saved[key];
    return value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value);
  });

describe('saved catalog columns', () => {
  it('gives the standard view when nothing, or something unreadable, is saved', () => {
    expect(columns({})).toEqual(defaultCatalogColumns);
    expect(columns({ 'asset-catalog-columns-v3': '{broken' })).toEqual(defaultCatalogColumns);
  });
  it('treats the old standard list, which was saved on every visit, as never chosen', () => {
    expect(columns({ 'asset-catalog-columns-v3': old })).toEqual(defaultCatalogColumns);
    expect(columns({ 'asset-catalog-columns-v2': old.slice(0, -1) })).toEqual(defaultCatalogColumns);
  });
  it('keeps every other saved list as it is', () => {
    for (const list of [old.slice(0, -1), [...old, 'barcode'], ['asset', 'model'], []])
      expect(columns({ 'asset-catalog-columns-v3': list })).toEqual(list);
    expect(columns({ 'asset-catalog-columns-v2': ['asset', 'model'] })).toEqual(['asset', 'model', 'verified']);
  });
  it('keeps the old list when somebody picks it now', () => {
    expect(columns({ 'asset-catalog-columns-v4': old, 'asset-catalog-columns-v3': ['asset'] })).toEqual(old);
  });
});
