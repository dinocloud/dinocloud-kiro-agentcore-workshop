import json
import logging
import os
import time
import uuid

import boto3
from botocore.auth import SigV4Auth as BotocoreSigV4Auth
from botocore.awsrequest import AWSRequest
from botocore.config import Config
from strands import Agent
from strands.models import BedrockModel
from strands.tools.mcp import MCPClient
from bedrock_agentcore.runtime import BedrockAgentCoreApp
from bedrock_agentcore.memory.integrations.strands.config import (
    AgentCoreMemoryConfig,
)
from bedrock_agentcore.memory.integrations.strands.session_manager import (
    AgentCoreMemorySessionManager,
)
from mcp import StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamablehttp_client
from tools.team_roster import get_team_roster

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = BedrockAgentCoreApp()

# ---------------------------------------------------------------------------
# Callback handler — logs timing for tool calls and model invocations
# ---------------------------------------------------------------------------
_tool_timers: dict[str, float] = {}
_cycle_timer: float = 0.0


def _callback_handler(**kwargs):
    """Strands callback handler that logs timing for tools and model cycles."""
    global _cycle_timer

    # Event loop cycle starting — model is about to be invoked
    if kwargs.get("start_event_loop"):
        _cycle_timer = time.time()
        logger.info("[CYCLE START] New event loop cycle (model invocation)")

    # Tool usage tracking
    if "current_tool_use" in kwargs:
        tool_use = kwargs["current_tool_use"]
        tool_name = tool_use.get("name")
        if tool_name and tool_name not in _tool_timers:
            _tool_timers[tool_name] = time.time()
            logger.info(f"[TOOL START] {tool_name}")

    # Tool stream event — tool finished producing output
    if "tool_stream_event" in kwargs:
        tool_event = kwargs["tool_stream_event"]
        tool_use = tool_event.get("tool_use", {})
        tool_name = tool_use.get("name")
        if tool_name and tool_name in _tool_timers:
            elapsed = time.time() - _tool_timers.pop(tool_name)
            logger.info(f"[TOOL END] {tool_name} | duration: {elapsed:.2f}s")

    # Result — full cycle completed
    if "result" in kwargs:
        if _cycle_timer:
            total = time.time() - _cycle_timer
            logger.info(f"[CYCLE END] Total cycle duration: {total:.2f}s")
        # Clean up any remaining tool timers
        for tool_name, start in _tool_timers.items():
            elapsed = time.time() - start
            logger.info(f"[TOOL END] {tool_name} | duration: {elapsed:.2f}s (ended with cycle)")
        _tool_timers.clear()

_PROMPT_PATH = os.path.join(os.path.dirname(__file__), "config", "system-prompt.txt")

