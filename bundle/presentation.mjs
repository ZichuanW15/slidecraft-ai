export const LAYOUTS = ['cover', 'bullets', 'columns', 'comparison', 'process', 'summary'];
export const THEMES = {
  anna: { name: '暖光', bg: 'FFFAF5', ink: '242337', accent: 'E66E36', soft: 'FBE8DA', muted: '777586' },
  midnight: { name: '深海', bg: '142139', ink: 'F8FAFF', accent: '63D4C7', soft: '263A55', muted: 'B4C5D7' },
  violet: { name: '暮紫', bg: 'F7F4FF', ink: '28213F', accent: '815CF5', soft: 'E9E1FF', muted: '797089' }
};

export function normalizeSlides(value, requestedCount) {
  if (!value || !Array.isArray(value.slides) || value.slides.length < 2 || value.slides.length > 12) throw new Error('AI 返回的页面数量无效');
  if (requestedCount && value.slides.length !== requestedCount) throw new Error(`AI 返回 ${value.slides.length} 页，预期 ${requestedCount} 页`);
  return value.slides.map((slide, index) => {
    if (!slide || typeof slide.title !== 'string' || !slide.title.trim() || slide.title.length > 160 || !Array.isArray(slide.bullets) || slide.bullets.length > 8 || slide.bullets.some(x => typeof x !== 'string' || x.length > 240)) throw new Error(`第 ${index + 1} 页格式无效`);
    const fallback = index === 0 ? 'cover' : index === value.slides.length - 1 ? 'summary' : ['bullets', 'columns', 'comparison', 'process'][(index - 1) % 4];
    return { title: slide.title.trim(), bullets: slide.bullets.map(x => x.trim()).filter(Boolean), layout: LAYOUTS.includes(slide.layout) ? slide.layout : fallback };
  });
}

export function layoutGroups(slide) {
  const mid = Math.ceil(slide.bullets.length / 2);
  return slide.layout === 'columns' || slide.layout === 'comparison'
    ? [slide.bullets.slice(0, mid), slide.bullets.slice(mid)]
    : [slide.bullets];
}

export function createPresentation(PptxGenJS, slides, themeKey = 'anna') {
  if (!slides.length) throw new Error('没有可导出的页面');
  const theme = THEMES[themeKey] || THEMES.anna;
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'SlideCraft AI';
  pptx.subject = 'Editable presentation';
  pptx.title = slides[0].title;
  const shape = pptx.ShapeType;
  const text = (slide, content, x, y, w, h, size = 22, bold = false, color = theme.ink) => slide.addText(content, { x, y, w, h, fontFace: 'Aptos', fontSize: size, bold, color, margin: 0.05, breakLine: false, valign: 'mid' });
  const box = (slide, x, y, w, h, fill = theme.soft, radius = true) => slide.addShape(radius ? shape.roundRect : shape.rect, { x, y, w, h, rectRadius: 0.12, line: { color: fill, transparency: 100 }, fill: { color: fill } });
  slides.forEach((data, index) => {
    const slide = pptx.addSlide();
    slide.background = { color: theme.bg };
    box(slide, 0.55, 0.48, 0.12, 0.58, theme.accent, false);
    text(slide, data.title, 0.88, 0.47, 11.5, 0.76, data.layout === 'cover' ? 38 : 30, true);
    if (data.layout === 'cover') {
      text(slide, data.bullets.join('  ·  '), 0.92, 2.45, 10.8, 1.5, 23, false, theme.muted);
      box(slide, 0.92, 5.68, 3.2, 0.08, theme.accent, false);
    } else if (data.layout === 'columns' || data.layout === 'comparison') {
      layoutGroups(data).forEach((group, side) => {
        const x = side ? 6.87 : 0.9;
        box(slide, x, 1.7, 5.55, 4.88);
        if (data.layout === 'comparison') text(slide, side ? '方案 B' : '方案 A', x + 0.35, 1.93, 4.7, 0.48, 17, true, theme.accent);
        group.forEach((line, n) => text(slide, `• ${line}`, x + 0.35, 2.53 + n * 0.82, 4.85, 0.68, 18));
      });
    } else if (data.layout === 'process') {
      const count = Math.max(data.bullets.length, 1);
      const width = Math.min(2.75, 11.6 / count - 0.16);
      data.bullets.forEach((line, n) => {
        const x = 0.86 + n * (11.65 / count);
        box(slide, x, 2.5, width, 2.3);
        text(slide, String(n + 1).padStart(2, '0'), x + 0.2, 2.72, width - 0.4, 0.54, 22, true, theme.accent);
        text(slide, line, x + 0.2, 3.42, width - 0.4, 1.07, 17);
      });
    } else {
      data.bullets.forEach((line, n) => {
        const y = 1.68 + n * Math.min(0.88, 4.7 / Math.max(data.bullets.length, 1));
        box(slide, 0.9, y, 11.5, 0.72);
        text(slide, `• ${line}`, 1.2, y + 0.07, 10.9, 0.58, 19);
      });
    }
    text(slide, `SLIDECRAFT AI  ·  ${index + 1} / ${slides.length}`, 0.9, 7.05, 11.5, 0.24, 9, false, theme.muted);
  });
  return pptx;
}
