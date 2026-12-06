import { LAYOUTS, THEMES, FONT_FACES, SHAPE_TYPES, defaultElements, normalizeBackgroundColor, normalizeStyleColor, syncElements } from './presentation.mjs';

export const TEMPLATE_STORAGE_KEY = 'slidecraft-templates-v1';
const MAX_LIBRARY_ITEMS = 20;
const MAX_TEMPLATE_BYTES = 8_000_000;
const SLOT_KEYS = ['x', 'y', 'w', 'h', 'fontSize', 'bold', 'fontFace', 'color'];

export function isSaveTemplateCommand(value) {
  return /(?:保存|存进|存到|收藏).*(?:模板|template)/i.test(value);
}

function slotFrom(element) {
  return Object.fromEntries(SLOT_KEYS.map(key => [key, element[key]]));
}

function validateSlot(slot) {
  if (!slot || typeof slot !== 'object') throw new Error('模板文字框无效');
  for (const key of ['x', 'y', 'w', 'h']) if (!Number.isFinite(slot[key]) || slot[key] < 0 || slot[key] > 1) throw new Error('模板文字框位置无效');
  if (slot.w <= 0 || slot.h <= 0 || slot.x + slot.w > 1.01 || slot.y + slot.h > 1.01) throw new Error('模板文字框尺寸无效');
  if (!Number.isFinite(slot.fontSize) || slot.fontSize < 8 || slot.fontSize > 72 || typeof slot.bold !== 'boolean') throw new Error('模板文字样式无效');
  if (slot.fontFace !== undefined && !FONT_FACES.includes(slot.fontFace)) throw new Error('模板字体无效');
  return { ...Object.fromEntries(['x', 'y', 'w', 'h', 'fontSize', 'bold'].map(key => [key, slot[key]])), ...(slot.fontFace ? { fontFace: slot.fontFace } : {}), ...(slot.color ? { color: normalizeStyleColor(slot.color, '模板字色') } : {}) };
}

function validateDecoration(element) {
  if (!element || !SHAPE_TYPES.includes(element.shape)) throw new Error('模板图形无效');
  const { x, y, w, h } = element;
  if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.01 || y + h > 1.01) throw new Error('模板图形位置无效');
  return { shape: element.shape, fillColor: normalizeStyleColor(element.fillColor, '模板图形填充色'), x, y, w, h };
}

export function validateTemplate(value) {
  if (!value || value.version !== 1 || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80 || !Object.hasOwn(THEMES, value.theme)) throw new Error('模板名称或主题无效');
  if (!Array.isArray(value.slides) || value.slides.length < 2 || value.slides.length > 12) throw new Error('模板需要 2–12 页版式');
  return {
    version: 1,
    id: typeof value.id === 'string' && value.id.length <= 100 ? value.id : crypto.randomUUID(),
    name: value.name.trim(),
    theme: value.theme,
    slides: value.slides.map(slide => {
      if (!slide || !LAYOUTS.includes(slide.layout) || !Array.isArray(slide.bullets) || slide.bullets.length > 8) throw new Error('模板页面无效');
      if (slide.decorations && (!Array.isArray(slide.decorations) || slide.decorations.length > 20)) throw new Error('模板图形数量无效');
      return { layout: slide.layout, title: validateSlot(slide.title), bullets: slide.bullets.map(validateSlot), decorations: (slide.decorations || []).map(validateDecoration), ...(slide.backgroundColor ? { backgroundColor: normalizeBackgroundColor(slide.backgroundColor) } : {}) };
    })
  };
}

function makeBuiltin(id, name, theme, layouts, offset = 0) {
  const slides = layouts.map((layout, index) => {
    const data = { title: '标题', bullets: ['要点一', '要点二', '要点三'], layout };
    const elements = defaultElements(data);
    const title = slotFrom(elements[0]);
    title.x = Math.max(0.04, title.x + offset);
    title.w = Math.min(0.9, title.w - Math.abs(offset));
    const bullets = elements.slice(1).map(slotFrom);
    if (index > 0 && index < layouts.length - 1 && offset) {
      bullets.forEach(slot => { slot.x = Math.max(0.04, Math.min(0.9 - slot.w, slot.x + offset)); });
    }
    return { layout, title, bullets };
  });
  return validateTemplate({ version: 1, id, name, theme, slides });
}

export const BUILTIN_TEMPLATES = [
  makeBuiltin('builtin-anna', '暖光提案', 'anna', ['cover', 'bullets', 'columns', 'summary']),
  makeBuiltin('builtin-midnight', '深海汇报', 'midnight', ['cover', 'comparison', 'process', 'summary'], 0.025),
  makeBuiltin('builtin-violet', '暮紫课堂', 'violet', ['cover', 'columns', 'bullets', 'summary'], -0.025)
];

