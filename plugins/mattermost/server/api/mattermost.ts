import { t } from "i18next";
import Router from "@koa/router";
import { escapeRegExp } from "es-toolkit/compat";
import { Op } from "sequelize";
import { IntegrationService, IntegrationType, UserRole } from "@shared/types";
import { AuthenticationError, ValidationError } from "@server/errors";
import auth from "@server/middlewares/authentication";
import { rateLimiter } from "@server/middlewares/rateLimiter";
import { transaction } from "@server/middlewares/transaction";
import validate from "@server/middlewares/validate";
import {
  AuthenticationProvider,
  Collection,
  Integration,
  SearchQuery,
  Team,
  User,
  UserAuthentication,
} from "@server/models";
import { SearchQuerySource } from "@server/models/SearchQuery";
import { authorize } from "@server/policies";
import { presentIntegration, presentPolicies } from "@server/presenters";
import type { Context } from "@server/types";
import { RateLimiterStrategy } from "@server/utils/RateLimiter";
import SearchProviderManager from "@server/utils/SearchProviderManager";
import { safeEqual } from "@server/utils/crypto";
import { opts } from "@server/utils/i18n";
import config from "../../plugin.json";
import { MattermostUtils } from "../../shared/MattermostUtils";
import env from "../env";
import { presentMessageAttachment } from "../presenters/messageAttachment";
import * as T from "./schema";

const router = new Router();

// triggered by the /outline command in Mattermost
router.post(
  "hooks.mattermost",
  validate(T.HooksMattermostCommandSchema),
  async (ctx: Context<T.HooksMattermostCommandReq>) => {
    const { token, user_id, text } = ctx.input.body;
    verifyCommandToken(token);

    const user = await findUserForRequest(user_id);

    // Handle "help" command or no input
    if (text.trim() === "help" || !text.trim()) {
      ctx.body = {
        response_type: "ephemeral",
        text: t("How to use {{ command }}", {
          command: "/outline",
          ...opts(user),
        }),
        attachments: [
          {
            text: t(
              "To search your workspace, use {{ command }}.\nType {{ command2 }} help to display this help text.",
              {
                command: `/outline keyword`,
                command2: `/outline`,
                ...opts(user),
              }
            ),
          },
        ],
      };
      return;
    }

    if (!user) {
      const message = env.MATTERMOST_OIDC_CLAIM
        ? t(
            "Sign out of {{ appName }} and sign in again to search from Mattermost",
            { appName: env.APP_NAME, ...opts() }
          )
        : t(
            "Sign in to {{ appName }} with Mattermost once to search from Mattermost",
            { appName: env.APP_NAME, ...opts() }
          );
      const path = env.MATTERMOST_OIDC_CLAIM ? "" : `/auth/${config.id}`;

      ctx.body = {
        response_type: "ephemeral",
        // The team is unknown, so link to the root of the installation.
        text: `${message}\n${env.URL}${path}`,
      };
      return;
    }

    const { results, total } =
      await SearchProviderManager.getProvider().searchForUser(user, {
        query: text,
        limit: 5,
      });

    await SearchQuery.create({
      userId: user.id,
      teamId: user.teamId,
      source: SearchQuerySource.Mattermost,
      query: text,
      results: total,
    });

    if (!results.length) {
      ctx.body = {
        response_type: "ephemeral",
        text: t("No results for “{{ term }}”", {
          ...opts(user),
          term: text,
        }),
      };
      return;
    }

    ctx.body = {
      response_type: "ephemeral",
      text: t("This is what we found for “{{ term }}”", {
        ...opts(user),
        term: text,
      }),
      attachments: results.map((result) => {
        const queryIsInTitle = !!result.document.title
          .toLowerCase()
          .match(escapeRegExp(text.toLowerCase()));

        return presentMessageAttachment(
          result.document,
          user.team,
          result.document.collection,
          queryIsInTitle ? undefined : result.context
        );
      }),
    };
  }
);

