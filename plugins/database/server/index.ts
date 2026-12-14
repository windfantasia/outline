import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import database from "./api/database";
import DatabaseProcessor from "./processors/DatabaseProcessor";
import CleanupDeletedDatabasePropertiesTask from "./tasks/CleanupDeletedDatabasePropertiesTask";

PluginManager.add([
  {
    ...config,
    type: Hook.API,
    value: database,
  },
  {
    type: Hook.Processor,
    value: DatabaseProcessor,
  },
  {
    type: Hook.Task,
    value: CleanupDeletedDatabasePropertiesTask,
  },
]);
