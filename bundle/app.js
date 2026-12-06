import { AnnaAppRuntime } from '/static/anna-apps/_sdk/latest/index.js';
import { normalizeSlides, syncElements, slideColors, THEMES, FONT_FACES, DEFAULT_FONT, addSourceImage, imageFromSource, elementLayer, hasImageCaptionCard } from './presentation.mjs';
import { applyEditPlan } from './ai-edit.mjs';
import { MAX_SOURCE_CHARS } from './source-extract.mjs';
import { buildSourceContext, MAX_ATTACHMENTS } from './source-context.mjs';
import { uploadSourceFile, completeWithSources } from './file-source.mjs';
import { createDeckFile, importDeckFile } from './deck-file.mjs';
import { createDeckLibrary, referencedDeckTemplate } from './deck-library.mjs';
import { isFullRegenerationRequest } from './chat-intent.mjs';
import { imageGenerationIntent } from './image-intent.mjs';
import { BUILTIN_TEMPLATES, loadTemplates, saveTemplates, applyTemplate, importJsonTemplate, isSaveTemplateCommand } from './templates.mjs';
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
let deckLibrary;
let savedDeckTemplates = [];
let selectedTemplateId = null;
let currentTheme = 'anna';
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
let pendingDeleteSessionId = null;
const greeting = '告诉我演示主题，我会生成可编辑的幻灯片。生成后，继续在这里告诉我想修改什么。';
const labels = { cover: '封面', bullets: '要点', columns: '双栏', comparison: '对比', process: '流程', summary: '总结', freeform: '自由画布' };
function llmErrorMessage(error) {
  const message = error?.message || String(error);
  if (/OpenAIModelNotFoundError|no longer available|no provider serves this model|model not found/i.test(message)) {
    return 'Anna 当前默认模型不可用。请在 Anna 的 LLM／模型设置中换一个可用模型，再回来手动重试';
  }
  return message;
}

