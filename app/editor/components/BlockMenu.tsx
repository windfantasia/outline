import { CalendarIcon, DocumentIcon, ShapesIcon } from "outline-icons";
import { cloneDeep } from "es-toolkit/compat";
import { observer } from "mobx-react";
import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import Icon from "@shared/components/Icon";
import { EmbedDescriptor } from "@shared/editor/embeds";
import type { MenuItem } from "@shared/editor/types";
import { DatabaseViewType } from "@shared/types";
import { ProsemirrorHelper } from "@shared/utils/ProsemirrorHelper";
import { TextHelper } from "@shared/utils/TextHelper";
import useCurrentUser from "~/hooks/useCurrentUser";
import usePolicy from "~/hooks/usePolicy";
import useStores from "~/hooks/useStores";
import getMenuItems from "../menus/block";
import { useEditor } from "./EditorContext";
import type { Props as SuggestionsMenuProps } from "./SuggestionsMenu";
import SuggestionsMenu from "./SuggestionsMenu";
import SuggestionsMenuItem from "./SuggestionsMenuItem";

/**
 * Hook that returns a template menu item with children for inserting template
 * content into the editor, or undefined if no templates are available.
 *
 * @param isActive whether the block menu is open, templates load when it is.
 */
function useTemplateMenuItem(isActive: boolean): MenuItem | undefined {
  const { t } = useTranslation();
  const user = useCurrentUser({ rejectOnEmpty: false });
  const { documents, templates: templatesStore } = useStores();
  const editor = useEditor();
  const documentId = editor.props.id;
  const document = documentId ? documents.get(documentId) : undefined;
  const collectionId = document?.collectionId;

  useEffect(() => {
    if (isActive && user) {
      void templatesStore.fetchAll.ifNeeded();
    }
  }, [isActive, user, templatesStore]);

  return useMemo(() => {
    if (!user) {
      return undefined;
    }

    const allTemplates = templatesStore.published.filter(
      (template) => !!template.data
    );
    const hasTemplates = allTemplates.some(
      (template) =>
        template.isWorkspaceTemplate || template.collectionId === collectionId
    );

    if (!hasTemplates) {
      return undefined;
    }

    const toMenuItem = (template: (typeof allTemplates)[0]): MenuItem => ({
      name: "noop",
      title: TextHelper.replaceTemplateVariables(template.displayTitle, user),
      icon: template.icon ? (
        <Icon
          value={template.icon}
          initial={template.initial}
          color={template.color ?? undefined}
        />
      ) : (
        <DocumentIcon />
      ),
      keywords: template.displayTitle,
      onClick: () => {
        const data = cloneDeep(template.data);
        ProsemirrorHelper.replaceTemplateVariables(data, user);
        editor.insertContent(data);
      },
    });

    const children = (): MenuItem[] => {
      const collectionTemplates = allTemplates.filter(
        (template) =>
          !template.isWorkspaceTemplate &&
          template.collectionId === collectionId
      );
      const workspaceTemplates = allTemplates.filter(
        (tmpl) => tmpl.isWorkspaceTemplate
      );

      const items: MenuItem[] = collectionTemplates.map(toMenuItem);

      if (collectionTemplates.length && workspaceTemplates.length) {
        items.push({ name: "separator" });
      }

      if (workspaceTemplates.length) {
        for (const template of workspaceTemplates) {
          items.push(toMenuItem(template));
        }
      }

      return items;
    };

    return {
      name: "noop",
      title: t("Templates"),
      icon: <ShapesIcon />,
      keywords: "template",
      children,
    } satisfies MenuItem;
  }, [user, templatesStore.published, collectionId, editor, t]);
}

/**
 * Hook that returns the menu item that asks for the link of a document and
 * shows the body of that document in this one.
 *
 * @param embeds the embeds that are available in the editor.
 */
function useDocumentEmbedMenuItems(embeds: EmbedDescriptor[]): MenuItem[] {
  const { t } = useTranslation();

  return useMemo(() => {
    const embed = embeds.find((item) => item.id === "document");
    if (!embed || embed.disabled) {
      return [];
    }
    return [
      new EmbedDescriptor(
        Object.assign({}, embed, {
          name: "embed",
          title: t("Embed document"),
          keywords:
            "document page embed link 문서 내장 임베드 삽입 페이지 링크",
          placeholder: t("Paste the link of a document"),
          visible: true,
        })
      ) as unknown as MenuItem,
    ];
  }, [embeds, t]);
}

