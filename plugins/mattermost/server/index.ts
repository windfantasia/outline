import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import api from "./api/mattermost";
import router from "./auth/mattermost";
import env from "./env";
import MattermostProcessor from "./processors/MattermostProcessor";

if (env.MATTERMOST_URL) {
  PluginManager.add([
    {
      ...config,
      type: Hook.API,
      value: api,
    },
    {
      type: Hook.Processor,
      value: MattermostProcessor,
    },
  ]);

  if (env.MATTERMOST_CLIENT_ID && env.MATTERMOST_CLIENT_SECRET) {
    PluginManager.add({
      ...config,
      type: Hook.AuthProvider,
      value: { router, id: config.id },
    });
  }
}
