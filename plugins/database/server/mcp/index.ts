import type { McpServer } from "@modelcontextprotocol/server";
import { databaseManageTools } from "./manageTools";
import { databaseRowTools } from "./tools";

/**
 * Registers the MCP tools of databases on the given server, filtered by the
 * OAuth scopes granted to the current token.
 *
 * @param server the MCP server instance to register on.
 * @param scopes the OAuth scopes granted to the access token.
 */
export function databaseTools(server: McpServer, scopes: string[]) {
  databaseRowTools(server, scopes);
  databaseManageTools(server, scopes);
}
