import Router from "@koa/router";
import { Op, Sequelize } from "sequelize";
import { DatabaseOtherGroupId, DatabaseViewType } from "@shared/types";
import { ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import validate from "@server/middlewares/validate";
import { Document } from "@server/models";
import { QueryHelper } from "@server/storage/QueryHelper";
import type { Context } from "@server/types";
import {
  aggregateChart,
  findChartRowIds,
  resolveChartSettings,
} from "../helpers/chartAggregation";
import { loadDatabase } from "../helpers/databaseAccess";
import { loadRelatedDocuments } from "../helpers/relatedDocuments";
import { buildRowsWhere, loadRowsContext } from "./database";
import * as T from "./schema";

/** The number of rows listed for a group of a chart when none is asked for. */
const defaultChartRowsLimit = 50;

/** Routes for the aggregation of the rows of chart views. */
const router = new Router();

/**
 * Prepares the aggregation of a chart view: checks that the user may read the
 * database and that the view is a chart of it, and builds the settings of the
 * chart and the condition the rows of the view must match. The condition is
 * the one of databaseRows.query, so the rows are the same.
 *
 * @param ctx the context with the user.
 * @param body the database, the view and the search of the request.
 * @returns the settings of the chart and the SQL condition on documents.
 * @throws ValidationError if the view is not a chart.
 */
async function prepareChart(
  ctx: Context,
  body: { databaseId: string; viewId: string; query?: string }
) {
  const { user } = ctx.auth;
  const database = await loadDatabase(ctx, body.databaseId, "read");
  const context = await loadRowsContext(database.id, body.viewId);
  const { view, propertiesById } = context;

  if (view?.type !== DatabaseViewType.Chart) {
    throw ValidationError("The view must be a chart");
  }

  const where = buildRowsWhere(database.id, { query: body.query }, context);
  const accessible = await Document.accessibleWhere(user, {
    transaction: ctx.transaction ?? undefined,
  });
  const condition = QueryHelper.whereToSql(
    Document,
    {
      [Op.and]: [
        where,
        accessible,
        Sequelize.literal(`"document"."deletedAt" IS NULL`),
      ],
    },
    "document"
  );

  return {
    settings: resolveChartSettings(
      view.config.chart,
      propertiesById,
      user.timezone
    ),
    condition,
  };
}

router.post(
  "databaseRows.aggregate",
  auth(),
  validate(T.DatabaseRowsAggregateSchema),
  async (ctx: Context<T.DatabaseRowsAggregateReq>) => {
    const { user } = ctx.auth;
    const { settings, condition } = await prepareChart(ctx, ctx.input.body);

    const { groups, total } = await aggregateChart({
      settings,
      condition,
      teamId: user.teamId,
      transaction: ctx.transaction,
    });

    ctx.body = { data: { groups, total } };
  }
);

router.post(
  "databaseRows.chartRows",
  auth(),
  validate(T.DatabaseRowsChartRowsSchema),
  async (ctx: Context<T.DatabaseRowsChartRowsReq>) => {
    const { user } = ctx.auth;
    const { groupId, limit = defaultChartRowsLimit } = ctx.input.body;
    const { settings, condition } = await prepareChart(ctx, ctx.input.body);

    // The groups beyond the maximum are found by aggregating again.
    const otherGroupIds =
      groupId === DatabaseOtherGroupId
        ? (
            await aggregateChart({
              settings,
              condition,
              teamId: user.teamId,
              transaction: ctx.transaction,
            })
          ).otherGroupIds
        : [];

    const ids = await findChartRowIds({
      settings,
      condition,
      groupId,
      otherGroupIds,
      limit,
      transaction: ctx.transaction,
    });
    const documents = await loadRelatedDocuments(ctx, ids);
    const order = new Map(ids.map((id, index) => [id, index]));

    ctx.body = {
      data: documents.sort(
        (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0)
      ),
    };
  }
);

export default router;
