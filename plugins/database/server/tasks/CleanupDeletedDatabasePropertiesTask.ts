import { subDays } from "date-fns";
import { Op } from "sequelize";
import { Hour } from "@shared/utils/time";
import Logger from "@server/logging/Logger";
import { DatabaseProperty } from "@server/models";
import { TaskPriority } from "@server/queues/tasks/base/BaseTask";
import type { Props } from "@server/queues/tasks/base/CronTask";
import { CronTask, TaskInterval } from "@server/queues/tasks/base/CronTask";

/** The number of days a deleted property and its values are kept for. */
const retentionDays = 30;

/**
 * Permanently deletes database properties that were deleted more than 30 days
 * ago. Their values are removed with them by the foreign key.
 */
export default class CleanupDeletedDatabasePropertiesTask extends CronTask {
  public async perform({ partition }: Props) {
    const count = await DatabaseProperty.unscoped().destroy({
      where: {
        deletedAt: {
          [Op.lt]: subDays(new Date(), retentionDays),
        },
        ...this.getPartitionWhereClause("id", partition),
      },
      force: true,
    });
    Logger.info("task", `${count} deleted database properties removed.`);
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
