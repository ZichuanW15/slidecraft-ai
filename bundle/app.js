import { AnnaAppRuntime } from '/static/anna-apps/_sdk/latest/index.js';
import { normalizeSlides, syncElements, slideColors, THEMES, createPresentation, FONT_FACES, DEFAULT_FONT } from './presentation.mjs';
import { applyEditPlan } from './ai-edit.mjs';
import { extractSource, MAX_SOURCE_CHARS } from './source-extract.mjs';
import { buildSourceContext, MAX_ATTACHMENTS, MAX_CONTEXT_CHARS } from './source-context.mjs';
import { BUILTIN_TEMPLATES, loadTemplates, saveTemplates, captureTemplate, applyTemplate, importJsonTemplate, importPptxTemplate, isSaveTemplateCommand } from './templates.mjs';
import { createSessionStore, migrateLegacyHistory } from './session-store.mjs';

const $ = id => document.getElementById(id);
let statusTimer;
new MutationObserver(() => {
  const status = $('status');
  const message = status.textContent.trim();
  clearTimeout(statusTimer);
  status.hidden = !message || /^(输入主题并发送|已恢复上次作品)/.test(message);
  if (!status.hidden) statusTimer = setTimeout(() => { status.hidden = true; }, 6000);
}).observe($('status'), { childList: true, subtree: true, characterData: true });
let anna;
let deck = [];
let selected = 0;
let selectedElement = null;
let currentTopic = '';
const sources = [];
let templateStorage;
try { templateStorage = window.localStorage; } catch { /* The library can still show built-in templates. */ }
const customTemplates = loadTemplates(templateStorage);
let selectedTemplateId = BUILTIN_TEMPLATES[0].id;
let calls = 0;
let tokens = 0;
let quota = 0;
const chatTurns = [];
let sessionStore;
let sessions = [];
let activeSessionId = crypto.randomUUID();
let sessionTitle = '';
let saveTimer;
let saveQueue = Promise.resolve();
const greeting = '告诉我演示主题，我会生成可编辑的幻灯片。生成后，继续在这里告诉我想修改什么。';
const labels = { cover: '封面', bullets: '要点', columns: '双栏', comparison: '对比', process: '流程', summary: '总结' };
function llmErrorMessage(error) {
  const message = error?.message || String(error);
  if (/OpenAIModelNotFoundError|no longer available|no provider serves this model|model not found/i.test(message)) {
    return 'Anna 当前默认模型不可用。请在 Anna 的 LLM／模型设置中换一个可用模型，再回来手动重试';
  }
  return message;
}

