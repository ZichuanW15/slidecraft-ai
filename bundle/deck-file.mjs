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
  if (!entry) throw new Error('此 PPTX 没有 SlideCraft 可编辑数据');
  const data = JSON.parse(await entry.async('string'));
  if (data?.version !== 1 || !Object.hasOwn(THEMES, data.theme) || !Array.isArray(data.slides) || !data.slides.length || data.slides.length > 100) throw new Error('演示文稿数据无效');
  for (const slide of data.slides) {
    if (typeof slide?.title !== 'string' || !slide.title.trim() || !Array.isArray(slide.bullets) || !LAYOUTS.includes(slide.layout) || !Array.isArray(slide.elements)) throw new Error('演示文稿页面无效');
  }
  return { slides: data.slides, theme: data.theme };
}
