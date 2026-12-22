import './assets/main.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import router from './router'
import { i18n } from './i18n'

const app = createApp(App)
document.documentElement.lang = i18n.global.locale.value
document.title = i18n.global.t('common.documentTitle')

app.use(createPinia())
app.use(router)
app.use(i18n)

app.mount('#app')
