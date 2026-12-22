import { Op } from "sequelize";
import { IntegrationService, IntegrationType } from "@shared/types";
import { Integration } from "@server/models";
import type { User } from "@server/models";
import { sequelize } from "@server/storage/database";

/**
 * Link a user to their Mattermost account, so that the slash command can find
 * them without a sign-in through Mattermost. A Mattermost account is linked to
 * one user and the other way around, previous links of either are removed.
 *
 * @param user the user to link.
 * @param serviceUserId the Mattermost user ID, must come from a trusted source.
 * @returns a promise resolving to true if the account is linked.
 */
export async function linkMattermostAccount(
  user: User,
  serviceUserId: unknown
): Promise<boolean> {
  // Mattermost IDs are 26 characters long
  if (
    typeof serviceUserId !== "string" ||
    !/^[a-z0-9]{26}$/.test(serviceUserId)
  ) {
    return false;
  }

  const account = {
    teamId: user.teamId,
    service: IntegrationService.Mattermost,
    type: IntegrationType.LinkedAccount,
  };
  const settings = { mattermost: { serviceUserId } };

  await sequelize.transaction(async (transaction) => {
    const links = (await Integration.findAll({
      where: { ...account, [Op.or]: [{ userId: user.id }, { settings }] },
      transaction,
    })) as Integration<IntegrationType.LinkedAccount>[];

    const current = links.find(
      (link) =>
        link.userId === user.id &&
        link.settings.mattermost?.serviceUserId === serviceUserId
    );

    for (const link of links) {
      if (link !== current) {
        await link.destroy({ transaction });
      }
    }

    if (!current) {
      await Integration.create<Integration<IntegrationType.LinkedAccount>>(
        { ...account, userId: user.id, settings },
        { transaction }
      );
    }
  });

  return true;
}
