import { MattermostUtils } from "./MattermostUtils";

const mattermostUrl = "https://chat.example.com";

describe("MattermostUtils.isWebhookUrl", () => {
  it("should accept a webhook on the instance", () => {
    expect(
      MattermostUtils.isWebhookUrl(`${mattermostUrl}/hooks/abc`, mattermostUrl)
    ).toBe(true);
  });

  it.each([
    ["another host", "https://evil.example.com/hooks/abc"],
    ["another port", "https://chat.example.com:8443/hooks/abc"],
    ["another protocol", "http://chat.example.com/hooks/abc"],
    ["another path", "https://chat.example.com/api/v4/users"],
    ["an empty hook id", "https://chat.example.com/hooks/"],
    ["path traversal", "https://chat.example.com/hooks/../api/v4"],
    ["encoded path traversal", "https://chat.example.com/hooks/%2e%2e/api/v4"],
    ["an encoded slash", "https://chat.example.com/hooks/..%2Fapi"],
    ["a nested path", "https://chat.example.com/hooks/abc/def"],
    ["a query string", "https://chat.example.com/hooks/abc?x=1"],
    ["userinfo", "https://user:pass@chat.example.com/hooks/abc"],
    ["a disguised host", "https://chat.example.com@evil.com/hooks/abc"],
    ["an invalid string", "not a url"],
  ])("should reject %s", (_, url) => {
    expect(MattermostUtils.isWebhookUrl(url, mattermostUrl)).toBe(false);
  });

  it("should reject when the instance URL is not configured", () => {
    expect(
      MattermostUtils.isWebhookUrl(`${mattermostUrl}/hooks/abc`, undefined)
    ).toBe(false);
  });

  it("should require the sub-path of the instance", () => {
    const subPathUrl = `${mattermostUrl}/chat`;

    expect(
      MattermostUtils.isWebhookUrl(`${subPathUrl}/hooks/abc`, subPathUrl)
    ).toBe(true);
    expect(
      MattermostUtils.isWebhookUrl(`${mattermostUrl}/hooks/abc`, subPathUrl)
    ).toBe(false);
  });
});

describe("MattermostUtils.escapeMentions", () => {
  it("should make mentions inert", () => {
    const escaped = MattermostUtils.escapeMentions("Plan @channel and @all");

    expect(escaped).not.toMatch(/@(channel|all)/);
    expect(escaped.replace(/\u200b/g, "")).toBe("Plan @channel and @all");
  });
});
