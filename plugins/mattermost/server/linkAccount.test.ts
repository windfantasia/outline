import { randomString } from "@shared/random";
import { IntegrationService, IntegrationType } from "@shared/types";
import { Integration, UserAuthentication } from "@server/models";
import { buildDocument, buildTeam, buildUser } from "@server/test/factories";
import { getTestServer } from "@server/test/support";
import env from "./env";
import { linkMattermostAccount } from "./linkAccount";

const server = getTestServer();

const mattermostId = () => randomString(26).toLowerCase();

const command = async (userId: string, text: string) => {
  const res = await server.post("/api/hooks.mattermost", {
    body: { token: env.MATTERMOST_COMMAND_TOKEN, user_id: userId, text },
  });
  expect(res.status).toEqual(200);
  return res.json();
};

const findLinks = (teamId: string) =>
  Integration.findAll({
    where: {
      teamId,
      service: IntegrationService.Mattermost,
      type: IntegrationType.LinkedAccount,
    },
  }) as Promise<Integration<IntegrationType.LinkedAccount>[]>;

describe("linkMattermostAccount", () => {
  it("should let a user search that never signed in with Mattermost", async () => {
    const user = await buildUser();
    const document = await buildDocument({
      title: "This title contains a search term",
      userId: user.id,
      teamId: user.teamId,
    });
    const id = mattermostId();
    expect((await command(id, "contains")).attachments).toBeUndefined();

    expect(await linkMattermostAccount(user, id)).toBe(true);

    const body = await command(id, "contains");
    expect(body.attachments[0].title).toEqual(document.title);
  });

  it("should not add a sign-in method", async () => {
    const user = await buildUser();
    const where = { userId: user.id };
    const before = await UserAuthentication.count({ where });

    await linkMattermostAccount(user, mattermostId());

    expect(await UserAuthentication.count({ where })).toEqual(before);
  });

  it("should keep one link when signing in again", async () => {
    const user = await buildUser();
    const id = mattermostId();
    await linkMattermostAccount(user, id);
    const [first] = await findLinks(user.teamId);
    await linkMattermostAccount(user, id);

    const links = await findLinks(user.teamId);
    expect(links.map((link) => link.id)).toEqual([first.id]);
  });

  it("should replace the link when the Mattermost account changes", async () => {
    const user = await buildUser();
    const previous = mattermostId();
    const next = mattermostId();
    await linkMattermostAccount(user, previous);
    await linkMattermostAccount(user, next);

    const links = await findLinks(user.teamId);
    expect(links).toHaveLength(1);
    expect(links[0].settings.mattermost?.serviceUserId).toEqual(next);
  });

  it("should move the link when another user has the Mattermost account", async () => {
    const team = await buildTeam();
    const previous = await buildUser({ teamId: team.id });
    const next = await buildUser({ teamId: team.id });
    const other = await buildUser({ teamId: team.id });
    const id = mattermostId();
    await linkMattermostAccount(previous, id);
    await linkMattermostAccount(other, mattermostId());
    await linkMattermostAccount(next, id);

    const links = await findLinks(team.id);
    expect(links.map((link) => link.userId).sort()).toEqual(
      [next.id, other.id].sort()
    );
  });

  it("should not find a suspended user", async () => {
    const user = await buildUser();
    const id = mattermostId();
    await linkMattermostAccount(user, id);
    await user.update({ suspendedAt: new Date() }, { hooks: false });

    const body = await command(id, "contains");
    expect(body.text).toContain(env.URL);
    expect(body.attachments).toBeUndefined();
  });

  it.each([undefined, null, "", "too-short", 123, ["a".repeat(26)]])(
    "should ignore the invalid ID %j",
    async (id) => {
      const user = await buildUser();
      expect(await linkMattermostAccount(user, id)).toBe(false);
      expect(await findLinks(user.teamId)).toHaveLength(0);
    }
  );
});
