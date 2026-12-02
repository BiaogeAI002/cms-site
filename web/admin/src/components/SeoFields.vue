<script setup lang="ts">
import type { SeoForm } from '../content/article'

const seo = defineModel<SeoForm>('seo', { required: true })

defineProps<{
  errors: Record<string, string>
  showErrors: boolean
}>()
</script>

<template>
  <section class="seo-fields" aria-labelledby="article-seo-title">
    <h2 id="article-seo-title">SEO</h2>
    <label class="seo-fields__field">
      <span>Meta title</span>
      <input v-model="seo.title" type="text" maxlength="70" data-testid="seo-title" />
      <small v-if="showErrors && errors['seo.title']" class="seo-fields__error" data-testid="error-seo-title">
        {{ errors['seo.title'] }}
      </small>
    </label>
    <label class="seo-fields__field">
      <span>Meta description</span>
      <textarea
        v-model="seo.description"
        rows="3"
        maxlength="300"
        data-testid="seo-description"
      ></textarea>
      <small
        v-if="showErrors && errors['seo.description']"
        class="seo-fields__error"
        data-testid="error-seo-description"
      >
        {{ errors['seo.description'] }}
      </small>
    </label>
    <label class="seo-fields__field">
      <span>Canonical URL</span>
      <input v-model="seo.canonicalUrl" type="url" data-testid="seo-canonical" />
      <small
        v-if="showErrors && errors['seo.canonicalUrl']"
        class="seo-fields__error"
        data-testid="error-seo-canonical"
      >
        {{ errors['seo.canonicalUrl'] }}
      </small>
    </label>
    <label class="seo-fields__field">
      <span>og:title</span>
      <input v-model="seo.ogTitle" type="text" maxlength="70" data-testid="seo-og-title" />
      <small
        v-if="showErrors && errors['seo.ogTitle']"
        class="seo-fields__error"
        data-testid="error-seo-og-title"
      >
        {{ errors['seo.ogTitle'] }}
      </small>
    </label>
    <label class="seo-fields__field">
      <span>og:description</span>
      <textarea
        v-model="seo.ogDescription"
        rows="3"
        maxlength="300"
        data-testid="seo-og-description"
      ></textarea>
      <small
        v-if="showErrors && errors['seo.ogDescription']"
        class="seo-fields__error"
        data-testid="error-seo-og-description"
      >
        {{ errors['seo.ogDescription'] }}
      </small>
    </label>
    <label class="seo-fields__field">
      <span>og:image URL</span>
      <input v-model="seo.ogImageUrl" type="url" data-testid="seo-og-image" />
      <small
        v-if="showErrors && errors['seo.ogImageUrl']"
        class="seo-fields__error"
        data-testid="error-seo-og-image"
      >
        {{ errors['seo.ogImageUrl'] }}
      </small>
    </label>
    <label class="seo-fields__checkbox">
      <input v-model="seo.noindex" type="checkbox" data-testid="seo-noindex" />
      noindex（不收录）
    </label>
  </section>
</template>

<style scoped>
.seo-fields {
  display: grid;
  gap: var(--cms-space-2);
  padding: var(--cms-space-4);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-md);
  background: var(--cms-color-surface);
}

.seo-fields h2 {
  margin: 0;
  font-size: var(--cms-font-size-md);
}

.seo-fields__field {
  display: grid;
  gap: var(--cms-space-1);
  margin-bottom: var(--cms-space-3);
}

.seo-fields__field > span {
  font-weight: 600;
  font-size: var(--cms-font-size-sm);
}

.seo-fields__field input,
.seo-fields__field textarea {
  width: 100%;
  padding: var(--cms-space-2);
  border: 1px solid var(--cms-color-border);
  border-radius: var(--cms-radius-sm);
  font: inherit;
}

.seo-fields__field textarea {
  resize: vertical;
}

.seo-fields__error {
  color: var(--cms-color-danger);
  font-size: var(--cms-font-size-sm);
}

.seo-fields__checkbox {
  display: flex;
  align-items: center;
  gap: var(--cms-space-1);
  font-size: var(--cms-font-size-sm);
}
</style>