function theme() { return currentTheme in THEMES ? currentTheme : 'anna'; }
function item(text, className = '') { const el = document.createElement('div'); el.textContent = text; el.className = className; return el; }
function renderPreview() {
  const root = $('preview');
  root.replaceChildren();
  root.dataset.theme = theme();
  if (!deck.length) { root.style.removeProperty('background-color'); root.style.removeProperty('background-image'); root.style.removeProperty('color'); root.style.removeProperty('--custom-bullet-bg'); root.removeAttribute('data-custom-bg'); root.append(item('生成后在这里预览页面', 'empty')); return; }
  const slide = deck[selected];
  const colors = slideColors(slide, theme());
  root.style.setProperty('background-color', `#${colors.bg}`, 'important');
  if (slide.backgroundImage?.data) root.style.setProperty('background-image', `linear-gradient(#00000061, #00000061), url("${slide.backgroundImage.data}")`, 'important');
  else root.style.removeProperty('background-image');
  root.style.setProperty('background-size', '100% 100%', 'important');
  root.style.setProperty('color', `#${colors.ink}`, 'important');
  root.style.setProperty('--custom-bullet-bg', colors.ink === 'FFFFFF' ? '#ffffff29' : '#00000017');
  if (colors.custom) root.dataset.customBg = ''; else root.removeAttribute('data-custom-bg');
  root.dataset.layout = slide.layout;
  const canvasWidth = root.clientWidth || 800;
  for (const element of (slide.imported ? slide.elements : [...slide.elements].sort((a, b) => elementLayer(a) - elementLayer(b)))) {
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
      if (hasImageCaptionCard(slide, element)) node.classList.add('image-caption');
      node.style.fontSize = `${(element.fontSize || 19) * canvasWidth / 960}px`;
      node.style.fontFamily = FONT_FACES.includes(element.fontFace) ? element.fontFace : DEFAULT_FONT;
      node.style.color = `#${element.color || (element.role === 'bullet' && slide.layout === 'cover' ? colors.muted : colors.ink)}`;
      node.style.fontWeight = element.bold ? '700' : '400';
    }
    root.append(node);
    if (element.type === 'text' && root.clientHeight && node.scrollHeight > node.clientHeight + 2) {
      const needed = Math.min(.96, (node.scrollHeight + 4) / root.clientHeight);
      element.h = Math.max(element.h, needed);
      element.y = Math.max(.02, Math.min(element.y, .98 - element.h));
      node.style.top = `${element.y * 100}%`;
      node.style.height = `${element.h * 100}%`;
    }
    if (element.id === selectedElement) node.append(item('', 'resize-handle'));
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
  $('reset-background').hidden = !deck[selected].backgroundColor && !deck[selected].backgroundImage;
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

$('slide-background').addEventListener('input', () => { if (!deck.length) return; deck[selected].backgroundColor = $('slide-background').value.slice(1).toUpperCase(); delete deck[selected].backgroundImage; renderPreview(); schedulePersist(); });
$('reset-background').addEventListener('click', () => { if (!deck.length) return; delete deck[selected].backgroundColor; delete deck[selected].backgroundImage; renderAll(); schedulePersist(); });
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
    const blob = await createDeckFile(window.PptxGenJS, window.JSZip, deck, theme());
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
$('import-pptx').addEventListener('click', () => $('import-pptx-file').click());
$('import-pptx-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (!/\.pptx$/i.test(file.name) || file.size > 20_000_000) throw new Error('请选择不超过 20 MB 的 PPTX 文件');
    $('status').textContent = '正在导入 PPTX…';
    const imported = await importDeckFile(file, window.JSZip);
    for (const slide of imported.slides) for (const element of slide.elements) {
      if (element.type !== 'image' || element.r2Key) continue;
      const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(element.data || '');
      if (!match) continue;
      const extension = match[1] === 'image/png' ? 'png' : 'jpg';
      const bytes = Math.floor(match[2].length * .75);
      const stored = await uploadSourceFile({ name: `imported-${crypto.randomUUID()}.${extension}`, size: bytes, type: match[1] }, anna.upload, async () => match[2], 8_000_000);
      element.r2Key = stored.r2Key; element.mime = match[1];
    }
    if (await persistConversation() === false) throw new Error('当前对话尚未保存');
    deck = imported.slides; currentTheme = imported.theme; currentTopic = file.name.replace(/\.pptx$/i, '');
    selected = 0; selectedElement = null; chatTurns.length = 0;
    renderAll(); updateChatMode(); schedulePersist();
    $('status').textContent = imported.warning || `已导入 ${deck.length} 页 PPTX。`;
  } catch (error) { $('status').textContent = `导入失败：${error.message}`; }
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
  const savedDeck = structuredClone(deck);
  const savedSources = structuredClone(sources);
  for (const source of savedSources) if (source.r2Key) delete source.data;
  for (const slide of savedDeck) {
    if (slide.backgroundImage?.r2Key) delete slide.backgroundImage.data;
    for (const element of slide.elements || []) if (element.type === 'image' && element.r2Key) delete element.data;
  }
  return {
    id: activeSessionId,
    title: sessionTitle || (currentTopic || messages.find(message => message.who === 'user')?.text || '新演示文稿').split('\n')[0].slice(0, 48),
    updatedAt: Date.now(),
    deck: savedDeck, sources: savedSources, messages,
    chatTurns: structuredClone(chatTurns), currentTopic, selected, selectedTemplateId,
    theme: theme(),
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
        await restoreConversation(saved); renderSessionList(); showHistory(false);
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
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'delete-history-button'; remove.textContent = '删除'; remove.setAttribute('aria-label', `删除历史对话：${session.title}`);
    remove.addEventListener('click', () => { pendingDeleteSessionId = session.id; showHistoryError(''); renderSessionList(); });
    if (pendingDeleteSessionId === session.id) {
      const prompt = item(`删除“${session.title || '未命名对话'}”？`, 'history-delete-prompt');
      const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'delete-history-confirm'; confirm.textContent = '确认删除';
      const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'delete-history-cancel'; cancel.textContent = '取消';
      cancel.onclick = () => { pendingDeleteSessionId = null; renderSessionList(); };
      confirm.onclick = async () => {
        if ($('chat-send').disabled || $('source-file').disabled) { showHistoryError('当前操作尚未完成，请稍后再删除。'); return; }
        confirm.disabled = true; cancel.disabled = true;
        try {
          clearTimeout(saveTimer);
          if (session.id === activeSessionId) await saveQueue;
          else if (await persistConversation() === false) throw new Error('当前对话尚未保存');
          await sessionStore.remove(session.id);
          sessions = await sessionStore.all();
          if (sessions.some(entry => entry.id === session.id)) throw new Error('Anna 账号存储仍返回这条对话，请稍后重试');
          pendingDeleteSessionId = null;
          if (session.id === activeSessionId) clearCurrentConversation(true);
          else renderSessionList();
          showHistoryError('');
          $('status').textContent = `已删除历史对话“${session.title || '未命名对话'}”。`;
        } catch (error) { showHistoryError(`删除失败：${error.message}`); renderSessionList(); }
      };
      row.replaceChildren(prompt, confirm, cancel);
    } else row.append(button, rename, remove);
    list.append(row);
  }
  if (!matches.length) list.append(item(query ? '没有匹配的对话' : '暂无历史对话', 'history-empty'));
}
function showHistoryError(message) { $('history-error').textContent = message; $('history-error').hidden = !message; }
function showHistory(visible) { $('chat-sidebar').classList.toggle('history-mode', visible); $('history-view').hidden = !visible; if (visible) { renderSessionList(); $('history-query').focus(); } else { pendingDeleteSessionId = null; showHistoryError(''); } }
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
async function restoreConversation(session) {
  activeSessionId = session.id;
  sessionTitle = session.title || '';
  deck = structuredClone(session.deck || []);
  deck.forEach(slide => { if (!Array.isArray(slide.elements)) syncElements(slide, true); });
  sources.splice(0, sources.length, ...structuredClone(session.sources || []));
  const imageRefs = new Map();
  for (const source of sources) if (source.r2Key && source.mime?.startsWith('image/')) imageRefs.set(source.r2Key, source);
  for (const slide of deck) {
    if (slide.backgroundImage?.r2Key) imageRefs.set(slide.backgroundImage.r2Key, slide.backgroundImage);
    for (const element of slide.elements || []) if (element.type === 'image' && element.r2Key) imageRefs.set(element.r2Key, element);
  }
  for (const [r2Key, reference] of imageRefs) {
    if (reference.data) continue;
    const signed = await anna.upload.confirm({ r2_key: r2Key });
    if (!signed?.download_url) throw new Error('历史图片链接已失效，请重新添加图片');
    const response = await fetch(signed.download_url);
    if (!response.ok) throw new Error('无法读取历史图片，请重新添加图片');
    const blob = await response.blob();
    const data = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
    for (const source of sources) if (source.r2Key === r2Key) source.data = data;
    for (const slide of deck) {
      if (slide.backgroundImage?.r2Key === r2Key) slide.backgroundImage.data = data;
      for (const element of slide.elements || []) if (element.r2Key === r2Key) element.data = data;
    }
  }
  chatTurns.splice(0, chatTurns.length, ...structuredClone(session.chatTurns || []));
  currentTopic = session.currentTopic || '';
  selected = Math.min(session.selected || 0, Math.max(0, deck.length - 1)); selectedElement = null;
  selectedTemplateId = [...allTemplates(), ...savedDeckTemplates].some(template => template.id === session.selectedTemplateId) ? session.selectedTemplateId : null;
  currentTheme = session.theme in THEMES ? session.theme : 'anna';
  calls = session.calls || 0; tokens = session.tokens || 0; quota = session.quota || 0;
  $('chat-history').replaceChildren();
  for (const message of session.messages || []) appendChat(message.text, message.who);
  if (!$('chat-history').children.length) appendChat(greeting, 'assistant');
  $('chat-input').value = session.draft || '';
  renderSources(); renderAll(); updateChatMode();
  $('status').textContent = '已打开历史对话。';
}
async function initializeHistory() {
  sessions = await sessionStore.all();
  deckLibrary = createDeckLibrary(anna.storage);
  savedDeckTemplates = await deckLibrary.list();
  renderSessionList();
}
function allTemplates() { return [...BUILTIN_TEMPLATES, ...customTemplates]; }
function selectedTemplate() { return allTemplates().find(template => template.id === selectedTemplateId) || null; }
function selectedDeckTemplate() { return savedDeckTemplates.find(template => template.id === selectedTemplateId) || null; }
async function storePptxTemplate(name, blob, slideCount, templateTheme = theme(), editable = false, design = []) {
  if (blob.size > 8_000_000) throw new Error('PPTX 超过 8 MB，无法存入模板库');
  const id = crypto.randomUUID();
  const filename = `${name.replace(/[\\/:*?"<>|]/g, '-').slice(0, 50) || 'presentation'}.pptx`;
  const uploaded = await uploadSourceFile(new File([blob], filename, { type: blob.type }), anna.upload);
  const template = { id, name: name.trim().slice(0, 80), r2Key: uploaded.r2Key, mime: uploaded.mime, slideCount, theme: templateTheme, editable, design, createdAt: Date.now() };
  await deckLibrary.put(template);
  savedDeckTemplates = await deckLibrary.list();
  renderTemplateLibrary();
  return template;
}
async function saveDeckTemplate(name, file) {
  if (!deck.length) throw new Error('请先生成演示文稿');
  const blob = file || await createDeckFile(window.PptxGenJS, window.JSZip, deck, theme());
  const design = deck.slice(0, 12).map(slide => ({ layout: slide.layout, backgroundColor: slide.backgroundColor, title: (({ x, y, w, h, fontSize, fontFace, color, bold }) => ({ x, y, w, h, fontSize, fontFace, color, bold }))(slide.elements.find(element => element.id === 'title') || {}), accentColors: slide.elements.filter(element => element.type === 'shape').map(element => element.fillColor).slice(0, 4) }));
  return storePptxTemplate(name, blob, deck.length, theme(), true, design);
}
function renderTemplateLibrary() {
  const list = $('template-list');
  list.replaceChildren();
  for (const template of savedDeckTemplates) {
    const card = document.createElement('div'); card.className = `template-card ${template.id === selectedTemplateId ? 'active' : ''}`;
    const sample = document.createElement('div'); sample.className = 'template-sample'; sample.dataset.theme = template.theme || 'anna';
    for (const [index, slot] of [{ x: .1, y: .14, w: .75, h: .12 }, { x: .12, y: .43, w: .64, h: .08 }, { x: .12, y: .62, w: .55, h: .08 }].entries()) {
      const bar = item('', index === 0 ? 'sample-slot title' : 'sample-slot');
      Object.assign(bar.style, { left: `${slot.x * 100}%`, top: `${slot.y * 100}%`, width: `${slot.w * 100}%`, height: `${slot.h * 100}%` });
      sample.append(bar);
    }
    const info = document.createElement('div'); info.className = 'template-info';
    const name = document.createElement('strong'); name.textContent = template.name;
    info.append(name, item(`${template.slideCount} 页完整 PPTX · 已存入 Anna 账号`, 'template-meta'));
    const actions = document.createElement('div'); actions.className = 'template-card-actions';
    const choose = document.createElement('button'); choose.type = 'button'; choose.textContent = template.id === selectedTemplateId ? '取消选用' : '作为风格参考';
    choose.onclick = () => { selectedTemplateId = selectedTemplateId === template.id ? null : template.id; renderTemplateLibrary(); schedulePersist(); $('template-status').textContent = selectedTemplateId ? `已选择“${template.name}”；生成时会把这份 PPTX 发给 AI 参考风格。` : '已取消选用。'; };
    const open = document.createElement('button'); open.type = 'button'; open.textContent = '打开编辑';
    open.onclick = async () => {
      try {
        const signed = await anna.upload.confirm({ r2_key: template.r2Key });
        const response = await fetch(signed.download_url);
        if (!response.ok) throw new Error('无法下载已保存的 PPTX');
        const imported = await importDeckFile(await response.blob(), window.JSZip);
        if (await persistConversation() === false) throw new Error('当前对话尚未保存');
        deck = imported.slides; currentTheme = imported.theme; currentTopic = template.name; selected = 0; selectedElement = null;
        renderAll(); updateChatMode(); schedulePersist(); $('template-dialog').close();
      } catch (error) { $('template-status').textContent = `打开失败：${error.message}`; }
    };
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = '删除记录';
    remove.onclick = async () => {
      if (!window.confirm(`删除模板记录“${template.name}”？`)) return;
      try { await deckLibrary.remove(template.id); savedDeckTemplates = await deckLibrary.list(); if (selectedTemplateId === template.id) selectedTemplateId = null; renderTemplateLibrary(); }
      catch (error) { $('template-status').textContent = `删除失败：${error.message}`; }
    };
    actions.append(choose); if (template.editable) actions.append(open); actions.append(remove); card.append(sample, info, actions); list.append(card);
  }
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
    const choose = document.createElement('button'); choose.type = 'button'; choose.textContent = template.id === selectedTemplateId ? '取消选用' : '选用';
    choose.addEventListener('click', () => { selectedTemplateId = selectedTemplateId === template.id ? null : template.id; renderTemplateLibrary(); schedulePersist(); $('template-status').textContent = selectedTemplateId ? `已选用“${template.name}”，下一次生成将使用它。` : '已取消选用，下一次由 AI 决定视觉主题。'; });
    actions.append(choose);
    if (deck.length) {
      const apply = document.createElement('button'); apply.type = 'button'; apply.textContent = '套用当前作品';
      apply.addEventListener('click', () => {
        try {
          deck = applyTemplate(deck, template);
          selectedTemplateId = template.id;
          selectedElement = null;
          currentTheme = template.theme;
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
        if (selectedTemplateId === template.id) selectedTemplateId = null;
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
  renderTemplateLibrary();
  return template;
}
$('template-open').addEventListener('click', () => { renderTemplateLibrary(); $('template-dialog').showModal(); });
$('template-close').addEventListener('click', () => $('template-dialog').close());
$('template-save').addEventListener('click', async () => {
  try {
    const name = $('template-name').value.trim() || `${currentTopic.slice(0, 24) || '我的演示'}`;
    const template = await saveDeckTemplate(name);
    $('template-name').value = '';
    $('template-status').textContent = `已保存完整 PPTX“${template.name}”到 Anna 账号模板库。`;
  } catch (error) { $('template-status').textContent = `保存失败：${error.message}`; }
});
$('template-file').addEventListener('change', async event => {
  const file = event.target.files?.[0]; event.target.value = '';
  if (!file) return;
  $('template-status').textContent = `正在导入 ${file.name}…`;
  try {
    if (file.name.toLowerCase().endsWith('.pptx')) {
      const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
      const count = Object.keys(zip.files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path)).length;
      if (!count) throw new Error('PPTX 没有页面');
      const template = await storePptxTemplate(file.name.replace(/\.pptx$/i, ''), file, count);
      $('template-status').textContent = `已保存完整 PPTX“${template.name}”；可作为下一次生成的风格参考。`;
    } else if (file.name.toLowerCase().endsWith('.json')) {
      const template = addCustomTemplate(importJsonTemplate(await file.text()));
      $('template-status').textContent = `已导入版式“${template.name}”。`;
    } else throw new Error('只支持 JSON 或 PPTX 模板');
  } catch (error) { $('template-status').textContent = `导入失败：${error.message}`; }
});
function templateNameFromCommand(value) {
  return value.match(/(?:叫做|命名为|名字是)\s*([^，。,.！!]{1,40})/)?.[1]?.trim() || `${currentTopic.slice(0, 24) || '我的演示'}`;
}
function updateChatMode() {
  $('chat-send').textContent = deck.length ? '发送修改指令' : '生成演示文稿';
  $('chat-input').placeholder = deck.length ? '例如：把第 1 页标题改得更有吸引力' : '例如：制作一份校园可持续发展计划演示文稿';
}
function updateSourceCount() {
  $('source-count').hidden = !sources.length;
  const legacyChars = sources.reduce((sum, source) => sum + (source.text?.trim().length || 0), 0);
  $('source-count').textContent = `${sources.length} 份原文件${legacyChars ? ` · 旧版资料 ${legacyChars} 字` : ''}`;
}
function renderSources() {
  const list = $('source-list');
  list.replaceChildren();
  for (const source of sources) {
    const details = document.createElement('details');
    details.className = 'source-item';
    const summary = document.createElement('summary');
    summary.textContent = `${source.name}${source.mime?.startsWith('image/') ? '（可用于幻灯片）' : ''}${source.truncated ? '（旧版文字已截取）' : ''}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '不再发送此文件';
    remove.addEventListener('click', () => {
      sources.splice(sources.indexOf(source), 1);
      renderSources();
      $('status').textContent = `已移除 ${source.name}。`;
      schedulePersist();
    });
    details.append(summary);
    if (source.r2Key) details.append(item(source.mime?.startsWith('image/') ? '图片已添加；可让 AI 将它插入页面或设为背景。' : '原文件已添加。发送指令时由 Anna AI 读取文件。', 'source-info'));
    else {
      const label = document.createElement('label'); label.textContent = '旧版提取文字（可修改）';
      const field = document.createElement('textarea'); field.value = source.text || ''; field.maxLength = MAX_SOURCE_CHARS; field.rows = 5;
      field.setAttribute('aria-label', `${source.name} 的旧版提取文字`);
      field.addEventListener('input', () => { source.text = field.value; updateSourceCount(); schedulePersist(); });
      details.append(label, field);
    }
    if (source.mime?.startsWith('image/')) {
      const background = document.createElement('button'); background.type = 'button'; background.textContent = '设为当前页背景';
      background.addEventListener('click', () => {
        if (!deck.length || !source.data) { $('status').textContent = '请先生成页面，并确认图片已加载。'; return; }
        deck[selected].backgroundImage = { data: source.data, alt: source.name, r2Key: source.r2Key, mime: source.mime };
        selectedElement = null; renderAll(); schedulePersist();
      });
      const insert = document.createElement('button'); insert.type = 'button'; insert.textContent = '插入当前页';
      insert.addEventListener('click', () => {
        if (!deck.length || !source.data) { $('status').textContent = '请先生成页面，并确认图片已加载。'; return; }
        const element = { id: crypto.randomUUID(), type: 'image', data: source.data, alt: source.name, r2Key: source.r2Key, mime: source.mime, x: .3, y: .3, w: .4, h: .4, role: 'custom' };
        deck[selected].elements.push(element); selectedElement = element.id; renderAll(); schedulePersist();
      });
      details.append(background, insert);
    }
    details.append(remove);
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
      $('status').textContent = `正在添加原文件 ${file.name}…`;
      try {
        sources.push({ ...await uploadSourceFile(file, anna?.upload), id: crypto.randomUUID() });
        added++;
        renderSources();
      } catch (error) { errors.push(`${file.name}：${error.message}`); }
    }
    $('status').textContent = `${added ? `已添加 ${added} 份原文件。` : ''}${errors.length ? ` ${errors.join('；')}` : '发送指令时 Anna AI 会读取这些文件。'}`;
    if (added) schedulePersist();
  } finally { $('source-file').disabled = false; }
});
function clearCurrentConversation(keepHistory = false) {
  clearTimeout(saveTimer);
  activeSessionId = crypto.randomUUID(); sessionTitle = '';
  deck = []; selected = 0; selectedElement = null; currentTopic = ''; chatTurns.length = 0;
  selectedTemplateId = null; currentTheme = 'anna';
  sources.splice(0); calls = 0; tokens = 0; quota = 0;
  $('chat-history').replaceChildren(); appendChat(greeting, 'assistant');
  $('chat-input').value = ''; $('source-file').value = '';
  renderSources(); renderAll(); updateChatMode(); renderSessionList(); if (!keepHistory) showHistory(false);
}
$('new-deck').addEventListener('click', async () => {
  if ($('chat-send').disabled || $('source-file').disabled) return;
  $('new-deck').disabled = true;
  if (await persistConversation() === false) { $('new-deck').disabled = false; return; }
  clearCurrentConversation();
  $('status').textContent = '新对话已开始。输入主题即可生成演示文稿。';
  $('new-deck').disabled = false;
  $('chat-input').focus();
});
$('history-open').addEventListener('click', () => showHistory(true));
$('history-back').addEventListener('click', () => showHistory(false));
$('history-new').addEventListener('click', () => $('new-deck').click());
$('history-query').addEventListener('input', renderSessionList);
$('chat-input').addEventListener('input', schedulePersist);
async function createGeneratedImageSource(prompt) {
  if (!anna?.image?.generate) throw new Error('当前 Anna SDK 不支持图片生成');
  calls++;
  const response = await anna.image.generate({ prompt, n: 1 });
  if (response?.ok === false) throw new Error(response.error?.message || 'Anna 图片生成失败');
  const result = response?.result ?? response;
  quota += result.usage?.quotaConsumed || result._meta?.quotaConsumed || 0;
  const image = result.images?.[0];
  if (!image?.url) throw new Error('Anna 没有返回图片链接');
  const downloaded = await fetch(image.url);
  if (!downloaded.ok) throw new Error('无法下载生成的图片');
  let blob = await downloaded.blob();
  if (!['image/png', 'image/jpeg'].includes(blob.type)) {
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0); bitmap.close();
    blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('无法转换生成的图片格式');
  }
  const extension = blob.type === 'image/png' ? 'png' : 'jpg';
  return uploadSourceFile(new File([blob], `generated-${Date.now()}.${extension}`, { type: blob.type }), anna.upload, undefined, 8_000_000);
}
async function generateSlideImage(instruction, intent) {
  appendChat(instruction, 'user'); $('chat-input').value = '';
  const pending = appendChat('正在生成图片并安排图文位置…', 'assistant');
  $('chat-send').disabled = true; $('new-deck').disabled = true;
  try {
    const slide = deck[intent.slide];
    const prompt = `${instruction}。用于演示文稿第 ${intent.slide + 1} 页。页面主题：${slide.title}。要点：${slide.bullets.join('；')}。生成一张适合演示文稿的清晰横向配图；不要在图中绘制文字。`;
    const source = await createGeneratedImageSource(prompt);
    const next = deck.map((page, index) => index === intent.slide ? { ...page, elements: page.elements.map(element => ({ ...element })) } : page);
    addSourceImage(next[intent.slide], [source], { sourceIndex: 0 });
    const file = await createDeckFile(window.PptxGenJS, window.JSZip, next, theme());
    const imported = await importDeckFile(file, window.JSZip);
    deck = imported.slides; selected = intent.slide; selectedElement = null;
    renderAll(); schedulePersist();
    pending.textContent = `已在第 ${intent.slide + 1} 页加入图片，并调整文字位置。`;
    chatTurns.push({ user: instruction, assistant: pending.textContent });
  } catch (error) { pending.textContent = `图片生成失败：${llmErrorMessage(error)}。原页面已保留。`; $('chat-input').value = instruction; }
  finally { $('chat-send').disabled = false; $('new-deck').disabled = false; schedulePersist(); }
}
$('chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const instruction = $('chat-input').value.trim();
  if (!instruction) return;
  if (isSaveTemplateCommand(instruction)) {
    appendChat(instruction, 'user'); $('chat-input').value = '';
    try {
      const template = await saveDeckTemplate(templateNameFromCommand(instruction));
      appendChat(`已将完整 PPTX 保存为“${template.name}”。下次可以说“以${template.name}为模板”让 AI 参考它的风格。此操作没有调用 AI。`, 'assistant');
    } catch (error) { appendChat(`保存模板失败：${error.message}`, 'assistant'); }
    schedulePersist();
    return;
  }
  if (sources.some(source => !source.r2Key && !source.text?.trim())) { $('status').textContent = '旧版资料文字为空，请修改或移除后再发送。'; return; }
  if (deck.length) {
    try { const imageIntent = imageGenerationIntent(instruction, deck.length, selected); if (imageIntent) { await generateSlideImage(instruction, imageIntent); return; } }
    catch (error) { $('status').textContent = error.message; return; }
  }
  if (deck.length && isFullRegenerationRequest(instruction)) { await generateDeck(instruction, true); return; }
  if (deck.length && referencedDeckTemplate(instruction, savedDeckTemplates) && /(?:以|按照|基于).*(?:模板|风格)/.test(instruction)) { await generateDeck(instruction); return; }
  if (!deck.length) { await generateDeck(instruction); return; }
  const sourceContext = buildSourceContext(sources);
  appendChat(sources.length ? `${instruction}\n📎 ${sources.length} 份资料` : instruction, 'user'); $('chat-input').value = '';
  const pending = appendChat('正在分析并修改页面…', 'assistant');
  $('chat-send').disabled = true;
  $('new-deck').disabled = true;
  calls++;
  try {
    const summary = deck.map((slide, index) => ({ slide: index, layout: slide.layout, backgroundColor: slide.backgroundColor || null, hasBackgroundImage: !!slide.backgroundImage, elements: slide.elements.map(x => ({ id: x.id, type: x.type, text: x.type === 'text' ? x.text.slice(0, 240) : undefined, fontFace: x.fontFace, fontSize: x.fontSize, color: x.color, bold: x.bold, shape: x.shape, fillColor: x.fillColor })) }));
    const reusableImages = deck.flatMap((slide, slideIndex) => slide.elements.filter(element => element.type === 'image' && element.data).map(element => ({ ...element, name: `第${slideIndex + 1}页已有图片`, mime: element.mime || element.data?.match(/^data:([^;]+);/)?.[1] })));
    const imageInputs = [...sources, ...reusableImages];
    const imageSources = imageInputs.map((source, index) => source.mime?.startsWith('image/') ? { sourceIndex: index, name: source.name } : null).filter(Boolean);
    const wantsBackgroundImage = /背景/.test(instruction) && !/(?:不要|不需要|无需)背景/.test(instruction);
    const wantsForegroundImage = /图片|图像|照片|插画|配图/.test(instruction) && !/(?:不要|不需要|无需)图片/.test(instruction);
    const wantsMedia = wantsBackgroundImage || wantsForegroundImage;
    const context = `当前视觉主题为${theme()}，共有${deck.length}页。可用图片资料：${JSON.stringify(imageSources)}。当前演示文稿：${JSON.stringify(summary)}\n元素定位：删除或修改元素时，id 必须来自目标页 elements 中现有的 id，不能自造；可附 matchText 填元素修改前的完整文字，以便校验和唯一定位。一次删除多个要点时沿用上面列出的原始 id。\n近期对话：${JSON.stringify(chatTurns.slice(-4))}${sourceContext.text ? `\n${sourceContext.text}` : ''}`;
    const request = `AI编辑指令：${instruction}\n只返回 JSON：{"message":"你做了什么","operations":[{"action":"add_slide","after":3,"title":"新页标题","bullets":["要点"],"layout":"bullets"}]}。action 可用 set_text(id,text)、add_text(text)、delete_element(id)、set_layout(layout)、set_background(color)、set_background_image(sourceIndex)、remove_background_image、add_image(sourceIndex,x?,y?,w?,h?)、set_theme(theme)、set_text_style(id,fontFace?,fontSize?,color?,bold?)、add_shape(shape,color)、set_shape_style(id,shape?,color?)、add_slide(after,title,bullets,layout,backgroundImageSource?,images?)。图片必须引用可用图片资料中的 sourceIndex，从0开始；用户要求用上传图片做背景时用 set_background_image，要求插入图片时用 add_image。图片位置和尺寸是0到1的画布比例，必须在画布内；图片与文字不要重叠。可用 freeform 排版来自由构图。若用户要求新生成图片，不要凭空填 sourceIndex；图片生成由应用单独处理。视觉主题用 set_theme，theme 只能是 anna（暖光）、midnight（深海）、violet（暮紫），该操作不需要 slide。已有页面用 slide 索引，从0开始；新增页面必须用 add_slide，after 是插入位置前一页的索引，例如在第4页后插入，after=3。连续插入3页依次用 after=3、4、5；不要用不存在的 slide 索引代替新增。shape 只能是 rect、roundRect、ellipse；fontFace 只能是 Microsoft YaHei、Arial、SimSun、KaiTi；fontSize 范围 10–60。颜色用 #RRGGBB。只修改用户要求的内容；根据资料总结，不要添加虚假数据。`;
    const addingPages = /(?:加|新增|插入|增加|添加|扩展).{0,30}(?:页|张)|(?:页|张).{0,15}(?:加|新增|插入|增加|添加)/.test(instruction);
    const imageGuidance = wantsMedia ? '\n如需新图片，在 add_slide 中使用 imagePrompt 或 backgroundImagePrompt，或使用 generate_image / generate_background_image 操作，附上 prompt；图片注解写入 bullets 或 add_text。没有可用图片资料时，绝不能捏造 sourceIndex。用户同时要求背景和配图时，分别指定生成意图；应用最多生成两张。' : '';
    const response = await completeWithSources(anna, sources, [{ role: 'user', content: { type: 'text', text: context } }, { role: 'user', content: { type: 'text', text: request + imageGuidance } }], addingPages ? 1800 : 1200);
    if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || 'Anna 调用失败');
    const reply = response?.result ?? response;
    tokens += reply.usage?.totalTokens || 0;
    quota += reply._meta?.quotaConsumed || 0;
    if (reply.stopReason === 'maxTokens') throw new Error('回复被截断，请缩短指令重试');
    const raw = reply.content?.text;
    if (typeof raw !== 'string') throw new Error('AI 未返回修改方案');
    const parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, ''));
    const result = applyEditPlan(deck, parsed, undefined, imageInputs, wantsMedia);
    const targetIndex = result.insertedSlides[0] ?? result.focusSlide ?? selected;
    const target = result.slides[targetIndex];
    const requests = [...result.imageRequests];
    if (result.insertedSlides.length && target) {
      if (wantsBackgroundImage && !target.backgroundImage && !requests.some(request => request.slide === targetIndex && request.background)) requests.push({ slide: targetIndex, background: true, prompt: '' });
      if (wantsForegroundImage && !target.elements.some(element => element.type === 'image') && !requests.some(request => request.slide === targetIndex && !request.background)) requests.push({ slide: targetIndex, background: false, prompt: '' });
    }
    const imageErrors = [];
    for (const request of requests.slice(0, 2)) {
      try {
        const page = result.slides[request.slide];
        if (!page) throw new Error('目标页面不存在');
        const prompt = `${request.prompt || instruction}。为演示文稿第 ${request.slide + 1} 页“${page.title}”制作${request.background ? '背景图' : '主题配图'}。${request.background ? '保持主体简洁，并为文字留出空白区域。' : '不要在图中绘制文字。'}`;
        const source = await createGeneratedImageSource(prompt);
        if (request.background) page.backgroundImage = imageFromSource([source], 0);
        else addSourceImage(page, [source], { sourceIndex: 0 });
      } catch (error) { imageErrors.push(llmErrorMessage(error)); }
    }
    const nextTheme = result.theme || theme();
    const file = await createDeckFile(window.PptxGenJS, window.JSZip, result.slides, nextTheme);
    const imported = await importDeckFile(file, window.JSZip);
    deck = imported.slides;
    currentTheme = imported.theme;
    if (result.focusSlide !== null) selected = result.focusSlide;
    selectedElement = null;
    renderAll();
    pending.textContent = `${result.message || '修改已完成。'}${imageErrors.length ? ` 图片生成失败：${imageErrors.join('；')}。新增内容已保留，可单独重试图片。` : ''}`;
    chatTurns.push({ user: instruction, assistant: pending.textContent });
  } catch (error) { pending.textContent = `修改失败：${llmErrorMessage(error)}。原页面已保留，请手动重试。`; $('chat-input').value = instruction; }
  finally {
    $('chat-send').disabled = false;
    $('new-deck').disabled = false;
    schedulePersist();
  }
});

