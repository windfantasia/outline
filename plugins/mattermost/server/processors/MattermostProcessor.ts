import { differenceInMilliseconds } from "date-fns";
import { t } from "i18next";
import { Op } from "sequelize";
import { IntegrationService, IntegrationType } from "@shared/types";
import { Minute, Second } from "@shared/utils/time";
import { sleep } from "@shared/utils/timers";
import Logger from "@server/logging/Logger";
import { Document, Integration, Collection, Team } from "@server/models";
import BaseProcessor from "@server/queues/processors/BaseProcessor";
import type {
  DocumentEvent,
  IntegrationEvent,
  RevisionEvent,
  Event,
} from "@server/types";
import fetch from "@server/utils/fetch";
import { opts } from "@server/utils/i18n";
import { MattermostUtils } from "../../shared/MattermostUtils";
import env from "../env";
import { presentMessageAttachment } from "../presenters/messageAttachment";

type Message = {
  text: string;
  attachments: object[];
};

export default class MattermostProcessor extends BaseProcessor {
  /** Time limit in milliseconds for posts to the Mattermost webhook. */
  static fetchTimeout = 10 * Second.ms;

  static applicableEvents: Event["name"][] = [
    "documents.publish",
    "revisions.create",
    "integrations.create",
  ];

  /**
   * Only queue document events when the team has a Mattermost post integration
   * subscribed to the event.
   *
   * @param event The event about to be queued.
   * @returns true if the event may need to be posted to Mattermost.
   */
  static async shouldQueue(event: Event): Promise<boolean> {
    if (event.name === "integrations.create") {
      return true;
    }

    const eventName =
      event.name === "revisions.create" ? "documents.update" : event.name;
    const integrations = await Integration.findEnabledByTeamIdAndService(
      event.teamId,
      IntegrationService.Mattermost
    );

    return integrations.some(
      (integration) =>
        integration.type === IntegrationType.Post &&
        !!integration.events?.includes(eventName)
    );
  }

  /**
   * Posts the notification for an event to Mattermost, if one is required.
   *
   * @param event The event to process.
   */
  async perform(event: Event) {
    switch (event.name) {
      case "documents.publish":
      case "revisions.create":
        return this.documentUpdated(event);

      case "integrations.create":
        return this.integrationCreated(event);

      default:
    }
  }

  private async integrationCreated(event: IntegrationEvent) {
    const integration = (await Integration.findOne({
      where: {
        id: event.modelId,
        service: IntegrationService.Mattermost,
        type: IntegrationType.Post,
      },
      include: [
        {
          model: Collection,
          required: true,
          as: "collection",
        },
      ],
    })) as Integration<IntegrationType.Post>;
    if (!integration) {
      return;
    }

    const collection = integration.collection;
    if (!collection) {
      return;
    }

    await this.post(integration, {
      text: t(
        "When documents are published or updated in the **{{ collectionName }}** collection on {{ appName }} they will be posted to this channel",
        {
          collectionName: MattermostUtils.escapeMentions(collection.name),
          appName: env.APP_NAME,
          ...opts(),
        }
      ),
      attachments: [
        {
          color: collection.color,
          title: collection.name,
          title_link: `${env.URL}${collection.path}`,
          text: collection.description,
        },
      ],
    });
  }

  private async documentUpdated(event: DocumentEvent | RevisionEvent) {
    // never send notifications when batch importing documents
    if (event.name === "documents.publish" && event.data?.source === "import") {
      return;
    }

    const document = await Document.findByPk(event.documentId);
    if (!document) {
      return;
    }

    // never send notifications for draft documents
    if (!document.publishedAt) {
      return;
    }

    // if the document was published less than a minute ago, don't send a
    // separate notification.
    if (
      event.name === "revisions.create" &&
      differenceInMilliseconds(document.updatedAt, document.publishedAt) <
        Minute.ms
    ) {
      return;
    }

    const integration = (await Integration.findOne({
      where: {
        teamId: document.teamId,
        collectionId: document.collectionId,
        service: IntegrationService.Mattermost,
        type: IntegrationType.Post,
        events: {
          [Op.contains]: [
            event.name === "revisions.create" ? "documents.update" : event.name,
          ],
        },
      },
    })) as Integration<IntegrationType.Post>;
    if (!integration) {
      return;
    }

    // wait a few seconds to give the document summary chance to be generated
    await sleep(5000);

    const [latest, team] = await Promise.all([
      Document.findByPk(event.documentId),
      Team.findByPk(event.teamId),
    ]);
    if (!latest?.publishedAt || !team) {
      return;
    }

    const documentTitle = MattermostUtils.escapeMentions(latest.displayTitle);

    let text = t("{{ userName }} updated “{{ documentTitle }}”", {
      userName: MattermostUtils.escapeMentions(latest.updatedBy.name),
      documentTitle,
      ...opts(),
    });

    if (event.name === "documents.publish") {
      text = t("{{ userName }} published “{{ documentTitle }}”", {
        userName: MattermostUtils.escapeMentions(latest.createdBy.name),
        documentTitle,
        ...opts(),
      });
    }

    await this.post(integration, {
      text,
      attachments: [presentMessageAttachment(latest, team, latest.collection)],
    });
  }

  private async post(
    integration: Integration<IntegrationType.Post>,
    message: Message
  ) {
    const { url } = integration.settings;

    // Checked on every send as the configured instance may have changed since
    // the integration was created.
    if (!MattermostUtils.isWebhookUrl(url, env.MATTERMOST_URL)) {
      Logger.warn(
        "Not posting to a webhook outside the configured Mattermost instance",
        { integrationId: integration.id }
      );
      return;
    }

    await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      timeout: MattermostProcessor.fetchTimeout,
      body: JSON.stringify(message),
    });
  }
}
