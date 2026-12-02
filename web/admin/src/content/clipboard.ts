/**
 * 复制媒体 URL。优先使用异步剪贴板 API；浏览器拒绝或非安全上下文时
 * 退回隐藏文本框 + execCommand，失败时抛错让界面提示用户手动复制。
 */
export async function copyTextToClipboard(text: string): Promise<void> {
  const clipboard = globalThis.navigator?.clipboard
  if (clipboard && typeof clipboard.writeText === 'function') {
    await clipboard.writeText(text)
    return
  }

  if (typeof document === 'undefined') throw new Error('当前环境不支持复制到剪贴板')
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.append(textarea)
  textarea.select()

  try {
    const copied = typeof document.execCommand === 'function' && document.execCommand('copy')
    if (!copied) throw new Error('浏览器拒绝了复制操作，请手动选择 URL 复制')
  } finally {
    textarea.remove()
  }
}