/**
 * Hook that returns menu items that show a view of a database in the document.
 * One asks for the link of a view and embeds it, as the database view embed
 * does. The others, one per layout such as a calendar, create a database of
 * that layout below the document and embed its first view. They only appear
 * when searched for.
 *
 * @param embeds the embeds that are available in the editor.
 */
function useDatabaseViewMenuItems(embeds: EmbedDescriptor[]): MenuItem[] {
  const { t } = useTranslation();
  const { documents, database } = useStores();
  const editor = useEditor();
  const documentId = editor.props.id;
  const document = documentId ? documents.get(documentId) : undefined;
  const can = usePolicy(document);

  return useMemo(() => {
    const embed = embeds.find((item) => item.id === "database-view");
    if (!embed || embed.disabled) {
      return [];
    }

    const items: MenuItem[] = [
      new EmbedDescriptor(
        Object.assign({}, embed, {
          name: "embed",
          title: t("Database"),
          keywords: "database db view link 데이터베이스 디비 뷰 보기 링크",
          placeholder: t("Paste the link of a database view"),
          defaultHidden: true,
        })
      ) as unknown as MenuItem,
    ];

    if (!document?.collectionId || !can.createChildDocument) {
      return items;
    }

    const collectionId = document.collectionId;
    const insert = async (type: DatabaseViewType, name: string) => {
      try {
        const created = await database.createDatabase({
          collectionId,
          parentDocumentId: document.id,
          viewType: type,
          viewName: name,
          datePropertyName: t("Date"),
          statusPropertyName: t("Status"),
          statusChoiceNames: [t("Not started"), t("In progress"), t("Done")],
        });
        const view = created.views[0];
        if (!view) {
          return;
        }
        const href = `${window.location.origin}${created.url}?view=${encodeURIComponent(view.id)}`;
        editor.commands.embed({ href });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    };

    const layouts = [
      {
        type: DatabaseViewType.Table,
        name: t("Table"),
        title: t("Table database"),
        keywords: "table database 데이터베이스 표",
      },
      {
        type: DatabaseViewType.Board,
        name: t("Board"),
        title: t("Board"),
        keywords: "board kanban 보드 칸반",
      },
      {
        type: DatabaseViewType.Calendar,
        name: t("Calendar"),
        title: t("Calendar"),
        keywords: "calendar month week 달력 캘린더 일정",
        icon: <CalendarIcon />,
      },
      {
        type: DatabaseViewType.Timeline,
        name: t("Timeline"),
        title: t("Timeline"),
        keywords: "timeline gantt 타임라인 간트",
      },
      {
        type: DatabaseViewType.List,
        name: t("List"),
        title: t("List"),
        keywords: "list 리스트 목록",
      },
      {
        type: DatabaseViewType.Gallery,
        name: t("Gallery"),
        title: t("Gallery"),
        keywords: "gallery cards 갤러리 카드",
      },
    ];

    for (const layout of layouts) {
      items.push({
        name: "noop",
        title: layout.title,
        keywords: layout.keywords,
        icon: layout.icon ?? embed.icon,
        defaultHidden: true,
        onClick: () => void insert(layout.type, layout.name),
      });
    }
    return items;
  }, [embeds, t, document, can.createChildDocument, database, editor]);
}

type Props = Omit<SuggestionsMenuProps, "renderMenuItem" | "items"> &
  Required<Pick<SuggestionsMenuProps, "embeds">>;

function BlockMenu(props: Props) {
  const { t } = useTranslation();
  const { elementRef } = useEditor();
  const templateMenuItem = useTemplateMenuItem(props.isActive);

  const databaseViewItems = useDatabaseViewMenuItems(props.embeds);

  const documentEmbedItems = useDocumentEmbedMenuItems(props.embeds);

  const items = useMemo(() => {
    const baseItems = [
      ...getMenuItems(t, elementRef),
      ...documentEmbedItems,
      ...databaseViewItems,
    ];

    if (!templateMenuItem) {
      return baseItems;
    }

    return [...baseItems, { name: "separator" } as MenuItem, templateMenuItem];
  }, [t, elementRef, templateMenuItem, documentEmbedItems, databaseViewItems]);

  const renderMenuItem = useCallback<SuggestionsMenuProps["renderMenuItem"]>(
    (item, _index, options) => (
      <SuggestionsMenuItem
        {...options}
        icon={item.icon}
        title={item.title}
        shortcut={item.shortcut}
        disclosure={options.disclosure}
      />
    ),
    []
  );

  return (
    <SuggestionsMenu
      {...props}
      filterable
      trigger="/"
      renderMenuItem={renderMenuItem}
      items={items}
    />
  );
}

export default observer(BlockMenu);