router.post(
  "mattermost.connect",
  rateLimiter(RateLimiterStrategy.TwentyFivePerMinute),
  auth({ role: UserRole.Admin }),
  validate(T.MattermostConnectSchema),
  transaction(),
  async (ctx: Context<T.MattermostConnectReq>) => {
    const { collectionId, url, channel } = ctx.input.body;
    const { user } = ctx.auth;
    const { transaction } = ctx;

    authorize(user, "createIntegration", user.team);

    const collection = await Collection.findByPk(collectionId, {
      userId: user.id,
      transaction,
    });
    authorize(user, "read", collection);

    if (!MattermostUtils.isWebhookUrl(url, env.MATTERMOST_URL)) {
      throw ValidationError(
        "url must be an incoming webhook of the configured Mattermost instance"
      );
    }

    // Lock the collection so that concurrent requests cannot both pass the
    // duplicate check below.
    await Collection.unscoped().findOne({
      attributes: ["id"],
      where: { id: collection.id },
      transaction,
      lock: transaction.LOCK.NO_KEY_UPDATE,
    });

    const existing = await Integration.findOne({
      where: {
        teamId: user.teamId,
        collectionId: collection.id,
        service: IntegrationService.Mattermost,
        type: IntegrationType.Post,
      },
      transaction,
    });
    if (existing) {
      throw ValidationError(
        "This collection is already connected to Mattermost"
      );
    }

    const integration = await Integration.createWithCtx<
      Integration<IntegrationType.Post>
    >(ctx, {
      service: IntegrationService.Mattermost,
      type: IntegrationType.Post,
      userId: user.id,
      teamId: user.teamId,
      collectionId: collection.id,
      events: ["documents.update", "documents.publish"],
      settings: {
        url,
        channel: channel ?? "",
        channelId: "",
      },
    });

    ctx.body = {
      data: presentIntegration(ctx, integration),
      policies: presentPolicies(user, [integration]),
    };
  }
);

/**
 * Verifies the token sent with a slash command request.
 *
 * @param token the token from the request.
 * @throws {AuthenticationError} if the token is not configured or incorrect.
 */
function verifyCommandToken(token: string) {
  if (!env.MATTERMOST_COMMAND_TOKEN) {
    throw AuthenticationError(
      "MATTERMOST_COMMAND_TOKEN is not present in environment"
    );
  }

  if (!safeEqual(env.MATTERMOST_COMMAND_TOKEN, token)) {
    throw AuthenticationError("Invalid token");
  }
}

/**
 * Find the user that is linked to, or signed in with, the given Mattermost user
 * ID. The lookup is scoped to the configured Mattermost instance so that a
 * colliding ID from another provider cannot resolve.
 *
 * @param serviceUserId the Mattermost user ID.
 * @returns a promise resolving to a matching user, if found.
 */
async function findUserForRequest(
  serviceUserId: string
): Promise<User | undefined> {
  if (!env.MATTERMOST_URL) {
    return;
  }

  // Prefer the account that was linked when signing in with OIDC
  const integration = await Integration.findOne({
    where: {
      service: IntegrationService.Mattermost,
      type: IntegrationType.LinkedAccount,
      settings: { mattermost: { serviceUserId } },
    },
    order: [["createdAt", "DESC"]],
    include: [
      {
        model: User,
        as: "user",
        required: true,
        where: { suspendedAt: { [Op.is]: null } },
        include: [{ model: Team, as: "team", required: true }],
      },
    ],
  });

  if (integration) {
    return integration.user;
  }

  const authentication = await UserAuthentication.findOne({
    where: {
      providerId: serviceUserId,
    },
    order: [["createdAt", "DESC"]],
    include: [
      {
        model: AuthenticationProvider,
        as: "authenticationProvider",
        required: true,
        where: {
          name: config.id,
          providerId: new URL(env.MATTERMOST_URL).hostname,
        },
      },
      {
        model: User,
        as: "user",
        required: true,
        where: { suspendedAt: { [Op.is]: null } },
        include: [
          {
            model: Team,
            as: "team",
            required: true,
          },
        ],
      },
    ],
  });

  return authentication?.user;
}

export default router;