function theme() { return $('style').value in THEMES ? $('style').value : 'anna'; }
function item(text, className = '') { const el = document.createElement('div'); el.textContent = text; el.className = className; return el; }
function renderPreview() {
  const root = $('preview');
  root.replaceChildren();
  root.dataset.theme = theme();
  if (!deck.length) { root.style.removeProperty('background-color'); root.style.removeProperty('color'); root.style.removeProperty('--custom-bullet-bg'); root.removeAttribute('data-custom-bg'); root.append(item('生成后在这里预览页面', 'empty')); return; }
  const slide = deck[selected];
  const colors = slideColors(slide, theme());
  root.style.setProperty('background-color', `#${colors.bg}`, 'important');
  root.style.setProperty('color', `#${colors.ink}`, 'important');
  root.style.setProperty('--custom-bullet-bg', colors.ink === 'FFFFFF' ? '#ffffff29' : '#00000017');
  if (colors.custom) root.dataset.customBg = ''; else root.removeAttribute('data-custom-bg');
  root.dataset.layout = slide.layout;
  const canvasWidth = root.clientWidth || 800;
  for (const element of [...slide.elements].sort((a, b) => (a.type === 'shape' ? 0 : 1) - (b.type === 'shape' ? 0 : 1))) {
    const node = document.createElement('div');
    node.className = `canvas-element ${element.type} ${element.role || ''} ${element.id === selectedElement ? 'selected' : ''}`;
    node.dataset.id = element.id;
    Object.assign(node.style, { left: `${element.x * 100}%`, top: `${element.y * 100}%`, width: `${element.w * 100}%`, height: `${element.h * 100}%` });
    if (element.type === 'image') {
      const image = document.createElement('img'); image.src = element.data; image.alt = element.alt || '插入的图片'; node.append(image);
    } else if (element.type === 'shape') {
      node.style.backgroundColor = `#${element.fillColor || THEMES[theme()].accent}`;
      node.style.borderRadius = element.shape === 'ellipse' ? '50%' : element.shape === 'roundRect' ? '8px' : '0';
    } else {
      node.textContent = element.text;
      node.style.fontSize = `${(element.fontSize || 19) * canvasWidth / 960}px`;
      node.style.fontFamily = FONT_FACES.includes(element.fontFace) ? element.fontFace : DEFAULT_FONT;
      node.style.color = `#${element.color || (element.role === 'bullet' && slide.layout === 'cover' ? colors.muted : colors.ink)}`;
      node.style.fontWeight = element.bold ? '700' : '400';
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
    button.onclick = () => { selected = index; selectedElement = null; renderAll(); schedulePersist(); };
    $('slides').append(button);
  });
}
function renderEditor() {
  $('canvas-tools').hidden = !deck.length;
  $('export').disabled = !deck.length;
  $('template-save').disabled = !deck.length;
  renderElementEditor();
  if (!deck.length) return;
  $('edit-layout').value = deck[selected].layout;
  $('slide-background').value = `#${slideColors(deck[selected], theme()).bg}`;
  $('reset-background').hidden = !deck[selected].backgroundColor;
}
function renderAll() { renderList(); renderPreview(); renderEditor(); }
function currentElement() { return deck[selected]?.elements.find(element => element.id === selectedElement); }
function renderElementEditor() {
  const element = currentElement();
  $('quick-edit').hidden = element?.type !== 'text';
  $('element-size-row').hidden = element?.type !== 'text';
  $('element-font-row').hidden = element?.type !== 'text';
  $('element-color-row').hidden = element?.type !== 'text';
  $('element-bold-row').hidden = element?.type !== 'text';
  $('shape-type-row').hidden = element?.type !== 'shape';
  $('shape-fill-row').hidden = element?.type !== 'shape';
  $('delete-element').hidden = !element;
  if (element?.type === 'text') {
    const colors = slideColors(deck[selected], theme());
    $('element-size').value = element.fontSize;
    $('element-font').value = element.fontFace || DEFAULT_FONT;
    $('element-color').value = `#${element.color || (element.role === 'bullet' && deck[selected].layout === 'cover' ? colors.muted : colors.ink)}`;
    $('element-bold').checked = !!element.bold;
  }
  if (element?.type === 'shape') { $('shape-type').value = element.shape || 'rect'; $('shape-fill').value = `#${element.fillColor || THEMES[theme()].accent}`; }
}
function updateTextElement(element, text) {
  element.text = text.slice(0, 500);
  if (element.id === 'title') { deck[selected].title = element.text || '无标题'; renderList(); }
  if (element.role === 'bullet') { const n = Number(element.id.split('-')[1]); deck[selected].bullets[n] = element.text; }
}

$('style').addEventListener('change', () => { renderPreview(); schedulePersist(); });
$('slide-background').addEventListener('input', () => { if (!deck.length) return; deck[selected].backgroundColor = $('slide-background').value.slice(1).toUpperCase(); renderPreview(); schedulePersist(); });
$('reset-background').addEventListener('click', () => { if (!deck.length) return; delete deck[selected].backgroundColor; renderAll(); schedulePersist(); });
$('edit-layout').addEventListener('change', () => {
  if (!deck.length) return;
  deck[selected].layout = $('edit-layout').value;
  syncElements(deck[selected], true);
  renderList(); renderPreview(); schedulePersist();
});

