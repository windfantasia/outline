import { observer } from "mobx-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import styled from "styled-components";
import { s } from "@shared/styles";
import type { DatabaseFormConfig, DatabaseFormQuestion } from "@shared/types";
import { DatabaseFeatureValidation } from "@shared/types";
import Button from "~/components/Button";
import Switch from "~/components/Switch";
import type { DatabaseProperty } from "~/stores/DatabaseStore";
import { Select, TextButton } from "./common";
import {
  FormDescription,
  FormField,
  FormHeading,
  FormHelp,
  FormInput,
  FormLabel,
  FormPage,
  FormTextArea,
} from "./FormStyles";
import {
  isDeletedQuestion,
  moveQuestion,
  propertyOf,
  questionCandidates,
  TITLE_QUESTION_ID,
} from "./formQuestions";

type Props = {
  /** The settings of the form. */
  form: DatabaseFormConfig;
  /** The properties of the database. */
  properties: DatabaseProperty[];
  /** Called with the changed settings of the form. */
  onChange: (form: DatabaseFormConfig) => void;
  /** Called to show the form as the people who answer it see it. */
  onPreview: () => void;
};

type TextFieldProps = {
  id: string;
  label: string;
  value: string;
  maxLength: number;
  multiline?: boolean;
  placeholder?: string;
  onCommit: (value: string) => void;
};

/** A text setting that is saved when the field loses focus. */
function TextField({
  id,
  label,
  value,
  maxLength,
  multiline,
  placeholder,
  onCommit,
}: TextFieldProps) {
  const [draft, setDraft] = useState(value);

  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(value);
  }

  const handleBlur = () => {
    if (draft !== value) {
      onCommit(draft);
    }
  };

  return (
    <FormField>
      <FormLabel htmlFor={id}>{label}</FormLabel>
      {multiline ? (
        <FormTextArea
          id={id}
          rows={3}
          value={draft}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(ev) => setDraft(ev.target.value)}
          onBlur={handleBlur}
        />
      ) : (
        <FormInput
          id={id}
          value={draft}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={(ev) => setDraft(ev.target.value)}
          onBlur={handleBlur}
        />
      )}
    </FormField>
  );
}

/**
 * The settings of a form: its title and texts, and the questions with their
 * label, help, requirement and order.
 */
