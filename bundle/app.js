import { AnnaAppRuntime } from '/static/anna-apps/_sdk/latest/index.js';
import { normalizeSlides, layoutGroups, THEMES, createPresentation } from './presentation.mjs';

const $ = id => document.getElementById(id);
let anna;
let deck = [];
let selected = 0;
let calls = 0;
let tokens = 0;
let quota = 0;
const labels = { cover: '封面', bullets: '要点', columns: '双栏', comparison: '对比', process: '流程', summary: '总结' };

function theme() { return $('style').value in THEMES ? $('style').value : 'anna'; }
function item(text, className = '') { const el = document.createElement('div'); el.textContent = text; el.className = className; return el; }
function renderPreview() {
  const root = $('preview');
  root.replaceChildren();
  root.dataset.theme = theme();
  if (!deck.length) { root.append(item('生成后在这里预览页面', 'empty')); return; }
  const slide = deck[selected];
  root.dataset.layout = slide.layout;
  root.append(item(slide.title, 'slide-title'));
  const groups = layoutGroups(slide);
  const content = document.createElement('div');
  content.className = `slide-content layout-${slide.layout}`;
  if (slide.layout === 'process') {
    slide.bullets.forEach((line, n) => { const card = item(line, 'process-card'); card.prepend(item(String(n + 1).padStart(2, '0'), 'step')); content.append(card); });
  } else if (groups.length === 2) {
    groups.forEach((group, n) => {
      const card = document.createElement('div'); card.className = 'content-card';
      if (slide.layout === 'comparison') card.append(item(n ? '方案 B' : '方案 A', 'card-heading'));
      group.forEach(line => card.append(item(line, 'bullet-line')));
      content.append(card);
    });
  } else {
    groups[0].forEach(line => content.append(item(line, 'bullet-line')));
  }
  root.append(content, item(`SLIDECRAFT AI  ·  ${selected + 1} / ${deck.length}`, 'slide-footer'));
  $('slide-label').textContent = `${selected + 1} / ${deck.length} · ${labels[slide.layout]}`;
}
function renderList() {
  $('slides').replaceChildren();
  deck.forEach((slide, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${String(index + 1).padStart(2, '0')}  ${slide.title}`;
    button.className = index === selected ? 'active' : '';
    button.onclick = () => { selected = index; renderAll(); };
    $('slides').append(button);
  });
}
function renderEditor() {
  $('editor').hidden = !deck.length;
  $('export').disabled = !deck.length;
  if (!deck.length) return;
  $('edit-title').value = deck[selected].title;
  $('edit-bullets').value = deck[selected].bullets.join('\n');
  $('edit-layout').value = deck[selected].layout;
}
function renderAll() { renderList(); renderPreview(); renderEditor(); }

$('style').addEventListener('change', renderPreview);
$('edit-title').addEventListener('input', () => {
  if (!deck.length) return;
  deck[selected].title = $('edit-title').value.slice(0, 160);
  renderList(); renderPreview();
});
$('edit-bullets').addEventListener('input', () => {
  if (!deck.length) return;
  deck[selected].bullets = $('edit-bullets').value.split('\n').map(x => x.trim().slice(0, 240)).filter(Boolean).slice(0, 8);
  renderPreview();
});
$('edit-layout').addEventListener('change', () => {
  if (!deck.length) return;
  deck[selected].layout = $('edit-layout').value;
  renderList(); renderPreview();
});
$('export').addEventListener('click', async () => {
  try {
    if (deck.some((slide, n) => !slide.title.trim() ? (selected = n, true) : false)) throw new Error('每页都需要标题');
    if (typeof window.PptxGenJS !== 'function') throw new Error('PPTX 组件未加载');
    $('export').disabled = true;
    $('status').textContent = '正在生成 PPTX 文件…';
    const pptx = createPresentation(window.PptxGenJS, deck, theme());
    const archive = await pptx.write({ outputType: 'blob', compression: true });
    const blob = new Blob([archive], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${$('topic').value.trim().replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'SlideCraft'}.pptx`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('status').textContent = 'PPTX 已生成；请检查浏览器下载。';
  } catch (error) { $('status').textContent = `导出失败：${error.message}`; renderAll(); }
  finally { $('export').disabled = !deck.length; }
});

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
      messages: [{ role: 'user', content: { type: 'text', text: `请为主题“${topic}”生成面向“${audience}”的${count}页演示文稿。语言：${$('language').value}。只返回 JSON 对象，格式为 {"slides":[{"title":"标题","bullets":["要点"],"layout":"bullets"}]}。恰好 ${count} 页，每页不超过 5 个要点。layout 可用 cover、bullets、columns、comparison、process、summary；第一页 cover，末页 summary。不要虚构统计数字、研究结论或引用。` } }],
      maxTokens: 2400,
      thinking: false
    });
    if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || 'Anna 调用失败');
    const reply = response?.result ?? response;
    if (reply.stopReason === 'maxTokens') throw new Error('生成内容被截断，请减少页数后重试');
    const raw = reply.content?.text;
    if (typeof raw !== 'string') throw new Error('AI 未返回文本');
    const json = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    deck = normalizeSlides(JSON.parse(json), count);
    selected = 0;
    renderAll();
    $('status').textContent = `已生成 ${deck.length} 页。可以编辑、切换主题并导出。`;
    tokens += reply.usage?.totalTokens || 0;
    quota += reply._meta?.quotaConsumed || 0;
  } catch (error) { $('status').textContent = `生成失败：${error.message}。请手动重试。`; }
  finally {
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
