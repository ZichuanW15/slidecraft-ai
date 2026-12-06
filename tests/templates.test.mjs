import test from 'node:test';
import assert from 'node:assert/strict';
import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import { syncElements, createPresentation } from '../bundle/presentation.mjs';
import { BUILTIN_TEMPLATES, captureTemplate, applyTemplate, importJsonTemplate, importPptxTemplate, saveTemplates, loadTemplates, isSaveTemplateCommand } from '../bundle/templates.mjs';

function deck() {
  return [
    { title: '私密的论文标题', bullets: ['结论一', '结论二'], layout: 'cover' },
    { title: '方法', bullets: ['步骤一', '步骤二'], layout: 'bullets' },
    { title: '总结', bullets: ['下一步'], layout: 'summary' }
  ].map(slide => { syncElements(slide, true); return slide; });
}

test('saves positions and theme without saving presentation text', () => {
  const original = deck();
  original[0].elements[0].x = 0.12;
  original[0].elements[0].fontFace = 'Arial';
  original[0].elements[0].color = 'C62828';
  original[0].elements.push({ id: 'shape', type: 'shape', shape: 'ellipse', fillColor: '1565C0', x: .5, y: .5, w: .2, h: .2, role: 'custom' });
  original[0].backgroundColor = 'C62828';
  const template = captureTemplate(original, '我的版式', 'violet');
  assert.equal(template.theme, 'violet');
  assert.equal(template.slides[0].title.x, 0.12);
  assert.equal(template.slides[0].backgroundColor, 'C62828');
  assert.equal(template.slides[0].decorations[0].shape, 'ellipse');
  assert.ok(!JSON.stringify(template).includes('私密的论文标题'));
  const next = deck();
  next[0].title = '新标题';
  const applied = applyTemplate(next, template);
  assert.equal(applied[0].title, '新标题');
  assert.equal(applied[0].elements[0].x, 0.12);
  assert.equal(applied[0].backgroundColor, 'C62828');
  assert.equal(applied[0].elements[0].fontFace, 'Arial');
  assert.equal(applied[0].elements[0].color, 'C62828');
  assert.equal(applied[0].elements.find(element => element.type === 'shape').fillColor, '1565C0');
  assert.equal(next[0].elements[0].x, 0.075);
});

test('built-in and imported JSON templates validate and persist', () => {
  assert.equal(BUILTIN_TEMPLATES.length, 3);
  const imported = importJsonTemplate(JSON.stringify(BUILTIN_TEMPLATES[0]));
  assert.notEqual(imported.id, BUILTIN_TEMPLATES[0].id);
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  saveTemplates(storage, [imported]);
  assert.equal(loadTemplates(storage)[0].name, imported.name);
  assert.throws(() => importJsonTemplate('{"name":"broken"}'), /模板/);
});

test('one-page decks can be saved and reused as templates', () => {
  const single = [deck()[0]];
  const template = captureTemplate(single, '单页模板', 'anna');
  assert.equal(template.slides.length, 1);
  assert.equal(applyTemplate(single, template).length, 1);
});

test('recognizes a chat request to save the current template locally', () => {
  assert.equal(isSaveTemplateCommand('帮我存进template库里面'), true);
  assert.equal(isSaveTemplateCommand('把这套版式保存到模板库'), true);
  assert.equal(isSaveTemplateCommand('把标题改成模板设计'), false);
});

test('imports basic text-box geometry from PPTX', async () => {
  const pptx = createPresentation(PptxGenJS, deck());
  const bytes = await pptx.write({ outputType: 'nodebuffer' });
  const file = { name: 'imported.pptx', size: bytes.length, arrayBuffer: async () => Uint8Array.from(bytes).buffer };
  const template = await importPptxTemplate(file, JSZip, 'midnight');
  assert.equal(template.slides.length, 3);
  assert.equal(template.theme, 'midnight');
  assert.ok(template.slides[0].title.w > 0);
});
