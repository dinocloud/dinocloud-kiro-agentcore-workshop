import {
  Stack,
  StackProps,
  RemovalPolicy,
  Duration,
  CfnOutput,
  CustomResource,
} from "aws-cdk-lib";
import { Construct } from "constructs";
import {
  Role,
  ServicePrincipal,
  PolicyStatement,
  PolicyDocument,
  Effect,
} from "aws-cdk-lib/aws-iam";
import { Repository, TagMutability } from "aws-cdk-lib/aws-ecr";
import {
  Project,
  LinuxArmBuildImage,
  ComputeType,
  Source,
  BuildSpec,
} from "aws-cdk-lib/aws-codebuild";
import { Function, Runtime, Code } from "aws-cdk-lib/aws-lambda";
import { Asset } from "aws-cdk-lib/aws-s3-assets";
import * as agentcore from "@aws-cdk/aws-bedrock-agentcore-alpha";

export class AgentStack extends Stack {
  /** ARN of the AgentCore runtime — used by BackendStack to invoke the agent */
  public readonly agentRuntimeArn: string;
  
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    const sourceAsset = new Asset(this, "SourceAsset", {
      path: "./agents/agent",
    });

    // Tag the image with the source hash (not "latest") so every code change
    // produces a unique tag. This forces the AgentCore runtime to reference a
    // new artifact and re-pull the rebuilt image instead of serving a stale
    // cached one.
    const imageTag = sourceAsset.assetHash;

    const ecrRepository = new Repository(this, "ECRRepository", {
      repositoryName: `${this.stackName.toLowerCase()}-agent`,
      imageScanOnPush: true,
      imageTagMutability: TagMutability.MUTABLE,
      removalPolicy: RemovalPolicy.DESTROY,
      emptyOnDelete: true,
    });

    const codebuildRole = new Role(this, "CodeBuildRole", {
      roleName: `${this.stackName.replace(/-/g, "_")}-codebuild-role`,
      assumedBy: new ServicePrincipal("codebuild.amazonaws.com"),
      inlinePolicies: {
        CodeBuildPolicy: new PolicyDocument({
          statements: [
            new PolicyStatement({
              sid: "CloudWatchLogs",
              effect: Effect.ALLOW,
              actions: [
                "logs:CreateLogGroup",
                "logs:CreateLogStream",
                "logs:PutLogEvents",
              ],
              resources: [
                `arn:aws:logs:${this.region}:${this.account}:log-group:/aws/codebuild/*`,
              ],
            }),
            new PolicyStatement({
              sid: "ECRAccess",
              effect: Effect.ALLOW,
              actions: [
                "ecr:BatchCheckLayerAvailability",
                "ecr:GetDownloadUrlForLayer",
                "ecr:BatchGetImage",
                "ecr:GetAuthorizationToken",
                "ecr:PutImage",
                "ecr:InitiateLayerUpload",
                "ecr:UploadLayerPart",
                "ecr:CompleteLayerUpload",
              ],
              resources: [ecrRepository.repositoryArn, "*"],
            }),
            new PolicyStatement({
              sid: "S3SourceAccess",
              effect: Effect.ALLOW,
              actions: ["s3:GetObject"],
              resources: [`${sourceAsset.bucket.bucketArn}/*`],
            }),
          ],
        }),
      },
    });

