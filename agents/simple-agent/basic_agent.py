from strands import Agent
from bedrock_agentcore.runtime import BedrockAgentCoreApp
from strands.models import BedrockModel

app = BedrockAgentCoreApp()


def create_basic_agent() -> Agent:
    """Create a basic agent with simple functionality"""

    model_id = "anthropic.claude-sonnet-4-5-20250514-v1:0"
    region = "us-east-1"

    logger.info(f"Creating agent with model: {model_id} in region: {region}")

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