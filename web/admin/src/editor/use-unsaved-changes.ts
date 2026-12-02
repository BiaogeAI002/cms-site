import { onBeforeUnmount, onMounted } from 'vue'
import { onBeforeRouteLeave } from 'vue-router'

export const UNSAVED_CHANGES_MESSAGE = '当前页面有未保存的修改，确定离开吗？'

/**
 * AT-FE-02 未保存离开提示：
 * - 路由切换经过 onBeforeRouteLeave，未保存时用 confirm 阻止导航；
 * - 刷新/关闭页签通过 beforeunload 触发浏览器原生提示。
 * 脏状态由调用方根据页面快照判断，组件卸载时自动移除监听。
 */
export function useUnsavedChangesGuard(isDirty: () => boolean): {
  message: string
  handleBeforeUnload: (event: BeforeUnloadEvent) => void
} {
  onBeforeRouteLeave(() => {
    if (!isDirty()) return true
    return window.confirm(UNSAVED_CHANGES_MESSAGE)
  })

  function handleBeforeUnload(event: BeforeUnloadEvent): void {
    if (!isDirty()) return
    event.preventDefault()
    event.returnValue = ''
  }

  onMounted(() => {
    window.addEventListener('beforeunload', handleBeforeUnload)
  })
  onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', handleBeforeUnload)
  })

  return { message: UNSAVED_CHANGES_MESSAGE, handleBeforeUnload }
}
