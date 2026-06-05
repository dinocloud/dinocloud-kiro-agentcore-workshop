/**
 * user_data
 *
 * GET /users/{userId}  — retrieve a user record
 * PUT /users/{userId}  — create or update a user record
 *
 * DynamoDB schema:
 *   PK: userId (String) — partition key
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

const TABLE_NAME = process.env.USER_TABLE_NAME;
const dynamo = DynamoDBDocumentClient.from(new DynamoDBClient({}));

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

const nowIso = () => new Date().toISOString();

// ── GET /users/{userId} ────────────────────────────────────────────────────

async function getUser(userId) {
  const result = await dynamo.send(new GetCommand({
    TableName: TABLE_NAME,
    Key: { userId },
  }));

  if (!result.Item) {
    return respond(404, { error: `User '${userId}' not found` });
  }
  return respond(200, result.Item);
}

// ── PUT /users/{userId} ────────────────────────────────────────────────────

async function putUser(userId, body) {
  const now = nowIso();

  // Preserve createdAt if item already exists
  const existing = await dynamo.send(new GetCommand({
    TableName: TABLE_NAME,
    Key: { userId },
  }));

  const item = {
    ...body,
    userId,
    updatedAt: now,
    createdAt: existing.Item?.createdAt ?? now,
  };

  await dynamo.send(new PutCommand({ TableName: TABLE_NAME, Item: item }));
  return respond(200, item);
}

// ── Router ─────────────────────────────────────────────────────────────────

export const handler = async (event) => {
  console.log("Event:", JSON.stringify(event));

  const method = event.httpMethod || "";
  const userId = (event.pathParameters?.userId || "").trim();

  if (!userId) {
    return respond(400, { error: "Missing path parameter: userId" });
  }

  try {
    if (method === "GET") return await getUser(userId);

    if (method === "PUT") {
      let body;
      try { body = JSON.parse(event.body || "{}"); } catch { body = {}; }
      return await putUser(userId, body);
    }

    return respond(405, { error: `Method not allowed: ${method}` });

  } catch (err) {
    console.error("Unexpected error:", err);
    return respond(500, { error: err.message });
  }
};
