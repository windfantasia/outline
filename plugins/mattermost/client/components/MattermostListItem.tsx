import { observer } from "mobx-react";
import { Trans, useTranslation } from "react-i18next";
import type { IntegrationType } from "@shared/types";
import type Collection from "~/models/Collection";
import type Integration from "~/models/Integration";
import { ConnectedButton } from "~/scenes/Settings/components/ConnectedButton";
import Button from "~/components/Button";
import CollectionIcon from "~/components/Icons/CollectionIcon";
import ListItem from "~/components/List/Item";
import useStores from "~/hooks/useStores";
import MattermostConnectDialog from "./MattermostConnectDialog";

type Props = {
  /** The collection shown by this item */
  collection: Collection;
  /** The channel integration of the collection, if it is connected */
  integration?: Integration<IntegrationType.Post>;
};

function MattermostListItem({ collection, integration }: Props) {
  const { t } = useTranslation();
  const { dialogs } = useStores();
  const channelName = integration?.settings?.channel;

  const handleConnect = () => {
    dialogs.openModal({
      title: collection.name,
      content: <MattermostConnectDialog collectionId={collection.id} />,
    });
  };

  return (
    <ListItem
      title={collection.name}
      image={<CollectionIcon collection={collection} />}
      subtitle={
        integration ? (
          channelName ? (
            <Trans
              defaults="Posting to the <em>{{ channelName }}</em> channel"
              values={{ channelName }}
              components={{
                em: <strong />,
              }}
            />
          ) : (
            t("Posting to a Mattermost channel")
          )
        ) : undefined
      }
      actions={
        integration ? (
          <ConnectedButton
            onClick={integration.delete}
            confirmationMessage={t(
              "This will prevent any future updates from being posted to this Mattermost channel. Are you sure?"
            )}
          />
        ) : (
          <Button onClick={handleConnect} neutral>
            {t("Connect")}
          </Button>
        )
      }
    />
  );
}

export default observer(MattermostListItem);
