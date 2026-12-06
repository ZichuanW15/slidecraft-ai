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

test('unrelated PPTX cannot silently open as a fully editable SlideCraft deck', async () => {
  const zip = new JSZip();
  zip.file('ppt/presentation.xml', '<presentation/>');
  const file = new Blob([await zip.generateAsync({ type: 'uint8array' })]);
  await assert.rejects(importDeckFile(file, JSZip), /可编辑数据/);
});
