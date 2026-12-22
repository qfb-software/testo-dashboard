<script setup lang="ts">
import type { Language } from '../i18n'
import { useI18n } from 'vue-i18n'

defineProps<{ language: Language; compact?: boolean }>()
const emit = defineEmits<{ change: [language: Language] }>()
const { t } = useI18n({ useScope: 'global' })
</script>

<template>
  <div class="language-switcher" role="group" :aria-label="t('common.language')" :class="[{ 'is-english': language === 'en', 'is-compact': compact }]">
    <span class="language-switcher__icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.2 2.4 3.3 5.4 3.3 9S14.2 18.6 12 21c-2.2-2.4-3.3-5.4-3.3-9S9.8 5.4 12 3Z"/></svg>
    </span>
    <span class="language-switcher__track" aria-hidden="true"><span /></span>
    <button type="button" :aria-pressed="language === 'tr'" @click="emit('change', 'tr')">Türkçe</button>
    <button type="button" :aria-pressed="language === 'en'" @click="emit('change', 'en')">English</button>
  </div>
</template>

<style scoped>
.language-switcher { position: relative; isolation: isolate; display: grid; grid-template-columns: 30px minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: 2px; height: 44px; padding: 4px; border: 1px solid #ffffff1c; border-radius: 11px; background: #ffffff0a; color: #bec1bd; }
.language-switcher__icon { display: grid; place-items: center; width: 26px; height: 26px; color: #c6ad72; }
.language-switcher__icon svg { width: 17px; height: 17px; stroke: currentColor; stroke-width: 1.45; }
.language-switcher__track { position: absolute; z-index: -1; top: 4px; bottom: 4px; left: 32px; width: calc((100% - 36px) / 2); border-radius: 7px; background: #e4c57d; transition: transform 200ms ease; }
.language-switcher.is-english .language-switcher__track { transform: translateX(100%); }
.language-switcher button { min-width: 0; height: 34px; padding: 0 5px; border: 0; border-radius: 7px; background: transparent; color: #c2c3c1; font: inherit; font-size: 11px; font-weight: 600; line-height: 1; cursor: pointer; white-space: nowrap; transition: color 150ms ease; }
.language-switcher button[aria-pressed="true"] { color: #292216; font-weight: 700; }
.language-switcher button:hover { color: #fff7e5; }
.language-switcher button[aria-pressed="true"]:hover { color: #292216; }
.language-switcher button:focus-visible { outline: 2px solid #f3d994; outline-offset: 1px; }
.language-switcher button:active { filter: brightness(.94); }
.is-compact { grid-template-columns: 24px minmax(0, 1fr) minmax(0, 1fr); }
.is-compact .language-switcher__track { left: 26px; width: calc((100% - 30px) / 2); }
.is-compact .language-switcher__icon { width: 22px; }
.is-compact button { font-size: 10px; }
@media (prefers-reduced-motion: reduce) { .language-switcher__track, .language-switcher button { transition: none; } }
</style>
