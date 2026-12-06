import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSlides, syncElements } from '../bundle/presentation.mjs';
import { applyEditPlan } from '../bundle/ai-edit.mjs';

function sample() {
  const slides = normalizeSlides({ slides: [{ title: 'Old title', bullets: ['First point'] }, { title: 'End', bullets: [] }] }, 2);
  slides.forEach(slide => syncElements(slide, true));
  return slides;
}

test('AI can modify existing text and add editable text', () => {
  const original = sample();
  const result = applyEditPlan(original, { message: 'Done', operations: [
    { slide: 0, action: 'set_text', id: 'title', text: 'New title' },
    { slide: 0, action: 'add_text', text: 'New note' }
  ] }, () => 'new-element');
  assert.equal(result.slides[0].title, 'New title');
  assert.equal(result.slides[0].elements.find(x => x.id === 'new-element').text, 'New note');
  assert.equal(original[0].title, 'Old title');
});

test('invalid AI operations leave the original deck unchanged', () => {
  const original = sample();
  assert.throws(() => applyEditPlan(original, { message: 'Bad', operations: [
    { slide: 0, action: 'set_text', id: 'title', text: 'Temporary' },
    { slide: 4, action: 'delete_element', id: 'title' }
  ] }));
  assert.equal(original[0].title, 'Old title');
});

test('AI can set a validated slide background without changing other slides', () => {
  const original = sample();
  const result = applyEditPlan(original, { message: '封面改为红色', operations: [{ slide: 0, action: 'set_background', color: '#C62828' }] });
  assert.equal(result.slides[0].backgroundColor, 'C62828');
  assert.equal(result.slides[1].backgroundColor, undefined);
  assert.equal(original[0].backgroundColor, undefined);
  assert.throws(() => applyEditPlan(original, { message: '', operations: [{ slide: 0, action: 'set_background', color: 'url(bad)' }] }), /背景色/);
});

test('AI can edit text styles and add an editable shape', () => {
  const original = sample();
  const result = applyEditPlan(original, { message: 'Updated', operations: [
    { slide: 0, action: 'set_text_style', id: 'title', fontFace: 'Microsoft YaHei', fontSize: 42, color: '#C62828', bold: false },
    { slide: 0, action: 'add_shape', shape: 'ellipse', color: '#1565C0' }
  ] }, () => 'shape-1');
  assert.deepEqual({ fontFace: result.slides[0].elements[0].fontFace, fontSize: result.slides[0].elements[0].fontSize, color: result.slides[0].elements[0].color, bold: result.slides[0].elements[0].bold }, { fontFace: 'Microsoft YaHei', fontSize: 42, color: 'C62828', bold: false });
  assert.equal(result.slides[0].elements.find(x => x.id === 'shape-1').fillColor, '1565C0');
  assert.equal(original[0].elements[0].color, undefined);
  assert.throws(() => applyEditPlan(original, { message: '', operations: [{ slide: 0, action: 'set_text_style', id: 'title', fontFace: 'Unknown' }] }), /未知字体/);
});

test('AI can switch the presentation theme without specifying a slide', () => {
  const original = sample();
  const result = applyEditPlan(original, { message: '深海主题', operations: [{ action: 'set_theme', theme: 'midnight' }] });
  assert.equal(result.theme, 'midnight');
  assert.equal(result.slides.length, 2);
  assert.throws(() => applyEditPlan(original, { message: '', operations: [{ action: 'set_theme', theme: 'unknown' }] }), /未知视觉主题/);
});

test('AI can insert three source summary slides after page four', () => {
  const original = Array.from({ length: 5 }, (_, n) => ({ title: `Page ${n + 1}`, bullets: [], layout: n === 0 ? 'cover' : n === 4 ? 'summary' : 'bullets' }));
  original.forEach(slide => syncElements(slide, true));
  const result = applyEditPlan(original, { message: 'Added', operations: [
    { action: 'add_slide', after: 3, title: 'Summary 1', bullets: ['Point 1'], layout: 'bullets' },
    { action: 'add_slide', after: 4, title: 'Summary 2', bullets: ['Point 2'], layout: 'columns' },
    { action: 'add_slide', after: 5, title: 'Summary 3', bullets: ['Point 3'], layout: 'summary' }
  ] });
  assert.equal(result.slides.length, 8);
  assert.deepEqual(result.slides.map(slide => slide.title), ['Page 1', 'Page 2', 'Page 3', 'Page 4', 'Summary 1', 'Summary 2', 'Summary 3', 'Page 5']);
  assert.equal(result.focusSlide, 4);
  assert.deepEqual(result.insertedSlides, [4, 5, 6]);
  assert.equal(result.slides[4].elements.find(element => element.id === 'bullet-0').text, 'Point 1');
  assert.equal(original.length, 5);
});

