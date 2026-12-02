import { rm } from 'node:fs/promises'

export default async function globalTeardown(): Promise<void> {
  const tempRoot = process.env.CMS_E2E_TEMP_ROOT
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true })
}
