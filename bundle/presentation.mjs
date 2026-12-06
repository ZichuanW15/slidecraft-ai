export const LAYOUTS = ['cover', 'bullets', 'columns', 'comparison', 'process', 'summary', 'freeform'];
export const FONT_FACES = ['Microsoft YaHei', 'Arial', 'SimSun', 'KaiTi'];
export const DEFAULT_FONT = FONT_FACES[0];
export const SHAPE_TYPES = ['rect', 'roundRect', 'ellipse'];
export const THEMES = {
  anna: { name: '暖光', bg: 'FFFAF5', ink: '242337', accent: 'E66E36', soft: 'FBE8DA', muted: '777586' },
  midnight: { name: '深海', bg: '142139', ink: 'F8FAFF', accent: '63D4C7', soft: '263A55', muted: 'B4C5D7' },
  violet: { name: '暮紫', bg: 'F7F4FF', ink: '28213F', accent: '815CF5', soft: 'E9E1FF', muted: '797089' }
};

export function normalizeStyleColor(value, label = '颜色') {
  if (typeof value !== 'string') throw new Error(`${label}无效`);
  const named = { red: 'C62828', '红色': 'C62828', blue: '1565C0', '蓝色': '1565C0', green: '2E7D32', '绿色': '2E7D32', black: '171717', '黑色': '171717', white: 'FFFFFF', '白色': 'FFFFFF' };
  const color = named[value.trim().toLowerCase()] || value.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(color)) throw new Error(`${label}需要是 #RRGGBB 格式`);
  return color.toUpperCase();
}
export function normalizeBackgroundColor(value) { return normalizeStyleColor(value, '背景色'); }

export function imageFromSource(sources, sourceIndex) {
  if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex >= sources.length) throw new Error('AI 指定了不存在的图片资料');
  const source = sources[sourceIndex];
  if (!source?.mime?.startsWith('image/') || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(source.data || '')) throw new Error('所选资料不是可插入的图片，请重新添加图片');
  return { data: source.data, alt: source.name, r2Key: source.r2Key, mime: source.mime };
}

export function addSourceImage(slide, sources, spec, idFactory = () => crypto.randomUUID()) {
  const image = imageFromSource(sources, spec.sourceIndex);
  const position = { x: spec.x ?? .56, y: spec.y ?? .3, w: spec.w ?? .36, h: spec.h ?? .5 };
  if (Object.values(position).some(value => typeof value !== 'number' || !Number.isFinite(value)) || position.w <= 0 || position.h <= 0 || position.x < 0 || position.y < 0 || position.x + position.w > 1 || position.y + position.h > 1) throw new Error('图片位置或尺寸无效');
  const element = { id: idFactory(), type: 'image', ...image, ...position, role: 'custom' };
  const firstText = slide.elements.findIndex(item => item.type === 'text');
  if (slide.imported && firstText >= 0) slide.elements.splice(firstText, 0, element);
  else slide.elements.push(element);
  arrangeImageAndText(slide);
}

// Reserve a column for images when generated content uses the default full-width text boxes.
export function arrangeImageAndText(slide) {
  const images = slide.elements.filter(element => element.type === 'image');
  const firstText = slide.elements.find(element => element.type === 'text');
  const body = slide.elements.filter(element => element.type === 'text' && element.role !== 'title' && !(slide.imported && element === firstText));
  if (!images.length || !body.length) return;
  const image = images[images.length - 1];
  const intersects = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  if (!body.some(element => intersects(element, image))) return;
  Object.assign(image, { x: .57, y: .29, w: .35, h: .53 });
  const step = .66 / body.length;
  body.forEach((element, index) => Object.assign(element, {
    x: .08, y: .27 + index * step, w: .43, h: Math.min(.11, step - .012),
    fontSize: Math.min(element.fontSize || 19, 20)
  }));
}

export function elementLayer(element) { return element.type === 'shape' ? 0 : element.type === 'image' ? 1 : 2; }
export function hasImageCaptionCard(slide, element) { return !!slide.backgroundImage?.data && !slide.imported && element.type === 'text' && element.role !== 'title'; }

