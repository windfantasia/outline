import { randomString } from "@shared/random";
import { IntegrationService, IntegrationType } from "@shared/types";
import { Integration, SearchQuery } from "@server/models";
import {
  buildAdmin,
  buildCollection,
  buildDocument,
  buildTeam,
  buildUser,
} from "@server/test/factories";
import { getTestServer, toFormData } from "@server/test/support";
import env from "../env";

const server = getTestServer();

const webhookUrl = "https://mattermost.example.com/hooks/abc123";

const buildMattermostUser = async ({
  providerName = "mattermost",
  providerHost = "mattermost.example.com",
  suspendedAt,
}: {
  providerName?: string;
  providerHost?: string;
  suspendedAt?: Date;
} = {}) => {
  const team = await buildTeam({
    authenticationProviders: [{ name: providerName, providerId: providerHost }],
  });
  const user = await buildUser({ teamId: team.id, suspendedAt });
  return { team, user, serviceUserId: user.authentications[0].providerId };
};

const command = (userId: string, text: string) =>
  server.post("/api/hooks.mattermost", {
    body: {
      token: env.MATTERMOST_COMMAND_TOKEN,
      user_id: userId,
      team_id: randomString(26),
      channel_id: randomString(26),
      command: "/outline",
      text,
    },
  });

describe("#hooks.mattermost", () => {
  it("should error without a token", async () => {
    const res = await server.post("/api/hooks.mattermost", {
      body: { user_id: randomString(26), text: "help" },
    });
    expect(res.status).toEqual(401);
  });

  it("should error with an incorrect token", async () => {
    const res = await server.post("/api/hooks.mattermost", {
      body: {
        token: "wrong-command-token",
        user_id: randomString(26),
        text: "help",
      },
    });
    expect(res.status).toEqual(401);
  });

  it.each(["", "  ", "help"])(
    "should respond with usage for %j",
    async (text) => {
      const { serviceUserId } = await buildMattermostUser();
      const res = await command(serviceUserId, text);
      const body = await res.json();

      expect(res.status).toEqual(200);
      expect(body.response_type).toEqual("ephemeral");
      expect(body.text).toContain("How to use");
      expect(body.attachments[0].text).toContain("/outline keyword");
    }
  );

  it("should ask an unknown user to sign in", async () => {
    const res = await command(randomString(26), "contains");
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.response_type).toEqual("ephemeral");
    expect(body.text).toContain(`${env.URL}/auth/mattermost`);
    expect(body.attachments).toBeUndefined();
  });

  it.each([
    ["another provider", { providerName: "slack" }],
    ["another Mattermost host", { providerHost: "other.example.com" }],
    ["a suspended user", { suspendedAt: new Date() }],
  ])("should not match %s", async (_description, options) => {
    const { user, team, serviceUserId } = await buildMattermostUser(options);
    const document = await buildDocument({
      title: "This title contains a search term",
      userId: user.id,
      teamId: team.id,
    });

    const res = await command(serviceUserId, "contains");
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.text).toContain(`${env.URL}/auth/mattermost`);
    expect(body.attachments).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain(document.title);
  });

  it("should search with a form encoded request", async () => {
    const { user, team, serviceUserId } = await buildMattermostUser();
    const document = await buildDocument({
      title: "This title contains a search term",
      userId: user.id,
      teamId: team.id,
    });

    const res = await server.post("/api/hooks.mattermost", {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: toFormData({
        token: env.MATTERMOST_COMMAND_TOKEN,
        user_id: serviceUserId,
        command: "/outline",
        text: "contains",
      }),
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.response_type).toEqual("ephemeral");
    expect(body.attachments.length).toEqual(1);
    expect(body.attachments[0].title).toEqual(document.title);
    expect(body.attachments[0].text).toEqual(document.getSummary());
  });

  it("should only return documents that the user can read", async () => {
    const { user, team, serviceUserId } = await buildMattermostUser();
    const owner = await buildUser({ teamId: team.id });
    const collection = await buildCollection({
      teamId: team.id,
      userId: owner.id,
      permission: null,
    });
    const secret = await buildDocument({
      title: "Secret title that contains a term",
      userId: owner.id,
      teamId: team.id,
      collectionId: collection.id,
    });
    const document = await buildDocument({
      title: "Public title that contains a term",
      userId: user.id,
      teamId: team.id,
    });

    const res = await command(serviceUserId, "contains");
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.attachments.length).toEqual(1);
    expect(body.attachments[0].title).toEqual(document.title);
    expect(JSON.stringify(body)).not.toContain(secret.title);
  });

  it("should respond when there are no results", async () => {
    const { serviceUserId } = await buildMattermostUser();
    const res = await command(serviceUserId, "dsfkndfskndsfkn");
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.text).toContain("No results");
    expect(body.attachments).toBeUndefined();
  });

  it("should save search term, hits and source", async () => {
    const { team, serviceUserId } = await buildMattermostUser();
    await command(serviceUserId, "contains");

    const searchQueries = await SearchQuery.findAll({
      where: { teamId: team.id, query: "contains" },
    });
    expect(searchQueries.length).toBe(1);
    expect(searchQueries[0].results).toBe(0);
    expect(searchQueries[0].source).toBe("mattermost");
  });
});

