import { createPresentation, LAYOUTS, THEMES } from './presentation.mjs';

const ENTRY = 'slidecraft/deck.json';

export async function createDeckFile(PptxGenJS, zipLibrary, slides, theme) {
  if (!zipLibrary?.loadAsync) throw new Error('PPTX 组件未加载');
  const pptx = createPresentation(PptxGenJS, slides, theme);
  const output = await pptx.write({ outputType: 'blob', compression: true });
  const zip = await zipLibrary.loadAsync(await output.arrayBuffer());
  zip.file(ENTRY, JSON.stringify({ version: 1, theme, slides }));
  return new Blob([await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}

export async function importDeckFile(file, zipLibrary) {
  const zip = await zipLibrary.loadAsync(await file.arrayBuffer());
  if (!zip.file('ppt/presentation.xml')) throw new Error('不是有效的 PPTX 文件');
  const entry = zip.file(ENTRY);
  if (!entry) return importExternalPptx(zip);
  const data = JSON.parse(await entry.async('string'));
  if (data?.version !== 1 || !Object.hasOwn(THEMES, data.theme) || !Array.isArray(data.slides) || !data.slides.length || data.slides.length > 100) throw new Error('演示文稿数据无效');
  for (const slide of data.slides) {
    if (typeof slide?.title !== 'string' || !slide.title.trim() || !Array.isArray(slide.bullets) || !LAYOUTS.includes(slide.layout) || !Array.isArray(slide.elements)) throw new Error('演示文稿页面无效');
  }
  return { slides: data.slides, theme: data.theme };
}

const emu = 914400;
const attr = (xml, key) => new RegExp(`\\b${key}="([^"]*)"`).exec(xml)?.[1];
const decode = text => text.replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(?:amp|lt|gt|quot|apos);/g, value => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" })[value]);
const nodes = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'g'))].map(match => match[0]);
const first = (xml, pattern) => pattern.exec(xml)?.[0] || '';
function geometry(xml, width, height) {
  const transform = first(xml, /<a:xfrm\b[^>]*>[\s\S]*?<\/a:xfrm>/);
  const offset = first(transform, /<a:off\b[^>]*\/>/);
  const extent = first(transform, /<a:ext\b[^>]*\/>/);
  if (!offset || !extent) return null;
  const x = Number(attr(offset, 'x')) / width, y = Number(attr(offset, 'y')) / height;
  const w = Number(attr(extent, 'cx')) / width, h = Number(attr(extent, 'cy')) / height;
  if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  return { x: Math.max(0, x), y: Math.max(0, y), w: Math.min(w, 1 - Math.max(0, x)), h: Math.min(h, 1 - Math.max(0, y)) };
}
function color(xml) { return attr(first(xml, /<a:srgbClr\b[^>]*\/>/), 'val')?.toUpperCase(); }
function pathFromRelationship(target) {
  const parts = ['ppt', 'slides'];
  for (const part of target.replace(/\\/g, '/').split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}
async function importExternalPptx(zip) {
  const presentation = await zip.file('ppt/presentation.xml').async('string');
  const size = first(presentation, /<p:sldSz\b[^>]*\/>/);
  const width = Number(attr(size, 'cx')) || 13.333 * emu;
  const height = Number(attr(size, 'cy')) || 7.5 * emu;
  const slidePaths = Object.keys(zip.files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path)).sort((a, b) => Number(/slide(\d+)/.exec(a)[1]) - Number(/slide(\d+)/.exec(b)[1]));
  if (!slidePaths.length || slidePaths.length > 100) throw new Error('PPTX 没有可导入的页面');
  const slides = [];
  let unsupported = 0;
  for (const path of slidePaths) {
    const xml = await zip.file(path).async('string');
    const relXml = await zip.file(path.replace('/slides/', '/slides/_rels/') + '.rels')?.async('string') || '';
    const relationships = new Map([...relXml.matchAll(/<Relationship\b[^>]*\/>/g)].map(match => [attr(match[0], 'Id'), attr(match[0], 'Target')]));
    const elements = [];
    const tree = first(xml, /<p:spTree\b[^>]*>[\s\S]*?<\/p:spTree>/);
    const entries = [...tree.matchAll(/<p:(sp|pic)\b[^>]*>[\s\S]*?<\/p:\1>/g)];
    for (const match of entries) {
      const fragment = match[0];
      const box = geometry(fragment, width, height);
      if (!box || !box.w || !box.h) { unsupported++; continue; }
      if (match[1] === 'pic') {
        const embed = attr(first(fragment, /<a:blip\b[^>]*>/), 'r:embed');
        const target = relationships.get(embed);
        const imagePath = target && pathFromRelationship(target);
        const media = imagePath && zip.file(imagePath);
        const extension = imagePath?.split('.').pop()?.toLowerCase();
        if (!media || !['png', 'jpg', 'jpeg'].includes(extension)) { unsupported++; continue; }
        const mime = extension === 'png' ? 'image/png' : 'image/jpeg';
        elements.push({ id: crypto.randomUUID(), type: 'image', ...box, data: `data:${mime};base64,${await media.async('base64')}`, mime, alt: '导入的图片', role: 'custom' });
      } else {
        const content = nodes(fragment, 'a:p').map(paragraph => [...paragraph.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(run => decode(run[1])).join('')).filter(Boolean).join('\n');
        const fontSize = Number(attr(first(fragment, /<a:rPr\b[^>]*>/), 'sz')) / 100 || 19;
        const fillColor = color(first(fragment, /<p:spPr\b[^>]*>[\s\S]*?<\/p:spPr>/));
        if (fillColor) elements.push({ id: crypto.randomUUID(), type: 'shape', shape: 'rect', fillColor, ...box, role: 'custom' });
        if (content) elements.push({ id: crypto.randomUUID(), type: 'text', text: content, fontSize: Math.max(10, Math.min(60, fontSize)), color: color(first(fragment, /<p:txBody\b[^>]*>[\s\S]*?<\/p:txBody>/)), ...box, role: 'custom' });
      }
    }
    const firstText = elements.find(element => element.type === 'text')?.text;
    const backgroundColor = color(first(xml, /<p:bg\b[^>]*>[\s\S]*?<\/p:bg>/));
    slides.push({ title: firstText?.split('\n')[0].slice(0, 160) || `第 ${slides.length + 1} 页`, bullets: [], layout: 'freeform', imported: true, elements, ...(backgroundColor ? { backgroundColor } : {}) });
  }
  return { slides, theme: 'anna', warning: unsupported ? `${unsupported} 个复杂或不支持的元素未导入；请检查页面。` : '已导入可编辑的文字、基本形状和 PNG/JPEG 图片；动画、图表及母版效果可能无法还原。' };
}