function applyGeneratedStyle(element, style) {
  if (!style || typeof style !== 'object' || Array.isArray(style)) throw new Error('AI 文字样式无效');
  for (const key of ['x', 'y', 'w', 'h']) if (key in style) {
    if (typeof style[key] !== 'number' || !Number.isFinite(style[key])) throw new Error('AI 文字位置无效');
    element[key] = style[key];
  }
  if (element.x < 0 || element.y < 0 || element.w <= 0 || element.h <= 0 || element.x + element.w > 1 || element.y + element.h > 1) throw new Error('AI 文字位置超出页面');
  if ('fontSize' in style) { if (!Number.isInteger(style.fontSize) || style.fontSize < 10 || style.fontSize > 60) throw new Error('AI 字号无效'); element.fontSize = style.fontSize; }
  if ('fontFace' in style) { if (!FONT_FACES.includes(style.fontFace)) throw new Error('AI 字体无效'); element.fontFace = style.fontFace; }
  if ('color' in style) element.color = normalizeStyleColor(style.color, 'AI 字色');
  if ('bold' in style) { if (typeof style.bold !== 'boolean') throw new Error('AI 加粗参数无效'); element.bold = style.bold; }
}

function applyOptionalStyle(element, style) {
  if (!element || !style || typeof style !== 'object' || Array.isArray(style)) return;
  const proposed = { ...element };
  try { applyGeneratedStyle(proposed, style); Object.assign(element, proposed); }
  catch { /* Optional AI layout metadata falls back to the readable default. */ }
}

function isPlaceholderTitle(title) {
  return /^(?:无标题|未命名|标题|untitled|slide\s*\d*|第\s*\d+\s*页)$/i.test(title.trim());
}

function reflowOverlappingText(slide) {
  const elements = slide.elements.filter(element => element.type === 'text');
  const overlaps = elements.some((a, index) => elements.slice(index + 1).some(b => {
    const area = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
    return area > .15 * Math.min(a.w * a.h, b.w * b.h);
  }));
  if (!overlaps) return;
  const [title, ...body] = elements;
  Object.assign(title, { x: .08, y: .07, w: .84, h: .14, fontSize: Math.min(title.fontSize || 30, 34) });
  const columns = body.length > 6 ? 2 : 1;
  const rows = Math.ceil(body.length / columns);
  body.forEach((element, index) => {
    const column = columns === 2 && index >= rows ? 1 : 0;
    const row = columns === 2 ? index % rows : index;
    const step = .68 / Math.max(rows, 1);
    Object.assign(element, { x: columns === 2 ? (column ? .54 : .08) : .09, y: .26 + row * step, w: columns === 2 ? .38 : .82, h: Math.max(.04, step - .018), fontSize: Math.min(element.fontSize || 19, columns === 2 ? 17 : 21) });
  });
}

