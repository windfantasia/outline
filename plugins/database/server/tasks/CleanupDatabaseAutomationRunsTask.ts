import { subDays } from "date-fns";
import { Op } from "sequelize";
import { Hour } from "@shared/utils/time";
import Logger from "@server/logging/Logger";
import { DatabaseAutomationRun } from "@server/models";
import { TaskPriority } from "@server/queues/tasks/base/BaseTask";
import type { Props } from "@server/queues/tasks/base/CronTask";
import { CronTask, TaskInterval } from "@server/queues/tasks/base/CronTask";

/** The number of days the runs of automations are kept for. */
const retentionDays = 30;

/** The number of runs deleted at once. */
const batchSize = 1000;

/** The maximum number of batches deleted in one run of the task. */
const maxBatches = 100;

/**
 * Permanently deletes the records of automation runs that are older than 30
 * days, in batches. Runs that are left over are deleted the next day.
 */
export default class CleanupDatabaseAutomationRunsTask extends CronTask {
  public async perform({ partition }: Props) {
    const cutoff = subDays(new Date(), retentionDays);
    let count = 0;

    for (let batch = 0; batch < maxBatches; batch++) {
      const runs = await DatabaseAutomationRun.findAll({
        attributes: ["id"],
        where: {
          createdAt: { [Op.lt]: cutoff },
          ...this.getPartitionWhereClause("id", partition),
        },
        limit: batchSize,
      });
      if (!runs.length) {
        break;
      }
      count += await DatabaseAutomationRun.destroy({
        where: { id: runs.map((run) => run.id) },
      });
      if (runs.length < batchSize) {
        break;
      }
    }

    Logger.info("task", `${count} database automation runs removed.`);
  }

  public get cron() {
    return {
      interval: TaskInterval.Day,
      partitionWindow: Hour.ms,
    };
  }

  public get options() {
    return {
      attempts: 1,
      priority: TaskPriority.Background,
    };
  }
}