describe("#mattermost.connect", () => {
  const buildAdminWithCollection = async () => {
    const admin = await buildAdmin();
    const collection = await buildCollection({
      teamId: admin.teamId,
      userId: admin.id,
    });
    return { admin, collection };
  };

  it("should not allow a non-admin", async () => {
    const user = await buildUser();
    const collection = await buildCollection({
      teamId: user.teamId,
      userId: user.id,
    });

    const res = await server.post("/api/mattermost.connect", user, {
      body: { collectionId: collection.id, url: webhookUrl },
    });
    expect(res.status).toEqual(403);
  });

  it.each([
    ["another origin", "https://attacker.example.com/hooks/abc123"],
    ["not an incoming webhook", "https://mattermost.example.com/api/v4/users"],
  ])("should reject a URL that is %s", async (_description, url) => {
    const { admin, collection } = await buildAdminWithCollection();

    const res = await server.post("/api/mattermost.connect", admin, {
      body: { collectionId: collection.id, url },
    });
    expect(res.status).toEqual(400);
    expect(await Integration.count({ where: { teamId: admin.teamId } })).toBe(
      0
    );
  });

  it("should not connect a collection of another team", async () => {
    const admin = await buildAdmin();
    const collection = await buildCollection();

    const res = await server.post("/api/mattermost.connect", admin, {
      body: { collectionId: collection.id, url: webhookUrl },
    });
    expect(res.status).toEqual(403);
    expect(await Integration.count({ where: { teamId: admin.teamId } })).toBe(
      0
    );
  });

  it("should create a post integration", async () => {
    const { admin, collection } = await buildAdminWithCollection();

    const res = await server.post("/api/mattermost.connect", admin, {
      body: {
        collectionId: collection.id,
        url: webhookUrl,
        channel: " Town Square ",
      },
    });
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(body.data.collectionId).toEqual(collection.id);

    const integration = await Integration.findByPk<
      Integration<IntegrationType.Post>
    >(body.data.id, { rejectOnEmpty: true });
    expect(integration.service).toEqual(IntegrationService.Mattermost);
    expect(integration.type).toEqual(IntegrationType.Post);
    expect(integration.collectionId).toEqual(collection.id);
    expect(integration.events).toEqual([
      "documents.update",
      "documents.publish",
    ]);
    expect(integration.settings).toEqual({
      url: webhookUrl,
      channel: "Town Square",
      channelId: "",
    });
  });

  it("should not connect a collection twice", async () => {
    const { admin, collection } = await buildAdminWithCollection();
    const body = { collectionId: collection.id, url: webhookUrl };

    const first = await server.post("/api/mattermost.connect", admin, { body });
    expect(first.status).toEqual(200);

    const second = await server.post("/api/mattermost.connect", admin, {
      body,
    });
    expect(second.status).toEqual(400);
    expect(await Integration.count({ where: { teamId: admin.teamId } })).toBe(
      1
    );
  });
});
