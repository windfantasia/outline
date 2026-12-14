import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { DatabasePropertyType } from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import Button from "~/components/Button";
import Flex from "~/components/Flex";
import Input from "~/components/Input";
import { InputSelect, type Option } from "~/components/InputSelect";
import Switch from "~/components/Switch";
import useStores from "~/hooks/useStores";
import { showError } from "./common";
import { uniqueName } from "./propertyTypes";

type Props = {
  /** The collection to add the relation to. */
  collectionId: string;
  /** Called with the id of the property once it is created. */
  onCreated?: (id: string) => void;
};

/**
 * The dialog that sets up a new relation: the collection it refers to, which
 * is the collection itself unless another is chosen, and for another
 * collection a paired property that makes the relation two-way.
 */
export const RelationSetup = observer(function RelationSetup_({
  collectionId,
  onCreated,
}: Props) {
  const { t } = useTranslation();
  const { database, collections, policies, dialogs } = useStores();
  const [targetId, setTargetId] = useState(collectionId);
  const [twoWay, setTwoWay] = useState(false);
  const [pairName, setPairName] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);

  const currentName = collections.get(collectionId)?.name ?? "";
  const canTwoWay =
    targetId !== collectionId && !!policies.abilities(targetId).update;
  const options = collections.orderedData
    .filter((item) => item.isActive || item.id === collectionId)
    .map((item): Option => ({
      type: "item",
      label: item.name,
      value: item.id,
    }));

  const handleAdd = async () => {
    setSaving(true);
    try {
      let pair: { name: string } | undefined;
      if (twoWay && canTwoWay) {
        // The name of the pair must be free in the other collection.
        await database.fetchProperties(targetId);
        pair = {
          name: uniqueName(
            (pairName ?? currentName)
              .trim()
              .slice(0, DatabaseValidation.maxNameLength) || t("Relation"),
            database.propertiesFor(targetId).map((property) => property.name)
          ),
        };
      }
      const id = await database.createProperty(collectionId, {
        name: uniqueName(
          t("Relation"),
          database.propertiesFor(collectionId).map((property) => property.name)
        ),
        type: DatabasePropertyType.Relation,
        options:
          targetId === collectionId
            ? undefined
            : { relationCollectionId: targetId },
        twoWay: pair,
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
      <InputSelect
        label={t("Related to")}
        value={targetId}
        options={options}
        onChange={setTargetId}
      />
      {canTwoWay && (
        <Switch
          label={t("Two-way relation")}
          checked={twoWay}
          onChange={setTwoWay}
        />
      )}
      {canTwoWay && twoWay && (
        <Input
          label={t("Name")}
          value={pairName ?? currentName}
          maxLength={DatabaseValidation.maxNameLength}
          onChange={(ev) => setPairName(ev.target.value)}
        />
      )}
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
          disabled={saving}
          onClick={() => void handleAdd()}
        >
          {t("Add relation")}
        </Button>
      </Flex>
    </Flex>
  );
});
