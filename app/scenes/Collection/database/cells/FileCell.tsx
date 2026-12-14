import { observer } from "mobx-react";
import { TrashIcon } from "outline-icons";
import { useRef, useState } from "react";
import Dropzone from "react-dropzone";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import styled from "styled-components";
import { s } from "@shared/styles";
import { AttachmentPreset, type DatabaseFileValue } from "@shared/types";
import { DatabaseValidation } from "@shared/utils/DatabasePropertyHelper";
import { bytesToHumanReadable } from "@shared/utils/files";
import Button from "~/components/Button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/primitives/Popover";
import { uploadFile } from "~/utils/files";
import { CellButton, Chips } from "./cellStyles";
import type { CellProps } from "./CellProps";
import { fileUrl, fileValues, toFileValue } from "./fileValues";

/** Whether a file is shown as a small picture. */
const isImage = (file: DatabaseFileValue) =>
  file.contentType.startsWith("image/");

/** A file as a chip, a link that opens the file in a new tab. */
function FileChip({ file }: { file: DatabaseFileValue }) {
  return (
    <FileLink
      href={fileUrl(file)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(ev) => ev.stopPropagation()}
    >
      {isImage(file) && <Thumbnail src={fileUrl(file)} alt="" />}
      <span>{file.name}</span>
    </FileLink>
  );
}

/**
 * Displays the files of a file property as chips that open the file. Clicking
 * the cell opens a popover to upload files, by choosing them or dropping them
 * on the popover, and to remove them. Where space is short, as on cards, only
 * the number of files is shown.
 */
export const FileCell = observer(function FileCell_({
  property,
  value,
  documentId,
  readOnly,
  compact,
  onChange,
}: CellProps) {
  const { t } = useTranslation();
  const files = fileValues(value);
  const latest = useRef(files);
  latest.current = files;
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<number>();
  const uploading = progress !== undefined;

  if (compact) {
    return files.length === 0 ? null : (
      <CellButton $editable={false}>
        {files.length === 1
          ? t("1 file")
          : t("{{count}} files", { count: files.length })}
      </CellButton>
    );
  }

  const chips = (
    <Chips>
      {files.map((file) => (
        <FileChip key={file.id} file={file} />
      ))}
    </Chips>
  );

  if (readOnly) {
    return <CellButton $editable={false}>{chips}</CellButton>;
  }

  const save = (next: DatabaseFileValue[]) => {
    latest.current = next;
    onChange(next.length === 0 ? null : toFileValue(next));
  };

  const upload = async (selected: File[]) => {
    if (!documentId || uploading) {
      return;
    }
    const room = DatabaseValidation.maxFiles - latest.current.length;
    if (selected.length > room) {
      toast.error(
        t("A property can hold up to {{max}} files", {
          max: DatabaseValidation.maxFiles,
        })
      );
    }
    for (const [index, file] of selected
      .slice(0, Math.max(room, 0))
      .entries()) {
      setProgress(0);
      try {
        const attachment = await uploadFile(file, {
          documentId,
          preset: AttachmentPreset.DocumentAttachment,
          onProgress: (fraction) =>
            setProgress((index + fraction) / Math.min(selected.length, room)),
        });
        save([
          ...latest.current,
          {
            id: attachment.id,
            name: attachment.name,
            contentType: attachment.contentType,
            // The size of an attachment is a big integer, which the API
            // returns as a string.
            size: Number(attachment.size),
          },
        ]);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
        break;
      }
    }
    setProgress(undefined);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        <CellButton
          $editable
          role="button"
          tabIndex={0}
          aria-label={property.name}
          style={{ whiteSpace: "normal" }}
        >
          {chips}
        </CellButton>
      </PopoverTrigger>
      <PopoverContent
        width={300}
        align="start"
        shrink
        aria-label={property.name}
      >
        <Dropzone
          noClick
          noKeyboard
          multiple
          disabled={!documentId || uploading}
          onDrop={(accepted) => void upload(accepted)}
        >
          {({ getRootProps, getInputProps, isDragActive, open: choose }) => (
            <DropArea {...getRootProps()} $active={isDragActive}>
              <input {...getInputProps()} />
              <List>
                {files.map((file) => (
                  <Entry key={file.id}>
                    <FileChip file={file} />
                    <Size>{bytesToHumanReadable(file.size)}</Size>
                    <RemoveButton
                      type="button"
                      aria-label={t("Delete")}
                      onClick={() =>
                        save(latest.current.filter((f) => f.id !== file.id))
                      }
                    >
                      <TrashIcon size={18} />
                    </RemoveButton>
                  </Entry>
                ))}
              </List>
              {uploading && (
                <Progress role="progressbar" aria-valuenow={progress * 100}>
                  <Bar style={{ width: `${Math.round(progress * 100)}%` }} />
                </Progress>
              )}
              <Footer>
                <Button
                  type="button"
                  neutral
                  disabled={!documentId || uploading}
                  onClick={choose}
                >
                  {t("Upload file")}
                </Button>
              </Footer>
            </DropArea>
          )}
        </Dropzone>
      </PopoverContent>
    </Popover>
  );
});

const FileLink = styled.a`
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 1px 8px;
  border-radius: 10px;
  font-size: 13px;
  line-height: 20px;
  color: ${s("text")};
  background: ${s("backgroundSecondary")};
  border: 1px solid ${s("divider")};

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &:hover {
    text-decoration: underline;
  }
`;

const Thumbnail = styled.img`
  width: 24px;
  height: 24px;
  flex-shrink: 0;
  border-radius: 3px;
  object-fit: cover;
`;

const DropArea = styled.div<{ $active: boolean }>`
  padding: 8px;
  border-radius: 4px;
  outline: ${(props) =>
    props.$active ? `2px dashed ${props.theme.accent}` : "none"};
`;

const List = styled.div`
  max-height: 240px;
  overflow-y: auto;
`;

const Entry = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
  min-width: 0;
`;

const Size = styled.span`
  margin-left: auto;
  flex-shrink: 0;
  font-size: 12px;
  color: ${s("textTertiary")};
`;

const RemoveButton = styled.button`
  display: inline-flex;
  border: 0;
  padding: 2px;
  border-radius: 4px;
  background: none;
  color: ${s("textTertiary")};
  cursor: var(--pointer);

  &:hover {
    color: ${s("danger")};
    background: ${s("backgroundSecondary")};
  }
`;

const Progress = styled.div`
  height: 4px;
  margin: 8px 0;
  border-radius: 2px;
  background: ${s("backgroundSecondary")};
  overflow: hidden;
`;

const Bar = styled.div`
  height: 100%;
  background: ${s("accent")};
`;

const Footer = styled.div`
  display: flex;
  justify-content: flex-start;
  margin-top: 8px;
`;
