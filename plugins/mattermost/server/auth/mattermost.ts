import passport from "@outlinewiki/koa-passport";
import type { Request } from "koa";
import Router from "@koa/router";

import { Strategy } from "passport-oauth2";
import { toError } from "@shared/utils/error";
import { languages } from "@shared/i18n";
import { slugifyDomain } from "@shared/utils/domains";
import { parseEmail } from "@shared/utils/email";
import accountProvisioner from "@server/commands/accountProvisioner";
import { InvalidRequestError, TeamDomainRequiredError } from "@server/errors";
import passportMiddleware from "@server/middlewares/passport";
import type { User } from "@server/models";
import type { AuthenticationResult, AppContext } from "@server/types";
import {
  StateStore,
  getTeamFromContext,
  getClientFromOAuthState,
  getUserFromOAuthState,
  request,
  startOAuthFlow,
  withProxyAgent,
} from "@server/utils/passport";
import { withUser } from "@server/context";
import config from "../../plugin.json";
import { MattermostUtils } from "../../shared/MattermostUtils";
import env from "../env";

/** The fields of a Mattermost user that are read when signing in. */
export type MattermostProfile = {
  id: string;
  email?: string;
  email_verified?: boolean;
  username: string;
  first_name?: string;
  last_name?: string;
  nickname?: string;
  locale?: string;
};

/**
 * Finds the supported language that matches a Mattermost locale.
 *
 * @param locale the Mattermost locale, e.g. "ko" or "pt-BR".
 * @returns the matching language, if any.
 */
function findLanguage(locale?: string) {
  if (!locale) {
    return undefined;
  }

  const normalized = locale.replace("-", "_");

  // Plain "en" in Mattermost is US English, which is not the first English
  // entry in the list of supported languages.
  const preferred = normalized === "en" ? "en_US" : normalized;

  return (
    languages.find((l) => l === preferred) ??
    languages.find((l) => l.startsWith(`${normalized}_`))
  );
}

/**
 * Maps a Mattermost profile to the details of the user to be provisioned.
 *
 * @param profile the Mattermost user profile.
 * @returns the user details.
 * @throws {InvalidRequestError} if the profile has no email address.
 */
export function presentUserParams(profile: MattermostProfile) {
  const { email } = profile;
  if (!email) {
    throw InvalidRequestError("Mattermost profile email is missing");
  }

  const fullName = [profile.first_name, profile.last_name]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");

  return {
    email,
    // Only trust the address when Mattermost says it has been verified.
    emailVerified: profile.email_verified === true,
    name: profile.nickname?.trim() || fullName || profile.username,
    language: findLanguage(profile.locale),
  };
}

const router = new Router();

if (
  env.MATTERMOST_URL &&
  env.MATTERMOST_CLIENT_ID &&
  env.MATTERMOST_CLIENT_SECRET
) {
  const mattermostUrl = env.MATTERMOST_URL;

  passport.use(
    config.id,
    withProxyAgent(
      new Strategy(
        {
          clientID: env.MATTERMOST_CLIENT_ID,
          clientSecret: env.MATTERMOST_CLIENT_SECRET,
          passReqToCallback: true,
          // @ts-expect-error Strategy typings target Express and do not match koa-passport usage
          store: new StateStore(),
          state: true,
          callbackURL: MattermostUtils.callbackUrl(env.URL),
          authorizationURL: `${mattermostUrl}/oauth/authorize`,
          tokenURL: `${mattermostUrl}/oauth/access_token`,
          pkce: false,
        },
        async function (
          req: Request,
          accessToken: string,
          refreshToken: string,
          params: { expires_in: number },
          _profile: unknown,
          done: (
            err: Error | null,
            user: User | null,
            result?: AuthenticationResult
          ) => void
        ) {
          const context: AppContext = req.ctx;
          try {
            const team = await getTeamFromContext(context);
            const client = getClientFromOAuthState(context);
            /** Fetch the user's profile */
            const profile: MattermostProfile = await request(
              "GET",
              `${mattermostUrl}/api/v4/users/me`,
              accessToken
            );

            const userParams = presentUserParams(profile);
            const { domain } = parseEmail(userParams.email);

            if (!domain) {
              throw TeamDomainRequiredError();
            }

            const user =
              context.auth?.user ?? (await getUserFromOAuthState(context));

            // if a team can be inferred, we assume the user is only interested in signing into
            // that team in particular; otherwise, we will do a best effort at finding their account
            // or provisioning a new one (within AccountProvisioner)
            const ctx = withUser(context, user);
            const result = await accountProvisioner(ctx, {
              team: {
                teamId: team?.id,
                domain,
                subdomain: slugifyDomain(domain),
              },
              user: userParams,
              authenticationProvider: {
                name: config.id,
                providerId: new URL(mattermostUrl).hostname,
              },
              authentication: {
                providerId: profile.id,
                accessToken,
                refreshToken,
                expiresIn: params.expires_in,
                scopes: [],
              },
            });
            return done(null, result.user, { ...result, client });
          } catch (err) {
            return done(toError(err), null);
          }
        }
      )
    )
  );

  router.get(config.id, startOAuthFlow, passport.authenticate(config.id));
  router.get(`${config.id}.callback`, passportMiddleware(config.id));
}

export default router;
