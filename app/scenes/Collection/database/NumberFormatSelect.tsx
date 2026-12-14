import { useTranslation } from "react-i18next";
import type { DatabasePropertyOptions } from "@shared/types";
import { Select } from "./common";

type Props = {
  /** The format that is chosen, plain when unset. */
  value: DatabasePropertyOptions["numberFormat"];
  /** Called with the format the user chose. */
  onChange: (
    value: NonNullable<DatabasePropertyOptions["numberFormat"]>
  ) => void;
};

/** A select of the ways a number can be displayed. */
export function NumberFormatSelect({ value, onChange }: Props) {
  const { t } = useTranslation();
  return (
    <Select
      value={value ?? "plain"}
      aria-label={t("Number format")}
      onChange={(ev) =>
        onChange(
          ev.target.value as NonNullable<
            DatabasePropertyOptions["numberFormat"]
          >
        )
      }
    >
      <option value="plain">{t("Number")}</option>
      <option value="comma">{t("Number with commas")}</option>
      <option value="percent">{t("Percent")}</option>
    </Select>
  );
}
