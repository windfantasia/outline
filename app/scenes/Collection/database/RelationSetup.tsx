import { observer } from "mobx-react";
import { useEffect, useState } from "react";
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
  /** The database to add the relation to. */
  databaseId: string;
  /** Called with the id of the property once it is created. */
  onCreated?: (id: string) => void;
};

/**
 * The dialog that sets up a new relation: the database it refers to, which
 * is the database itself unless another is chosen, and for another
 * database a paired property that makes the relation two-way.
 */
export const RelationSetup = observer(function RelationSetup_({
  databaseId,
  onCreated,
}: Props) {
  const { t } = useTranslation();
  const { database, documents, policies, dialogs } = useStores();
  const [targetId, setTargetId] = useState(databaseId);
  const [twoWay, setTwoWay] = useState(false);
  const [pairName, setPairName] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void database.fetchDatabases().catch(() => undefined);
  }, [database]);

  // The policies of another database are needed to know if it can be edited.
  useEffect(() => {
    if (targetId !== databaseId) {
      void documents.fetch(targetId).catch(() => undefined);
    }
  }, [documents, targetId, databaseId]);

  const currentName = database.databases.get(databaseId)?.title ?? "";
  const canTwoWay =
    targetId !== databaseId && !!policies.abilities(targetId).update;
  const options = [...database.databases.values()].map((item): Option => ({
    type: "item",
    label: item.title || t("Untitled"),
    value: item.id,
  }));

  const handleAdd = async () => {
    setSaving(true);
    try {
      let pair: { name: string } | undefined;
      if (twoWay && canTwoWay) {
        // The name of the pair must be free in the other database.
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
      const id = await database.createProperty(databaseId, {
        name: uniqueName(
          t("Relation"),
          database.propertiesFor(databaseId).map((property) => property.name)
        ),
        type: DatabasePropertyType.Relation,
        options:
          targetId === databaseId
            ? undefined
            : { relationDatabaseId: targetId },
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
