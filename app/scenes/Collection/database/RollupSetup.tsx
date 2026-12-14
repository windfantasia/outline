import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DatabasePropertyType } from "@shared/types";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import useStores from "~/hooks/useStores";
import { showError } from "./common";
import { uniqueName } from "./propertyTypes";
import { relationProperties, rollupTitle } from "./rollup";
import { RollupFields, type RollupConfig } from "./RollupFields";

type Props = {
  /** The collection to add the rollup to. */
  collectionId: string;
  /** Called with the id of the property once it is created. */
  onCreated?: (id: string) => void;
};

/**
 * The dialog that sets up a new rollup: which relation to follow, which
 * property of the related rows to read and how to calculate.
 */
export const RollupSetup = observer(function RollupSetup_({
  collectionId,
  onCreated,
}: Props) {
  const { t } = useTranslation();
  const { database, dialogs } = useStores();
  const [config, setConfig] = useState<RollupConfig>(() => {
    const first = relationProperties(database.propertiesFor(collectionId))[0];
    return first
      ? {
          relationId: first.id,
          targetId: rollupTitle,
          calculation: "show_original",
        }
      : {};
  });
  const [saving, setSaving] = useState(false);

  const complete = !!config.relationId && !!config.targetId;

  const handleAdd = async () => {
    setSaving(true);
    try {
      const id = await database.createProperty(collectionId, {
        name: uniqueName(
          t("Rollup"),
          database.propertiesFor(collectionId).map((property) => property.name)
        ),
        type: DatabasePropertyType.Rollup,
        options: {
          rollupRelationPropertyId: config.relationId,
          rollupTargetPropertyId: config.targetId,
          rollupCalculation: config.calculation,
        },
      });
      dialogs.closeAllModals();
      onCreated?.(id);
    } catch (err) {
      showError(err);
      setSaving(false);
    }
  };

  return (
    <Flex column gap={16}>
      <RollupFields
        collectionId={collectionId}
        value={config}
        onChange={setConfig}
      />
      <Flex justify="flex-end" gap={8}>
        <Button
          type="button"
          neutral
          disabled={saving}
          onClick={() => dialogs.closeAllModals()}
        >
          {t("Cancel")}
        </Button>
        <Button
          type="button"
          disabled={saving || !complete}
          onClick={() => void handleAdd()}
        >
          {t("Add rollup")}
        </Button>
      </Flex>
    </Flex>
  );
});
