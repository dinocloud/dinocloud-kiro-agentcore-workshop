import logging
import os

import boto3
from strands import Agent
from strands.models import BedrockModel
from strands.tools.mcp import MCPClient
from bedrock_agentcore.runtime import BedrockAgentCoreApp
from mcp.client.streamable_http import streamablehttp_client

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = BedrockAgentCoreApp()

# ---------------------------------------------------------------------------
# Anthropic Claude model IDs available on Amazon Bedrock (inference profiles)
# Full list: https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards-anthropic.html
# ---------------------------------------------------------------------------

MODEL_ID = os.environ.get("MODEL_ID", "us.anthropic.claude-haiku-4-5-20251001-v1:0")
REGION = os.environ.get("AGENT_REGION", os.environ.get("AWS_REGION", "us-east-1"))


def _resolve_gateway_client_secret(client_id: str) -> str | None:
    """Resolve the gateway OAuth client secret.

    Prefers the GATEWAY_CLIENT_SECRET env var; otherwise fetches it from the
    Cognito user pool created for the gateway.
    """
    secret = os.environ.get("GATEWAY_CLIENT_SECRET")
    if secret:
        return secret

    user_pool_id = os.environ.get("GATEWAY_USER_POOL_ID")
    if not user_pool_id:
        logger.warning("GATEWAY_USER_POOL_ID not set, cannot resolve client secret")
        return None

    try:
        cognito = boto3.client("cognito-idp", region_name=REGION)
        resp = cognito.describe_user_pool_client(
            UserPoolId=user_pool_id,
            ClientId=client_id,
        )
        return resp["UserPoolClient"]["ClientSecret"]
    except Exception:
        logger.exception("Could not resolve gateway client secret from Cognito")
        return None


def build_gateway_mcp_client() -> MCPClient | None:
    """Build an HTTP MCP client for the AgentCore Gateway (OAuth Bearer auth).

    Returns None if the gateway is not configured. Fetches an OAuth access token
    via the client_credentials grant and passes it as a Bearer header.
    """
    gateway_url = os.environ.get("GATEWAY_URL")
    token_url = os.environ.get("GATEWAY_TOKEN_URL")
    client_id = os.environ.get("GATEWAY_CLIENT_ID")

    if not all([gateway_url, token_url, client_id]):
        logger.warning(
            "Gateway env vars not fully set (GATEWAY_URL/GATEWAY_TOKEN_URL/"
            "GATEWAY_CLIENT_ID), gateway tools unavailable"
        )
        return None

    client_secret = _resolve_gateway_client_secret(client_id)
    if not client_secret:
        logger.warning("Gateway client secret unavailable, gateway tools unavailable")
        return None

    scope = os.environ.get("GATEWAY_SCOPE")

    import requests as req

    def _get_bearer_headers() -> dict[str, str]:
        """Fetch a fresh OAuth token and return Authorization headers."""
        data = (
            f"grant_type=client_credentials&client_id={client_id}"
            f"&client_secret={client_secret}"
        )
        if scope:
            data += f"&scope={scope}"

        token_response = req.post(
            token_url,
            data=data,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        token_response.raise_for_status()
        access_token = token_response.json()["access_token"]
        return {
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        }

    return MCPClient(
        lambda: streamablehttp_client(gateway_url, headers=_get_bearer_headers())
    )


def create_basic_agent(tools=None) -> Agent:
    """Create a basic agent wired with the gateway MCP tools."""

    logger.info(f"Creating agent with model: {MODEL_ID} in region: {REGION}")

    model = BedrockModel(
        model_id=MODEL_ID,
        region_name=REGION,
    )

    system_prompt = (
        "You are a helpful assistant. Answer questions clearly and concisely. "
        "Use the available tools when they are relevant to the user's request."
    )

    return Agent(
        system_prompt=system_prompt,
        name="BasicAgent",
        model=model,
        tools=tools or [],
    )


@app.entrypoint
async def invoke(payload=None, context=None):
    """Main entrypoint for the agent."""
    try:
        query = (
            payload.get("prompt", "Hello, how are you?")
            if payload
            else "Hello, how are you?"
        )

        gateway_mcp = build_gateway_mcp_client()

        # Keep the MCP client open for the whole interaction so tool calls work.
        if gateway_mcp is None:
            agent = create_basic_agent()
            response = agent(query)
            return {
                "status": "success",
                "response": response.message["content"][0]["text"],
            }

        with gateway_mcp:
            tools = gateway_mcp.list_tools_sync()
            logger.info(f"Loaded {len(tools)} tools from gateway MCP")
            agent = create_basic_agent(tools=tools)
            response = agent(query)
            return {
                "status": "success",
                "response": response.message["content"][0]["text"],
            }

    except Exception as e:
        logger.exception("agent invocation failed")
        return {"status": "error", "error": str(e)}


if __name__ == "__main__":
    app.run()
