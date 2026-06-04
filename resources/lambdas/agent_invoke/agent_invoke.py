"""
agent_invoke.handler

POST /agent/invoke
Body: { "prompt": "...", "sessionId": "..." (optional) }

Invokes the AgentCore runtime synchronously and returns the agent response.
"""

import json
import logging
import os

import boto3

logger = logging.getLogger()
logger.setLevel(logging.INFO)

AGENT_RUNTIME_ARN = os.environ["AGENT_RUNTIME_ARN"]

# bedrock-agentcore runtime client
client = boto3.client("bedrock-agentcore")


def _cors_headers() -> dict:
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type,Authorization",
        "Content-Type": "application/json",
    }


def handler(event: dict, context) -> dict:
    logger.info("Event: %s", json.dumps(event))

    try:
        body = json.loads(event.get("body") or "{}")
        prompt = body.get("prompt", "").strip()

        if not prompt:
            return {
                "statusCode": 400,
                "headers": _cors_headers(),
                "body": json.dumps({"error": "Missing required field: prompt"}),
            }

        session_id = body.get("sessionId") or context.aws_request_id

        response = client.invoke_agent_runtime(
            agentRuntimeArn=AGENT_RUNTIME_ARN,
            sessionId=session_id,
            payload=json.dumps({"prompt": prompt}),
        )

        # The response payload is a streaming body
        response_body = response["outputPayload"].read().decode("utf-8")
        agent_response = json.loads(response_body)

        return {
            "statusCode": 200,
            "headers": _cors_headers(),
            "body": json.dumps({
                "sessionId": session_id,
                "response": agent_response,
            }),
        }

    except client.exceptions.ResourceNotFoundException:
        logger.error("Agent runtime not found: %s", AGENT_RUNTIME_ARN)
        return {
            "statusCode": 404,
            "headers": _cors_headers(),
            "body": json.dumps({"error": "Agent runtime not found"}),
        }
    except Exception as exc:
        logger.exception("Unexpected error")
        return {
            "statusCode": 500,
            "headers": _cors_headers(),
            "body": json.dumps({"error": str(exc)}),
        }