export function slideColors(slide, themeKey = 'anna') {
  const theme = THEMES[themeKey] || THEMES.anna;
  if (slide?.backgroundImage?.data) return { bg: theme.bg, ink: 'FFFFFF', muted: 'FFFFFF', custom: true };
  if (!/^[0-9a-f]{6}$/i.test(slide?.backgroundColor || '')) return { bg: theme.bg, ink: theme.ink, muted: theme.muted, custom: false };
  const bg = slide.backgroundColor.toUpperCase();
  const channels = [0, 2, 4].map(offset => parseInt(bg.slice(offset, offset + 2), 16) / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  const luminance = channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  const ink = (1.05 / (luminance + .05)) >= ((luminance + .05) / .05) ? 'FFFFFF' : '171717';
  return { bg, ink, muted: ink, custom: true };
}

export function normalizeSlides(value, sources = []) {
  if (!value || !Array.isArray(value.slides) || !value.slides.length) throw new Error('AI 未返回幻灯片页面');
  return value.slides.map((slide, index) => {
    const rawTitle = slide?.title ?? slide?.heading;
    const suppliedBullets = slide?.bullets ?? slide?.points ?? slide?.content ?? [];
    const rawBullets = typeof suppliedBullets === 'string'
      ? suppliedBullets.split(/\r?\n/).map(line => line.replace(/^\s*[-•\d.、]+\s*/, '')).filter(Boolean)
      : Array.isArray(suppliedBullets)
        ? suppliedBullets.map(point => typeof point === 'string' ? point : point?.text)
        : null;
    if (typeof rawTitle !== 'string' || !rawTitle.trim() || rawTitle.length > 160) throw new Error(`第 ${index + 1} 页缺少有效标题`);
    if (!rawBullets || rawBullets.length > 8 || rawBullets.some(point => typeof point !== 'string' || point.length > 240)) throw new Error(`第 ${index + 1} 页要点格式无效`);
    const originalTitle = rawTitle.trim();
    const fallbackText = [...rawBullets, ...(Array.isArray(slide.texts) ? slide.texts.map(spec => spec?.text) : [])].find(text => typeof text === 'string' && text.trim() && !isPlaceholderTitle(text) && text.trim().length <= 80)?.trim();
    if (isPlaceholderTitle(originalTitle) && !fallbackText) throw new Error(`第 ${index + 1} 页只有占位标题，请明确主题后重试`);
    const title = isPlaceholderTitle(originalTitle) ? fallbackText : originalTitle;
    const movedTitleIndex = isPlaceholderTitle(originalTitle) ? rawBullets.findIndex(text => text.trim() === title) : -1;
    const bullets = rawBullets.map(x => x.trim()).filter((text, bulletIndex) => text && bulletIndex !== movedTitleIndex);
    const fallback = index === 0 ? 'cover' : index === value.slides.length - 1 ? 'summary' : ['bullets', 'columns', 'comparison', 'process'][(index - 1) % 4];
    const normalized = { title, bullets, layout: LAYOUTS.includes(slide.layout) ? slide.layout : fallback };
    syncElements(normalized, true);
    if (slide.backgroundColor !== undefined) {
      try { normalized.backgroundColor = normalizeBackgroundColor(slide.backgroundColor); }
      catch { /* Keep the selected theme background. */ }
    }
    applyOptionalStyle(normalized.elements[0], slide.titleStyle);
    const bulletStyles = Array.isArray(slide.bulletStyles)
      ? slide.bulletStyles
      : slide.bulletStyles && typeof slide.bulletStyles === 'object'
        ? Object.keys(slide.bulletStyles).some(key => /^\d+$/.test(key))
          ? Object.keys(slide.bulletStyles).filter(key => /^\d+$/.test(key) && Number(key) < 8).reduce((styles, key) => { styles[Number(key)] = slide.bulletStyles[key]; return styles; }, [])
          : normalized.bullets.map(() => slide.bulletStyles)
        : [];
    bulletStyles.forEach((style, bulletIndex) => {
      if (bulletIndex === movedTitleIndex) return;
      const targetIndex = bulletIndex - (movedTitleIndex >= 0 && bulletIndex > movedTitleIndex ? 1 : 0);
      applyOptionalStyle(normalized.elements[targetIndex + 1]?.role === 'bullet' ? normalized.elements[targetIndex + 1] : null, style);
    });
    if (Array.isArray(slide.shapes)) slide.shapes.slice(0, 20).forEach(shape => {
      try {
        if (!SHAPE_TYPES.includes(shape?.shape)) return;
        const element = { id: crypto.randomUUID(), type: 'shape', shape: shape.shape, fillColor: normalizeStyleColor(shape.color, '图形填充色'), x: shape.x, y: shape.y, w: shape.w, h: shape.h, role: 'custom' };
        if ([element.x, element.y, element.w, element.h].some(value => typeof value !== 'number' || !Number.isFinite(value)) || element.x < 0 || element.y < 0 || element.w <= 0 || element.h <= 0 || element.x + element.w > 1 || element.y + element.h > 1) return;
        normalized.elements.push(element);
      } catch { /* An invalid decorative shape must not discard the slide. */ }
    });
    if (Array.isArray(slide.texts)) slide.texts.slice(0, 10).forEach(spec => {
      if (typeof spec?.text !== 'string' || !spec.text.trim() || spec.text.length > 500) return;
      if (isPlaceholderTitle(originalTitle) && spec.text.trim() === title) return;
      const element = { id: crypto.randomUUID(), type: 'text', text: spec.text, x: .25, y: .5, w: .5, h: .12, fontSize: 20, role: 'custom' };
      applyOptionalStyle(element, spec);
      normalized.elements.push(element);
    });
    if (slide.backgroundImageSource !== undefined) normalized.backgroundImage = imageFromSource(sources, slide.backgroundImageSource);
    if (slide.images !== undefined) {
      if (!Array.isArray(slide.images) || slide.images.length > 8) throw new Error(`第 ${index + 1} 页图片格式无效`);
      slide.images.filter(image => image?.sourceIndex !== undefined).forEach(image => addSourceImage(normalized, sources, image));
    }
    reflowOverlappingText(normalized);
    return normalized;
  });
}

export function layoutGroups(slide) {
  const mid = Math.ceil(slide.bullets.length / 2);
  return slide.layout === 'columns' || slide.layout === 'comparison'
    ? [slide.bullets.slice(0, mid), slide.bullets.slice(mid)]
    : [slide.bullets];
}

// Coordinates are fractions of the 16:9 canvas, shared by preview and PPTX.
export function defaultElements(slide) {
  const cover = slide.layout === 'cover';
  const elements = [{ id: 'title', type: 'text', text: slide.title, x: .075, y: .085, w: .85, h: .14, fontSize: cover ? 38 : 30, bold: true, role: 'title' }];
  const count = Math.max(slide.bullets.length, 1);
  slide.bullets.forEach((line, index) => {
    let x = .09, y = .25 + index * Math.min(.095, .60 / count), w = .82, h = .08;
    if (cover) { y = .42 + index * .09; h = .075; }
    if (slide.layout === 'columns' || slide.layout === 'comparison') {
      const mid = Math.ceil(count / 2), side = index >= mid ? 1 : 0;
      x = side ? .54 : .09; y = .30 + (side ? index - mid : index) * .12; w = .37; h = .1;
    }
    if (slide.layout === 'process') { x = .08 + index * (.84 / count); y = .42; w = .78 / count; h = .22; }
    elements.push({ id: `bullet-${index}`, type: 'text', text: line, x, y, w, h, fontSize: cover ? 22 : 19, bold: false, role: 'bullet' });
  });
  return elements;
}

export function syncElements(slide, resetLayout = false) {
  const defaults = defaultElements(slide);
  const custom = (slide.elements || []).filter(element => element.role === 'custom');
  if (!resetLayout) {
    for (const element of defaults) {
      const previous = slide.elements?.find(item => item.id === element.id);
      if (previous) Object.assign(element, { x: previous.x, y: previous.y, w: previous.w, h: previous.h, fontSize: previous.fontSize, fontFace: previous.fontFace, color: previous.color, bold: previous.bold });
    }
  }
  slide.elements = [...defaults, ...custom];
  return slide.elements;
}

export function createPresentation(PptxGenJS, slides, themeKey = 'anna') {
  if (!slides.length) throw new Error('没有可导出的页面');
  const theme = THEMES[themeKey] || THEMES.anna;
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.theme = { headFontFace: DEFAULT_FONT, bodyFontFace: DEFAULT_FONT, lang: 'zh-CN' };
  pptx.author = 'SlideCraft AI';
  pptx.subject = 'Editable presentation';
  pptx.title = slides[0].title;
  const shape = pptx.ShapeType;
  const text = (slide, content, x, y, w, h, size = 22, bold = false, color = theme.ink) => slide.addText(content, { x, y, w, h, fontFace: DEFAULT_FONT, fontSize: size, bold, color, margin: 0, breakLine: false, valign: 'top' });
  const box = (slide, x, y, w, h, fill = theme.soft, radius = true) => slide.addShape(radius ? shape.roundRect : shape.rect, { x, y, w, h, rectRadius: 0.12, line: { color: fill, transparency: 100 }, fill: { color: fill } });
  slides.forEach((data, index) => {
    const slide = pptx.addSlide();
    const colors = slideColors(data, themeKey);
    slide.background = { color: colors.bg };
    if (data.backgroundImage?.data) {
      slide.addImage({ data: data.backgroundImage.data, x: 0, y: 0, w: 13.333, h: 7.5 });
      slide.addShape(shape.rect, { x: 0, y: 0, w: 13.333, h: 7.5, line: { color: '000000', transparency: 100 }, fill: { color: '000000', transparency: 38 } });
    }
    if (data.elements) {
      for (const element of (data.imported ? data.elements : [...data.elements].sort((a, b) => elementLayer(a) - elementLayer(b)))) {
        const x = element.x * 13.333, y = element.y * 7.5, w = element.w * 13.333, h = element.h * 7.5;
        if (element.type === 'image') {
          slide.addImage({ data: element.data, x, y, w, h });
        } else if (element.type === 'shape') {
          const shapeName = SHAPE_TYPES.includes(element.shape) ? element.shape : 'rect';
          const fill = /^[0-9a-f]{6}$/i.test(element.fillColor || '') ? element.fillColor : theme.accent;
          slide.addShape(shape[shapeName], { x, y, w, h, rectRadius: 0.08, line: { color: fill, transparency: 100 }, fill: { color: fill } });
        } else if (element.type === 'text') {
          if (hasImageCaptionCard(data, element)) {
            slide.addShape(shape.roundRect, { x, y, w, h, rectRadius: 0.08, line: { color: '171717', transparency: 100 }, fill: { color: '171717', transparency: 27 } });
          } else if (element.role === 'bullet') {
            const fill = colors.custom
              ? { color: colors.ink === 'FFFFFF' ? 'FFFFFF' : '000000', transparency: colors.ink === 'FFFFFF' ? 84 : 91 }
              : { color: theme.soft };
            slide.addShape(shape.roundRect, { x, y, w, h, rectRadius: 0.08, line: { color: theme.soft, transparency: 100 }, fill });
          }
          slide.addText(element.text || '', { x, y, w, h, fontFace: FONT_FACES.includes(element.fontFace) ? element.fontFace : DEFAULT_FONT, fontSize: element.fontSize || 19, bold: !!element.bold, color: /^[0-9a-f]{6}$/i.test(element.color || '') ? element.color : element.role === 'bullet' && data.layout === 'cover' ? colors.muted : colors.ink, margin: 0, breakLine: false, valign: 'top' });
        }
      }
      return;
    }
    box(slide, 0.55, 0.48, 0.12, 0.58, theme.accent, false);
    text(slide, data.title, 0.88, 0.47, 11.5, 0.76, data.layout === 'cover' ? 38 : 30, true, colors.ink);
    if (data.layout === 'cover') {
      text(slide, data.bullets.join('  ·  '), 0.92, 2.45, 10.8, 1.5, 23, false, colors.muted);
      box(slide, 0.92, 5.68, 3.2, 0.08, theme.accent, false);
    } else if (data.layout === 'columns' || data.layout === 'comparison') {
      layoutGroups(data).forEach((group, side) => {
        const x = side ? 6.87 : 0.9;
        box(slide, x, 1.7, 5.55, 4.88);
        if (data.layout === 'comparison') text(slide, side ? '方案 B' : '方案 A', x + 0.35, 1.93, 4.7, 0.48, 17, true, theme.accent);
        group.forEach((line, n) => text(slide, `• ${line}`, x + 0.35, 2.53 + n * 0.82, 4.85, 0.68, 18, false, colors.ink));
      });
    } else if (data.layout === 'process') {
      const count = Math.max(data.bullets.length, 1);
      const width = Math.min(2.75, 11.6 / count - 0.16);
      data.bullets.forEach((line, n) => {
        const x = 0.86 + n * (11.65 / count);
        box(slide, x, 2.5, width, 2.3);
        text(slide, String(n + 1).padStart(2, '0'), x + 0.2, 2.72, width - 0.4, 0.54, 22, true, theme.accent);
        text(slide, line, x + 0.2, 3.42, width - 0.4, 1.07, 17, false, colors.ink);
      });
    } else {
      data.bullets.forEach((line, n) => {
        const y = 1.68 + n * Math.min(0.88, 4.7 / Math.max(data.bullets.length, 1));
        box(slide, 0.9, y, 11.5, 0.72);
        text(slide, `• ${line}`, 1.2, y + 0.07, 10.9, 0.58, 19, false, colors.ink);
      });
    }
    text(slide, `SLIDECRAFT AI  ·  ${index + 1} / ${slides.length}`, 0.9, 7.05, 11.5, 0.24, 9, false, colors.muted);
  });
  return pptx;
}
