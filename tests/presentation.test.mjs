import test from 'node:test';
import assert from 'node:assert/strict';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import vm from 'node:vm';
import fs from 'node:fs';
import { normalizeSlides, createPresentation, LAYOUTS, THEMES } from '../bundle/presentation.mjs';

test('rejects malformed or unexpected AI output', () => {
  assert.throws(() => normalizeSlides({ slides: [] }, 2));
  assert.throws(() => normalizeSlides({ slides: [{ title: 'A', bullets: [] }, { title: 'B', bullets: [] }] }, 3));
  assert.throws(() => normalizeSlides({ slides: [{ title: 'A', bullets: ['x'.repeat(241)] }, { title: 'B', bullets: [] }] }, 2));
});

test('bundled browser build can generate a downloadable blob', async () => {
  const context = { console, Blob, ArrayBuffer, Uint8Array, TextEncoder, TextDecoder, setTimeout, clearTimeout };
  context.window = context; context.self = context; context.global = context;
  vm.runInNewContext(fs.readFileSync(new URL('../bundle/vendor/pptxgen.bundle.js', import.meta.url), 'utf8'), context);
  assert.equal(typeof context.PptxGenJS, 'function');
  const pptx = createPresentation(context.PptxGenJS, [{ title: 'Browser', bullets: ['Editable'], layout: 'cover' }]);
  const blob = await pptx.write({ outputType: 'blob' });
  assert.equal(blob.type, 'application/zip');
  assert.ok(blob.size > 1000);
});

test('normalizes every layout and exports editable slide text', async () => {
  const slides = normalizeSlides({ slides: LAYOUTS.map((layout, index) => ({ title: `Title ${index}`, bullets: [`Point ${index}`, 'More detail'], layout })) }, 6);
  for (const theme of Object.keys(THEMES)) {
    const pptx = createPresentation(PptxGenJS, slides, theme);
    const bytes = await pptx.write({ outputType: 'nodebuffer' });
    const zip = await JSZip.loadAsync(bytes);
    const xml = Object.keys(zip.files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path)).sort();
    assert.equal(xml.length, 6);
    for (let index = 0; index < xml.length; index++) {
      const content = await zip.files[xml[index]].async('string');
      assert.match(content, new RegExp(`Title ${index}`));
      assert.match(content, new RegExp(`Point ${index}`));
    }
  }
});
