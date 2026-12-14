import type { Transaction } from "sequelize";
import {
  DatabasePropertyType,
  type DatabasePropertyOptions,
} from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import {
  formulaReferences,
  orderFormulas,
  parseFormula,
  type FormulaProperty,
} from "@shared/utils/formula";
import { ValidationError } from "@server/errors";
import { DatabaseProperty } from "@server/models";

/**
 * Checks the formula of a formula property before it is stored. The formula
 * must be valid, must read properties of the collection by id (or the title),
 * and must not read itself or nest formulas deeper than allowed. An empty
 * formula is valid and has no value.
 *
 * @param collectionId the collection the formula property belongs to.
 * @param teamId the team of the collection.
 * @param property the formula property as it will be stored. Its id is the
 * id it has, or will have when it is created.
 * @param transaction the transaction to read in.
 * @throws ValidationError if the formula is not valid.
 */
export async function assertFormulaOptions(
  collectionId: string,
  teamId: string,
  property: {
    id: string;
    name: string;
    options: DatabasePropertyOptions;
  },
  transaction: Transaction
): Promise<void> {
  const source = property.options.formula;
  if (!source) {
    return;
  }

  const parsed = parseFormula(source);
  if ("error" in parsed) {
    throw ValidationError(
      `${parsed.error.message} (at position ${parsed.error.position})`
    );
  }

  const stored = await DatabaseProperty.findAll({
    attributes: ["id", "name", "type", "options"],
    where: { collectionId, teamId },
    transaction,
  });
  // The properties as they will be once the formula is stored.
  const properties: FormulaProperty[] = [
    ...stored.filter((item) => item.id !== property.id),
    {
      id: property.id,
      name: property.name,
      type: DatabasePropertyType.Formula,
      options: property.options,
    },
  ];

  for (const key of formulaReferences(parsed.ast)) {
    if (key !== "title" && !properties.some((item) => item.id === key)) {
      throw ValidationError(`Formula refers to an unknown property "${key}"`);
    }
  }

  const { cyclic, depth } = orderFormulas(properties);
  if (cyclic.includes(property.id)) {
    throw ValidationError("Formula cannot refer to itself");
  }
  if (
    Object.values(depth).some(
      (levels) => levels + 1 > DatabaseValidation.maxFormulaReferences
    )
  ) {
    throw ValidationError(
      `Formulas cannot read formulas more than ${DatabaseValidation.maxFormulaReferences} levels deep`
    );
  }
}
