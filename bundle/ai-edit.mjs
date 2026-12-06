import { LAYOUTS, THEMES, FONT_FACES, SHAPE_TYPES, normalizeBackgroundColor, normalizeStyleColor, syncElements, imageFromSource, addSourceImage } from './presentation.mjs';

function targetElement(slide, op, type) {
  const candidates = slide.elements.filter(element => !type || element.type === type);
  const byId = candidates.find(element => element.id === op.id);
  const originalText = typeof op.matchText === 'string' ? op.matchText.trim() : '';
  if (originalText) {
    const byText = candidates.filter(element => element.type === 'text' && element.text.trim() === originalText);
    if (byText.length === 1) return byText[0];
    if (byText.length > 1 && byId && byText.includes(byId)) return byId;
    if (byText.length > 1) throw new Error('相同原文字对应多个元素，请明确指定元素 ID');
  }
  if (byId) return byId;
  if (op.role === 'title') {
    const title = candidates.find(element => element.id === 'title');
    if (title) return title;
  }
  const available = candidates.slice(0, 8).map(element => element.id).join('、');
  throw new Error(`AI 指定了不存在的元素 ID“${String(op.id ?? '').slice(0, 40)}”；当前页可用：${available || '无'}`);
}

export function applyEditPlan(slides, plan, idFactory = () => crypto.randomUUID(), sources = [], allowGeneratedImages = false) {
  if (!plan || typeof plan.message !== 'string' || !Array.isArray(plan.operations)) throw new Error('AI 修改方案格式无效');
  const next = slides.map(slide => ({ ...slide, bullets: [...slide.bullets], elements: slide.elements.map(element => ({ ...element })) }));
  const removedIds = new WeakMap();
  let focusSlide = null;
  let theme = null;
  const pendingImages = [];
  const addedSlides = [];
  const canUseImage = index => Number.isInteger(index) && sources[index]?.mime?.startsWith('image/') && !!sources[index].data;
  const requestImage = (slide, background, prompt) => pendingImages.push({ slide, background, prompt: typeof prompt === 'string' ? prompt.slice(0, 500) : '' });
  for (const op of plan.operations) {
    if (op.action === 'set_theme') {
      if (!Object.hasOwn(THEMES, op.theme)) throw new Error('AI 指定了未知视觉主题');
      theme = op.theme;
      continue;
    }
    if (op.action === 'add_slide' || op.action === 'insert_slide') {
      if (!Number.isInteger(op.after) || op.after < -1 || op.after >= next.length) throw new Error('AI 指定了不存在的插入位置');
      const bullets = op.bullets ?? [];
      if (typeof op.title !== 'string' || !op.title.trim() || op.title.length > 160 || !Array.isArray(bullets) || bullets.length > 8 || bullets.some(x => typeof x !== 'string' || x.length > 240)) throw new Error('新增页面内容无效');
      const added = { title: op.title.trim(), bullets: bullets.map(x => x.trim()).filter(Boolean), layout: LAYOUTS.includes(op.layout) ? op.layout : 'bullets' };
      syncElements(added, true);
      if (op.backgroundImageSource !== undefined) {
        if (allowGeneratedImages && !canUseImage(op.backgroundImageSource)) requestImage(added, true, op.backgroundImagePrompt);
        else added.backgroundImage = imageFromSource(sources, op.backgroundImageSource);
      } else if (allowGeneratedImages && op.backgroundImagePrompt) requestImage(added, true, op.backgroundImagePrompt);
      if (op.images !== undefined) {
        if (!Array.isArray(op.images) || op.images.length > 8) throw new Error('新增页面图片格式无效');
        op.images.forEach(image => {
          if (allowGeneratedImages && !canUseImage(image?.sourceIndex)) requestImage(added, false, image?.prompt || op.imagePrompt);
          else addSourceImage(added, sources, image, idFactory);
        });
      }
      if (allowGeneratedImages && op.imagePrompt && !op.images?.length) requestImage(added, false, op.imagePrompt);
      next.splice(op.after + 1, 0, added);
      addedSlides.push(added);
      if (focusSlide === null) focusSlide = op.after + 1;
      continue;
    }
    if (!Number.isInteger(op.slide) || op.slide < 0 || op.slide >= next.length) throw new Error('AI 指定了不存在的页面');
    if (focusSlide === null) focusSlide = op.slide;
    const slide = next[op.slide];
    if (op.action === 'set_text') {
      if (typeof op.text !== 'string' || op.text.length > 500) throw new Error('文字修改参数无效');
      const element = targetElement(slide, op, 'text');
      element.text = op.text;
      if (element.id === 'title') slide.title = op.text || '无标题';
      if (element.role === 'bullet') slide.bullets = slide.elements.filter(x => x.role === 'bullet').map(x => x.text);
    } else if (op.action === 'add_text') {
      if (typeof op.text !== 'string' || !op.text.trim() || op.text.length > 500) throw new Error('新增文字无效');
      slide.elements.push({ id: idFactory(), type: 'text', text: op.text, x: .25, y: .35, w: .5, h: .12, fontSize: 22, role: 'custom' });
    } else if (op.action === 'set_text_style') {
      const element = targetElement(slide, op, 'text');
      if (!['fontFace', 'fontSize', 'color', 'bold'].some(key => key in op)) throw new Error('文字样式参数无效');
      if ('fontFace' in op) { if (!FONT_FACES.includes(op.fontFace)) throw new Error('AI 指定了未知字体'); element.fontFace = op.fontFace; }
      if ('fontSize' in op) { if (!Number.isInteger(op.fontSize) || op.fontSize < 10 || op.fontSize > 60) throw new Error('字号需要在 10–60 之间'); element.fontSize = op.fontSize; }
      if ('color' in op) element.color = normalizeStyleColor(op.color, '字色');
      if ('bold' in op) { if (typeof op.bold !== 'boolean') throw new Error('加粗参数无效'); element.bold = op.bold; }
    } else if (op.action === 'add_shape') {
      if (!SHAPE_TYPES.includes(op.shape)) throw new Error('AI 指定了未知图形');
      slide.elements.push({ id: idFactory(), type: 'shape', shape: op.shape, fillColor: normalizeStyleColor(op.color, '填充色'), x: .3, y: .35, w: .28, h: .2, role: 'custom' });
    } else if (op.action === 'set_shape_style') {
      const element = targetElement(slide, op, 'shape');
      if ('shape' in op) { if (!SHAPE_TYPES.includes(op.shape)) throw new Error('AI 指定了未知图形'); element.shape = op.shape; }
      if ('color' in op) element.fillColor = normalizeStyleColor(op.color, '填充色');
      if (!('shape' in op) && !('color' in op)) throw new Error('图形样式参数无效');
    } else if (op.action === 'delete_element') {
      if (typeof op.id === 'string' && removedIds.get(slide)?.has(op.id)) continue;
      const removed = targetElement(slide, op);
      if (removed.id === 'title') throw new Error('不能删除页面标题；请用 set_text 修改标题，或要求重新生成整份演示文稿');
      slide.elements = slide.elements.filter(x => x !== removed);
      if (!removedIds.has(slide)) removedIds.set(slide, new Set());
      removedIds.get(slide).add(removed.id);
      if (removed.role === 'bullet') slide.bullets = slide.elements.filter(x => x.role === 'bullet').map(x => x.text);
    } else if (op.action === 'set_layout') {
      if (!LAYOUTS.includes(op.layout)) throw new Error('AI 指定了未知排版');
      slide.layout = op.layout;
      syncElements(slide, true);
    } else if (['set_background', 'set_background_color', 'set_slide_background', 'change_background'].includes(op.action)) {
      slide.backgroundColor = normalizeBackgroundColor(op.color ?? op.backgroundColor ?? op.background);
      delete slide.backgroundImage;
    } else if (op.action === 'set_background_image') {
      if (allowGeneratedImages && !canUseImage(op.sourceIndex)) requestImage(slide, true, op.prompt);
      else slide.backgroundImage = imageFromSource(sources, op.sourceIndex);
    } else if (op.action === 'remove_background_image') {
      delete slide.backgroundImage;
    } else if (op.action === 'add_image') {
      if (allowGeneratedImages && !canUseImage(op.sourceIndex)) requestImage(slide, false, op.prompt);
      else addSourceImage(slide, sources, op, idFactory);
    } else if (allowGeneratedImages && op.action === 'generate_image') {
      requestImage(slide, false, op.prompt);
    } else if (allowGeneratedImages && op.action === 'generate_background_image') {
      requestImage(slide, true, op.prompt);
    } else {
      throw new Error(`AI 返回了不支持的修改操作：${String(op.action).slice(0, 40)}`);
    }
  }
  for (const slide of next) slide.elements.filter(element => element.role === 'bullet').forEach((element, index) => { element.id = `bullet-${index}`; });
  return { slides: next, message: plan.message.slice(0, 500), focusSlide, theme, insertedSlides: addedSlides.map(slide => next.indexOf(slide)), imageRequests: pendingImages.map(request => ({ ...request, slide: next.indexOf(request.slide) })) };
}
