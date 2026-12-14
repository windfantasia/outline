import { observer } from "mobx-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseRollupCalculation } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import { InputSelect, type Option } from "~/components/InputSelect";
import useStores from "~/hooks/useStores";
import { calculationLabel } from "./calculations";
import {
  fitRollupCalculation,
  relationProperties,
  rollupTargetProperties,
  rollupTitle,
} from "./rollup";

/** What a rollup reads and how it calculates. */
export type RollupConfig = {
  /** The id of the relation property of this collection. */
  relationId?: string;
  /** The id of the property of the related collection, or "title". */
  targetId?: string;
  /** The calculation applied to the values that are read. */
  calculation?: DatabaseRollupCalculation;
};

type Props = {
  /** The collection the rollup belongs to. */
  collectionId: string;
  /** The settings that are chosen. */
  value: RollupConfig;
  /** Called with the settings after one is changed. */
  onChange: (value: RollupConfig) => void;
};

/**
 * The settings of a rollup: the relation to follow, the property of the
 * related rows to read and the calculation to apply to it.
 */
export const RollupFields = observer(function RollupFields_({
  collectionId,
  value,
  onChange,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const relations = relationProperties(database.propertiesFor(collectionId));
  const relation = relations.find((item) => item.id === value.relationId);
  const targetCollectionId = relation
    ? DatabasePropertyHelper.relationTarget(relation)
    : undefined;
  const targets = targetCollectionId
    ? rollupTargetProperties(database.propertiesFor(targetCollectionId))
    : [];
  const targetType =
    value.targetId === rollupTitle
      ? rollupTitle
      : targets.find((item) => item.id === value.targetId)?.type;

  useEffect(() => {
    if (targetCollectionId && !database.properties.has(targetCollectionId)) {
      void database.fetchProperties(targetCollectionId).catch(() => undefined);
    }
  }, [database, targetCollectionId]);

  if (relations.length === 0) {
    return <Hint>{t("Add a relation property first")}</Hint>;
  }

  const relationOptions = relations.map((item): Option => ({
    type: "item",
    label: item.name,
    value: item.id,
  }));
  const targetOptions: Option[] = [
    { type: "item", label: t("Name"), value: rollupTitle },
    ...targets.map((item): Option => ({
      type: "item",
      label: item.name,
      value: item.id,
    })),
  ];
  const calculationOptions: Option[] = targetType
    ? DatabasePropertyHelper.rollupCalculationsFor(targetType).map(
        (calculation): Option => ({
          type: "item",
          label:
            calculation === "show_original"
              ? t("Show original")
              : calculationLabel(calculation, targetType, t),
          value: calculation,
        })
      )
    : [];

  const handleRelationChange = (relationId: string) =>
    onChange({
      relationId,
      targetId: rollupTitle,
      calculation: fitRollupCalculation(rollupTitle, value.calculation),
    });

  const handleTargetChange = (targetId: string) => {
    const type =
      targetId === rollupTitle
        ? rollupTitle
        : targets.find((item) => item.id === targetId)?.type;
    if (type) {
      onChange({
        ...value,
        targetId,
        calculation: fitRollupCalculation(type, value.calculation),
      });
    }
  };

  const handleCalculationChange = (id: string) => {
    const calculation = targetType
      ? DatabasePropertyHelper.rollupCalculationsFor(targetType).find(
          (item) => item === id
        )
      : undefined;
    if (calculation) {
      onChange({ ...value, calculation });
    }
  };

  return (
    <>
      <InputSelect
        label={t("Relation")}
        value={value.relationId}
        options={relationOptions}
        onChange={handleRelationChange}
      />
      <InputSelect
        label={t("Property")}
        value={value.targetId}
        options={targetOptions}
        disabled={!relation}
        onChange={handleTargetChange}
      />
      <InputSelect
        label={t("Calculate")}
        value={value.calculation}
        options={calculationOptions}
        disabled={!targetType}
        onChange={handleCalculationChange}
      />
    </>
  );
});

const Hint = styled.p`
  margin: 0;
  font-size: 13px;
  color: ${s("textTertiary")};
`;