test('AI can insert beyond the former twelve-page limit', () => {
  const original = sample();
  const operations = Array.from({ length: 11 }, (_, n) => ({ action: 'add_slide', after: n + 1, title: `Added ${n}`, bullets: [] }));
  const result = applyEditPlan(original, { message: 'Added', operations });
  assert.equal(result.slides.length, 13);
  assert.equal(original.length, 2);
});

test('AI can set an uploaded image as background and insert it as a movable image', () => {
  const source = { name: 'cover.png', mime: 'image/png', data: 'data:image/png;base64,aGVsbG8=' };
  const original = sample();
  const result = applyEditPlan(original, { message: 'Added image', operations: [
    { slide: 0, action: 'set_background_image', sourceIndex: 0 },
    { slide: 1, action: 'add_image', sourceIndex: 0, x: .4, y: .3, w: .3, h: .4 }
  ] }, () => 'image-1', [source]);
  assert.equal(result.slides[0].backgroundImage.data, source.data);
  assert.equal(result.slides[1].elements.find(x => x.id === 'image-1').data, source.data);
  assert.equal(original[0].backgroundImage, undefined);
  assert.throws(() => applyEditPlan(original, { message: '', operations: [{ slide: 0, action: 'set_background_image', sourceIndex: 2 }] }, undefined, [source]), /不存在的图片资料/);
});

test('adding page five with requested background and picture tolerates invented source indexes', () => {
  const original = normalizeSlides({ slides: Array.from({ length: 4 }, (_, index) => ({ title: `Page ${index + 1}`, bullets: [] })) });
  const result = applyEditPlan(original, { message: 'Added image page', operations: [
    { action: 'add_slide', after: 3, title: 'Picture explanation', bullets: ['Image caption'], backgroundImageSource: 7, images: [{ sourceIndex: 9 }] }
  ] }, () => 'new-picture', [], true);
  assert.equal(result.slides.length, 5);
  assert.equal(result.slides[4].title, 'Picture explanation');
  assert.deepEqual(result.imageRequests.map(request => ({ slide: request.slide, background: request.background })), [
    { slide: 4, background: true }, { slide: 4, background: false }
  ]);
  assert.equal(original.length, 4);
});

test('deleting multiple bullets keeps original IDs stable until the edit plan finishes', () => {
  const original = normalizeSlides({ slides: [{ title: 'Title', bullets: ['A', 'B', 'C'] }] });
  const result = applyEditPlan(original, { message: 'Removed', operations: [
    { slide: 0, action: 'delete_element', id: 'bullet-0' },
    { slide: 0, action: 'delete_element', id: 'bullet-1' },
    { slide: 0, action: 'delete_element', id: 'bullet-1' }
  ] });
  assert.deepEqual(result.slides[0].bullets, ['C']);
  assert.equal(result.slides[0].elements.find(element => element.id === 'bullet-0').text, 'C');
  assert.deepEqual(original[0].bullets, ['A', 'B', 'C']);
});

test('a missing AI element ID can resolve by unique original text without guessing', () => {
  const original = normalizeSlides({ slides: [{ title: 'Title', bullets: ['First', 'Second'] }] });
  const result = applyEditPlan(original, { message: 'Removed', operations: [{ slide: 0, action: 'delete_element', id: 'imagined-id', matchText: 'Second' }] });
  assert.deepEqual(result.slides[0].bullets, ['First']);
  assert.throws(() => applyEditPlan(original, { message: 'Bad', operations: [{ slide: 0, action: 'delete_element', id: 'imagined-id' }] }), /当前页可用/);
});

test('AI cannot leave an edited slide with a placeholder title by deleting its title element', () => {
  const original = sample();
  assert.throws(() => applyEditPlan(original, { message: 'Remove', operations: [{ slide: 0, action: 'delete_element', id: 'title' }] }), /不能删除页面标题/);
  assert.equal(original[0].title, 'Old title');
});
