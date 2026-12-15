import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import {
  DatabaseFeatureValidation,
  type DatabaseAction,
  type DatabasePropertyOptions,
} from "@shared/types";
import Input from "~/components/Input";
import { isActionComplete } from "./actionValues";
import { ActionsEditor } from "./ActionsEditor";

type Props = {
  /** The database the button property belongs to. */
  databaseId: string;
  /** The current options of the button property. */
  options: DatabasePropertyOptions;
  /** Called with the new options of the button property. */
  onChange: (options: DatabasePropertyOptions) => void;
};

/**
 * The settings of a button property: the label on the button and the actions
 * that run when it is clicked.
 */
export function ButtonSetup({ databaseId, options, onChange }: Props) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(options.label ?? "");
  const [actions, setActions] = useState<DatabaseAction[]>(
    options.actions ?? []
  );

  const handleLabel = () => {
    const next = label.trim();
    if (next !== (options.label ?? "")) {
      onChange({ ...options, label: next || undefined });
    }
  };

  // Actions that are not complete are kept here and saved once they are.
  const handleActions = (next: DatabaseAction[]) => {
    setActions(next);
    if (next.every(isActionComplete)) {
      onChange({ ...options, actions: next });
    }
  };

  return (
    <Fields>
      <Input
        label={t("Button label")}
        value={label}
        maxLength={DatabaseFeatureValidation.maxButtonLabelLength}
        onChange={(ev) => setLabel(ev.target.value)}
        onBlur={handleLabel}
      />
      <Heading>{t("Actions")}</Heading>
      <ActionsEditor
        databaseId={databaseId}
        actions={actions}
        onChange={handleActions}
      />
    </Fields>
  );
}

const Fields = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
`;

const Heading = styled.div`
  font-size: 13px;
  font-weight: 500;
  color: ${s("textSecondary")};
`;
