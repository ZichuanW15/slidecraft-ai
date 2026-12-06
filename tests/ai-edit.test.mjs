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
