export function isFullRegenerationRequest(text) {
  if (typeof text !== 'string') return false;
  if (/第\s*(?:\d+|[一二三四五六七八九十]+)\s*[页张]/.test(text)) return false;
  return /(?:重新|从头|重做).{0,12}(?:做|生成|制作|创建).{0,20}(?:ppt|演示文稿|幻灯片)/i.test(text)
    || /(?:全部|所有|整份).{0,12}(?:删掉|删除|清空).{0,20}(?:重新|重做|再做|生成)/i.test(text);
}
