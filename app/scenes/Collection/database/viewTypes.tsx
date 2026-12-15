import {
  BulletedListIcon,
  CalendarIcon,
  GraphIcon,
  GrowIcon,
  ImageIcon,
  NotepadIcon,
  SplitIcon,
  TableIcon,
} from "outline-icons";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { DatabaseViewType } from "@shared/types";

/** A layout a view can have, with the text and icon that stand for it. */
export type ViewLayout = {
  type: DatabaseViewType;
  name: string;
  icon: ReactElement;
};

/** @returns the layouts of a view, in the order they are offered. */
export function useViewLayouts(): ViewLayout[] {
  const { t } = useTranslation();
  return [
    {
      type: DatabaseViewType.Table,
      name: t("Table"),
      icon: <TableIcon size={20} />,
    },
    {
      type: DatabaseViewType.Board,
      name: t("Board"),
      icon: <SplitIcon size={20} />,
    },
    {
      type: DatabaseViewType.List,
      name: t("List"),
      icon: <BulletedListIcon size={20} />,
    },
    {
      type: DatabaseViewType.Gallery,
      name: t("Gallery"),
      icon: <ImageIcon size={20} />,
    },
    {
      type: DatabaseViewType.Calendar,
      name: t("Calendar"),
      icon: <CalendarIcon size={20} />,
    },
    {
      type: DatabaseViewType.Timeline,
      name: t("Timeline"),
      icon: <GraphIcon size={20} />,
    },
    {
      type: DatabaseViewType.Chart,
      name: t("Chart"),
      icon: <GrowIcon size={20} />,
    },
    {
      type: DatabaseViewType.Form,
      name: t("Form"),
      icon: <NotepadIcon size={20} />,
    },
  ];
}
