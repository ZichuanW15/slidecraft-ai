import test from 'node:test';
import assert from 'node:assert/strict';
import { isFullRegenerationRequest } from '../bundle/chat-intent.mjs';

test('a request to delete everything and make a new PPT starts full generation', () => {
  assert.equal(isFullRegenerationRequest('帮我把所有都删掉重新做一个ppt'), true);
  assert.equal(isFullRegenerationRequest('重新生成一份关于校园环保的演示文稿'), true);
  assert.equal(isFullRegenerationRequest('把第4页重新做一下'), false);
  assert.equal(isFullRegenerationRequest('删除第2页的一个文字框'), false);
});
