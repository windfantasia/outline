import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation } from "react-i18next";
import { IntegrationService, IntegrationType } from "@shared/types";
import type Collection from "~/models/Collection";
import type Integration from "~/models/Integration";
import { IntegrationScene } from "~/scenes/Settings/components/IntegrationScene";
import SettingRow from "~/scenes/Settings/components/SettingRow";
import Heading from "~/components/Heading";
import List from "~/components/List";
import Text from "~/components/Text";
import env from "~/env";
import useCurrentTeam from "~/hooks/useCurrentTeam";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { MattermostUtils } from "../shared/MattermostUtils";
import MattermostIcon from "./Icon";
import MattermostListItem from "./components/MattermostListItem";
import MattermostUrlField from "./components/MattermostUrlField";

function Mattermost() {
  const team = useCurrentTeam();
  const { collections, integrations } = useStores();
  const { t } = useTranslation();
  const can = usePolicy(team);
  const appName = env.APP_NAME;

  React.useEffect(() => {
    void collections.fetchAll.ifNeeded();
    void integrations.fetchAll.ifNeeded({
      service: IntegrationService.Mattermost,
    });
  }, [collections, integrations]);

  const groupedCollections = collections.orderedData
    .map<[Collection, Integration | undefined]>((collection) => {
      const integration = integrations.find({
        service: IntegrationService.Mattermost,
        type: IntegrationType.Post,
        collectionId: collection.id,
      });

      return [collection, integration];
    })
    .sort((a) => (a[1] ? -1 : 1));

  return (
    <IntegrationScene title="Mattermost" icon={<MattermostIcon />}>
      <Heading>Mattermost</Heading>

      <SettingRow
        name="mattermost-sign-in"
        label={t("Mattermost sign-in")}
        description={t(
          "Allow members to sign in to {{ appName }} with their Mattermost account. Register an OAuth 2.0 application in Mattermost with this callback URL.",
          { appName }
        )}
      >
        <MattermostUrlField
          id="mattermost-sign-in"
          label={t("Mattermost sign-in")}
          enabled={!!env.MATTERMOST_LOGIN_ENABLED}
          url={MattermostUtils.callbackUrl(env.URL)}
        />
      </SettingRow>

      {can.update && (
        <>
          <SettingRow
            name="mattermost-command"
            border={false}
            label={t("Slash command")}
            description={t(
              "Use the {{ command }} slash command to search for documents without leaving your chat. Register a slash command in Mattermost with this request URL and the POST method.",
              { command: "/outline" }
            )}
          >
            <MattermostUrlField
              id="mattermost-command"
              label={t("Slash command")}
              enabled={!!env.MATTERMOST_COMMAND_ENABLED}
              url={MattermostUtils.commandUrl(env.URL)}
            />
          </SettingRow>

          <Heading as="h2">{t("Collections")}</Heading>
          <Text as="p" type="secondary">
            {t(
              "Connect {{ appName }} collections to Mattermost channels. Messages will be automatically posted to Mattermost when documents are published or updated.",
              { appName }
            )}
          </Text>

          <List>
            {groupedCollections.map(([collection, integration]) => (
              <MattermostListItem
                key={collection.id}
                collection={collection}
                integration={
                  integration as Integration<IntegrationType.Post> | undefined
                }
              />
            ))}
          </List>
        </>
      )}
    </IntegrationScene>
  );
}

export default observer(Mattermost);
