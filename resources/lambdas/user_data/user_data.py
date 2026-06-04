"""
user_data.handler

GET /users/{userId}   — retrieve a user record
PUT /users/{userId}   — create or update a user record

DynamoDB schema:
  PK: userId (String)   — partition key

Example item:
  {
    "userId":    "usr_abc123",
    "email":     "user@example.com",
    "name":      "Jane Doe",
    "createdAt": "2025-01-01T00:00:00Z",
    "updatedAt": "2025-01-01T00:00:00Z"
  }
"""

import json
import logging
import os
from datetime import datetime, timezone

import boto3
from boto3.dynamodb.conditions import Key

logger = logging.getLogger()
logger.setLevel(logging.INFO)

TABLE_NAME = os.environ["USER_TABLE_NAME"]
dynamodb = boto3.resource("dynamodb")
table = dynamodb.Table(TABLE_NAME)


def _cors_headers() -> dict:
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type,Authorization",
        "Content-Type": "application/json",
    }


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


# ── GET /users/{userId} ────────────────────────────────────────────────────

def get_user(user_id: str) -> dict:
    response = table.get_item(Key={"userId": user_id})
    item = response.get("Item")

    if not item:
        return {
            "statusCode": 404,
            "headers": _cors_headers(),
            "body": json.dumps({"error": f"User '{user_id}' not found"}),
        }

    return {
        "statusCode": 200,
        "headers": _cors_headers(),
        "body": json.dumps(item),
    }


# ── PUT /users/{userId} ────────────────────────────────────────────────────

def put_user(user_id: str, body: dict) -> dict:
    now = _now_iso()

    # Merge incoming fields; protect userId and createdAt from being overwritten
    item = {**body, "userId": user_id, "updatedAt": now}

    # Preserve createdAt if the item already exists
    existing = table.get_item(Key={"userId": user_id}).get("Item")
    item["createdAt"] = existing["createdAt"] if existing else now

    table.put_item(Item=item)

    return {
        "statusCode": 200,
        "headers": _cors_headers(),
        "body": json.dumps(item),
    }


# ── Router ─────────────────────────────────────────────────────────────────

def handler(event: dict, context) -> dict:
    logger.info("Event: %s", json.dumps(event))

    http_method = event.get("httpMethod", "")
    path_params = event.get("pathParameters") or {}
    user_id = path_params.get("userId", "").strip()

    if not user_id:
        return {
            "statusCode": 400,
            "headers": _cors_headers(),
            "body": json.dumps({"error": "Missing path parameter: userId"}),
        }

    try:
        if http_method == "GET":
            return get_user(user_id)

        if http_method == "PUT":
            body = json.loads(event.get("body") or "{}")
            return put_user(user_id, body)

        return {
            "statusCode": 405,
            "headers": _cors_headers(),
            "body": json.dumps({"error": f"Method not allowed: {http_method}"}),
        }

    except Exception as exc:
        logger.exception("Unexpected error")
        return {
            "statusCode": 500,
            "headers": _cors_headers(),
            "body": json.dumps({"error": str(exc)}),
        }
