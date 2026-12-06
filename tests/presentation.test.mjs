import test from 'node:test';
import assert from 'node:assert/strict';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import vm from 'node:vm';
import fs from 'node:fs';
import { normalizeSlides, syncElements, createPresentation, LAYOUTS, THEMES, hasImageCaptionCard } from '../bundle/presentation.mjs';

test('rejects malformed or unexpected AI output', () => {
  assert.throws(() => normalizeSlides({ slides: [] }));
  assert.throws(() => normalizeSlides({ slides: [{ title: 'A', bullets: ['x'.repeat(241)] }, { title: 'B', bullets: [] }] }, 2));
});

test('accepts a one-page deck and more than twelve pages', async () => {
  const single = normalizeSlides({ slides: [{ title: 'One page', bullets: ['Only point'] }] });
  assert.equal(single.length, 1);
  assert.equal(single[0].layout, 'cover');
  assert.equal(single[0].elements.find(element => element.id === 'title').text, 'One page');
  assert.equal(single[0].elements.find(element => element.id === 'bullet-0').text, 'Only point');
  const zip = await JSZip.loadAsync(await createPresentation(PptxGenJS, single).write({ outputType: 'nodebuffer' }));
  assert.equal(Object.keys(zip.files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path)).length, 1);
  assert.equal(normalizeSlides({ slides: Array.from({ length: 13 }, (_, n) => ({ title: `Page ${n + 1}`, bullets: [] })) }).length, 13);
});

test('image-first AI pages without bullets remain editable', () => {
  const slides = normalizeSlides({ slides: [
    { title: 'Illustrated cover', imagePrompt: 'A bright workspace', images: [{ prompt: 'A bright workspace' }] },
    { heading: 'Key ideas', points: [{ text: 'First insight' }, { text: 'Second insight' }] }
  ] });
  assert.deepEqual(slides[0].bullets, []);
  assert.equal(slides[0].elements.find(element => element.role === 'title').text, 'Illustrated cover');
  assert.deepEqual(slides[1].bullets, ['First insight', 'Second insight']);
  assert.throws(() => normalizeSlides({ slides: [{ title: 'Bad', bullets: [{ missing: true }] }] }), /要点格式无效/);
});

