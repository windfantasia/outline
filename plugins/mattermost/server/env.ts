import { IsBoolean, IsOptional, IsUrl } from "class-validator";
import { Environment } from "@server/env";
import { Public } from "@server/utils/decorators/Public";
import environment from "@server/utils/environment";
import { CannotUseWithout } from "@server/utils/validators";

class MattermostPluginEnvironment extends Environment {
  /**
   * The URL of the Mattermost instance, without a trailing slash.
   */
  @Public
  @IsOptional()
  @IsUrl({
    protocols: ["http", "https"],
    require_protocol: true,
    require_tld: false,
    allow_underscores: true,
  })
  public MATTERMOST_URL = this.toOptionalString(
    environment.MATTERMOST_URL?.replace(/\/+$/, "")
  );

  /**
   * Mattermost OAuth 2.0 client credentials. To enable authentication with
   * Mattermost.
   */
  @IsOptional()
  @CannotUseWithout("MATTERMOST_URL")
  public MATTERMOST_CLIENT_ID = this.toOptionalString(
    environment.MATTERMOST_CLIENT_ID
  );

  @IsOptional()
  @CannotUseWithout("MATTERMOST_CLIENT_ID")
  public MATTERMOST_CLIENT_SECRET = this.toOptionalString(
    environment.MATTERMOST_CLIENT_SECRET
  );

  /**
   * Token to verify slash command requests received from Mattermost.
   */
  @IsOptional()
  @CannotUseWithout("MATTERMOST_URL")
  public MATTERMOST_COMMAND_TOKEN = this.toOptionalString(
    environment.MATTERMOST_COMMAND_TOKEN
  );

  /**
   * The claim in the OIDC user info that holds the Mattermost user ID. When set,
   * signing in with OIDC also links the user for the slash command. Users must
   * not be able to change the value themselves at the OIDC provider.
   */
  @IsOptional()
  @CannotUseWithout("MATTERMOST_URL")
  public MATTERMOST_OIDC_CLAIM = this.toOptionalString(
    environment.MATTERMOST_OIDC_CLAIM
  );

  /**
   * Whether sign-in with Mattermost is configured.
   */
  @Public
  @IsBoolean()
  public MATTERMOST_LOGIN_ENABLED = !!(
    this.MATTERMOST_URL &&
    this.MATTERMOST_CLIENT_ID &&
    this.MATTERMOST_CLIENT_SECRET
  );

  /**
   * Whether the Mattermost slash command is configured.
   */
  @Public
  @IsBoolean()
  public MATTERMOST_COMMAND_ENABLED = !!(
    this.MATTERMOST_URL && this.MATTERMOST_COMMAND_TOKEN
  );
}

export default new MattermostPluginEnvironment();
