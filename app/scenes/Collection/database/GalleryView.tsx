import { observer } from "mobx-react";
import { useMemo, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import styled, { useTheme } from "styled-components";
import { s } from "@shared/styles";
import { DatabasePropertyType, DatabaseViewType } from "@shared/types";
import type Document from "~/models/Document";
import Button from "~/components/Button";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import type { DatabaseProperty, DatabaseView } from "~/stores/DatabaseStore";
import { fileUrl } from "./cells/fileValues";
import {
  Message,
  TextButton,
  mobileQuery,
  showError,
  type ViewProps,
} from "./common";
import { excerptOf, firstImageOf } from "./documentPreview";
import { coverFile } from "./galleryCover";
import { PeekLink } from "./PeekLink";
import { isPlainClick, useRowPeek } from "./RowPeekContext";
import { RowValues } from "./RowValues";
import { rowColor, rowColorBackground } from "./rowColors";
import usePagedRows from "./usePagedRows";
import { viewProperties } from "./viewProperties";

/** The minimum width of a card, in pixels, for each card size. */
const cardWidths = { small: 180, medium: 260, large: 320 };

/**
 * Displays rows as a grid of cards, each with a preview of the document, its
 * title and the values of the shown properties. The last cell of the grid is
 * a card to add a row.
 */
const GalleryView = observer(function GalleryView_({
  document: databaseDocument,
  view,
  properties,
  filters,
  filterOperator,
  sorts,
}: ViewProps) {
  const { t } = useTranslation();
  const { database, documents } = useStores();
  const can = usePolicy(databaseDocument);
  const { openRow } = useRowPeek();
  const { rowIds, loaded, hasMore, loadMore, addRow } = usePagedRows(
    databaseDocument.id,
    {
      filters,
      filterOperator,
      sorts,
    }
  );

  const width = cardWidths[view.config.gallery?.cardSize ?? "medium"];
  const preview = view.config.gallery?.preview ?? "content";
  const coverProperty =
    properties.find(
      (property) =>
        property.type === DatabasePropertyType.File &&
        property.id === view.config.gallery?.previewPropertyId
    ) ??
    properties.find((property) => property.type === DatabasePropertyType.File);
  const shown = useMemo(
    () =>
      viewProperties(
        properties,
        DatabaseViewType.Gallery,
        view.config.visiblePropertyIds
      ),
    [properties, view.config.visiblePropertyIds]
  );
  const ids = rowIds.filter((id) => documents.get(id));

  const handleAdd = async () => {
    try {
      addRow(
        await database.createRow(databaseDocument.id, { viewId: view.id })
      );
    } catch (err) {
      showError(err);
    }
  };

  return (
    <>
      <Grid $width={width}>
        {ids.map((id) => (
          <GalleryCard
            key={id}
            id={id}
            ids={ids}
            view={view}
            properties={shown}
            preview={preview}
            coverProperty={coverProperty}
            onOpen={openRow}
          />
        ))}
        {can.createChildDocument && (
          <NewCard type="button" onClick={() => void handleAdd()}>
            {t("+ New")}
          </NewCard>
        )}
      </Grid>
      {loaded && ids.length === 0 && !hasMore && (
        <Message>{t("No rows match this view.")}</Message>
      )}
      {hasMore && (
        <Footer>
          <Button neutral onClick={() => void loadMore()}>
            {t("Load more")}
          </Button>
        </Footer>
      )}
    </>
  );
});

type GalleryCardProps = {
  id: string;
  /** The ids of all cards, to move between rows in the peek. */
  ids: string[];
  view: DatabaseView;
  /** The properties shown on the card. */
  properties: DatabaseProperty[];
  preview: "content" | "files" | "none";
  /** The file property the cover comes from, when the preview is files. */
  coverProperty?: DatabaseProperty;
  onOpen: (id: string, ids: string[]) => void;
};

/** A row of the gallery: its preview, title and values. */
const GalleryCard = observer(function GalleryCard_({
  id,
  ids,
  view,
  properties,
  preview,
  coverProperty,
  onOpen,
}: GalleryCardProps) {
  const { t } = useTranslation();
  const { database, documents } = useStores();
  const theme = useTheme();
  const document = documents.get(id);
  const color = document ? rowColor(view, document, database) : undefined;

  // Pressing a link or a control inside the card does what it does itself.
  const handleClick = (ev: MouseEvent<HTMLDivElement>) => {
    if (
      isPlainClick(ev) &&
      !(ev.target as HTMLElement).closest("a, button, input, [role=button]")
    ) {
      onOpen(id, ids);
    }
  };

  return (
    <Card
      $background={color ? rowColorBackground(color, theme.isDark) : undefined}
      onClick={handleClick}
    >
      {preview === "content" && <Preview document={document} />}
      {preview === "files" && (
        <FilesPreview documentId={id} propertyId={coverProperty?.id} />
      )}
      <Body>
        <Title to={document?.path ?? ""} rowId={id} rowIds={ids}>
          {document?.title || t("Untitled")}
        </Title>
        <RowValues documentId={id} properties={properties} />
      </Body>
    </Card>
  );
});

type FilesPreviewProps = {
  documentId: string;
  propertyId?: string;
};

/**
 * The cover of a card: the first image of a file property, else an empty area
 * of the same height.
 */
const FilesPreview = observer(function FilesPreview_({
  documentId,
  propertyId,
}: FilesPreviewProps) {
  const { database } = useStores();
  const file = propertyId
    ? coverFile(database.getValue(documentId, propertyId))
    : undefined;

  return (
    <PreviewBox>
      {file && <Image src={fileUrl(file)} alt="" loading="lazy" />}
    </PreviewBox>
  );
});

type PreviewProps = {
  document?: Document;
};

/**
 * The preview of a card: the first image of the document, else the beginning
 * of its text, else an empty area.
 */
const Preview = observer(function Preview_({ document }: PreviewProps) {
  const image = firstImageOf(document?.data);
  const text = image ? "" : excerptOf(document?.data);

  return (
    <PreviewBox>
      {image ? (
        <Image src={image} alt="" loading="lazy" />
      ) : (
        text && <Excerpt>{text}</Excerpt>
      )}
    </PreviewBox>
  );
});

const Grid = styled.div<{ $width: number }>`
  display: grid;
  grid-template-columns: repeat(
    auto-fill,
    minmax(${(props) => props.$width}px, 1fr)
  );
  gap: 12px;
  margin-top: 8px;

  ${mobileQuery} {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
`;

const Card = styled.div<{ $background?: string }>`
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  border: 1px solid ${s("divider")};
  border-radius: 8px;
  background: ${(props) => props.$background ?? props.theme.background};
  cursor: var(--pointer);

  &:hover {
    background: ${(props) =>
      props.$background ?? props.theme.backgroundSecondary};
  }
`;

const PreviewBox = styled.div`
  position: relative;
  height: 0;
  padding-bottom: 55%;
  overflow: hidden;
  background: ${s("backgroundSecondary")};
  border-bottom: 1px solid ${s("divider")};
`;

const Image = styled.img`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
`;

const Excerpt = styled.div`
  position: absolute;
  inset: 0;
  padding: 8px 10px;
  overflow: hidden;
  font-size: 11px;
  line-height: 1.4;
  color: ${s("textSecondary")};
  overflow-wrap: anywhere;
`;

const Body = styled.div`
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px 10px;
`;

const Title = styled(PeekLink)`
  display: block;
  font-size: 14px;
  font-weight: 500;
  color: ${s("text")};
  overflow-wrap: anywhere;
`;

const NewCard = styled(TextButton)`
  min-height: 80px;
  border: 1px dashed ${s("divider")};
  border-radius: 8px;
`;

const Footer = styled.div`
  display: flex;
  margin: 12px 0 32px;
`;

export default GalleryView;