$('preview').addEventListener('pointerdown', event => {
  if (event.target.classList.contains('canvas-inline-editor')) return;
  const node = event.target.closest('.canvas-element');
  if (!node || !deck.length) { selectedElement = null; renderPreview(); renderElementEditor(); return; }
  if (node.isContentEditable) return;
  if (event.target.classList.contains('resize-handle')) event.preventDefault();
  const wasSelected = selectedElement === node.dataset.id;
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
  let moved = false;
  node.setPointerCapture(event.pointerId);
  const move = e => {
    const dx = (e.clientX - start.x) / bounds.width, dy = (e.clientY - start.y) / bounds.height;
    if (Math.abs(dx) + Math.abs(dy) < .003) return;
    moved = true;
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
  const finish = () => {
    node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', finish); node.removeEventListener('pointercancel', finish);
    if (moved) { renderPreview(); schedulePersist(); }
    else if (wasSelected && !resize && element.type === 'text') beginInlineEdit(node, element);
  };
  node.addEventListener('pointermove', move); node.addEventListener('pointerup', finish); node.addEventListener('pointercancel', finish);
});

function beginInlineEdit(node, element) {
  if ($('preview').querySelector('.canvas-inline-editor')) return;
  selectedElement = element.id;
  node.querySelector('.resize-handle')?.remove();
  const input = document.createElement('textarea');
  input.className = 'canvas-inline-editor';
  input.setAttribute('aria-label', '画布文字编辑');
  input.value = element.text;
  Object.assign(input.style, { left: node.style.left, top: node.style.top, width: node.style.width, height: node.style.height, fontSize: node.style.fontSize, fontWeight: node.style.fontWeight, fontFamily: node.style.fontFamily, color: node.style.color });
  node.hidden = true;
  $('preview').append(input);
  input.focus(); input.select();
  input.addEventListener('input', () => updateTextElement(element, input.value));
  input.addEventListener('blur', () => { updateTextElement(element, input.value); input.remove(); renderPreview(); renderElementEditor(); schedulePersist(); }, { once: true });
}
$('preview').addEventListener('dblclick', event => {
  const node = event.target.closest('.canvas-element.text');
  if (!node || !deck.length) return;
  const element = deck[selected].elements.find(x => x.id === node.dataset.id);
  if (element) beginInlineEdit(node, element);
});
function editSelectedOnCanvas() {
  const element = currentElement();
  const node = [...$('preview').querySelectorAll('.canvas-element')].find(x => x.dataset.id === element?.id);
  if (node && element?.type === 'text') beginInlineEdit(node, element);
}
$('quick-edit').addEventListener('click', editSelectedOnCanvas);

$('add-text').addEventListener('click', () => {
  if (!deck.length) return;
  const element = { id: crypto.randomUUID(), type: 'text', text: '在下方编辑文字', x: .25, y: .35, w: .5, h: .12, fontSize: 22, role: 'custom' };
  deck[selected].elements.push(element); selectedElement = element.id; renderAll(); editSelectedOnCanvas(); schedulePersist();
});
$('add-image').addEventListener('click', () => $('image-file').click());
$('add-shape').addEventListener('click', () => {
  if (!deck.length) return;
  const element = { id: crypto.randomUUID(), type: 'shape', shape: 'rect', fillColor: THEMES[theme()].accent, x: .3, y: .35, w: .28, h: .2, role: 'custom' };
  deck[selected].elements.push(element); selectedElement = element.id; renderAll(); schedulePersist();
});
$('image-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !deck.length) return;
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 3_000_000) { $('status').textContent = '请选择 3 MB 以下的 PNG 或 JPEG 图片。'; return; }
  try {
    const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
    const element = { id: crypto.randomUUID(), type: 'image', data, alt: file.name, x: .3, y: .3, w: .4, h: .4, role: 'custom' };
    deck[selected].elements.push(element); selectedElement = element.id; renderAll(); schedulePersist();
  } catch (error) { $('status').textContent = `读取图片失败：${error.message}`; }
});
$('element-size').addEventListener('input', () => { const element = currentElement(); if (!element || element.type !== 'text') return; element.fontSize = Math.max(10, Math.min(60, Number($('element-size').value) || 20)); renderPreview(); schedulePersist(); });
$('element-font').addEventListener('change', () => { const element = currentElement(); if (!element || element.type !== 'text' || !FONT_FACES.includes($('element-font').value)) return; element.fontFace = $('element-font').value; renderPreview(); schedulePersist(); });
$('element-color').addEventListener('input', () => { const element = currentElement(); if (!element || element.type !== 'text') return; element.color = $('element-color').value.slice(1).toUpperCase(); renderPreview(); schedulePersist(); });
$('element-bold').addEventListener('change', () => { const element = currentElement(); if (!element || element.type !== 'text') return; element.bold = $('element-bold').checked; renderPreview(); schedulePersist(); });
$('shape-type').addEventListener('change', () => { const element = currentElement(); if (!element || element.type !== 'shape') return; element.shape = $('shape-type').value; renderPreview(); schedulePersist(); });
$('shape-fill').addEventListener('input', () => { const element = currentElement(); if (!element || element.type !== 'shape') return; element.fillColor = $('shape-fill').value.slice(1).toUpperCase(); renderPreview(); schedulePersist(); });
$('delete-element').addEventListener('click', () => {
  const element = currentElement(); if (!element) return;
  deck[selected].elements = deck[selected].elements.filter(x => x !== element);
  if (element.id === 'title') deck[selected].title = '无标题';
  if (element.role === 'bullet') {
    const remaining = deck[selected].elements.filter(x => x.role === 'bullet');
    remaining.forEach((x, n) => { x.id = `bullet-${n}`; });
    deck[selected].bullets = remaining.map(x => x.text);
  }
  selectedElement = null; renderAll(); schedulePersist();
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
    link.download = `${currentTopic.replace(/[\\/:*?"<>|]/g, '-').slice(0, 60) || 'SlideCraft'}.pptx`;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('status').textContent = 'PPTX 已生成；请检查浏览器下载。';
  } catch (error) { $('status').textContent = `导出失败：${error.message}`; renderAll(); }
  finally { $('export').disabled = !deck.length; }
});

