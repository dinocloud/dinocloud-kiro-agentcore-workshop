/**
 * agent_invoke
 *
 * POST /agent/invoke
 * Body: { "prompt": "...", "sessionId": "..." (optional) }
 *
 * Invokes the AgentCore runtime and returns the agent response.
 *
 * The SDK returns response.response as a Node.js Readable stream.
 * We collect all chunks and decode to UTF-8.
 */

import { BedrockAgentCoreClient, InvokeAgentRuntimeCommand } from "@aws-sdk/client-bedrock-agentcore";

const AGENT_RUNTIME_ARN = process.env.AGENT_RUNTIME_ARN;
const client = new BedrockAgentCoreClient({});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Content-Type": "application/json",
};

const respond = (statusCode, body) => ({
  statusCode,
  headers: corsHeaders,
  body: JSON.stringify(body),
});

/** Reads a Node.js Readable stream to completion and returns a Buffer. */
function streamToBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

export const handler = async (event, context) => {
  console.log("Event:", JSON.stringify(event));

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return respond(400, { error: "Invalid JSON body" });
  }

  const prompt = (body.prompt || "").trim();
  if (!prompt) {
    return respond(400, { error: "Missing required field: prompt" });
  }

  const sessionId = body.sessionId || context.awsRequestId;

  try {
    console.log("before command")
    const command = new InvokeAgentRuntimeCommand({
      agentRuntimeArn: AGENT_RUNTIME_ARN,
      runtimeSessionId: sessionId,
      payload: JSON.stringify({ prompt }),
    });
    
    console.log("before command")
    const sdkResponse = await client.send(command);

    // response.response is a Node.js Readable stream
    const buffer = await streamToBuffer(sdkResponse.response);
    const rawText = buffer.toString("utf-8");
    console.log("Raw agent response:", rawText);

    let agentResponse;
    try {
      agentResponse = JSON.parse(rawText);
    } catch {
      agentResponse = rawText;
    }

    // If the agent wrapped its answer in { response: "..." }, unwrap it
    const finalResponse =
      typeof agentResponse === "object" &&
      agentResponse !== null &&
      typeof agentResponse.response === "string"
        ? agentResponse.response
        : agentResponse;

    return respond(200, { sessionId, response: finalResponse });

  } catch (err) {
    console.error("Error invoking agent runtime:", err.message);
    if (err.name === "ResourceNotFoundException") {
      return respond(404, { error: "Agent runtime not found" });
    }
    return respond(500, { error: err.message });
  }
};
