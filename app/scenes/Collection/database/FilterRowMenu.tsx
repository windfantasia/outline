import { MoreIcon, TrashIcon, ShapesIcon } from "outline-icons";
import { useTranslation } from "react-i18next";
import NudeButton from "~/components/NudeButton";
import {
  Menu,
  MenuButton,
  MenuContent,
  MenuTrigger,
} from "~/components/primitives/Menu";
import { MenuProvider } from "~/components/primitives/Menu/MenuContext";

type Props = {
  /** Called to delete the filter or group. */
  onDelete: () => void;
  /** Called to turn the filter into a group, when it can be. */
  onWrap?: () => void;
};

/** The "⋯" menu of a filter or group: delete it, or turn it into a group. */
export function FilterRowMenu({ onDelete, onWrap }: Props) {
  const { t } = useTranslation();

  return (
    <MenuProvider variant="dropdown">
      <Menu>
        <MenuTrigger>
          <NudeButton size={28} aria-label={t("More")}>
            <MoreIcon size={20} />
          </NudeButton>
        </MenuTrigger>
        <MenuContent align="end" aria-label={t("Filter options")}>
          {onWrap && (
            <MenuButton
              label={t("Turn into group")}
              icon={<ShapesIcon size={20} />}
              onClick={onWrap}
            />
          )}
          <MenuButton
            label={t("Delete filter")}
            icon={<TrashIcon size={20} />}
            dangerous
            onClick={onDelete}
          />
        </MenuContent>
      </Menu>
    </MenuProvider>
  );
}
