import logging
from strands import Agent
from bedrock_agentcore.runtime import BedrockAgentCoreApp
from strands.models import BedrockModel

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = BedrockAgentCoreApp()

# ---------------------------------------------------------------------------
# Anthropic Claude model IDs available on Amazon Bedrock (on-demand throughput)
# Full list: https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards-anthropic.html
#
# ---------------------------------------------------------------------------


def create_basic_agent() -> Agent:
    """Create a basic agent with simple functionality"""

    model_id = "us.anthropic.claude-haiku-4-5-20251001-v1:0"
    region = "us-east-1"

    logger.info(f"Creating agent with model: {model_id}")

    # Configure the Bedrock model
    model = BedrockModel(
        model_id=model_id,
        region_name=region,
    )


    system_prompt = (
        """You are a helpful assistant. Answer questions clearly and concisely."""
    )
    
    return Agent(
        system_prompt=system_prompt,
        name="BasicAgent",
        model=model,
    )


@app.entrypoint
async def invoke(payload=None):
    """Main entrypoint for the agent"""
    try:
        # Get the query from payload
        query = (
            payload.get("prompt", "Hello, how are you?")
            if payload
            else "Hello, how are you?"
        )

        # Create and use the agent
        agent = create_basic_agent()
        response = agent(query)

        return {"status": "success", "response": response.message["content"][0]["text"]}

    except Exception as e:
        return {"status": "error", "error": str(e)}


if __name__ == "__main__":
    app.run()