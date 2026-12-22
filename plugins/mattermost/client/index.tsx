import { createLazyComponent } from "~/components/LazyLoad";
import env from "~/env";
import { Hook, PluginManager } from "~/utils/PluginManager";
import config from "../plugin.json";
import Icon from "./Icon";

PluginManager.add([
  {
    ...config,
    type: Hook.Settings,
    value: {
      group: "Integrations",
      icon: Icon,
      description:
        "Sign in with Mattermost, search your knowledge base with /outline, and get channel notifications for new or updated docs.",
      component: createLazyComponent(() => import("./Settings")),
      enabled: () => !!env.MATTERMOST_URL,
    },
  },
  {
    ...config,
    type: Hook.Icon,
    value: Icon,
  },
]);
