import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import type { AppData } from "@/data/schemas";
import { getTestAppData } from "@/test/helpers";
import { createServer, DEFAULT_SERVER_CONFIG, type ServerConfig } from "./createServer";

export interface ToolCallOutcome {
  isError: boolean;
  text: string;
  structured: Record<string, unknown> | undefined;
}

export interface TestClient {
  call: (name: string, args: Record<string, unknown>) => Promise<ToolCallOutcome>;
  client: Client;
  close: () => Promise<void>;
}

/**
 * The shipped data with a lower global skill cap. LoreRim 6.0 sets the cap so far above the player
 * level that no skill can reach it, so tests of the cap need their own value.
 */
export function getTightSkillCapAppData(): AppData {
  const appData = getTestAppData();
  const { game } = appData;
  const leveling = { ...game.mechanics.leveling, maxSkillAbovePlayerLevel: 50 };
  return { ...appData, game: { ...game, mechanics: { ...game.mechanics, leveling } } };
}

/** Connects a real MCP client to `createServer(appData)` over an in-memory transport pair. */
export async function connectTestClient(
  appData: AppData = getTestAppData(),
  config: Partial<ServerConfig> = {},
): Promise<TestClient> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createServer(appData, { ...DEFAULT_SERVER_CONFIG, ...config });
  await server.connect(serverTransport);
  const client = new Client({ name: "lorerim-agent-test", version: "0.0.0" });
  await client.connect(clientTransport);

  return {
    client,
    call: async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
      return {
        isError: result.isError === true,
        text: content
          .filter((block) => block.type === "text")
          .map((block) => block.text ?? "")
          .join("\n"),
        structured: result.structuredContent as Record<string, unknown> | undefined,
      };
    },
    close: async () => {
      await client.close().catch(() => {});
      await server.close().catch(() => {});
    },
  };
}