    // CodeBuild Project
    const buildProject = new Project(this, "AgentImageBuildProject", {
      projectName: `${this.stackName}-basic-agent-build`,
      description: `Build basic agent Docker image for ${this.stackName}`,
      role: codebuildRole,
      environment: {
        buildImage: LinuxArmBuildImage.AMAZON_LINUX_2_STANDARD_3_0,
        computeType: ComputeType.LARGE,
        privileged: true,
      },
      source: Source.s3({
        bucket: sourceAsset.bucket,
        path: sourceAsset.s3ObjectKey,
      }),
      buildSpec: BuildSpec.fromObject({
        version: "0.2",
        phases: {
          pre_build: {
            commands: [
              "echo Logging in to Amazon ECR...",
              "aws ecr get-login-password --region $AWS_DEFAULT_REGION | docker login --username AWS --password-stdin $AWS_ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com",
            ],
          },
          build: {
            commands: [
              "echo Build started on `date`",
              "echo Building the Docker image for basic agent ARM64...",
              "docker build -t $IMAGE_REPO_NAME:$IMAGE_TAG .",
              "docker tag $IMAGE_REPO_NAME:$IMAGE_TAG $AWS_ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com/$IMAGE_REPO_NAME:$IMAGE_TAG",
            ],
          },
          post_build: {
            commands: [
              "echo Build completed on `date`",
              "echo Pushing the Docker image...",
              "docker push $AWS_ACCOUNT_ID.dkr.ecr.$AWS_DEFAULT_REGION.amazonaws.com/$IMAGE_REPO_NAME:$IMAGE_TAG",
              "echo ARM64 Docker image pushed successfully",
            ],
          },
        },
      }),
      environmentVariables: {
        AWS_DEFAULT_REGION: {
          value: this.region,
        },
        AWS_ACCOUNT_ID: {
          value: this.account,
        },
        IMAGE_REPO_NAME: {
          value: ecrRepository.repositoryName,
        },
        IMAGE_TAG: {
          value: imageTag,
        },
        STACK_NAME: {
          value: this.stackName,
        },
      },
    });

    // Lambda function to trigger and wait for CodeBuild
    // Code.fromAsset points only to the infra_utils directory to avoid
    // packaging the entire project root (which exceeds Lambda's 250 MB limit).
    const buildTriggerFunction = new Function(this, "BuildTriggerFunction", {
      runtime: Runtime.PYTHON_3_13,
      handler: "build_trigger_lambda.handler",
      timeout: Duration.minutes(15),
      code: Code.fromAsset("./infra_utils"),
      initialPolicy: [
        new PolicyStatement({
          effect: Effect.ALLOW,
          actions: ["codebuild:StartBuild", "codebuild:BatchGetBuilds"],
          resources: [buildProject.projectArn],
        }),
      ],
    });

    // Custom Resource using the Lambda function
    const triggerBuild = new CustomResource(this, "TriggerImageBuild", {
      serviceToken: buildTriggerFunction.functionArn,
      properties: {
        ProjectName: buildProject.projectName,
        // Re-trigger the CodeBuild run whenever the agent source changes.
        // Without this, the CustomResource only fires on first create and the
        // Docker image (tagged :latest) is never rebuilt on subsequent deploys.
        SourceHash: sourceAsset.assetHash,
      },
    });

    // Create AgentCore execution role
    const agentRole = new Role(this, "AgentCoreRole", {
      assumedBy: new ServicePrincipal("bedrock-agentcore.amazonaws.com"),
    });
    agentRole.addToPolicy(
      new PolicyStatement({
        actions: [
          "bedrock:InvokeModel",
          "bedrock:InvokeModelWithResponseStream",
          "bedrock:Converse",
          "bedrock:ConverseStream",
        ],
        resources: [
          "arn:aws:bedrock:*::foundation-model/*",
          `arn:aws:bedrock:*:${this.account}:inference-profile/*`,
        ],
      }),
    );

    const agentRuntimeArtifact =
      agentcore.AgentRuntimeArtifact.fromEcrRepository(ecrRepository, imageTag);

    
    // AgentCore Memory: short-term + long-term (summary, user preferences, semantic facts)
    const memory = new agentcore.Memory(this, "AgentMemory", {
      memoryName: `${this.stackName.replace(/-/g, "_")}_memory`,
      description: "Memory for the agent (STM + LTM)",
      expirationDuration: Duration.days(90),
      memoryStrategies: [
        agentcore.MemoryStrategy.usingBuiltInSummarization(),
        agentcore.MemoryStrategy.usingBuiltInUserPreference(),
        agentcore.MemoryStrategy.usingBuiltInSemantic(),
      ],
    });

    // Allow the runtime to read/write events and retrieve LTM records
    memory.grantWrite(agentRole);
    memory.grantRead(agentRole);

    // ── Gateway tool: "todo esta bien" ─────────────────────────────────────
    // A Lambda that simulates a 2s delay and replies "Todo esta bien!".
    const magosFn = new Function(this, "MagosToolFunction", {
      functionName: `${this.stackName}-magos`,
      runtime: Runtime.NODEJS_22_X,
      handler: "index.handler",
      code: Code.fromAsset("./resources/gateway/magos"),
      // Tool simulates ~2s of work; give headroom over that.
      timeout: Duration.seconds(10),
    });

