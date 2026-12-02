import { defineComponent, h } from 'vue'
import { renderAllowedHtml } from './allowed-html'

/**
 * 文章正文渲染：只按白名单 AST 输出，不把服务端 HTML 直接交给 v-html，
 * 首版策略下自定义 HTML/JS 无法执行。
 */
export const SafeRichText = defineComponent({
  name: 'SafeRichText',
  props: {
    html: { type: String, required: true },
  },
  setup(props) {
    return () =>
      h(
        'div',
        { class: 'cms-article-body', 'data-rich-text': 'allowlist' },
        renderAllowedHtml(props.html),
      )
  },
})
