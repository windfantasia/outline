import { IntegrationService, IntegrationType } from "@shared/types";
import * as timers from "@shared/utils/timers";
import type { Document } from "@server/models";
import { Integration } from "@server/models";
import {
  buildDocument,
  buildDraftDocument,
  buildIntegration,
  buildUser,
} from "@server/test/factories";
import type { DocumentEvent, IntegrationEvent } from "@server/types";
import * as fetchModule from "@server/utils/fetch";
import { initI18n } from "@server/utils/i18n";
import MattermostProcessor from "./MattermostProcessor";

const webhookUrl = "https://mattermost.example.com/hooks/abc123";
const ip = "127.0.0.1";

beforeAll(async () => {
  await initI18n();
});

beforeEach(() => {
  vi.spyOn(timers, "sleep").mockResolvedValue(undefined);
  vi.spyOn(fetchModule, "default").mockResolvedValue({
    ok: true,
  } as Awaited<ReturnType<typeof fetchModule.default>>);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const buildPostIntegration = (
  document: Document,
  url = webhookUrl,
  service = IntegrationService.Mattermost
) =>
  Integration.create<Integration<IntegrationType.Post>>({
    service,
    type: IntegrationType.Post,
    teamId: document.teamId,
    userId: document.createdById,
    collectionId: document.collectionId,
    events: ["documents.update", "documents.publish"],
    settings: { url, channel: "town-square", channelId: "" },
  });

const publishEvent = (
  document: Document,
  data?: { source?: "import" }
): DocumentEvent => ({
  name: "documents.publish",
  documentId: document.id,
  collectionId: document.collectionId!,
  teamId: document.teamId,
  actorId: document.createdById,
  data,
  ip,
});

const buildPublishedDocument = async () => {
  const user = await buildUser();
  return buildDocument({ userId: user.id, teamId: user.teamId });
};

describe("MattermostProcessor", () => {
  describe("shouldQueue", () => {
    it("should be true with a Mattermost post integration", async () => {
      const document = await buildPublishedDocument();
      await buildPostIntegration(document);

      expect(
        await MattermostProcessor.shouldQueue(publishEvent(document))
      ).toBe(true);
    });

    it("should be false with only a Slack integration", async () => {
      const document = await buildPublishedDocument();
      await buildIntegration({
        teamId: document.teamId,
        collectionId: document.collectionId,
      });

      expect(
        await MattermostProcessor.shouldQueue(publishEvent(document))
      ).toBe(false);
    });
  });

  it("should post published documents to the webhook", async () => {
    const document = await buildPublishedDocument();
    await buildPostIntegration(document);

    await new MattermostProcessor().perform(publishEvent(document));

    expect(fetchModule.default).toHaveBeenCalledTimes(1);
    const [url, init] = vi.mocked(fetchModule.default).mock.calls[0];
    expect(url).toEqual(webhookUrl);
    expect(init?.method).toEqual("POST");
    expect(init?.allowPrivateIPAddress).toBeUndefined();

    const body = JSON.parse(init?.body as string);
    expect(Object.keys(body).sort()).toEqual(["attachments", "text"]);
    expect(body.text).toContain(document.title);
    expect(body.attachments[0].title).toEqual(document.title);
  });

  it("should post a greeting when the integration is created", async () => {
    const document = await buildPublishedDocument();
    const integration = await buildPostIntegration(document);
    const event: IntegrationEvent = {
      name: "integrations.create",
      modelId: integration.id,
      teamId: document.teamId,
      actorId: document.createdById,
      ip,
    };

    await new MattermostProcessor().perform(event);

    expect(fetchModule.default).toHaveBeenCalledTimes(1);
    expect(fetchModule.default).toHaveBeenCalledWith(
      webhookUrl,
      expect.objectContaining({ method: "POST" })
    );
  });

  it("should not post draft documents", async () => {
    const user = await buildUser();
    const document = await buildDraftDocument({
      userId: user.id,
      teamId: user.teamId,
    });
    await buildPostIntegration(document);

    await new MattermostProcessor().perform(publishEvent(document));

    expect(fetchModule.default).not.toHaveBeenCalled();
  });

  it("should not post imported documents", async () => {
    const document = await buildPublishedDocument();
    await buildPostIntegration(document);

    await new MattermostProcessor().perform(
      publishEvent(document, { source: "import" })
    );

    expect(fetchModule.default).not.toHaveBeenCalled();
  });

  it("should not post to a webhook on another origin", async () => {
    const document = await buildPublishedDocument();
    await buildPostIntegration(
      document,
      "https://attacker.example.com/hooks/abc123"
    );

    await new MattermostProcessor().perform(publishEvent(document));

    expect(fetchModule.default).not.toHaveBeenCalled();
  });
});