test('free-positioned text and image are included in editable PPTX', async () => {
  const slides = normalizeSlides({ slides: [{ title: 'First', bullets: ['Move me'] }, { title: 'Last', bullets: [] }] }, 2);
  slides.forEach(slide => syncElements(slide, true));
  slides[0].elements.find(x => x.id === 'bullet-0').x = .42;
  slides[0].elements.push({ id: 'custom-text', type: 'text', text: 'Added text', x: .25, y: .5, w: .35, h: .1, fontSize: 20, role: 'custom' });
  slides[0].elements.push({ id: 'custom-image', type: 'image', data: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9l9kAAAAAASUVORK5CYII=', x: .65, y: .4, w: .2, h: .2, role: 'custom' });
  const pptx = createPresentation(PptxGenJS, slides);
  const zip = await JSZip.loadAsync(await pptx.write({ outputType: 'nodebuffer' }));
  const xml = await zip.files['ppt/slides/slide1.xml'].async('string');
  assert.match(xml, /Added text/);
  assert.match(xml, /Move me/);
  assert.match(xml, /<a:blip/);
  assert.ok(Object.keys(zip.files).some(x => x.startsWith('ppt/media/')));
});

test('custom background is exported on the requested slide', async () => {
  const slides = normalizeSlides({ slides: [{ title: 'Red cover', bullets: [] }, { title: 'Normal', bullets: [] }] }, 2);
  slides.forEach(slide => syncElements(slide, true));
  slides[0].backgroundColor = 'C62828';
  const zip = await JSZip.loadAsync(await createPresentation(PptxGenJS, slides).write({ outputType: 'nodebuffer' }));
  const first = await zip.files['ppt/slides/slide1.xml'].async('string');
  const second = await zip.files['ppt/slides/slide2.xml'].async('string');
  assert.match(first, /C62828/);
  assert.doesNotMatch(second, /C62828/);
});

test('uploaded image is rendered into generated PPTX as background and movable picture', async () => {
  const data = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9l9kAAAAAASUVORK5CYII=';
  const source = [{ name: 'cover.png', mime: 'image/png', data }];
  const slides = normalizeSlides({ slides: [{ title: 'Picture cover', bullets: ['Text'], backgroundImageSource: 0, images: [{ sourceIndex: 0, x: .5, y: .5, w: .2, h: .2 }] }] }, source);
  const zip = await JSZip.loadAsync(await createPresentation(PptxGenJS, slides).write({ outputType: 'nodebuffer' }));
  const xml = await zip.files['ppt/slides/slide1.xml'].async('string');
  assert.equal((xml.match(/<a:blip /g) || []).length, 2);
  assert.match(xml, /Picture cover/);
  assert.equal(hasImageCaptionCard(slides[0], slides[0].elements.find(element => element.role === 'bullet')), true);
  assert.match(xml, /171717/);
  assert.ok(Object.keys(zip.files).some(path => path.startsWith('ppt/media/')));
  assert.throws(() => normalizeSlides({ slides: [{ title: 'Bad', bullets: [], images: [{ sourceIndex: 1 }] }] }, source), /不存在的图片资料/);
});

test('AI design details survive PPTX export as editable elements', async () => {
  const slides = normalizeSlides({ slides: [{ title: 'Styled', bullets: ['One'], backgroundColor: '#123456', titleStyle: { x: .1, y: .1, w: .8, h: .14, fontSize: 40, color: '#FFFFFF' }, bulletStyles: [{ x: .2, y: .4, w: .5, h: .12, color: '#FFFFFF' }], shapes: [{ shape: 'ellipse', color: '#FF0000', x: .7, y: .5, w: .1, h: .1 }], texts: [{ text: 'Note', x: .2, y: .7, w: .2, h: .1, fontSize: 18 }] }] });
  const zip = await JSZip.loadAsync(await createPresentation(PptxGenJS, slides).write({ outputType: 'nodebuffer' }));
  const xml = await zip.file('ppt/slides/slide1.xml').async('string');
  assert.match(xml, /123456/);
  assert.match(xml, /FF0000/);
  assert.match(xml, /Note/);
  assert.match(xml, /sz="4000"/);
  const [repaired] = normalizeSlides({ slides: [{ title: 'Bad', bullets: [], texts: [{ text: 'Off slide', x: .9, y: .9, w: .3, h: .2 }] }] });
  assert.equal(repaired.elements.find(element => element.text === 'Off slide').x, .25);
});

test('placeholder titles are replaced by meaningful content and overlapping text is reflowed', () => {
  const [slide] = normalizeSlides({ slides: [{ title: '无标题', bullets: ['数字房产中的核心逻辑', '探索的逻辑架构'], layout: 'cover', titleStyle: { x: .1, y: .1, w: .8, h: .2 }, bulletStyles: [{ x: .4, y: .4, w: .4, h: .2 }, { x: .4, y: .4, w: .4, h: .2 }] }] });
  assert.equal(slide.title, '数字房产中的核心逻辑');
  assert.deepEqual(slide.bullets, ['探索的逻辑架构']);
  assert.equal(slide.elements.find(element => element.id === 'title').text, slide.title);
  assert.throws(() => normalizeSlides({ slides: [{ title: '无标题', bullets: [] }] }), /占位标题/);
  const [crowded] = normalizeSlides({ slides: [{ title: 'Page', bullets: ['A', 'B'], bulletStyles: [{ x: .4, y: .4, w: .4, h: .15 }, { x: .4, y: .4, w: .4, h: .15 }] }] });
  const bodies = crowded.elements.filter(element => element.role === 'bullet');
  assert.ok(bodies[0].y + bodies[0].h <= bodies[1].y);
});

test('extra or malformed optional AI styles do not discard valid slide content', () => {
  const slides = normalizeSlides({ slides: [
    { title: 'Cover', bullets: ['Opening'] },
    { title: 'Second page', bullets: ['Only point'], bulletStyles: [{ fontSize: 18 }, { fontSize: 99 }, null], titleStyle: { x: 2 }, backgroundColor: 'invalid', shapes: [{ shape: 'unknown' }], texts: [{ text: 'Extra note', x: 2 }] },
    { title: 'End', bullets: ['Summary'], bulletStyles: { 0: { color: '#C62828' }, 5: { color: '#FFFFFF' } } }
  ] });
  assert.equal(slides.length, 3);
  assert.equal(slides[1].elements.find(element => element.id === 'bullet-0').fontSize, 18);
  assert.equal(slides[1].elements.find(element => element.id === 'title').x, .075);
  assert.equal(slides[1].elements.find(element => element.text === 'Extra note').x, .25);
  assert.equal(slides[2].elements.find(element => element.id === 'bullet-0').color, 'C62828');
});

test('text style, bullet card and shapes are written as editable PPTX objects', async () => {
  const slides = normalizeSlides({ slides: [{ title: 'Styled', bullets: ['Highlighted point'] }, { title: 'End', bullets: [] }] }, 2);
  slides.forEach(slide => syncElements(slide, true));
  Object.assign(slides[0].elements[0], { fontFace: 'Arial', fontSize: 42, color: 'C62828' });
  slides[0].elements.push({ id: 'shape-1', type: 'shape', shape: 'ellipse', fillColor: '1565C0', x: .5, y: .5, w: .2, h: .2, role: 'custom' });
  const zip = await JSZip.loadAsync(await createPresentation(PptxGenJS, slides).write({ outputType: 'nodebuffer' }));
  const xml = await zip.files['ppt/slides/slide1.xml'].async('string');
  assert.match(xml, /typeface="Arial"/);
  assert.match(xml, /sz="4200"/);
  assert.match(xml, /C62828/);
  assert.match(xml, /1565C0/);
  assert.match(xml, /<a:prstGeom prst="ellipse"/);
  assert.match(xml, /FBE8DA/);
  assert.match(xml, /Highlighted point/);
});

test('changing layout preserves user-added elements', () => {
  const [slide] = normalizeSlides({ slides: [{ title: 'One', bullets: ['A'] }, { title: 'Two', bullets: [] }] }, 2);
  syncElements(slide, true);
  const custom = { id: 'my-note', type: 'text', text: 'Keep me', x: .4, y: .4, w: .2, h: .1, role: 'custom' };
  slide.elements.push(custom);
  slide.layout = 'columns';
  syncElements(slide, true);
  assert.equal(slide.elements.find(x => x.id === custom.id), custom);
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
    assert.equal(xml.length, LAYOUTS.length);
    for (let index = 0; index < xml.length; index++) {
      const content = await zip.files[xml[index]].async('string');
      assert.match(content, new RegExp(`Title ${index}`));
      assert.match(content, new RegExp(`Point ${index}`));
    }
  }
});