async function generateDeck(topic, regenerate = false) {
  const sourceContext = buildSourceContext(sources);
  const wantsImage = !/(?:不要|不需要|无需|无)图片/.test(topic) && /(?:带|有|加|用|含|要).{0,6}(?:图片|图像)|配图|插画|图文/.test(topic);
  const availableImages = sources.map((source, index) => source.mime?.startsWith('image/') ? index : -1).filter(index => index >= 0);
  if (!topic || topic.length > 400) { $('status').textContent = '请输入生成要求。'; return; }
  const previous = { deck, selected, selectedElement, currentTheme, currentTopic };
  const reuseTopic = regenerate && !/(?:关于|主题|题目)/.test(topic);
  const previousContext = reuseTopic ? `用户要求重新制作整份 PPT，沿用原需求“${previous.currentTopic || '未指定'}”。原作品内容线索：${JSON.stringify(previous.deck.slice(0, 8).map(slide => ({ title: slide.title, bullets: slide.bullets.slice(0, 4) })) ).slice(0, 1600)}。请重新设计，不要沿用旧页面位置。\n` : '';
  appendChat(sources.length ? `${topic}\n📎 ${sources.length} 份资料` : topic, 'user'); $('chat-input').value = '';
  const pending = appendChat('正在生成演示文稿…', 'assistant');
  $('chat-send').disabled = true;
  $('new-deck').disabled = true;
  $('status').textContent = '正在生成，请稍候…';
  calls++;
  try {
    const namedTemplate = referencedDeckTemplate(topic, savedDeckTemplates);
    const referenceTemplate = namedTemplate || selectedDeckTemplate();
    if (namedTemplate) selectedTemplateId = namedTemplate.id;
    const requestSources = referenceTemplate ? [...sources, { name: `${referenceTemplate.name}.pptx`, mime: referenceTemplate.mime, r2Key: referenceTemplate.r2Key }] : sources;
    const designInstruction = `请设计完整的幻灯片视觉，而不只是列大纲。每页必须有具体、有意义的 title，不能写“无标题”“标题”等占位词。文字框之间不能重叠，正文与标题要留出空间。每页可额外返回 backgroundColor（#RRGGBB）、titleStyle、bulletStyles、shapes、texts。titleStyle 和 bulletStyles 的每项可含 x,y,w,h,fontSize,fontFace,color,bold；shapes 每项为 {shape:"rect|roundRect|ellipse",color:"#RRGGBB",x,y,w,h}；texts 每项为 {text,x,y,w,h,fontSize?,fontFace?,color?,bold?}。坐标和尺寸均是0到1的页面比例且不能越界。可用字体为 Microsoft YaHei、Arial、SimSun、KaiTi。若给了参考 PPTX，尽量沿用其具体配色、文字层级和构图。${referenceTemplate?.design?.length ? `参考演示的结构化设计提示：${JSON.stringify(referenceTemplate.design)}。` : ''}`;
    const sourceInstruction = `${sourceContext.text ? `${sourceContext.text}\n` : ''}${previousContext}${designInstruction}\n`;
    const response = await completeWithSources(anna, requestSources, [
      { role: 'user', content: { type: 'text', text: `${sourceInstruction}请根据用户要求“${topic}”制作演示文稿。请直接阅读附件原文件，保留其中准确的事实、结构和关键图表信息。${referenceTemplate ? `附件中的“${referenceTemplate.name}.pptx”是风格模板：参考其配色、字体层级、留白和版式，但不要照抄旧文字内容。` : ''}由你根据用户要求和资料决定目标受众、语言、页数、视觉主题和每页排版；用户明确指定的条件必须遵守，未指定页数时按内容选择。可用图片资料：${JSON.stringify(sources.map((source, sourceIndex) => source.mime?.startsWith('image/') ? { sourceIndex, name: source.name } : null).filter(Boolean))}。只有引用已上传图片时才填写 backgroundImageSource 或 images 中的 sourceIndex；没有上传图片时绝不能捏造 sourceIndex。${wantsImage ? '用户需要图片。请为一页提供 imagePrompt，描述要生成的配图；应用会据此生成一张图片并放进页面。' : ''}每页必须有具体 title；正文要点放在 bullets 字符串数组中，没有要点时写 []。图片位置和尺寸使用0到1的画布比例。只返回 JSON 对象，格式为 {"theme":"anna","slides":[{"title":"标题","bullets":["要点"],"layout":"bullets","imagePrompt":"可选的配图描述"}]}。theme 只能是 anna（暖光）、midnight（深海）、violet（暮紫）；layout 可用 cover、bullets、columns、comparison、process、summary、freeform。需要自由构图时用 freeform，并用 titleStyle、bulletStyles、texts 和 shapes 指定元素位置。图片与正文必须占不同区域，不得重叠。每页不超过 5 个要点；不要虚构统计数字、研究结论或引用。` } }
    ], 4000);
    if (response?.ok === false) throw new Error(response.error?.message || response.error?.code || 'Anna 调用失败');
    const reply = response?.result ?? response;
    tokens += reply.usage?.totalTokens || 0;
    quota += reply._meta?.quotaConsumed || 0;
    if (reply.stopReason === 'maxTokens') throw new Error('生成内容被截断，请缩短要求或分批生成后手动重试');
    const raw = reply.content?.text;
    if (typeof raw !== 'string') throw new Error('AI 未返回文本');
    const json = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    const generated = JSON.parse(json);
    if (generated?.theme !== undefined && !Object.hasOwn(THEMES, generated.theme)) throw new Error('AI 返回了未知视觉主题');
    const template = selectedTemplate();
    const cleanGenerated = wantsImage && !availableImages.length
      ? { ...generated, slides: generated.slides?.map(slide => ({ ...slide, backgroundImageSource: undefined, images: Array.isArray(slide?.images) ? slide.images.filter(image => image?.sourceIndex === undefined) : slide?.images })) }
      : generated;
    let composed = normalizeSlides(cleanGenerated, sources);
    if (template) composed = applyTemplate(composed, template);
    let imageWarning = '';
    if (wantsImage && !composed.some(slide => slide.elements.some(element => element.type === 'image') || slide.backgroundImage)) {
      const promptedIndex = generated.slides.findIndex(slide => typeof slide?.imagePrompt === 'string' && slide.imagePrompt.trim());
      const imageSlide = promptedIndex >= 0 ? promptedIndex : Math.min(1, composed.length - 1);
      try {
        const source = availableImages.length
          ? sources[availableImages[0]]
          : await createGeneratedImageSource(`${generated.slides[imageSlide]?.imagePrompt || `为“${topic}”制作演示配图`}。页面标题：${composed[imageSlide].title}。不要在图中绘制文字。`);
        addSourceImage(composed[imageSlide], [source], { sourceIndex: 0 });
      } catch (error) { imageWarning = `；配图生成失败：${llmErrorMessage(error)}。可在聊天中单独重试`; }
    }
    const composedTheme = template?.theme || (generated.theme in THEMES ? generated.theme : 'anna');
    $('status').textContent = 'AI 已完成设计，正在生成 PPTX 并导入编辑器…';
    const pptxFile = await createDeckFile(window.PptxGenJS, window.JSZip, composed, composedTheme);
    const imported = await importDeckFile(pptxFile, window.JSZip);
    deck = imported.slides;
    currentTheme = imported.theme;
    currentTopic = reuseTopic && previous.currentTopic ? previous.currentTopic : topic;
    chatTurns.length = 0;
    selected = 0;
    selectedElement = null;
    renderAll();
    updateChatMode();
    $('status').textContent = `已生成 ${deck.length} 页${imageWarning}。可以编辑、切换主题并导出。`;
    pending.textContent = `已生成 ${deck.length} 页${imageWarning}。继续告诉我想修改什么。`;
    try { await saveDeckTemplate(currentTopic.slice(0, 60), pptxFile); }
    catch (error) { $('status').textContent = `演示文稿已生成，但模板库保存失败：${error.message}`; }
  } catch (error) { ({ deck, selected, selectedElement, currentTheme, currentTopic } = previous); renderAll(); updateChatMode(); $('status').textContent = `生成失败：${llmErrorMessage(error)}。`; pending.textContent = $('status').textContent; $('chat-input').value = topic; }
  finally {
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
