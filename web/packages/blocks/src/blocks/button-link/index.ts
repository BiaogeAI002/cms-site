import { BUTTON_LINK_SCHEMA } from '../../builtin-schemas'
import type { BlockDefinition } from '../../types'
import ButtonLinkEdit from './Edit.vue'
import ButtonLinkView from './View.vue'

/**
 * button_link@1.0 是 hero_banner@1.0 actions 槽位的引用类型。
 * 该版本标记 deprecated，不出现在“添加区块”列表，但旧页面中的子区块必须继续渲染。
 */
export const buttonLinkBlock: BlockDefinition = {
  type: 'button_link',
  version: '1.0',
  defaults: { label: '了解更多', href: '/', variant: 'primary' },
  dataRequirement: null,
  schema: BUTTON_LINK_SCHEMA,
  view: ButtonLinkView,
  edit: ButtonLinkEdit,
}
