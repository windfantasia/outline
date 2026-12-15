import styled from "styled-components";
import { s } from "@shared/styles";
import { mobileQuery } from "./common";

export const FormPage = styled.div`
  width: 100%;
  max-width: 640px;
  margin: 0 auto;
  padding: 24px 16px 48px;

  ${mobileQuery} {
    padding: 16px 12px 32px;
  }
`;

export const FormHeading = styled.h2`
  margin: 0 0 8px;
  font-size: 24px;
  font-weight: 600;
  color: ${s("text")};
  overflow-wrap: anywhere;
`;

export const FormDescription = styled.p`
  margin: 0 0 24px;
  color: ${s("textSecondary")};
  font-size: 15px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

export const FormField = styled.div`
  margin-bottom: 20px;
`;

export const FormLabel = styled.label`
  display: block;
  margin-bottom: 4px;
  font-size: 14px;
  font-weight: 500;
  color: ${s("text")};
  overflow-wrap: anywhere;
`;

export const FormHelp = styled.div`
  margin-bottom: 6px;
  font-size: 13px;
  color: ${s("textTertiary")};
  white-space: pre-wrap;
  overflow-wrap: anywhere;
`;

export const FormError = styled.div`
  margin-top: 4px;
  font-size: 13px;
  color: ${s("danger")};
`;

export const FormInput = styled.input`
  width: 100%;
  box-sizing: border-box;
  border: 1px solid ${s("inputBorder")};
  border-radius: 6px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 15px;
  padding: 8px 10px;

  &[aria-invalid="true"] {
    border-color: ${s("danger")};
  }

  &:focus-visible {
    outline: 2px solid ${s("accent")};
    outline-offset: 1px;
  }
`;

export const FormTextArea = styled.textarea`
  width: 100%;
  box-sizing: border-box;
  border: 1px solid ${s("inputBorder")};
  border-radius: 6px;
  background: ${s("background")};
  color: ${s("text")};
  font-size: 14px;
  font-family: inherit;
  padding: 8px 10px;
  resize: vertical;

  &:focus-visible {
    outline: 2px solid ${s("accent")};
    outline-offset: 1px;
  }
`;

export const FormCustomValue = styled.div`
  min-height: 36px;
  padding: 4px 6px;
  border: 1px solid ${s("inputBorder")};
  border-radius: 6px;
  background: ${s("background")};

  &[aria-invalid="true"] {
    border-color: ${s("danger")};
  }
`;

export const FormActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
`;
