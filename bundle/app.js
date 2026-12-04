import { AnnaAppRuntime } from '/static/anna-apps/_sdk/latest/index.js';
import { normalizeSlides, syncElements, THEMES, createPresentation } from './presentation.mjs';

const $ = id => document.getElementById(id);
let anna;
let deck = [];
let selected = 0;
let selectedElement = null;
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
  const canvasWidth = root.clientWidth || 800;
  for (const element of slide.elements) {
    const node = document.createElement('div');
    node.className = `canvas-element ${element.type} ${element.role || ''} ${element.id === selectedElement ? 'selected' : ''}`;
    node.dataset.id = element.id;
    Object.assign(node.style, { left: `${element.x * 100}%`, top: `${element.y * 100}%`, width: `${element.w * 100}%`, height: `${element.h * 100}%` });
    if (element.type === 'image') {
      const image = document.createElement('img'); image.src = element.data; image.alt = element.alt || '插入的图片'; node.append(image);
    } else {
      node.textContent = element.text;
      node.style.fontSize = `${(element.fontSize || 19) * canvasWidth / 960 * 1.333}px`;
      node.style.fontWeight = element.bold ? '800' : '400';
    }
    if (element.id === selectedElement) node.append(item('', 'resize-handle'));
    root.append(node);
  }
  $('slide-label').textContent = `${selected + 1} / ${deck.length} · ${labels[slide.layout]}`;
}
function renderList() {
  $('slides').replaceChildren();
  deck.forEach((slide, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `${String(index + 1).padStart(2, '0')}  ${slide.title}`;
    button.className = index === selected ? 'active' : '';
    button.onclick = () => { selected = index; selectedElement = null; renderAll(); };
    $('slides').append(button);
  });
}
function renderEditor() {
  $('editor').hidden = !deck.length;
  $('canvas-tools').hidden = !deck.length;
  $('export').disabled = !deck.length;
  if (!deck.length) return;
  $('edit-title').value = deck[selected].title;
  $('edit-bullets').value = deck[selected].bullets.join('\n');
  $('edit-layout').value = deck[selected].layout;
  renderElementEditor();
}
function renderAll() { renderList(); renderPreview(); renderEditor(); }
function currentElement() { return deck[selected]?.elements.find(element => element.id === selectedElement); }
function renderElementEditor() {
  const element = currentElement();
  $('element-editor').hidden = !element;
  if (!element) return;
  $('element-text-row').hidden = element.type !== 'text';
  $('element-size-row').hidden = element.type !== 'text';
  if (element.type === 'text') { $('element-text').value = element.text; $('element-size').value = element.fontSize; }
}

$('style').addEventListener('change', renderPreview);
$('edit-title').addEventListener('input', () => {
  if (!deck.length) return;
  deck[selected].title = $('edit-title').value.slice(0, 160);
  syncElements(deck[selected]);
  renderList(); renderPreview();
});
$('edit-bullets').addEventListener('input', () => {
  if (!deck.length) return;
  deck[selected].bullets = $('edit-bullets').value.split('\n').map(x => x.trim().slice(0, 240)).filter(Boolean).slice(0, 8);
  syncElements(deck[selected]);
  renderPreview();
});
$('edit-layout').addEventListener('change', () => {
  if (!deck.length) return;
  deck[selected].layout = $('edit-layout').value;
  syncElements(deck[selected], true);
  renderList(); renderPreview();
});

$('preview').addEventListener('pointerdown', event => {
  const node = event.target.closest('.canvas-element');
  if (!node || !deck.length) { selectedElement = null; renderPreview(); renderElementEditor(); return; }
  event.preventDefault();
  selectedElement = node.dataset.id;
  const element = currentElement();
  if (!element) return;
  $('preview').querySelectorAll('.canvas-element.selected').forEach(x => x.classList.remove('selected'));
  $('preview').querySelectorAll('.resize-handle').forEach(x => x.remove());
  node.classList.add('selected');
  if (!node.querySelector('.resize-handle')) node.append(item('', 'resize-handle'));
  renderElementEditor();
  const bounds = $('preview').getBoundingClientRect();
  const start = { x: event.clientX, y: event.clientY, left: element.x, top: element.y, w: element.w, h: element.h };
  const resize = event.target.classList.contains('resize-handle');
  node.setPointerCapture(event.pointerId);
  const move = e => {
    const dx = (e.clientX - start.x) / bounds.width, dy = (e.clientY - start.y) / bounds.height;
    if (resize) {
      element.w = Math.max(.06, Math.min(1 - element.x, start.w + dx));
      element.h = Math.max(.05, Math.min(1 - element.y, start.h + dy));
      node.style.width = `${element.w * 100}%`; node.style.height = `${element.h * 100}%`;
    } else {
      element.x = Math.max(0, Math.min(1 - element.w, start.left + dx));
      element.y = Math.max(0, Math.min(1 - element.h, start.top + dy));
      node.style.left = `${element.x * 100}%`; node.style.top = `${element.y * 100}%`;
    }
  };
  const finish = () => { node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', finish); node.removeEventListener('pointercancel', finish); renderPreview(); };
  node.addEventListener('pointermove', move); node.addEventListener('pointerup', finish); node.addEventListener('pointercancel', finish);
});

$('add-text').addEventListener('click', () => {
  if (!deck.length) return;
  const element = { id: crypto.randomUUID(), type: 'text', text: '在下方编辑文字', x: .25, y: .35, w: .5, h: .12, fontSize: 22, role: 'custom' };
  deck[selected].elements.push(element); selectedElement = element.id; renderAll(); $('element-text').focus();
});
$('add-image').addEventListener('click', () => $('image-file').click());
$('image-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !deck.length) return;
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 3_000_000) { $('status').textContent = '请选择 3 MB 以下的 PNG 或 JPEG 图片。'; return; }
  try {
    const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
    const element = { id: crypto.randomUUID(), type: 'image', data, alt: file.name, x: .3, y: .3, w: .4, h: .4, role: 'custom' };
    deck[selected].elements.push(element); selectedElement = element.id; renderAll();
  } catch (error) { $('status').textContent = `读取图片失败：${error.message}`; }
});
$('element-text').addEventListener('input', () => {
  const element = currentElement(); if (!element || element.type !== 'text') return;
  element.text = $('element-text').value.slice(0, 500);
  if (element.id === 'title') { deck[selected].title = element.text || '无标题'; $('edit-title').value = deck[selected].title; renderList(); }
  if (element.role === 'bullet') { const n = Number(element.id.split('-')[1]); deck[selected].bullets[n] = element.text; $('edit-bullets').value = deck[selected].bullets.join('\n'); }
  renderPreview();
});
$('element-size').addEventListener('input', () => { const element = currentElement(); if (!element || element.type !== 'text') return; element.fontSize = Math.max(10, Math.min(60, Number($('element-size').value) || 20)); renderPreview(); });
$('delete-element').addEventListener('click', () => {
  const element = currentElement(); if (!element) return;
  deck[selected].elements = deck[selected].elements.filter(x => x !== element);
  if (element.id === 'title') deck[selected].title = '无标题';
  if (element.role === 'bullet') {
    const remaining = deck[selected].elements.filter(x => x.role === 'bullet');
    remaining.forEach((x, n) => { x.id = `bullet-${n}`; });
    deck[selected].bullets = remaining.map(x => x.text);
  }
  selectedElement = null; renderAll();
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
    deck.forEach(slide => syncElements(slide, true));
    selected = 0;
    selectedElement = null;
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
