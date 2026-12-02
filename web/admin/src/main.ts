import { createApp } from 'vue'
import '@cms/ui/tokens.css'
import App from './App.vue'
import { router } from './router'
import './styles.css'

createApp(App).use(router).mount('#app')
