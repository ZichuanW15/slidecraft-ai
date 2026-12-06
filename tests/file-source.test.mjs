import test from 'node:test';
import assert from 'node:assert/strict';
import { uploadSourceFile, completeWithSources } from '../bundle/file-source.mjs';

test('uploads the original DOCX bytes without extracting text', async () => {
  let sent;
  const file = { name: 'paper.docx', size: 128, type: '' };
  const upload = { inline: async args => { sent = args; return { r2_key: 'file-key' }; } };
  const source = await uploadSourceFile(file, upload, async () => 'BASE64_BYTES');
  assert.equal(sent.mime_type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(sent.content_b64, 'BASE64_BYTES');
  assert.equal(source.r2Key, 'file-key');
  assert.equal(source.text, undefined);
});

test('keeps a small uploaded image for both AI attachment and editable slide output', async () => {
  const source = await uploadSourceFile({ name: 'photo.png', size: 120, type: 'image/png' }, { inline: async () => ({ r2_key: 'photo-key' }) }, async () => 'aGVsbG8=');
  assert.equal(source.r2Key, 'photo-key');
  assert.equal(source.data, 'data:image/png;base64,aGVsbG8=');
  await assert.rejects(uploadSourceFile({ name: 'huge.png', size: 2_000_001 }, { inline: async () => ({ r2_key: 'x' }) }), /2 MB/);
});

test('sends attached original file through Anna conversation and collects JSON', async () => {
  const calls = [];
  const stream = {
    ready: Promise.resolve({ task_id: 'task-1' }),
    async *[Symbol.asyncIterator]() {
      yield { choices: [{ delta: { content: '{"slides":' } }] };
      yield { choices: [{ delta: { content: '[]}', task_complete: { token_usage: { totalTokens: 42 } } } }] };
    }
  };
  const anna = {
    upload: { confirm: async args => { calls.push(['confirm', args]); return { download_url: 'https://files.example/test.pdf' }; } },
    conversation: {
      create: async args => { calls.push(['create', args]); return { uuid: 'conversation-1' }; },
      send: args => { calls.push(['send', args]); return stream; },
      delete: async args => { calls.push(['delete', args]); }
    }
  };
  const result = await completeWithSources(anna, [{ name: 'test.pdf', mime: 'application/pdf', r2Key: 'key-1' }], [{ role: 'user', content: { type: 'text', text: 'Read the file' } }], 4000);
  assert.equal(result.content.text, '{"slides":[]}');
  assert.equal(result.usage.totalTokens, 42);
  assert.deepEqual(calls.find(call => call[0] === 'send')[1].attachments, [{ type: 'application/pdf', url: 'https://files.example/test.pdf' }]);
  assert.equal(calls.at(-1)[0], 'delete');
});

test('text-only sessions still use the economical single-shot LLM path', async () => {
  let request;
  const anna = { llm: { complete: async args => { request = args; return { content: { text: 'ok' } }; } } };
  await completeWithSources(anna, [], [{ role: 'user', content: { type: 'text', text: 'Hi' } }], 1200);
  assert.equal(request.maxTokens, 1200);
  assert.equal(request.thinking, false);
});

test('file-agent errors still delete the temporary conversation', async () => {
  let deleted = false;
  const anna = {
    upload: { confirm: async () => ({ download_url: 'https://files.example/a.pdf' }) },
    conversation: {
      create: async () => ({ uuid: 'temporary' }),
      send: () => ({ ready: Promise.resolve({ task_id: 'task' }), async *[Symbol.asyncIterator]() { yield { event: 'error', message: 'File unreadable' }; } }),
      delete: async () => { deleted = true; }
    }
  };
  await assert.rejects(completeWithSources(anna, [{ name: 'a.pdf', mime: 'application/pdf', r2Key: 'key' }], [{ content: { text: 'Read' } }], 500), /File unreadable/);
  assert.equal(deleted, true);
});
