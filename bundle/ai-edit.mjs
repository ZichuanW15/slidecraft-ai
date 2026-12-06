import { LAYOUTS, THEMES, FONT_FACES, SHAPE_TYPES, normalizeBackgroundColor, normalizeStyleColor, syncElements, imageFromSource, addSourceImage } from './presentation.mjs';

export function applyEditPlan(slides, plan, idFactory = () => crypto.randomUUID(), sources = []) {
  if (!plan || typeof plan.message !== 'string' || !Array.isArray(plan.operations)) throw new Error('AI 修改方案格式无效');
  const next = slides.map(slide => ({ ...slide, bullets: [...slide.bullets], elements: slide.elements.map(element => ({ ...element })) }));
  let focusSlide = null;
  let theme = null;
  for (const op of plan.operations) {
    if (op.action === 'set_theme') {
      if (!Object.hasOwn(THEMES, op.theme)) throw new Error('AI 指定了未知视觉主题');
      theme = op.theme;
      continue;
    }
    if (op.action === 'add_slide' || op.action === 'insert_slide') {
      if (!Number.isInteger(op.after) || op.after < -1 || op.after >= next.length) throw new Error('AI 指定了不存在的插入位置');
      if (typeof op.title !== 'string' || !op.title.trim() || op.title.length > 160 || !Array.isArray(op.bullets) || op.bullets.length > 8 || op.bullets.some(x => typeof x !== 'string' || x.length > 240)) throw new Error('新增页面内容无效');
      const added = { title: op.title.trim(), bullets: op.bullets.map(x => x.trim()).filter(Boolean), layout: LAYOUTS.includes(op.layout) ? op.layout : 'bullets' };
      syncElements(added, true);
      if (op.backgroundImageSource !== undefined) added.backgroundImage = imageFromSource(sources, op.backgroundImageSource);
      if (op.images !== undefined) {
        if (!Array.isArray(op.images) || op.images.length > 8) throw new Error('新增页面图片格式无效');
        op.images.forEach(image => addSourceImage(added, sources, image, idFactory));
      }
      next.splice(op.after + 1, 0, added);
      if (focusSlide === null) focusSlide = op.after + 1;
      continue;
    }
    if (!Number.isInteger(op.slide) || op.slide < 0 || op.slide >= next.length) throw new Error('AI 指定了不存在的页面');
    if (focusSlide === null) focusSlide = op.slide;
    const slide = next[op.slide];
    if (op.action === 'set_text') {
      if (typeof op.id !== 'string' || typeof op.text !== 'string' || op.text.length > 500) throw new Error('文字修改参数无效');
      const element = slide.elements.find(x => x.id === op.id && x.type === 'text');
      if (!element) throw new Error('AI 指定了不存在的文字');
      element.text = op.text;
      if (op.id === 'title') slide.title = op.text || '无标题';
      if (element.role === 'bullet') slide.bullets[Number(op.id.split('-')[1])] = op.text;
    } else if (op.action === 'add_text') {
      if (typeof op.text !== 'string' || !op.text.trim() || op.text.length > 500) throw new Error('新增文字无效');
      slide.elements.push({ id: idFactory(), type: 'text', text: op.text, x: .25, y: .35, w: .5, h: .12, fontSize: 22, role: 'custom' });
    } else if (op.action === 'set_text_style') {
      const element = slide.elements.find(x => x.id === op.id && x.type === 'text');
      if (!element) throw new Error('AI 指定了不存在的文字');
      if (!['fontFace', 'fontSize', 'color', 'bold'].some(key => key in op)) throw new Error('文字样式参数无效');
      if ('fontFace' in op) { if (!FONT_FACES.includes(op.fontFace)) throw new Error('AI 指定了未知字体'); element.fontFace = op.fontFace; }
      if ('fontSize' in op) { if (!Number.isInteger(op.fontSize) || op.fontSize < 10 || op.fontSize > 60) throw new Error('字号需要在 10–60 之间'); element.fontSize = op.fontSize; }
      if ('color' in op) element.color = normalizeStyleColor(op.color, '字色');
      if ('bold' in op) { if (typeof op.bold !== 'boolean') throw new Error('加粗参数无效'); element.bold = op.bold; }
    } else if (op.action === 'add_shape') {
      if (!SHAPE_TYPES.includes(op.shape)) throw new Error('AI 指定了未知图形');
      slide.elements.push({ id: idFactory(), type: 'shape', shape: op.shape, fillColor: normalizeStyleColor(op.color, '填充色'), x: .3, y: .35, w: .28, h: .2, role: 'custom' });
    } else if (op.action === 'set_shape_style') {
      const element = slide.elements.find(x => x.id === op.id && x.type === 'shape');
      if (!element) throw new Error('AI 指定了不存在的图形');
      if ('shape' in op) { if (!SHAPE_TYPES.includes(op.shape)) throw new Error('AI 指定了未知图形'); element.shape = op.shape; }
      if ('color' in op) element.fillColor = normalizeStyleColor(op.color, '填充色');
      if (!('shape' in op) && !('color' in op)) throw new Error('图形样式参数无效');
    } else if (op.action === 'delete_element') {
      if (typeof op.id !== 'string' || !slide.elements.some(x => x.id === op.id)) throw new Error('AI 指定了不存在的元素');
      const removed = slide.elements.find(x => x.id === op.id);
      slide.elements = slide.elements.filter(x => x.id !== op.id);
      if (removed.id === 'title') slide.title = '无标题';
      if (removed.role === 'bullet') {
        const remaining = slide.elements.filter(x => x.role === 'bullet');
        remaining.forEach((x, n) => { x.id = `bullet-${n}`; });
        slide.bullets = remaining.map(x => x.text);
      }
    } else if (op.action === 'set_layout') {
      if (!LAYOUTS.includes(op.layout)) throw new Error('AI 指定了未知排版');
      slide.layout = op.layout;
      syncElements(slide, true);
    } else if (['set_background', 'set_background_color', 'set_slide_background', 'change_background'].includes(op.action)) {
      slide.backgroundColor = normalizeBackgroundColor(op.color ?? op.backgroundColor ?? op.background);
      delete slide.backgroundImage;
    } else if (op.action === 'set_background_image') {
      slide.backgroundImage = imageFromSource(sources, op.sourceIndex);
    } else if (op.action === 'remove_background_image') {
      delete slide.backgroundImage;
    } else if (op.action === 'add_image') {
      addSourceImage(slide, sources, op, idFactory);
    } else {
      throw new Error(`AI 返回了不支持的修改操作：${String(op.action).slice(0, 40)}`);
    }
  }
  return { slides: next, message: plan.message.slice(0, 500), focusSlide, theme };
}
