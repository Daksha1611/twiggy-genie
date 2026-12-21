/** Copy-and-paste settings for the MCP clients the README names. */
export function clientSetups(url: string, token: string) {
  return [
    {
      name: 'MCP Inspector',
      steps: 'Run this: a page opens with the server filled in. Connect, then list the tools.',
      code: `npx @modelcontextprotocol/inspector@2.20.0 --server-url ${url} \\
  --transport http --header "Authorization: Bearer ${token}"`,
    },
    {
      name: 'Claude Code CLI',
      steps: 'Run this, then start a new session.',
      code: `claude mcp add --transport http twiggy ${url} \\
  --header "Authorization: Bearer ${token}"`,
    },
    {
      name: 'Cursor',
      steps: 'Put this in ~/.cursor/mcp.json.',
      code: JSON.stringify(
        { mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } },
        null,
        2,
      ),
    },
    {
      name: 'Claude Desktop',
      steps: 'Put this in claude_desktop_config.json.',
      code: JSON.stringify(
        {
          mcpServers: {
            twiggy: {
              command: 'npx',
              args: [
                '-y',
                'mcp-remote',
                url,
                '--transport',
                'http-only',
                '--header',
                'Authorization:${AUTH_HEADER}',
              ],
              env: { AUTH_HEADER: `Bearer ${token}` },
            },
          },
        },
        null,
        2,
      ),
    },
  ];
}
