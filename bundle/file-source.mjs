export const MAX_DIRECT_FILE_BYTES = 8_000_000;
export const MAX_EMBEDDED_IMAGE_BYTES = 2_000_000;
const MIME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg'
};

function readBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error || new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

export async function uploadSourceFile(file, upload, encode = readBase64, imageLimit = MAX_EMBEDDED_IMAGE_BYTES) {
  if (!file || typeof file.name !== 'string' || !upload?.inline) throw new Error('无法上传文件');
  const type = file.name.split('.').pop().toLowerCase();
  const mime = MIME_TYPES[type];
  if (!mime) throw new Error('支持 PDF、DOCX、PPTX、TXT、Markdown 和 PNG/JPEG');
  if (file.size > MAX_DIRECT_FILE_BYTES) throw new Error('文件不能超过 8 MB');
  if (mime.startsWith('image/') && file.size > imageLimit) throw new Error(`要放入 PPT 的图片不能超过 ${imageLimit / 1_000_000} MB，请压缩后重新添加`);
  const base64 = await encode(file);
  const result = await upload.inline({ filename: file.name, mime_type: mime, content_b64: base64, purpose: 'user_artifact' });
  if (!result?.r2_key) throw new Error('Anna 未返回文件引用');
  return { name: file.name, type, mime, size: file.size, r2Key: result.r2_key, ...(mime.startsWith('image/') ? { data: `data:${mime};base64,${base64}` } : {}) };
}

export async function completeWithSources(anna, sources, messages, maxTokens) {
  const direct = sources.filter(source => source.r2Key);
  if (!direct.length) return anna.llm.complete({ messages, maxTokens, thinking: false });
  const attachments = await Promise.all(direct.map(async source => {
    const signed = await anna.upload.confirm({ r2_key: source.r2Key });
    if (!signed?.download_url) throw new Error(`${source.name} 的链接已失效，请重新添加`);
    return { type: source.mime, url: signed.download_url };
  }));
  const conversation = await anna.conversation.create({ name: 'SlideCraft 文件分析', zen: true });
  try {
    const prompt = messages.map(message => message.content.text).join('\n\n');
    const stream = anna.conversation.send({ conversation_uuid: conversation.uuid, message: prompt, attachments, thinking: false });
    let text = '';
    let usage;
    const ready = await stream.ready;
    if (!ready) throw new Error('Anna 未能开始读取文件');
    for await (const frame of stream) {
      if (frame.event === 'error') throw new Error(frame.message || 'Anna 文件分析失败');
      if (frame.error) throw new Error(frame.error);
      const delta = frame.choices?.[0]?.delta;
      if (delta?.content) text += delta.content;
      if (delta?.task_complete?.token_usage) usage = delta.task_complete.token_usage;
    }
    if (!text.trim()) throw new Error('Anna 未返回文件分析结果');
    return { content: { type: 'text', text }, stopReason: 'endTurn', usage };
  } finally {
    try { await anna.conversation.delete({ conversation_uuid: conversation.uuid }); } catch { /* Cleanup is best effort. */ }
  }
}
