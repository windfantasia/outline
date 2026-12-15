import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { DatabaseFormConfig, DatabaseViewConfig } from "@shared/types";
import Button from "~/components/Button";
import { FormBuilder } from "./FormBuilder";
import { FormFill } from "./FormFill";
import { FormActions } from "./FormStyles";
import type { ViewProps } from "./common";

type Props = ViewProps & {
  /** Whether the user may only fill in the form and not edit its questions. */
  readOnly: boolean;
  /** Whether the user may add rows by submitting the form. */
  canSubmit: boolean;
  /** Called with the part of the view configuration that changed. */
  onSaveConfig: (config: DatabaseViewConfig) => void;
};

const emptyForm: DatabaseFormConfig = { questions: [] };

/**
 * Shows a form that adds a row to the database when it is submitted. The
 * questions of the form are set in the configuration of the view.
 */
export const FormView = observer(function FormView_({
  document,
  view,
  properties,
  readOnly,
  canSubmit,
  onSaveConfig,
}: Props) {
  const { t } = useTranslation();
  const [preview, setPreview] = useState(false);
  const form = view.config.form ?? emptyForm;

  const handleChange = (next: DatabaseFormConfig) =>
    onSaveConfig({ ...view.config, form: next });

  if (!readOnly && !preview) {
    return (
      <FormBuilder
        form={form}
        properties={properties}
        onChange={handleChange}
        onPreview={() => setPreview(true)}
      />
    );
  }

  return (
    <>
      {!readOnly && (
        <FormActions>
          <Button type="button" neutral onClick={() => setPreview(false)}>
            {t("Back to editing")}
          </Button>
        </FormActions>
      )}
      <FormFill
        databaseId={document.id}
        viewId={view.id}
        viewName={view.name}
        form={form}
        properties={properties}
        canSubmit={canSubmit}
        preview={preview}
        onAddQuestion={readOnly ? undefined : () => setPreview(false)}
      />
    </>
  );
});
