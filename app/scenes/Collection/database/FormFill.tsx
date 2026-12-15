import { observer } from "mobx-react";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type {
  DatabaseFormConfig,
  DatabaseFormQuestion,
  DatabasePropertyValue,
} from "@shared/types";
import { DatabasePropertyType } from "@shared/types";
import Button from "~/components/Button";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { Message, showError } from "./common";
import {
  FormActions,
  FormCustomValue,
  FormDescription,
  FormError,
  FormField,
  FormHeading,
  FormHelp,
  FormInput,
  FormLabel,
  FormPage,
} from "./FormStyles";
import {
  askedQuestions,
  buildSubmission,
  missingAnswers,
  propertyOf,
  TITLE_QUESTION_ID,
} from "./formQuestions";
import type { FormAnswers } from "./formQuestions";
import PropertyValue from "./PropertyValue";

type Props = {
  /** The id of the database the form adds rows to. */
  databaseId: string;
  /** The id of the view the form belongs to. */
  viewId: string;
  /** The name of the view, shown when the form has no title. */
  viewName: string;
  /** The settings of the form. */
  form: DatabaseFormConfig;
  /** The properties of the database. */
  properties: DatabaseProperty[];
  /** Whether the user may add rows. */
  canSubmit: boolean;
  /** Whether the form is only shown as a preview, so nothing is submitted. */
  preview?: boolean;
  /** Called to start adding questions, unset when the user cannot edit. */
  onAddQuestion?: () => void;
};

type QuestionFieldProps = {
  question: DatabaseFormQuestion;
  property: DatabaseProperty | undefined;
  label: string;
  value: DatabasePropertyValue | null | undefined;
  error: boolean;
  disabled: boolean;
  onChange: (value: DatabasePropertyValue | null) => void;
};

