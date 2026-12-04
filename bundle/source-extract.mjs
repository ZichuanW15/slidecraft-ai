export const MAX_SOURCE_BYTES = 8_000_000;
export const MAX_SOURCE_CHARS = 16_000;
const MAX_PDF_PAGES = 40;
const MAX_PPTX_SLIDES = 60;

function decodeXml(value) {
  return value.replace(/&#(x[\da-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi, (match, number, named) => {
    if (number) {
      const code = number[0].toLowerCase() === 'x' ? parseInt(number.slice(1), 16) : Number(number);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[named.toLowerCase()] || match;
  });
}

export function extractXmlParagraphs(xml, prefix) {
  const paragraphs = [];
  const paragraphPattern = new RegExp(`<${prefix}:p\\b[^>]*>([\\s\\S]*?)<\\/${prefix}:p>`, 'g');
  const textPattern = new RegExp(`<${prefix}:t\\b[^>]*>([\\s\\S]*?)<\\/${prefix}:t>`, 'g');
  for (const paragraph of xml.matchAll(paragraphPattern)) {
    const pieces = [...paragraph[1].matchAll(textPattern)].map(match => decodeXml(match[1]));
    const line = pieces.join('').trim();
    if (line) paragraphs.push(line);
  }
  return paragraphs.join('\n');
}

function cleanText(text) {
  return text.replace(/\r\n?/g, '\n').replace(/[\t\u00a0]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}

async function extractOffice(file, type, zipLibrary) {
  if (!zipLibrary?.loadAsync) throw new Error('文档解析组件未加载');
  const zip = await zipLibrary.loadAsync(await file.arrayBuffer());
  if (type === 'docx') {
    const entry = zip.file('word/document.xml');
    if (!entry) throw new Error('不是有效的 DOCX 文件');
    return extractXmlParagraphs(await entry.async('string'), 'w');
  }
  const entries = Object.keys(zip.files).filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => Number(a.match(/slide(\d+)/)[1]) - Number(b.match(/slide(\d+)/)[1]));
  if (!entries.length) throw new Error('不是有效的 PPTX 文件');
  const pages = [];
  for (const [index, name] of entries.slice(0, MAX_PPTX_SLIDES).entries()) {
    const content = extractXmlParagraphs(await zip.file(name).async('string'), 'a');
    if (content) pages.push(`第 ${index + 1} 页\n${content}`);
    if (pages.join('\n').length >= MAX_SOURCE_CHARS) break;
  }
  return pages.join('\n\n');
}

async function extractPdf(file) {
  const pdfjs = await import('./vendor/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.min.mjs', import.meta.url).href;
  const fontUrl = new URL('./vendor/standard_fonts/', import.meta.url);
  const standardFontDataUrl = globalThis.process?.versions?.node ? decodeURIComponent(fontUrl.pathname).replace(/^\/(?=[A-Za-z]:)/, '') : fontUrl.href;
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), standardFontDataUrl });
  const pdf = await task.promise;
  const pages = [];
  try {
    for (let n = 1; n <= Math.min(pdf.numPages, MAX_PDF_PAGES); n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      let line = '';
      for (const part of content.items) {
        if (typeof part.str !== 'string') continue;
        line += part.str;
        if (part.hasEOL) line += '\n';
      }
      if (line.trim()) pages.push(`第 ${n} 页\n${line.trim()}`);
      page.cleanup();
      if (pages.join('\n').length >= MAX_SOURCE_CHARS) break;
    }
  } finally { await task.destroy(); }
  return { text: pages.join('\n\n'), pageCount: pdf.numPages };
}

export async function extractSource(file, zipLibrary = globalThis.JSZip) {
  if (!file || typeof file.name !== 'string' || typeof file.arrayBuffer !== 'function') throw new Error('请选择有效文件');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('文件不能超过 8 MB');
  const extension = file.name.split('.').pop().toLowerCase();
  if (!['pdf', 'docx', 'pptx', 'txt', 'md'].includes(extension)) throw new Error('支持 PDF、DOCX、PPTX、TXT 和 Markdown 文件');
  let text, pageCount;
  try {
    if (extension === 'pdf') ({ text, pageCount } = await extractPdf(file));
    else if (extension === 'docx' || extension === 'pptx') text = await extractOffice(file, extension, zipLibrary);
    else text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  } catch (error) {
    if (error.message?.startsWith('不是有效的') || error.message?.includes('组件未加载')) throw error;
    throw new Error(`无法读取 ${extension.toUpperCase()}：${error.message}`);
  }
  text = cleanText(text || '');
  if (!text) throw new Error('未提取到文字。扫描版 PDF 需要先进行 OCR 识别。');
  return { name: file.name, type: extension, text: text.slice(0, MAX_SOURCE_CHARS), truncated: text.length > MAX_SOURCE_CHARS || (extension === 'pdf' && pageCount > MAX_PDF_PAGES) };
}
