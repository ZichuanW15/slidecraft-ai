import { AnnaAppRuntime } from '/static/anna-apps/_sdk/latest/index.js';

const $ = id => document.getElementById(id);
let anna;
let deck = [];
let selected = 0;
let calls = 0;
let tokens = 0;
let quota = 0;

function validateSlides(value) {
  if (!value || !Array.isArray(value.slides) || value.slides.length < 2 || value.slides.length > 12) throw new Error('AI 返回的页面数量无效');
  return value.slides.map((slide, index) => {
    if (!slide || typeof slide.title !== 'string' || !slide.title.trim() || slide.title.length > 160 || !Array.isArray(slide.bullets) || slide.bullets.length > 8 || slide.bullets.some(x => typeof x !== 'string' || x.length > 240)) throw new Error(`第 ${index + 1} 页格式无效`);
    return { title: slide.title, bullets: slide.bullets };
  });
}

function render() {
  $('slides').replaceChildren();
  deck.forEach((slide, index) => {
    const button = document.createElement('button');
    button.textContent = `${index + 1}. ${slide.title}`;
    button.className = index === selected ? 'active' : '';
    button.onclick = () => { selected = index; render(); };
    $('slides').append(button);
  });
  $('preview').replaceChildren();
  if (!deck.length) return;
  const title = document.createElement('h2');
  title.textContent = deck[selected].title;
  const list = document.createElement('ul');
  deck[selected].bullets.forEach(item => { const li = document.createElement('li'); li.textContent = item; list.append(li); });
  $('preview').append(title, list);
}

$('requirements').addEventListener('submit', async event => {
  event.preventDefault();
  const topic = $('topic').value.trim();
  const audience = $('audience').value.trim();
  const count = Number($('count').value);
  if (!topic || !audience || !Number.isInteger(count) || count < 2 || count > 12) { $('status').textContent = '请填写主题、受众，并选择 2–12 页。'; return; }
  $('generate').disabled = true;
  $('status').textContent = '正在生成，请稍候…';
  calls++;
  try {
    const response = await anna.llm.complete({
      messages: [{ role: 'user', content: { type: 'text', text: `请为主题“${topic}”生成面向“${audience}”的${count}页演示文稿。语言：${$('language').value}；风格：${$('style').value}。只返回 JSON 对象，格式为 {"slides":[{"title":"标题","bullets":["要点"]}]}。恰好 ${count} 页，每页不超过 5 个要点。不得虚构统计数字、研究结论或引用。` } }],
      maxTokens: 1800,
      thinking: false
    });
    if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || 'Anna 调用失败');
    const reply = response?.result ?? response;
    if (reply.stopReason === 'maxTokens') throw new Error('生成内容被截断，请减少页数后重试');
    const raw = reply.content?.text;
    if (typeof raw !== 'string') throw new Error('AI 未返回文本');
    const json = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const next = validateSlides(JSON.parse(json));
    deck = next;
    selected = 0;
    render();
    $('status').textContent = `已生成 ${deck.length} 页。`;
    tokens += reply.usage?.totalTokens || 0;
    quota += reply._meta?.quotaConsumed || 0;
  } catch (error) {
    $('status').textContent = `生成失败：${error.message}。请手动重试。`;
  } finally {
    $('usage').textContent = `本次会话：${calls} 次请求，${tokens} tokens，${quota} CU（仅统计已返回的用量）`;
    $('generate').disabled = false;
  }
});

try {
  anna = await AnnaAppRuntime.connect();
  $('connection').textContent = 'Anna 已连接';
  $('status').textContent = '填写需求后点击生成。';
  $('generate').disabled = false;
} catch (error) {
  $('connection').textContent = '连接失败';
  $('status').textContent = `无法连接 Anna：${error.message}`;
}
