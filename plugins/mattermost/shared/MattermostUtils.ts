export class MattermostUtils {
  /**
   * Generates the request URL for the Mattermost slash command.
   *
   * @param baseUrl - the base URL of the application.
   * @returns the full slash command request URL.
   */
  public static commandUrl(baseUrl: string): string {
    return `${baseUrl}/api/hooks.mattermost`;
  }

  /**
   * Generates the callback URL for Mattermost OAuth.
   *
   * @param baseUrl - the base URL of the application.
   * @returns the full callback URL.
   */
  public static callbackUrl(baseUrl: string): string {
    return `${baseUrl}/auth/mattermost.callback`;
  }

  /**
   * Determines whether a URL is an incoming webhook of the configured
   * Mattermost instance.
   *
   * @param url - the webhook URL to check.
   * @param mattermostUrl - the URL of the Mattermost instance, which may
   * include a path.
   * @returns true if the URL is an incoming webhook on the instance.
   */
  public static isWebhookUrl(
    url: string,
    mattermostUrl: string | undefined
  ): boolean {
    if (!mattermostUrl) {
      return false;
    }

    let target: URL;
    let base: URL;

    try {
      target = new URL(url);
      base = new URL(mattermostUrl);
    } catch {
      return false;
    }

    if (target.protocol !== "http:" && target.protocol !== "https:") {
      return false;
    }

    if (target.origin !== base.origin || target.username || target.password) {
      return false;
    }

    // Instances can be served from a sub-path, e.g. https://example.com/chat
    const prefix = `${base.pathname.replace(/\/+$/, "")}/hooks/`;

    if (!target.pathname.startsWith(prefix) || target.search || target.hash) {
      return false;
    }

    // The identifier of a webhook is alphanumeric, anything else such as an
    // encoded slash could address another endpoint of the instance.
    return /^[a-z0-9]+$/i.test(target.pathname.slice(prefix.length));
  }

  /**
   * Stops text from notifying people when it is posted to Mattermost, where
   * @channel, @all, @here and usernames are mentions.
   *
   * @param text - text that is not written by the application, e.g. a title.
   * @returns the text with mentions made inert.
   */
  public static escapeMentions(text: string): string {
    return text.replace(/@/g, "@\u200b");
  }
}