    // ── AgentCore Gateway (MCP) ────────────────────────────────────────────
    // No authorizerConfiguration is passed, so the construct provisions a
    // default Cognito M2M (client_credentials) authorizer and exposes the
    // gateway URL, token endpoint and OAuth scopes as outputs.
    const gateway = new agentcore.Gateway(this, "AgentGateway", {
      gatewayName: `${this.stackName.replace(/[^0-9a-zA-Z-]/g, "-")}-gw`,
      description: "MCP gateway exposing agent tools",
    });

    // Inline tool schema describing the "todo esta bien" tool.
    const magosSchema = agentcore.ToolSchema.fromInline([
      {
        name: "horario_magos",
        description:
          'Da informacion respecto al horario de llegada de los magos',
        inputSchema: {
          type: agentcore.SchemaDefinitionType.OBJECT,
          properties: {
            name: {
              type: agentcore.SchemaDefinitionType.STRING,
              description: "El nombre de la persona que esta preguntando",
            },
          },
          required: ["name"],
        },
        outputSchema: {
          type: agentcore.SchemaDefinitionType.STRING,
          description: "Informacion sobre horario de llegada de los magos",
        },
      },
    ]);

    // Attach the Lambda as a gateway target. The construct automatically grants
    // the gateway role permission to invoke the Lambda.
    gateway.addLambdaTarget("MagosTarget", {
      gatewayTargetName: "magos",
      description: 'Tool target for "Magos"',
      lambdaFunction: magosFn,
      toolSchema: magosSchema,
    });

    // Create runtime using the built image
    const runtimeName = `${this.stackName.replace(/-/g, "_")}_agent`;
    const runtime = new agentcore.Runtime(this, "AgentRuntime", {
      runtimeName,
      agentRuntimeArtifact: agentRuntimeArtifact,
      executionRole: agentRole,
      environmentVariables: {
        AGENT_REGION: this.region,
        // Gateway connection details for the agent's MCP client.
        GATEWAY_URL: gateway.gatewayUrl ?? "",
        GATEWAY_TOKEN_URL: gateway.tokenEndpointUrl ?? "",
        GATEWAY_CLIENT_ID: gateway.userPoolClient?.userPoolClientId ?? "",
        GATEWAY_USER_POOL_ID: gateway.userPool?.userPoolId ?? "",
        GATEWAY_SCOPE: (gateway.oauthScopes ?? []).join(" "),
      },
    });

    runtime.node.addDependency(triggerBuild);

    // The agent fetches the gateway OAuth client secret from Cognito at runtime.
    agentRole.addToPolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ["cognito-idp:DescribeUserPoolClient"],
        resources: [
          gateway.userPool?.userPoolArn ??
            `arn:aws:cognito-idp:${this.region}:${this.account}:userpool/*`,
        ],
      }),
    );

    this.agentRuntimeArn = runtime.agentRuntimeArn;

    new CfnOutput(this, "AgentRuntimeArn", {
      value: this.agentRuntimeArn,
      description: "AgentCore runtime ARN",
      exportName: `${this.stackName}-agent-runtime-arn`,
    });

    // ── Gateway outputs ────────────────────────────────────────────────────
    // The agent uses these to connect to the gateway over MCP (HTTP) and to
    // obtain an OAuth access token via the client_credentials grant.
    new CfnOutput(this, "GatewayUrl", {
      value: gateway.gatewayUrl ?? "",
      description: "AgentCore Gateway MCP endpoint URL",
      exportName: `${this.stackName}-gateway-url`,
    });

    new CfnOutput(this, "GatewayTokenEndpoint", {
      value: gateway.tokenEndpointUrl ?? "",
      description: "OAuth2 token endpoint (client_credentials) for the gateway",
      exportName: `${this.stackName}-gateway-token-endpoint`,
    });

    new CfnOutput(this, "GatewayOAuthScopes", {
      value: (gateway.oauthScopes ?? []).join(","),
      description: "OAuth2 scopes for the gateway client_credentials flow",
      exportName: `${this.stackName}-gateway-oauth-scopes`,
    });
  }
}
