import type { Migration } from "#database/migrator.ts";

export const mcpServers: Migration = {
  name: "0013_mcp_servers",
  statements: [
    // A remote MCP server the owner connected. Its tools are offered to every thread.
    `create table mcp_servers (
      name text primary key,
      url text not null unique,
      created_at integer not null
    ) strict`,
  ],
};
