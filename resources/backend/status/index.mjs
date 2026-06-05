/**
 * status
 *
 * GET /status — public endpoint (no auth required)
 *
 * Checks DynamoDB connectivity and reports whether any users exist.
 *
 * Response:
 *   { "status": "ok", "usersTable": { "name": "...", "hasUsers": true, "count": 3 } }
 */

import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";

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

export const handler = async () => {
  console.log("Status check requested");

  try {
    const result = await dynamo.send(new ScanCommand({
      TableName: TABLE_NAME,
      Select: "COUNT",
    }));

    const count = result.Count ?? 0;

    return respond(200, {
      status: "ok",
      usersTable: {
        name: TABLE_NAME,
        hasUsers: count > 0,
        count,
      },
    });

  } catch (err) {
    console.error("DynamoDB error during status check:", err);
    return respond(503, { status: "error", detail: err.message });
  }
};
