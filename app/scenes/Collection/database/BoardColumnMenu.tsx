import { CollapseIcon, EyeIcon, MoreIcon } from "outline-icons";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import NudeButton from "~/components/NudeButton";
import {
  MenuButton,
  MenuIconWrapper,
  MenuLabel,
} from "~/components/primitives/components/Menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";

type Props = {
  /** The name of the column, for the label of the button. */
  name: string;
  /** Called to hide the column. */
  onHide: () => void;
  /** Called to collapse the column. */
  onCollapse: () => void;
};

/** A "⋯" button in the header of a board column with its actions. */
export function BoardColumnMenu({ name, onHide, onCollapse }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const handle = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        <NudeButton
          size={24}
          aria-label={t("Options for {{ name }}", { name })}
        >
          <MoreIcon size={18} />
        </NudeButton>
      </PopoverTrigger>
      <PopoverContent width={200} align="end" aria-label={name}>
        <MenuButton type="button" onClick={handle(onHide)}>
          <MenuIconWrapper aria-hidden>
            <EyeIcon size={20} />
          </MenuIconWrapper>
          <MenuLabel>{t("Hide")}</MenuLabel>
        </MenuButton>
        <MenuButton type="button" onClick={handle(onCollapse)}>
          <MenuIconWrapper aria-hidden>
            <CollapseIcon size={20} />
          </MenuIconWrapper>
          <MenuLabel>{t("Collapse")}</MenuLabel>
        </MenuButton>
      </PopoverContent>
    </Popover>
  );
}
