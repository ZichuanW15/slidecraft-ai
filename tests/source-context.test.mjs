import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSourceContext, MAX_ATTACHMENTS } from '../bundle/source-context.mjs';

test('uses multiple sources and distributes the prompt budget', () => {
  const sources = [
    { name: 'paper.pdf', text: 'A'.repeat(100) },
    { name: 'draft.pptx', text: 'B'.repeat(20) }
  ];
  const result = buildSourceContext(sources, 60);
  assert.match(result.text, /paper\.pdf/);
  assert.match(result.text, /draft\.pptx/);
  assert.equal(result.includedChars, 60);
  assert.equal(result.truncated, true);
  assert.match(result.text, /B{20}/);
});

test('rejects more attachments than the supported limit', () => {
  const sources = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, index) => ({ name: `${index}.txt`, text: 'x' }));
  assert.throws(() => buildSourceContext(sources), /最多添加/);
  assert.equal(buildSourceContext([]).text, '');
});
