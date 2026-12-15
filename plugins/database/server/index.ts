import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import automations from "./api/automations";
import calendarFeeds from "./api/calendarFeeds";
import charts from "./api/charts";
import database from "./api/database";
import spreadsheets from "./api/spreadsheets";
import DatabaseAutomationProcessor from "./processors/DatabaseAutomationProcessor";
import DatabaseProcessor from "./processors/DatabaseProcessor";
import CleanupDatabaseAutomationRunsTask from "./tasks/CleanupDatabaseAutomationRunsTask";
import CleanupDeletedDatabasePropertiesTask from "./tasks/CleanupDeletedDatabasePropertiesTask";

PluginManager.add([
  {
    ...config,
    type: Hook.API,
    value: database,
  },
  {
    ...config,
    type: Hook.API,
    value: automations,
  },
  {
    ...config,
    type: Hook.API,
    value: charts,
  },
  {
    ...config,
    type: Hook.API,
    value: calendarFeeds,
  },
  {
    ...config,
    type: Hook.API,
    value: spreadsheets,
  },
  {
    type: Hook.Processor,
    value: DatabaseProcessor,
  },
  {
    type: Hook.Processor,
    value: DatabaseAutomationProcessor,
  },
  {
    type: Hook.Task,
    value: CleanupDeletedDatabasePropertiesTask,
  },
  {
    type: Hook.Task,
    value: CleanupDatabaseAutomationRunsTask,
  },
]);
