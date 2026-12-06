import test from 'node:test';
import assert from 'node:assert/strict';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import { normalizeSlides } from '../bundle/presentation.mjs';
import { createDeckFile, importDeckFile } from '../bundle/deck-file.mjs';

test('AI composition becomes a real PPTX before it is imported into the editor', async () => {
  const slides = normalizeSlides({ slides: [{ title: 'Cover', bullets: ['Point one'], layout: 'cover' }] });
  slides[0].backgroundColor = 'C62828';
  slides[0].elements.push({ id: 'extra', type: 'text', text: 'Editable', x: .2, y: .6, w: .4, h: .1, fontSize: 22, role: 'custom' });
  const file = await createDeckFile(PptxGenJS, JSZip, slides, 'anna');
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  assert.ok(zip.file('ppt/presentation.xml'));
  assert.match(await zip.file('ppt/slides/slide1.xml').async('string'), /Editable/);
  const imported = await importDeckFile(file, JSZip);
  assert.deepEqual(imported, { slides, theme: 'anna' });
});

test('invalid PPTX without slides is rejected', async () => {
  const zip = new JSZip();
  zip.file('ppt/presentation.xml', '<presentation/>');
  const file = new Blob([await zip.generateAsync({ type: 'uint8array' })]);
  await assert.rejects(importDeckFile(file, JSZip), /没有可导入的页面/);
});

test('external PPTX imports positioned text and image as editable elements', async () => {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  const slide = pptx.addSlide();
  slide.addText('External title', { x: 1, y: .7, w: 6, h: .6, fontSize: 28 });
  slide.addText('Body beside image', { x: 1, y: 2, w: 5, h: 1 });
  slide.addImage({ data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lFoAAAAASUVORK5CYII=', x: 8, y: 2, w: 2, h: 2 });
  const file = await pptx.write({ outputType: 'blob' });
  const imported = await importDeckFile(file, JSZip);
  assert.equal(imported.slides[0].layout, 'freeform');
  assert.equal(imported.slides[0].title, 'External title');
  assert.ok(imported.slides[0].elements.some(element => element.type === 'text' && element.text === 'Body beside image'));
  assert.ok(imported.slides[0].elements.some(element => element.type === 'image' && element.data.startsWith('data:image/png;base64,')));
  const roundTrip = await createDeckFile(PptxGenJS, JSZip, imported.slides, imported.theme);
  const reopened = await importDeckFile(roundTrip, JSZip);
  assert.deepEqual(reopened.slides, imported.slides);
});
