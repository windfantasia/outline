import type { MattermostProfile } from "./mattermost";
import { presentUserParams } from "./mattermost";

const profile: MattermostProfile = {
  id: "abc123",
  email: "jane@example.com",
  username: "jdoe",
};

describe("presentUserParams", () => {
  it("should keep a verified email verified", () => {
    const params = presentUserParams({ ...profile, email_verified: true });
    expect(params.emailVerified).toBe(true);
  });

  it("should not verify an unverified email", () => {
    const params = presentUserParams({ ...profile, email_verified: false });
    expect(params.emailVerified).toBe(false);
  });

  it("should not verify an email when the flag is missing", () => {
    const params = presentUserParams(profile);
    expect(params.emailVerified).toBe(false);
  });

  it("should require an email", () => {
    expect(() => presentUserParams({ ...profile, email: undefined })).toThrow();
  });

  it("should prefer the nickname", () => {
    const params = presentUserParams({
      ...profile,
      nickname: "Janey",
      first_name: "Jane",
      last_name: "Doe",
    });
    expect(params.name).toEqual("Janey");
  });

  it("should fall back to the first and last name", () => {
    const params = presentUserParams({
      ...profile,
      nickname: " ",
      first_name: " Jane ",
      last_name: "Doe",
    });
    expect(params.name).toEqual("Jane Doe");
  });

  it("should fall back to the username", () => {
    const params = presentUserParams({
      ...profile,
      nickname: "",
      first_name: "",
      last_name: "",
    });
    expect(params.name).toEqual("jdoe");
  });

  it.each([
    ["ko", "ko_KR"],
    ["en", "en_US"],
    ["pt-BR", "pt_BR"],
    ["zh-CN", "zh_CN"],
    ["xx", undefined],
    ["", undefined],
  ])("should map the locale %s", (locale, language) => {
    const params = presentUserParams({ ...profile, locale });
    expect(params.language).toEqual(language);
  });
});
