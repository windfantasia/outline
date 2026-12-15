import { observer } from "mobx-react";
import * as React from "react";
import { useTranslation, Trans } from "react-i18next";
import type Document from "~/models/Document";
import { DropdownMenu } from "~/components/Menu/DropdownMenu";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import { newDocumentPath, newNestedDocumentPath } from "~/utils/routeHelpers";
import { createAction, createInternalLinkAction } from "~/actions";
import history from "~/utils/history";
import { toast } from "sonner";
import { ActiveDocumentSection } from "~/actions/sections";
import { useMenuAction } from "~/hooks/useMenuAction";
import Tooltip from "~/components/Tooltip";
import Button from "~/components/Button";
import { PlusIcon } from "outline-icons";

type Props = {
  document: Document;
};

function NewChildDocumentMenu({ document }: Props) {
  const { t } = useTranslation();
  const canCollection = usePolicy(document.collectionId);
  const { collections, database } = useStores();
  const can = usePolicy(document);

  const collection = document.collectionId
    ? collections.get(document.collectionId)
    : undefined;
  const collectionName = collection ? collection.displayName : t("collection");

  const actions = React.useMemo(
    () => [
      createInternalLinkAction({
        name: (
          <Trans
            defaults="New document in <em>{{ collectionName }}</em>"
            values={{
              collectionName,
            }}
            components={{
              em: <strong />,
            }}
          />
        ),
        section: ActiveDocumentSection,
        visible: !!canCollection.createDocument,
        to: newDocumentPath(document.collectionId),
      }),
      createInternalLinkAction({
        name: (
          <Trans
            defaults="New document in <em>{{ collectionName }}</em>"
            values={{
              collectionName: document.displayTitle,
            }}
            components={{
              em: <strong />,
            }}
          />
        ),
        section: ActiveDocumentSection,
        visible: true,
        to: newNestedDocumentPath(document.id),
      }),
      createAction({
        name: t("New database"),
        section: ActiveDocumentSection,
        visible: !!document.collectionId && !!can.createChildDocument,
        perform: async () => {
          try {
            const created = await database.createDatabase({
              collectionId: document.collectionId as string,
              parentDocumentId: document.id,
            });
            history.push(created.url);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : String(err));
          }
        },
      }),
    ],
    [
      t,
      database,
      can.createChildDocument,
      collectionName,
      canCollection.createDocument,
      document.id,
      document.displayTitle,
      document.collectionId,
    ]
  );

  const rootAction = useMenuAction(actions);

  return (
    <Tooltip content={t("New document")} shortcut="n" side="bottom">
      <DropdownMenu
        action={rootAction}
        align="end"
        ariaLabel={t("New child document")}
      >
        <Button icon={<PlusIcon />} neutral>
          {t("New doc")}
        </Button>
      </DropdownMenu>
    </Tooltip>
  );
}

export default observer(NewChildDocumentMenu);