function appendChat(text, who) {
  const line = document.createElement('p');
  line.className = `chat-message ${who}`;
  line.textContent = text;
  $('chat-history').append(line);
  $('chat-history').scrollTop = $('chat-history').scrollHeight;
  return line;
}
function conversationMessages() {
  return [...$('chat-history').children].map(line => ({ text: line.textContent, who: line.classList.contains('user') ? 'user' : 'assistant' }));
}
function hasConversation() { return deck.length || sources.length || conversationMessages().some(message => message.who === 'user'); }
function snapshotConversation() {
  const messages = conversationMessages();
  return {
    id: activeSessionId,
    title: sessionTitle || (currentTopic || messages.find(message => message.who === 'user')?.text || '新演示文稿').split('\n')[0].slice(0, 48),
    updatedAt: Date.now(),
    deck: structuredClone(deck), sources: structuredClone(sources), messages,
    chatTurns: structuredClone(chatTurns), currentTopic, selected, selectedTemplateId,
    theme: $('style').value, audience: $('audience').value, count: $('count').value, language: $('language').value,
    calls, tokens, quota, draft: $('chat-input').value
  };
}
function renderSessionList() {
  const list = $('session-list'); list.replaceChildren();
  $('history-count').textContent = `(${sessions.length})`;
  const query = $('history-query').value.trim().toLocaleLowerCase();
  const matches = sessions.filter(session => (session.title || '').toLocaleLowerCase().includes(query));
  for (const session of matches) {
    const row = document.createElement('div'); row.className = `history-row ${session.id === activeSessionId ? 'active' : ''}`;
    const button = document.createElement('button'); button.type = 'button'; button.className = 'history-item';
    const title = document.createElement('span'); title.textContent = session.title || '未命名对话';
    const date = document.createElement('small'); date.textContent = new Date(session.updatedAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
    button.append(title, date);
    button.addEventListener('click', async () => {
      if ($('chat-send').disabled || $('source-file').disabled) return;
      if (await persistConversation() === false) return;
      try {
        const saved = await sessionStore.get(session.id);
        if (!saved) throw new Error('找不到该对话');
        restoreConversation(saved); renderSessionList(); showHistory(false);
      } catch (error) { showHistoryError(`打开失败：${error.message}`); }
    });
    const rename = document.createElement('button'); rename.type = 'button'; rename.className = 'rename-button'; rename.textContent = '重命名'; rename.setAttribute('aria-label', `重命名：${session.title}`);
    rename.addEventListener('click', () => {
      const form = document.createElement('form'); form.className = 'history-rename';
      const input = document.createElement('input'); input.value = session.title || ''; input.maxLength = 60; input.setAttribute('aria-label', '新的聊天标题');
      const save = document.createElement('button'); save.type = 'submit'; save.textContent = '保存';
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = '取消'; cancel.onclick = () => renderSessionList();
      form.append(input, save, cancel); row.replaceChildren(form); input.focus(); input.select();
      form.addEventListener('submit', async event => {
        event.preventDefault(); const next = input.value.trim(); if (!next) { input.focus(); return; }
        save.disabled = true;
        try {
          if (await persistConversation() === false) throw new Error('当前对话尚未保存');
          const saved = await sessionStore.get(session.id);
          if (!saved) throw new Error('找不到该对话');
          await sessionStore.put({ ...saved, title: next, updatedAt: Date.now() });
          if (session.id === activeSessionId) sessionTitle = next;
          sessions = await sessionStore.all(); renderSessionList();
        } catch (error) { showHistoryError(`重命名失败：${error.message}`); save.disabled = false; }
      });
    });
    row.append(button, rename); list.append(row);
  }
  if (!matches.length) list.append(item(query ? '没有匹配的对话' : '暂无历史对话', 'history-empty'));
}
function showHistoryError(message) { $('history-error').textContent = message; $('history-error').hidden = !message; }
function showHistory(visible) { $('chat-sidebar').classList.toggle('history-mode', visible); $('history-view').hidden = !visible; if (visible) { renderSessionList(); $('history-query').focus(); } else showHistoryError(''); }
function persistConversation() {
  clearTimeout(saveTimer);
  if (!hasConversation()) return saveQueue.then(() => true);
  if (!sessionStore) return Promise.resolve(false);
  const snapshot = snapshotConversation();
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    await sessionStore.put(snapshot);
    sessions = await sessionStore.all();
    renderSessionList();
    return true;
  }).catch(error => { $('status').textContent = `历史保存失败：${error.message}`; return false; });
  return saveQueue;
}
function schedulePersist() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { void persistConversation(); }, 450); }
function restoreConversation(session) {
  activeSessionId = session.id;
  sessionTitle = session.title || '';
  deck = structuredClone(session.deck || []);
  sources.splice(0, sources.length, ...structuredClone(session.sources || []));
  chatTurns.splice(0, chatTurns.length, ...structuredClone(session.chatTurns || []));
  currentTopic = session.currentTopic || '';
  selected = Math.min(session.selected || 0, Math.max(0, deck.length - 1)); selectedElement = null;
  selectedTemplateId = allTemplates().some(template => template.id === session.selectedTemplateId) ? session.selectedTemplateId : BUILTIN_TEMPLATES[0].id;
  $('style').value = session.theme in THEMES ? session.theme : 'anna';
  $('audience').value = session.audience || '普通听众'; $('count').value = session.count || 5; $('language').value = session.language || 'zh-CN';
  calls = session.calls || 0; tokens = session.tokens || 0; quota = session.quota || 0;
  $('chat-history').replaceChildren();
  for (const message of session.messages || []) appendChat(message.text, message.who);
  if (!$('chat-history').children.length) appendChat(greeting, 'assistant');
  $('chat-input').value = session.draft || '';
  $('usage').textContent = `本次会话：${calls} 次请求，${tokens} tokens，${quota} CU（仅统计已返回的用量）`;
  renderSources(); renderAll(); updateChatMode();
  $('status').textContent = '已打开历史对话。';
}
async function initializeHistory() {
  sessions = await sessionStore.all();
  renderSessionList();
}
function allTemplates() { return [...BUILTIN_TEMPLATES, ...customTemplates]; }
function selectedTemplate() { return allTemplates().find(template => template.id === selectedTemplateId) || BUILTIN_TEMPLATES[0]; }
function renderTemplateLibrary() {
  const list = $('template-list');
  list.replaceChildren();
  for (const template of allTemplates()) {
    const card = document.createElement('div');
    card.className = `template-card ${template.id === selectedTemplateId ? 'active' : ''}`;
    const sample = document.createElement('div');
    sample.className = 'template-sample';
    sample.dataset.theme = template.theme;
    const previewPage = template.slides[0];
    for (const [index, slot] of [previewPage.title, ...previewPage.bullets.slice(0, 3)].entries()) {
      const bar = item('', index === 0 ? 'sample-slot title' : 'sample-slot');
      Object.assign(bar.style, { left: `${slot.x * 100}%`, top: `${slot.y * 100}%`, width: `${slot.w * 100}%`, height: `${Math.max(5, Math.min(slot.h * 100, 12))}%` });
      sample.append(bar);
    }
    const info = document.createElement('div');
    info.className = 'template-info';
    const name = document.createElement('strong'); name.textContent = template.name;
    const meta = item(`${template.slides.length} 页版式 · ${THEMES[template.theme].name}${template.id.startsWith('builtin-') ? ' · 内置' : ' · 我的模板'}`, 'template-meta');
    info.append(name, meta);
    const actions = document.createElement('div'); actions.className = 'template-card-actions';
    const choose = document.createElement('button'); choose.type = 'button'; choose.textContent = template.id === selectedTemplateId ? '已选用' : '选用';
    choose.addEventListener('click', () => { selectedTemplateId = template.id; renderTemplateLibrary(); $('template-status').textContent = `已选用“${template.name}”，下一次生成将使用它。`; });
    actions.append(choose);
    if (deck.length) {
      const apply = document.createElement('button'); apply.type = 'button'; apply.textContent = '套用当前作品';
      apply.addEventListener('click', () => {
        try {
          deck = applyTemplate(deck, template);
          selectedTemplateId = template.id;
          selectedElement = null;
          $('style').value = template.theme;
          renderAll(); renderTemplateLibrary(); schedulePersist();
          $('template-status').textContent = `已将“${template.name}”套用到当前作品，文字内容已保留。`;
        } catch (error) { $('template-status').textContent = `套用失败：${error.message}`; }
      });
      actions.append(apply);
    }
    const download = document.createElement('button'); download.type = 'button'; download.textContent = '导出';
    download.addEventListener('click', () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = `${template.name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 50)}.slidecraft-template.json`;
      document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    });
    actions.append(download);
    if (!template.id.startsWith('builtin-')) {
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '删除';
      remove.addEventListener('click', () => {
        if (!window.confirm(`删除模板“${template.name}”？`)) return;
        const index = customTemplates.findIndex(item => item.id === template.id);
        if (index < 0) return;
        const [deleted] = customTemplates.splice(index, 1);
        try { saveTemplates(templateStorage, customTemplates); }
        catch (error) { customTemplates.splice(index, 0, deleted); $('template-status').textContent = `删除失败：${error.message}`; return; }
        if (selectedTemplateId === template.id) selectedTemplateId = BUILTIN_TEMPLATES[0].id;
        renderTemplateLibrary(); $('template-status').textContent = `已删除“${template.name}”。`;
      });
      actions.append(remove);
    }
    card.append(sample, info, actions); list.append(card);
  }
}
function addCustomTemplate(template) {
  customTemplates.push(template);
  try { saveTemplates(templateStorage, customTemplates); }
  catch (error) { customTemplates.pop(); throw new Error(`无法保存到本地模板库：${error.message}`); }
  selectedTemplateId = template.id;
  renderTemplateLibrary();
  return template;
}
function saveCurrentTemplate(name) {
  return addCustomTemplate(captureTemplate(deck, name, theme()));
}
$('template-open').addEventListener('click', () => { renderTemplateLibrary(); $('template-dialog').showModal(); });
$('template-close').addEventListener('click', () => $('template-dialog').close());
$('template-save').addEventListener('click', () => {
  try {
    const name = $('template-name').value.trim() || `${currentTopic.slice(0, 24) || '我的演示'}版式`;
    const template = saveCurrentTemplate(name);
    $('template-name').value = '';
    $('template-status').textContent = `已保存“${template.name}”到本地模板库。`;
  } catch (error) { $('template-status').textContent = `保存失败：${error.message}`; }
});
$('template-file').addEventListener('change', async event => {
  const file = event.target.files?.[0]; event.target.value = '';
  if (!file) return;
  $('template-status').textContent = `正在导入 ${file.name}…`;
  try {
    const template = file.name.toLowerCase().endsWith('.pptx')
      ? await importPptxTemplate(file, window.JSZip, theme())
      : file.name.toLowerCase().endsWith('.json') ? importJsonTemplate(await file.text()) : (() => { throw new Error('只支持 JSON 或 PPTX 模板'); })();
    addCustomTemplate(template);
    $('template-status').textContent = `已导入“${template.name}”，下一次生成可直接使用。`;
  } catch (error) { $('template-status').textContent = `导入失败：${error.message}`; }
});
function templateNameFromCommand(value) {
  return value.match(/(?:叫做|命名为|名字是)\s*([^，。,.！!]{1,40})/)?.[1]?.trim() || `${currentTopic.slice(0, 24) || '我的演示'}版式`;
}
function updateChatMode() {
  $('chat-send').textContent = deck.length ? '发送修改指令' : '生成演示文稿';
  $('chat-input').placeholder = deck.length ? '例如：把第 1 页标题改得更有吸引力' : '例如：制作一份校园可持续发展计划演示文稿';
}
function updateSourceCount() {
  $('source-count').hidden = !sources.length;
  const total = sources.reduce((sum, source) => sum + source.text.trim().length, 0);
  $('source-count').textContent = `${sources.length} 份资料 · ${total} 字；每次最多发送 ${MAX_CONTEXT_CHARS} 字${total > MAX_CONTEXT_CHARS ? '，超出部分会平均截取' : ''}`;
}
function renderSources() {
  const list = $('source-list');
  list.replaceChildren();
  for (const source of sources) {
    const details = document.createElement('details');
    details.className = 'source-item';
    const summary = document.createElement('summary');
    summary.textContent = `${source.name}${source.truncated ? '（已截取）' : ''}`;
    const label = document.createElement('label');
    label.textContent = '提取的文字（可修改）';
    const field = document.createElement('textarea');
    field.value = source.text;
    field.maxLength = MAX_SOURCE_CHARS;
    field.rows = 5;
    field.setAttribute('aria-label', `${source.name} 的提取文字`);
    field.addEventListener('input', () => { source.text = field.value; updateSourceCount(); schedulePersist(); });
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '移除这份资料';
    remove.addEventListener('click', () => {
      sources.splice(sources.indexOf(source), 1);
      renderSources();
      $('status').textContent = `已移除 ${source.name}。`;
      schedulePersist();
    });
    details.append(summary, label, field, remove);
    list.append(details);
  }
  updateSourceCount();
}
$('source-file').addEventListener('change', async event => {
  const files = [...(event.target.files || [])];
  event.target.value = '';
  if (!files.length) return;
  $('source-file').disabled = true;
  const errors = [];
  let added = 0;
  try {
    for (const file of files) {
      if (sources.length >= MAX_ATTACHMENTS) { errors.push(`最多添加 ${MAX_ATTACHMENTS} 份资料`); break; }
      $('status').textContent = `正在本地读取 ${file.name}…`;
      try {
        sources.push({ ...await extractSource(file), id: crypto.randomUUID() });
        added++;
        renderSources();
      } catch (error) { errors.push(`${file.name}：${error.message}`); }
    }
    $('status').textContent = `${added ? `已添加 ${added} 份资料。` : ''}${errors.length ? ` ${errors.join('；')}` : '可检查文字后发送指令。'}`;
    if (added) schedulePersist();
  } finally { $('source-file').disabled = false; }
});
$('new-deck').addEventListener('click', async () => {
  if ($('chat-send').disabled || $('source-file').disabled) return;
  $('new-deck').disabled = true;
  if (await persistConversation() === false) { $('new-deck').disabled = false; return; }
  activeSessionId = crypto.randomUUID(); sessionTitle = '';
  deck = []; selected = 0; selectedElement = null; currentTopic = ''; chatTurns.length = 0;
  sources.splice(0); calls = 0; tokens = 0; quota = 0;
  $('chat-history').replaceChildren(); appendChat(greeting, 'assistant');
  $('chat-input').value = ''; $('source-file').value = '';
  $('usage').textContent = '本次会话：0 次请求';
  renderSources(); renderAll(); updateChatMode(); renderSessionList(); showHistory(false);
  $('status').textContent = '新对话已开始。输入主题即可生成演示文稿。';
  $('new-deck').disabled = false;
  $('chat-input').focus();
});
$('history-open').addEventListener('click', () => showHistory(true));
$('history-back').addEventListener('click', () => showHistory(false));
$('history-new').addEventListener('click', () => $('new-deck').click());
$('history-query').addEventListener('input', renderSessionList);
$('options-open').addEventListener('click', () => $('options-dialog').showModal());
$('options-close').addEventListener('click', () => $('options-dialog').close());
$('options-dialog').addEventListener('input', schedulePersist);
$('chat-input').addEventListener('input', schedulePersist);
$('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const instruction = $('chat-input').value.trim();
  if (!instruction) return;
  if (isSaveTemplateCommand(instruction)) {
    appendChat(instruction, 'user'); $('chat-input').value = '';
    try {
      const template = saveCurrentTemplate(templateNameFromCommand(instruction));
      appendChat(`已将当前作品的版式保存为“${template.name}”。打开模板库即可再次选用。此操作没有调用 AI。`, 'assistant');
    } catch (error) { appendChat(`保存模板失败：${error.message}`, 'assistant'); }
    schedulePersist();
    return;
  }
  if (sources.some(source => !source.text.trim())) { $('status').textContent = '有资料的文字为空，请修改或移除后再发送。'; return; }
  if (!deck.length) { await generateDeck(instruction); return; }
  const sourceContext = buildSourceContext(sources);
  appendChat(sources.length ? `${instruction}\n📎 ${sources.length} 份资料` : instruction, 'user'); $('chat-input').value = '';
  const pending = appendChat('正在分析并修改页面…', 'assistant');
  $('chat-send').disabled = true;
  $('new-deck').disabled = true;
  calls++;
  try {
    const summary = deck.map((slide, index) => ({ slide: index, layout: slide.layout, backgroundColor: slide.backgroundColor || null, elements: slide.elements.map(x => ({ id: x.id, type: x.type, text: x.type === 'text' ? x.text.slice(0, 240) : undefined, fontFace: x.fontFace, fontSize: x.fontSize, color: x.color, bold: x.bold, shape: x.shape, fillColor: x.fillColor })) }));
    const context = `当前共有${deck.length}页，最多12页。当前演示文稿：${JSON.stringify(summary)}\n近期对话：${JSON.stringify(chatTurns.slice(-4))}${sourceContext.text ? `\n${sourceContext.text}` : ''}`;
    const request = `AI编辑指令：${instruction}\n只返回 JSON：{"message":"你做了什么","operations":[{"action":"add_slide","after":3,"title":"新页标题","bullets":["要点"],"layout":"bullets"}]}。操作最多12个。action 可用 set_text(id,text)、add_text(text)、delete_element(id)、set_layout(layout)、set_background(color)、set_text_style(id,fontFace?,fontSize?,color?,bold?)、add_shape(shape,color)、set_shape_style(id,shape?,color?)、add_slide(after,title,bullets,layout)。已有页面用 slide 索引，从0开始；新增页面必须用 add_slide，after 是插入位置前一页的索引，例如在第4页后插入，after=3。连续插入3页依次用 after=3、4、5；不要用不存在的 slide 索引代替新增。总页数不超过12。shape 只能是 rect、roundRect、ellipse；fontFace 只能是 Microsoft YaHei、Arial、SimSun、KaiTi；fontSize 范围 10–60。颜色用 #RRGGBB。只修改用户要求的内容；根据资料总结，不要添加虚假数据。`;
    const addingPages = /(?:加|新增|插入|增加|添加|扩展).{0,30}(?:页|张)|(?:页|张).{0,15}(?:加|新增|插入|增加|添加)/.test(instruction);
    const response = await anna.llm.complete({ messages: [{ role: 'user', content: { type: 'text', text: context } }, { role: 'user', content: { type: 'text', text: request } }], maxTokens: addingPages ? 1800 : 1200, thinking: false });
    if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || 'Anna 调用失败');
    const reply = response?.result ?? response;
    tokens += reply.usage?.totalTokens || 0;
    quota += reply._meta?.quotaConsumed || 0;
    if (reply.stopReason === 'maxTokens') throw new Error('回复被截断，请缩短指令重试');
    const raw = reply.content?.text;
    if (typeof raw !== 'string') throw new Error('AI 未返回修改方案');
    const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    const result = applyEditPlan(deck, parsed);
    deck = result.slides;
    if (result.focusSlide !== null) selected = result.focusSlide;
    selectedElement = null;
    renderAll();
    pending.textContent = result.message || '修改已完成。';
    chatTurns.push({ user: instruction, assistant: pending.textContent });
  } catch (error) { pending.textContent = `修改失败：${llmErrorMessage(error)}。原页面已保留，请手动重试。`; $('chat-input').value = instruction; }
  finally {
    $('usage').textContent = `本次会话：${calls} 次请求，${tokens} tokens，${quota} CU（仅统计已返回的用量）`;
    $('chat-send').disabled = false;
    $('new-deck').disabled = false;
    schedulePersist();
  }
});

