import * as React from "react";
import theme from "@shared/styles/theme";
import { Table, TBody, TR, TD } from "./Table";

type Props = {
  children: React.ReactNode;
};

// A hex value, as Outlook does not support the notation used by the theme.
const style = {
  border: "1px solid #DAE1E9",
  borderRadius: "4px",
  padding: "12px 16px",
  color: theme.text,
};

export default ({ children }: Props) => (
  <Table width="100%">
    <TBody>
      <TR>
        <TD style={style} className="content-diff">
          {children}
        </TD>
      </TR>
    </TBody>
  </Table>
);
