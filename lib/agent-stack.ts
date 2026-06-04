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

    // Placeholder for parameters (you may want to add CfnParameters)
    const imageTag = "latest";
    const agentName = "basic-agent";
    const networkMode = "BRIDGE";

    const sourceAsset = new Asset(this, "SourceAsset", {
      path: "./agents/simple-agent",
    });

    const ecrRepository = new Repository(this, "ECRRepository", {
      repositoryName: `${this.stackName.toLowerCase()}-basic-agent`,
      imageScanOnPush: true,
      imageTagMutability: TagMutability.MUTABLE,
      removalPolicy: RemovalPolicy.DESTROY,
      emptyOnDelete: true,
    });

    const codebuildRole = new Role(this, "CodeBuildRole", {
      roleName: `${this.stackName}-codebuild-role`,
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

    
    // Create runtime using the built image
    const runtime = new agentcore.Runtime(this, "SimpleAgentRuntime", {
      runtimeName: "mySimpleAgent",
      agentRuntimeArtifact: agentRuntimeArtifact,
      executionRole: agentRole,
    });

    runtime.node.addDependency(triggerBuild);

    this.agentRuntimeArn = runtime.agentRuntimeArn;

    new CfnOutput(this, "AgentRuntimeArn", {
      value: this.agentRuntimeArn,
      description: "AgentCore runtime ARN",
      exportName: `${this.stackName}-agent-runtime-arn`,
    });
  }
}