async function generateDeck(topic) {
  const audience = $('audience').value.trim();
  const count = Number($('count').value);
  const sourceContext = buildSourceContext(sources);
  if (!topic || topic.length > 400 || !audience || !Number.isInteger(count) || count < 2 || count > 12) { $('status').textContent = '请输入生成要求、目标受众，并选择 2–12 页。'; $('options-dialog').showModal(); return; }
  appendChat(sources.length ? `${topic}\n📎 ${sources.length} 份资料` : topic, 'user'); $('chat-input').value = '';
  const pending = appendChat('正在生成演示文稿…', 'assistant');
  $('chat-send').disabled = true;
  $('new-deck').disabled = true;
  $('status').textContent = '正在生成，请稍候…';
  calls++;
  try {
    const sourceInstruction = sourceContext.text ? `${sourceContext.text}\n` : '';
    const response = await anna.llm.complete({
      messages: [{ role: 'user', content: { type: 'text', text: `${sourceInstruction}请为主题“${topic}”生成面向“${audience}”的${count}页演示文稿。语言：${$('language').value}。只返回 JSON 对象，格式为 {"slides":[{"title":"标题","bullets":["要点"],"layout":"bullets"}]}。恰好 ${count} 页，每页不超过 5 个要点。layout 可用 cover、bullets、columns、comparison、process、summary；第一页 cover，末页 summary。不要虚构统计数字、研究结论或引用。` } }],
      maxTokens: 2400,
      thinking: false
    });
    if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || 'Anna 调用失败');
    const reply = response?.result ?? response;
    tokens += reply.usage?.totalTokens || 0;
    quota += reply._meta?.quotaConsumed || 0;
    if (reply.stopReason === 'maxTokens') throw new Error('生成内容被截断，请减少页数后重试');
    const raw = reply.content?.text;
    if (typeof raw !== 'string') throw new Error('AI 未返回文本');
    const json = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    deck = normalizeSlides(JSON.parse(json), count);
    deck = applyTemplate(deck, selectedTemplate());
    $('style').value = selectedTemplate().theme;
    currentTopic = topic;
    chatTurns.length = 0;
    selected = 0;
    selectedElement = null;
    renderAll();
    updateChatMode();
    $('status').textContent = `已生成 ${deck.length} 页。可以编辑、切换主题并导出。`;
    pending.textContent = `已生成 ${deck.length} 页。继续告诉我想修改什么。`;
  } catch (error) { $('status').textContent = `生成失败：${llmErrorMessage(error)}。`; pending.textContent = $('status').textContent; $('chat-input').value = topic; }
  finally {
    $('usage').textContent = `本次会话：${calls} 次请求，${tokens} tokens，${quota} CU（仅统计已返回的用量）`;
    $('chat-send').disabled = false;
    $('new-deck').disabled = false;
    schedulePersist();
  }
}

try {
  anna = await AnnaAppRuntime.connect();
  sessionStore = createSessionStore(anna.storage);
  let migrationWarning = '';
  try { await migrateLegacyHistory(sessionStore); }
  catch (error) { migrationWarning = `旧版本地历史尚未迁移：${error.message}`; }
  await initializeHistory();
  $('connection').textContent = 'Anna 已连接';
  $('status').textContent = migrationWarning || (deck.length ? '已恢复上次作品，可以继续修改。' : '输入主题并发送，即可生成演示文稿。');
  $('chat-send').disabled = false;
} catch (error) {
  $('connection').textContent = '连接失败';
  $('status').textContent = `无法读取 Anna 账号历史：${error.message}`;
}
