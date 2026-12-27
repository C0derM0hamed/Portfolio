import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sectionOrder, whatsappLink, withDefaults, SECTION_IDS } from '../assets/js/defaults.js';
import { validateSiteShape, SECTION_NAMES, SECTIONS, getAt } from '../admin/schema.js';

const old = JSON.parse(fs.readFileSync(new URL('../content/site.json', import.meta.url)));

test('new sections take their default place inside an older saved order', () => {
  assert.deepEqual(sectionOrder(['about', 'ribbons', 'services', 'work', 'videos', 'clients', 'contact']), SECTION_IDS);
  assert.deepEqual(sectionOrder(['contact', 'clients', 'nope', 'clients']).slice(-3), ['videos', 'partners', 'clients']);
  assert.deepEqual(Object.keys(SECTION_NAMES), SECTION_IDS);
});

test('withDefaults keeps saved values, does not touch its input and is stable', () => {
  const before = JSON.stringify(old), full = withDefaults(old);
  assert.equal(JSON.stringify(old), before);
  assert.equal(JSON.stringify(withDefaults(full)), JSON.stringify(full));
  assert.equal(full.hero.hello, old.hero.hello);
  assert.equal(full.theme.altTitle, old.theme.altAccent);
  assert.deepEqual(validateSiteShape(full), []);
  assert.deepEqual(validateSiteShape(old), []);
  assert.deepEqual(withDefaults({ ...old, footer: { ...old.footer, socials: [] } }).footer.socials, []);
  for (const field of SECTIONS.flatMap((s) => s.fields)) assert.notEqual(getAt(full, field.key), undefined, field.key);
});

test('whatsappLink accepts the usual ways of writing a number', () => {
  assert.equal(whatsappLink('+972 59-123 4567'), 'https://wa.me/972591234567');
  assert.equal(whatsappLink('00٩٧٢٥٩١٢٣٤٥٦٧', 'مرحبا'), 'https://wa.me/972591234567?text=%D9%85%D8%B1%D8%AD%D8%A8%D8%A7');
  assert.equal(whatsappLink(''), '');
});
