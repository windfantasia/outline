import Router from "@koa/router";
import { InvalidRequestError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import multipart from "@server/middlewares/multipart";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import validate from "@server/middlewares/validate";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import { loadDatabase } from "../helpers/databaseAccess";
import { readXlsx } from "../helpers/xlsxReader";
import * as T from "./schema";

/** Routes for the spreadsheet export and import of databases. */
const router = new Router();

/** The maximum size of an uploaded spreadsheet, as for a CSV file. */
const maxSpreadsheetBytes = 5 * 1024 * 1024;

router.post(
  "databaseRows.parseSpreadsheet",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth(),
  multipart({ maximumFileSize: maxSpreadsheetBytes }),
  validate(T.DatabaseRowsParseSpreadsheetSchema),
  async (ctx: Context<T.DatabaseRowsParseSpreadsheetReq>) => {
    const { databaseId } = ctx.input.body;
    const { file } = ctx.input;

    // Rows are only read here, the import checks that they can be created.
    await loadDatabase(ctx, databaseId, "read");
    if (!file) {
      throw InvalidRequestError("Request must include a file parameter");
    }

    const rows = await readXlsx(file.filepath);

    ctx.body = { data: { rows } };
  }
);

export default router;
