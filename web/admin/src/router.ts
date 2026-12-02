import { createRouter, createWebHistory } from 'vue-router'
import ArticleEditorView from './views/ArticleEditorView.vue'
import ArticlesView from './views/ArticlesView.vue'
import DashboardView from './views/DashboardView.vue'
import MediaLibraryView from './views/MediaLibraryView.vue'
import NotFoundView from './views/NotFoundView.vue'
import PageEditorView from './views/PageEditorView.vue'
import PagesView from './views/PagesView.vue'

const APP_TITLE = 'CMS 管理端'

export const router = createRouter({
  // M0 管理端默认部署在根路径；生产路径（独立域名或 /admin/）在 M2 部署评审时确定。
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    { path: '/', name: 'dashboard', component: DashboardView, meta: { title: '概览' } },
    { path: '/pages', name: 'pages', component: PagesView, meta: { title: '页面' } },
    {
      path: '/pages/:pageId/edit',
      name: 'page-editor',
      component: PageEditorView,
      props: (route) => ({ pageId: String(route.params.pageId) }),
      meta: { title: '页面区块编辑' },
    },
    { path: '/articles', name: 'articles', component: ArticlesView, meta: { title: '文章' } },
    {
      path: '/articles/new',
      name: 'article-new',
      component: ArticleEditorView,
      meta: { title: '新建文章' },
    },
    {
      path: '/articles/:articleId/edit',
      name: 'article-editor',
      component: ArticleEditorView,
      props: (route) => ({ articleId: String(route.params.articleId) }),
      meta: { title: '文章编辑' },
    },
    { path: '/media', name: 'media', component: MediaLibraryView, meta: { title: '媒体库' } },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: NotFoundView,
      meta: { title: '页面不存在' },
    },
  ],
})

// 路由切换后同步浏览器标题，便于多标签页区分管理端页面。
router.afterEach((to) => {
  const pageTitle = typeof to.meta.title === 'string' ? to.meta.title : ''
  document.title = pageTitle ? `${pageTitle} · ${APP_TITLE}` : APP_TITLE
})