def _load_system_prompt() -> str:
    """Load system prompt from system-prompt.txt, falling back to a default."""
    try:
        with open(_PROMPT_PATH, "r", encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        logger.warning("Could not load system prompt from system-prompt.txt, using default")
        return "You are a helpful assistant."


def build_pricing_mcp_client() -> MCPClient:
    """Build a stdio MCP client for the AWS Pricing Calculator MCP server."""
    params = StdioServerParameters(
        command="sample-aws-pricing-calculator-mcp",
        args=[],
    )
    return MCPClient(lambda: stdio_client(params))


def build_gateway_mcp_client() -> MCPClient | None:
    """Build an HTTP MCP client for the AgentCore Gateway (OAuth Bearer auth).

    Returns None if GATEWAY_URL is not configured.

    Fetches an OAuth access token via client_credentials grant and passes it
    as a Bearer header to the streamablehttp_client.
    """
    gateway_url = os.environ.get("GATEWAY_URL")
    if not gateway_url:
        logger.warning("GATEWAY_URL not set, gateway tools unavailable")
        return None

    client_id = os.environ.get("GATEWAY_CLIENT_ID")
    token_url = os.environ.get("GATEWAY_TOKEN_URL")

    if not all([client_id, token_url]):
        logger.warning("GATEWAY_CLIENT_ID or GATEWAY_TOKEN_URL not set, gateway tools unavailable")
        return None

    # Resolve client secret: prefer env var, otherwise fetch from Cognito
    client_secret = os.environ.get("GATEWAY_CLIENT_SECRET")
    if not client_secret:
        try:
            user_pool_id = os.environ.get("GATEWAY_USER_POOL_ID")
            region = os.environ.get("AGENT_REGION", os.environ.get("AWS_REGION", "us-east-1"))
            cognito_client = boto3.client("cognito-idp", region_name=region)
            resp = cognito_client.describe_user_pool_client(
                UserPoolId=user_pool_id,
                ClientId=client_id,
            )
            client_secret = resp["UserPoolClient"]["ClientSecret"]
        except Exception:
            logger.exception("Could not resolve GATEWAY_CLIENT_SECRET")
            return None

    import requests as req

    def _get_bearer_headers() -> dict[str, str]:
        """Fetch a fresh OAuth token and return Authorization headers."""
        token_response = req.post(
            token_url,
            data=f"grant_type=client_credentials&client_id={client_id}&client_secret={client_secret}",
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        token_response.raise_for_status()
        access_token = token_response.json()["access_token"]
        return {
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        }

    return MCPClient(lambda: streamablehttp_client(gateway_url, headers=_get_bearer_headers()))


def build_session_manager(session_id: str, actor_id: str):
    """Build an AgentCore Memory session manager for the Strands agent.

    Returns None if MEMORY_ID is not configured or initialization fails.
    """
    memory_id = os.environ.get("MEMORY_ID")
    if not memory_id:
        logger.warning("MEMORY_ID not set, running without persistent memory")
        return None

    region = os.environ.get(
        "AGENT_REGION", os.environ.get("AWS_REGION", "us-east-1")
    )

    try:
        config = AgentCoreMemoryConfig(
            memory_id=memory_id,
            session_id=session_id,
            actor_id=actor_id,
        )
        return AgentCoreMemorySessionManager(
            agentcore_memory_config=config,
            region_name=region,
        )
    except Exception:
        logger.exception("Failed to initialize memory session manager, running without memory")
        return None


def create_basic_agent(tools, session_manager=None) -> Agent:
    """Create a basic agent wired with MCP tools and (optional) memory."""

    model_id = os.environ.get("MODEL_ID", "us.anthropic.claude-opus-4-7")
    region = os.environ.get(
        "AGENT_REGION", os.environ.get("AWS_REGION", "us-east-1")
    )
    system_prompt = os.environ.get("SYSTEM_PROMPT") or _load_system_prompt()

    logger.info(f"Creating agent with model: {model_id} in region: {region}")

    model = BedrockModel(
        model_id=model_id,
        region_name=region,
        max_tokens=128000,  # 128K — max output tokens for Claude Opus 4.7
        boto_client_config=Config(
            read_timeout=900,  # 15 minutos
            retries={"max_attempts": 3, "mode": "adaptive"},
        ),
    )

    return Agent(
        system_prompt=system_prompt,
        name="BasicAgent",
        model=model,
        tools=tools,
        session_manager=session_manager,
        callback_handler=_callback_handler,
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

        session_id = (
            getattr(context, "session_id", None)
            if context is not None
            else None
        ) or f"local-{uuid.uuid4()}"

        actor_id = (
            payload.get("actor_id") if payload else None
        ) or f"actor-{session_id}"

        session_manager = build_session_manager(
            session_id=session_id, actor_id=actor_id
        )

        pricing_mcp = build_pricing_mcp_client()
        gateway_mcp = build_gateway_mcp_client()

        # Keep MCP clients alive for the entire agent interaction
        mcp_clients = []
        all_tools = []

        try:
            pricing_mcp.__enter__()
            mcp_clients.append(pricing_mcp)
            pricing_tools = pricing_mcp.list_tools_sync()
            logger.info(f"Loaded {len(pricing_tools)} tools from pricing MCP")
            all_tools.extend(pricing_tools)
        except Exception:
            logger.exception("Pricing MCP client failed, continuing without it")

        if gateway_mcp:
            try:
                gateway_mcp.__enter__()
                mcp_clients.append(gateway_mcp)
                gateway_tools = gateway_mcp.list_tools_sync()
                logger.info(f"Loaded {len(gateway_tools)} tools from gateway MCP")
                all_tools.extend(gateway_tools)
            except Exception:
                logger.exception("Gateway MCP client failed, continuing without it")

        # Add local tools
        all_tools.append(get_team_roster)

        try:
            logger.info(f"Total tools available: {len(all_tools)}")
            agent = create_basic_agent(tools=all_tools, session_manager=session_manager)
            response = agent(query)

            return {
                "status": "success",
                "response": response.message["content"][0]["text"],
                "session_id": session_id,
            }
        finally:
            # Close all MCP clients after the agent finishes
            for client in mcp_clients:
                try:
                    client.__exit__(None, None, None)
                except Exception:
                    logger.warning("Error closing MCP client")

    except Exception as e:
        logger.exception("agent invocation failed")
        return {"status": "error", "error": str(e)}


if __name__ == "__main__":
    app.run()