export const FormBuilder = observer(function FormBuilder_({
  form,
  properties,
  onChange,
  onPreview,
}: Props) {
  const { t } = useTranslation();
  const { questions } = form;
  const candidates = questionCandidates(properties, questions, t("Title"));
  const atLimit =
    questions.length >= DatabaseFeatureValidation.maxFormQuestions;

  const setQuestions = (next: DatabaseFormQuestion[]) =>
    onChange({ ...form, questions: next });

  const updateQuestion = (
    index: number,
    changes: Partial<DatabaseFormQuestion>
  ) =>
    setQuestions(
      questions.map((question, i) =>
        i === index ? { ...question, ...changes } : question
      )
    );

  const handleAdd = (propertyId: string) => {
    if (!propertyId || atLimit) {
      return;
    }
    setQuestions([...questions, { propertyId }]);
  };

  return (
    <FormPage>
      <Header>
        <FormHeading>{t("Form settings")}</FormHeading>
        <Button type="button" neutral onClick={onPreview}>
          {t("Preview")}
        </Button>
      </Header>
      <TextField
        id="form-title"
        label={t("Form title")}
        value={form.title ?? ""}
        maxLength={DatabaseFeatureValidation.maxFormTitleLength}
        onCommit={(title) => onChange({ ...form, title })}
      />
      <TextField
        id="form-description"
        label={t("Description")}
        value={form.description ?? ""}
        maxLength={DatabaseFeatureValidation.maxFormTextLength}
        multiline
        onCommit={(description) => onChange({ ...form, description })}
      />

      <FormDescription as="h3">{t("Questions")}</FormDescription>
      {questions.length === 0 && (
        <FormHelp>{t("Add a question to start building your form.")}</FormHelp>
      )}
      <QuestionList>
        {questions.map((question, index) => {
          const deleted = isDeletedQuestion(question, properties);
          const property = propertyOf(question, properties);
          const name =
            question.propertyId === TITLE_QUESTION_ID
              ? t("Title")
              : (property?.name ?? t("Deleted property"));
          const base = `form-question-${question.propertyId}`;
          return (
            <QuestionCard key={question.propertyId}>
              <QuestionHeader>
                <QuestionName $deleted={deleted}>{name}</QuestionName>
                <Spacer />
                <TextButton
                  type="button"
                  disabled={index === 0}
                  aria-label={t("Move up")}
                  onClick={() =>
                    setQuestions(moveQuestion(questions, index, -1))
                  }
                >
                  {t("Up")}
                </TextButton>
                <TextButton
                  type="button"
                  disabled={index === questions.length - 1}
                  aria-label={t("Move down")}
                  onClick={() =>
                    setQuestions(moveQuestion(questions, index, 1))
                  }
                >
                  {t("Down")}
                </TextButton>
                <TextButton
                  type="button"
                  aria-label={t("Delete question")}
                  onClick={() =>
                    setQuestions(questions.filter((_, i) => i !== index))
                  }
                >
                  {t("Delete")}
                </TextButton>
              </QuestionHeader>
              {!deleted && (
                <>
                  <TextField
                    id={`${base}-label`}
                    label={t("Label")}
                    value={question.label ?? ""}
                    placeholder={name}
                    maxLength={DatabaseFeatureValidation.maxFormTitleLength}
                    onCommit={(label) => updateQuestion(index, { label })}
                  />
                  <TextField
                    id={`${base}-help`}
                    label={t("Help text")}
                    value={question.help ?? ""}
                    maxLength={DatabaseFeatureValidation.maxFormTextLength}
                    onCommit={(help) => updateQuestion(index, { help })}
                  />
                  <Switch
                    label={t("Required")}
                    checked={question.required === true}
                    onChange={(required) => updateQuestion(index, { required })}
                  />
                </>
              )}
            </QuestionCard>
          );
        })}
      </QuestionList>

      <FormField>
        <FormLabel htmlFor="form-add-question">{t("Add a question")}</FormLabel>
        <Select
          id="form-add-question"
          value=""
          disabled={atLimit || candidates.length === 0}
          onChange={(ev) => handleAdd(ev.target.value)}
        >
          <option value="">{t("Choose a property")}</option>
          {candidates.map((candidate) => (
            <option key={candidate.propertyId} value={candidate.propertyId}>
              {candidate.name}
            </option>
          ))}
        </Select>
        {atLimit && (
          <FormHelp>
            {t("The form has reached the maximum number of questions.")}
          </FormHelp>
        )}
      </FormField>

      <TextField
        id="form-submit-label"
        label={t("Submit button text")}
        value={form.submitLabel ?? ""}
        placeholder={t("Submit")}
        maxLength={DatabaseFeatureValidation.maxFormSubmitLabelLength}
        onCommit={(submitLabel) => onChange({ ...form, submitLabel })}
      />
      <TextField
        id="form-success-message"
        label={t("Message after submitting")}
        value={form.successMessage ?? ""}
        placeholder={t("Your response has been recorded.")}
        maxLength={DatabaseFeatureValidation.maxFormTextLength}
        multiline
        onCommit={(successMessage) => onChange({ ...form, successMessage })}
      />
    </FormPage>
  );
});

const Header = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
`;

const QuestionList = styled.ul`
  list-style: none;
  margin: 0 0 16px;
  padding: 0;
`;

const QuestionCard = styled.li`
  margin-bottom: 12px;
  padding: 12px;
  border: 1px solid ${s("divider")};
  border-radius: 8px;
`;

const QuestionHeader = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin-bottom: 8px;
`;

const QuestionName = styled.span<{ $deleted: boolean }>`
  font-weight: 600;
  color: ${(props) => (props.$deleted ? s("danger")(props) : s("text")(props))};
  overflow-wrap: anywhere;
`;

const Spacer = styled.span`
  flex: 1;
`;
