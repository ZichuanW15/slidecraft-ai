export function imageGenerationIntent(instruction, slideCount, selected) {
  if (/(?:新增|添加|增加|插入|加).{0,12}(?:页|张)/.test(instruction)) return null;
  if (!/(?:生成|画|绘制|创作).{0,30}(?:图片|插画|图像|配图)|(?:图片|插画|图像|配图).{0,20}(?:生成|画|绘制)/.test(instruction)) return null;
  const match = /(?:第\s*([0-9０-９]{1,3})\s*页|放(?:到|在)?\s*([0-9０-９]{1,3})\s*(?:页|张)?)/.exec(instruction);
  const page = match ? Number((match[1] || match[2]).replace(/[０-９]/g, digit => String(digit.charCodeAt(0) - 65296))) : selected + 1;
  if (!Number.isInteger(page) || page < 1 || page > slideCount) throw new Error(`第 ${page} 页不存在；当前只有 ${slideCount} 页`);
  return { slide: page - 1, prompt: instruction };
}
