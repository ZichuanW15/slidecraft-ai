import test from 'node:test';
import assert from 'node:assert/strict';
import { imageGenerationIntent } from '../bundle/image-intent.mjs';
import { normalizeSlides, addSourceImage, elementLayer } from '../bundle/presentation.mjs';

test('explicit image generation targets a numbered slide without inventing a source index', () => {
  assert.equal(imageGenerationIntent('帮我随便生成一张图片放在06', 8, 0).slide, 5);
  assert.equal(imageGenerationIntent('第 2 页画一张插画', 8, 0).slide, 1);
  assert.equal(imageGenerationIntent('把上传的图片放在第2页', 8, 0), null);
  assert.equal(imageGenerationIntent('新增第5页并生成一张图片', 4, 0), null);
  assert.throws(() => imageGenerationIntent('生成图片放在第9页', 8, 0), /不存在/);
});

test('image insertion reserves space for text and puts text above images', () => {
  const [slide] = normalizeSlides({ slides: [{ title: 'Title', bullets: ['One', 'Two'], layout: 'bullets' }] });
  addSourceImage(slide, [{ name: 'photo.png', mime: 'image/png', data: 'data:image/png;base64,YQ==' }], { sourceIndex: 0, x: .1, y: .3, w: .7, h: .5 });
  const image = slide.elements.find(element => element.type === 'image');
  const body = slide.elements.filter(element => element.role === 'bullet');
  assert.ok(body.every(element => element.x + element.w < image.x));
  assert.ok(elementLayer(image) < elementLayer(body[0]));
});
