import type {
  DatabaseFormQuestion,
  DatabasePropertyValue,
} from "@shared/types";
import { DatabasePropertyType } from "@shared/types";
import { DatabasePropertyHelper } from "@shared/utils/DatabasePropertyHelper";
import type { DatabaseProperty } from "~/stores/DatabaseStore";

/** The id a question uses to fill the title of the new row. */
export const TITLE_QUESTION_ID = "title";

/** A property a question can be added for. */
export type QuestionCandidate = {
  /** The id of the property, or "title". */
  propertyId: string;
  /** The name of the property. */
  name: string;
};

/** The answers of a form, by the id of the property or "title". */
export type FormAnswers = Record<string, DatabasePropertyValue | null>;

/** The values of the row a form creates. */
export type FormSubmission = {
  /** The title of the new row, unset when it was not answered. */
  title?: string;
  /** The values of the properties of the new row. */
  values: Record<string, DatabasePropertyValue>;
};

/**
 * Whether a question can be asked for a property. Computed properties and
 * buttons are not filled by hand, and files can only be uploaded to a row
 * that already exists.
 *
 * @param property the property to check.
 * @returns true if the property can be a question.
 */
export function canBeQuestion(property: DatabaseProperty): boolean {
  return (
    !DatabasePropertyHelper.isComputed(property.type) &&
    property.type !== DatabasePropertyType.File
  );
}

/**
 * Lists the properties a question can still be added for, the title first.
 *
 * @param properties the properties of the database.
 * @param questions the questions of the form.
 * @param titleName the name shown for the title.
 * @returns the candidates, without those that are already questions.
 */
export function questionCandidates(
  properties: DatabaseProperty[],
  questions: DatabaseFormQuestion[],
  titleName: string
): QuestionCandidate[] {
  const used = new Set(questions.map((question) => question.propertyId));
  const candidates: QuestionCandidate[] = [
    { propertyId: TITLE_QUESTION_ID, name: titleName },
    ...properties
      .filter(canBeQuestion)
      .map((property) => ({ propertyId: property.id, name: property.name })),
  ];
  return candidates.filter((candidate) => !used.has(candidate.propertyId));
}

/**
 * Finds the property a question fills.
 *
 * @param question the question.
 * @param properties the properties of the database.
 * @returns the property, undefined for the title or a deleted property.
 */
export function propertyOf(
  question: DatabaseFormQuestion,
  properties: DatabaseProperty[]
): DatabaseProperty | undefined {
  return properties.find((property) => property.id === question.propertyId);
}

/**
 * Whether the property of a question no longer exists. Such a question is
 * skipped when the form is filled in.
 *
 * @param question the question.
 * @param properties the properties of the database.
 * @returns true if the property was deleted.
 */
export function isDeletedQuestion(
  question: DatabaseFormQuestion,
  properties: DatabaseProperty[]
): boolean {
  return (
    question.propertyId !== TITLE_QUESTION_ID &&
    !propertyOf(question, properties)
  );
}

/**
 * The questions that are asked when the form is filled in, in order.
 *
 * @param questions the questions of the form.
 * @param properties the properties of the database.
 * @returns the questions that are not deleted or no longer possible.
 */
export function askedQuestions(
  questions: DatabaseFormQuestion[],
  properties: DatabaseProperty[]
): DatabaseFormQuestion[] {
  return questions.filter((question) => {
    if (question.propertyId === TITLE_QUESTION_ID) {
      return true;
    }
    const property = propertyOf(question, properties);
    return !!property && canBeQuestion(property);
  });
}

/**
 * Whether an answer counts as empty, the same as on the server: no text, an
 * empty list or nothing.
 *
 * @param answer the answer.
 * @returns true if the answer is empty.
 */
export function isBlank(answer: DatabasePropertyValue | null | undefined) {
  return DatabasePropertyHelper.isEmpty(answer);
}

/**
 * Finds the required questions that were not answered.
 *
 * @param questions the questions of the form.
 * @param properties the properties of the database.
 * @param answers the answers given.
 * @returns the property ids of the unanswered required questions, in order.
 */
export function missingAnswers(
  questions: DatabaseFormQuestion[],
  properties: DatabaseProperty[],
  answers: FormAnswers
): string[] {
  return askedQuestions(questions, properties)
    .filter(
      (question) => question.required && isBlank(answers[question.propertyId])
    )
    .map((question) => question.propertyId);
}

/**
 * Builds the title and values of the row to create from the answers. Empty
 * answers and questions that are not asked are left out, and numbers typed as
 * text are converted.
 *
 * @param questions the questions of the form.
 * @param properties the properties of the database.
 * @param answers the answers given.
 * @returns the title and values to create the row with.
 */
export function buildSubmission(
  questions: DatabaseFormQuestion[],
  properties: DatabaseProperty[],
  answers: FormAnswers
): FormSubmission {
  const submission: FormSubmission = { values: {} };

  for (const question of askedQuestions(questions, properties)) {
    const answer = answers[question.propertyId];
    if (answer === null || answer === undefined || isBlank(answer)) {
      continue;
    }
    if (question.propertyId === TITLE_QUESTION_ID) {
      if (typeof answer === "string") {
        submission.title = answer;
      }
      continue;
    }
    const property = propertyOf(question, properties);
    if (!property) {
      continue;
    }
    if (
      property.type === DatabasePropertyType.Number &&
      typeof answer === "string"
    ) {
      const parsed = Number(answer);
      if (Number.isFinite(parsed)) {
        submission.values[property.id] = parsed;
      }
      continue;
    }
    submission.values[property.id] = answer;
  }

  return submission;
}

/**
 * Moves a question up or down.
 *
 * @param questions the questions of the form.
 * @param index the index of the question to move.
 * @param offset how far to move it, -1 for up and 1 for down.
 * @returns the reordered questions, the same list if it cannot move.
 */
export function moveQuestion(
  questions: DatabaseFormQuestion[],
  index: number,
  offset: number
): DatabaseFormQuestion[] {
  const target = index + offset;
  if (
    index < 0 ||
    index >= questions.length ||
    target < 0 ||
    target >= questions.length
  ) {
    return questions;
  }
  const next = [...questions];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  return next;
}
