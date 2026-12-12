import { createRouter, createWebHistory } from "vue-router";
import HomeView from "./views/HomeView.vue";
import CategoryView from "./views/CategoryView.vue";
import ToolView from "./views/ToolView.vue";
import { getTool } from "./tools/registry";

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: () => ({ top: 0 }),
  routes: [
    { path: "/", name: "home", component: HomeView },
    { path: "/category/:category", name: "category", component: CategoryView },
    {
      path: "/tools/:tool",
      name: "tool",
      component: ToolView,
      beforeEnter: (to) =>
        getTool(String(to.params.tool)) ? true : { name: "not-found" },
    },
    {
      path: "/:pathMatch(.*)*",
      name: "not-found",
      component: () => import("./views/NotFoundView.vue"),
    },
  ],
});
