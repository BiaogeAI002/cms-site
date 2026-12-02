import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'

export default async function globalSetup(): Promise<void> {
  const releaseRoot = process.env.CMS_RELEASE_ROOT ?? '.releases-e2e'
  const mediaRoot = process.env.CMS_MEDIA_ROOT ?? '.media-e2e'
  await rm(releaseRoot, { recursive: true, force: true })
  await rm(mediaRoot, { recursive: true, force: true })
  await mkdir(path.dirname(releaseRoot), { recursive: true })
}
