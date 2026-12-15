import { observer } from "mobx-react";
import { EditIcon, MoreIcon, RestoreIcon } from "outline-icons";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  embedViewMessage,
  type EmbedViewChange,
} from "@shared/editor/embeds/databaseViewUrl";
import NudeButton from "~/components/NudeButton";
import {
  Menu,
  MenuButton,
  MenuContent,
  MenuTrigger,
} from "~/components/primitives/Menu";
import { MenuProvider } from "~/components/primitives/Menu/MenuContext";
import useStores from "~/hooks/useStores";
import type { DatabaseView } from "~/stores/DatabaseStore";
import { showError } from "./common";

type Props = {
  /** The id of the database the views belong to. */
  databaseId: string;
  /** The view that the embed shows. */
  view: DatabaseView;
  /** The views of the database that are not linked, in display order. */
  views: DatabaseView[];
  /** The view that the linked view of the embed was copied from, if known. */
  sourceViewId?: string;
};

/**
 * Asks the document that holds the frame to show another view in the embed.
 *
 * @param change the view to show, and the view it was copied from.
 */
function postViewChange(change: EmbedViewChange) {
  window.parent.postMessage(
    { type: embedViewMessage, ...change },
    window.location.origin
  );
}

/**
 * The menu of a database embedded in a document. It gives the embed a view of
 * its own, a linked view whose filters and sorts apply to this document only,
 * and returns the embed to the view that was copied.
 * It is only shown to people who can edit the database, when the document that
 * holds the embed can be edited.
 */
export const EmbedViewMenu = observer(function EmbedViewMenu_({
  databaseId,
  view,
  views,
  sourceViewId,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [saving, setSaving] = useState(false);

  const original = view.config.linked
    ? (views.find((item) => item.id === sourceViewId) ?? views[0])
    : undefined;

  const handleCustomize = async () => {
    setSaving(true);
    try {
      const created = await database.createView(databaseId, {
        name: view.name,
        type: view.type,
        config: { ...view.config, linked: true },
      });
      postViewChange({ viewId: created.id, sourceViewId: view.id });
    } catch (err) {
      showError(err);
    } finally {
      setSaving(false);
    }
  };

  // The linked view is kept, as a copy of the embed may still show it.
  const handleRevert = () => {
    if (original) {
      postViewChange({ viewId: original.id });
    }
  };

  if (window.parent === window || (view.config.linked && !original)) {
    return null;
  }

  return (
    <MenuProvider variant="dropdown">
      <Menu>
        <MenuTrigger>
          <NudeButton size={28} aria-label={t("Embed options")}>
            <MoreIcon size={20} />
          </NudeButton>
        </MenuTrigger>
        <MenuContent align="end" aria-label={t("Embed options")}>
          {original ? (
            <MenuButton
              label={t("Revert to original view")}
              icon={<RestoreIcon />}
              onClick={handleRevert}
            />
          ) : (
            <MenuButton
              label={t("Customize view for this document")}
              icon={<EditIcon />}
              disabled={saving}
              onClick={() => void handleCustomize()}
            />
          )}
        </MenuContent>
      </Menu>
    </MenuProvider>
  );
});