export function captureTemplate(slides, name, theme) {
  if (!Array.isArray(slides) || slides.length < 2 || slides.length > 12) throw new Error('请先生成 2–12 页演示文稿');
  const captured = slides.map(slide => {
    const elements = slide.elements || defaultElements(slide);
    const title = elements.find(element => element.id === 'title') || defaultElements(slide)[0];
    return { layout: slide.layout, title: slotFrom(title), bullets: elements.filter(element => element.role === 'bullet').map(slotFrom), decorations: elements.filter(element => element.type === 'shape').map(({ shape, fillColor, x, y, w, h }) => ({ shape, fillColor, x, y, w, h })), ...(slide.backgroundColor ? { backgroundColor: slide.backgroundColor } : {}) };
  });
  return validateTemplate({ version: 1, id: crypto.randomUUID(), name, theme, slides: captured });
}

function templatePage(template, index, total) {
  if (index === 0) return template.slides[0];
  if (index === total - 1) return template.slides.at(-1);
  const middle = template.slides.slice(1, -1);
  return middle.length ? middle[(index - 1) % middle.length] : template.slides[0];
}

export function applyTemplate(slides, inputTemplate) {
  const template = validateTemplate(inputTemplate);
  return slides.map((source, index) => {
    const slide = { ...source, bullets: [...source.bullets] };
    const page = templatePage(template, index, slides.length);
    slide.layout = page.layout;
    if (page.backgroundColor) slide.backgroundColor = page.backgroundColor; else delete slide.backgroundColor;
    syncElements(slide, true);
    slide.elements = slide.elements.filter(element => element.type !== 'shape');
    Object.assign(slide.elements.find(element => element.id === 'title'), page.title);
    slide.elements.filter(element => element.role === 'bullet').forEach((element, n) => {
      if (page.bullets[n]) Object.assign(element, page.bullets[n]);
    });
    for (const shape of page.decorations) slide.elements.push({ ...shape, id: crypto.randomUUID(), type: 'shape', role: 'custom' });
    return slide;
  });
}

export function loadTemplates(storage) {
  try {
    const values = JSON.parse(storage.getItem(TEMPLATE_STORAGE_KEY) || '[]');
    return Array.isArray(values) ? values.slice(0, MAX_LIBRARY_ITEMS).map(validateTemplate) : [];
  } catch { return []; }
}

export function saveTemplates(storage, templates) {
  if (templates.length > MAX_LIBRARY_ITEMS) throw new Error(`模板库最多保存 ${MAX_LIBRARY_ITEMS} 个模板`);
  storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates.map(validateTemplate)));
}

export async function importPptxTemplate(file, zipLibrary, theme = 'anna') {
  if (!file || file.size > MAX_TEMPLATE_BYTES) throw new Error('PPTX 模板不能超过 8 MB');
  if (!zipLibrary?.loadAsync) throw new Error('PPTX 解析组件未加载');
  const zip = await zipLibrary.loadAsync(await file.arrayBuffer());
  const presentation = await zip.file('ppt/presentation.xml')?.async('string');
  const size = presentation?.match(/<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
  const slideWidth = Number(size?.[1]) || 12192000;
  const slideHeight = Number(size?.[2]) || 6858000;
  const names = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/)[1]) - Number(b.match(/slide(\d+)/)[1])).slice(0, 12);
  if (names.length < 2) throw new Error('PPTX 模板需要至少 2 页');
  const slides = [];
  for (const [index, name] of names.entries()) {
    const xml = await zip.file(name).async('string');
    const slots = [];
    for (const match of xml.matchAll(/<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g)) {
      const shape = match[1];
      if (!/<a:t\b/.test(shape)) continue;
      const transform = shape.match(/<a:xfrm\b[^>]*>[\s\S]*?<a:off\b[^>]*x="(\d+)"[^>]*y="(\d+)"[^>]*\/>[\s\S]*?<a:ext\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/);
      if (!transform) continue;
      const font = shape.match(/<a:rPr\b[^>]*sz="(\d+)"/);
      const bold = /<a:rPr\b[^>]*b="1"/.test(shape);
      const slot = { x: Number(transform[1]) / slideWidth, y: Number(transform[2]) / slideHeight, w: Number(transform[3]) / slideWidth, h: Number(transform[4]) / slideHeight, fontSize: font ? Number(font[1]) / 100 : 20, bold };
      try { slots.push(validateSlot(slot)); } catch { /* Ignore off-canvas or unsupported shapes. */ }
      if (slots.length >= 9) break;
    }
    if (!slots.length) throw new Error(`PPTX 第 ${index + 1} 页没有可识别的文字框`);
    const layout = index === 0 ? 'cover' : index === names.length - 1 ? 'summary' : 'bullets';
    slides.push({ layout, title: slots[0], bullets: slots.slice(1) });
  }
  return validateTemplate({ version: 1, id: crypto.randomUUID(), name: file.name.replace(/\.pptx$/i, '').slice(0, 80), theme, slides });
}

export function importJsonTemplate(text) {
  if (text.length > 250_000) throw new Error('模板 JSON 不能超过 250 KB');
  const imported = validateTemplate(JSON.parse(text));
  imported.id = crypto.randomUUID();
  return imported;
}
