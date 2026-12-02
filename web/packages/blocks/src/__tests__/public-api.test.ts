import { describe, expect, it } from 'vitest'
import * as blocks from '../index'
import { defaultBlockRegistry } from '../default-registry'
import { BLOCK_DEFINITIONS } from '../default-definitions'

describe('@cms/blocks 公共导出', () => {
  it('导出协议、定义、渲染与取数 API', () => {
    expect(typeof blocks.BlockRegistry).toBe('function')
    expect(typeof blocks.BlockDefinitionRegistry).toBe('function')
    expect(typeof blocks.BlockRenderer).toBe('object')
    expect(typeof blocks.UnknownBlock).toBe('object')
    expect(typeof blocks.SchemaForm).toBe('object')
    expect(typeof blocks.LinkListEditor).toBe('object')
    expect(typeof blocks.createMockBlockDataResolver).toBe('function')
    expect(typeof blocks.resolvePageBlockData).toBe('function')
    expect(typeof blocks.validateBlockConfig).toBe('function')
    expect(blocks.heroBannerBlock.type).toBe('hero_banner')
    expect(blocks.listBlock.dataRequirement).not.toBeNull()
  })

  it('schema 注册表与定义注册表保持同一批区块', () => {
    expect(defaultBlockRegistry.size).toBe(BLOCK_DEFINITIONS.length)
    expect(defaultBlockRegistry.get('hero_banner', '1.1')?.schema_version).toBe('1.1')
    expect(defaultBlockRegistry.latest('hero_banner')?.schema_version).toBe('1.1')
  })
})