/** The input of one question, with its label, help and error. */
const QuestionField = observer(function QuestionField_({
  question,
  property,
  label,
  value,
  error,
  disabled,
  onChange,
}: QuestionFieldProps) {
  const { t } = useTranslation();
  const id = `form-question-${question.propertyId}`;
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const describedBy =
    [question.help ? helpId : "", error ? errorId : ""]
      .filter(Boolean)
      .join(" ") || undefined;
  const type = property?.type ?? DatabasePropertyType.Text;
  const text =
    typeof value === "string" || typeof value === "number" ? value : "";
  const mark = question.required ? " *" : "";

  const inputType = () => {
    switch (type) {
      case DatabasePropertyType.Number:
        return "number";
      case DatabasePropertyType.Url:
        return "url";
      case DatabasePropertyType.Email:
        return "email";
      case DatabasePropertyType.Phone:
        return "tel";
      default:
        return "text";
    }
  };

  const isNative =
    !property ||
    type === DatabasePropertyType.Text ||
    type === DatabasePropertyType.Number ||
    type === DatabasePropertyType.Url ||
    type === DatabasePropertyType.Email ||
    type === DatabasePropertyType.Phone;

  return (
    <FormField>
      {isNative || type === DatabasePropertyType.Checkbox ? (
        <FormLabel htmlFor={id}>
          {label}
          {mark}
        </FormLabel>
      ) : (
        <FormLabel as="div" id={`${id}-label`}>
          {label}
          {mark}
        </FormLabel>
      )}
      {question.help && <FormHelp id={helpId}>{question.help}</FormHelp>}
      {isNative && (
        <FormInput
          id={id}
          type={inputType()}
          value={text}
          disabled={disabled}
          required={false}
          maxLength={type === DatabasePropertyType.Number ? undefined : 10000}
          aria-required={question.required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(ev) => onChange(ev.target.value)}
        />
      )}
      {property && type === DatabasePropertyType.Checkbox && (
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          disabled={disabled}
          aria-required={question.required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(ev) => onChange(ev.target.checked ? true : null)}
        />
      )}
      {property && !isNative && type !== DatabasePropertyType.Checkbox && (
        <FormCustomValue
          id={id}
          role="group"
          aria-labelledby={`${id}-label`}
          aria-required={question.required ? true : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        >
          <PropertyValue
            property={property}
            value={value ?? undefined}
            readOnly={disabled}
            onChange={onChange}
          />
        </FormCustomValue>
      )}
      {error && (
        <FormError id={errorId} role="alert">
          {t("This question is required.")}
        </FormError>
      )}
    </FormField>
  );
});

/**
 * The form as the people who answer it see it: the questions in order and a
 * submit button that adds a row to the database.
 */
export const FormFill = observer(function FormFill_({
  databaseId,
  viewId,
  viewName,
  form,
  properties,
  canSubmit,
  preview,
  onAddQuestion,
}: Props) {
  const { t } = useTranslation();
  const { database } = useStores();
  const [answers, setAnswers] = useState<FormAnswers>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const questions = askedQuestions(form.questions, properties);

  const handleChange = (
    propertyId: string,
    value: DatabasePropertyValue | null
  ) => {
    setAnswers((previous) => ({ ...previous, [propertyId]: value }));
    setErrors((previous) => previous.filter((id) => id !== propertyId));
  };

  const focusQuestion = (propertyId: string) => {
    const element = formRef.current?.querySelector<HTMLElement>(
      `[id="form-question-${propertyId}"]`
    );
    if (!element) {
      return;
    }
    const target = element.matches("input, textarea, select")
      ? element
      : element.querySelector<HTMLElement>(
          "input, button, textarea, select, [tabindex]"
        );
    (target ?? element).focus();
  };

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (preview || submitting) {
      return;
    }
    const missing = missingAnswers(form.questions, properties, answers);
    if (missing.length > 0) {
      setErrors(missing);
      focusQuestion(missing[0]);
      return;
    }
    const { title, values } = buildSubmission(
      form.questions,
      properties,
      answers
    );
    setSubmitting(true);
    try {
      await database.createRow(databaseId, { title, values, viewId });
      setDone(true);
      setAnswers({});
      setErrors([]);
    } catch (err) {
      showError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const heading = form.title || viewName;

  if (done) {
    return (
      <FormPage>
        <FormHeading>{heading}</FormHeading>
        <FormDescription role="status">
          {form.successMessage || t("Your response has been recorded.")}
        </FormDescription>
        <Button type="button" neutral onClick={() => setDone(false)}>
          {t("Submit another response")}
        </Button>
      </FormPage>
    );
  }

  return (
    <FormPage>
      <FormHeading>{heading}</FormHeading>
      {form.description && (
        <FormDescription>{form.description}</FormDescription>
      )}
      {!canSubmit && (
        <Message>{t("You don't have permission to submit this form.")}</Message>
      )}
      {canSubmit && questions.length === 0 && (
        <Message>
          {t("This form has no questions yet.")}
          {onAddQuestion && (
            <>
              {" "}
              <Button type="button" neutral onClick={onAddQuestion}>
                {t("Add a question")}
              </Button>
            </>
          )}
        </Message>
      )}
      {canSubmit && questions.length > 0 && (
        <form ref={formRef} noValidate onSubmit={(ev) => void handleSubmit(ev)}>
          {questions.map((question) => {
            const property = propertyOf(question, properties);
            const label =
              question.label ||
              (question.propertyId === TITLE_QUESTION_ID
                ? t("Title")
                : (property?.name ?? ""));
            return (
              <QuestionField
                key={question.propertyId}
                question={question}
                property={property}
                label={label}
                value={answers[question.propertyId]}
                error={errors.includes(question.propertyId)}
                disabled={submitting}
                onChange={(value) => handleChange(question.propertyId, value)}
              />
            );
          })}
          <FormActions>
            <Button type="submit" disabled={submitting || preview}>
              {form.submitLabel || t("Submit")}
            </Button>
            {preview && (
              <FormHelp as="span">
                {t("This is a preview, so nothing is submitted.")}
              </FormHelp>
            )}
          </FormActions>
        </form>
      )}
    </FormPage>
  );
});
