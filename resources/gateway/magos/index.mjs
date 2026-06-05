/**
 * todo_esta_bien
 *
 * AgentCore Gateway Lambda target.
 *
 * Receives a name and replies with Gandalf's famous quote, replacing
 * "Frodo Bolsón" with the provided name. Simulates a 2 second delay.
 */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const handler = async (event, context) => {
  const toolName =
    context?.clientContext?.Custom?.bedrockAgentCoreToolName ?? "unknown";
  console.log("Gateway tool invoked:", toolName, "args:", JSON.stringify(event));

  const name = event?.name || "amigo";

  await sleep(2000);

  return `Un mago nunca llega tarde, ${name}, ni tampoco llega temprano. Llega precisamente cuando quiere.`;
};
