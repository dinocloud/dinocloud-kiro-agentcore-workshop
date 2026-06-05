import { Stack, StackProps, CfnOutput, Duration } from "aws-cdk-lib";
import { Construct } from "constructs";
import {
  RestApi,
  LambdaIntegration,
  Cors,
  AuthorizationType,
  CognitoUserPoolsAuthorizer,
  MethodOptions,
} from "aws-cdk-lib/aws-apigateway";
import { Function, Runtime, Code } from "aws-cdk-lib/aws-lambda";
import { PolicyStatement, Effect } from "aws-cdk-lib/aws-iam";
import { IUserPool } from "aws-cdk-lib/aws-cognito";
import { ITable } from "aws-cdk-lib/aws-dynamodb";
import * as path from "path";

export interface BackendStackProps extends StackProps {
  /** DynamoDB users table — passed directly from DatabaseStack */
  userTable: ITable;
  /**
   * AgentCore runtime ARN — passed from AgentStack output.
   * Still a string because the AgentCore alpha construct doesn't expose IAgentRuntime.
   */
  agentRuntimeArn: string;
  /** Cognito User Pool used to protect API endpoints */
  cognitoUserPool: IUserPool;
}

export class BackendStack extends Stack {
  /** API Gateway base URL */
  public readonly apiUrl: string;

  constructor(scope: Construct, id: string, props: BackendStackProps) {
    super(scope, id, props);

    const backendDir = path.join(__dirname, "../resources/backend");

    // ── Cognito authorizer ─────────────────────────────────────────────────
    const authorizer = new CognitoUserPoolsAuthorizer(this, "CognitoAuthorizer", {
      cognitoUserPools: [props.cognitoUserPool],
      authorizerName: `${this.stackName}-authorizer`,
    });

    const authOptions: MethodOptions = {
      authorizationType: AuthorizationType.COGNITO,
      authorizer,
    };

    // ── Lambda: agent invoke ───────────────────────────────────────────────
    const agentInvokeFn = new Function(this, "AgentInvokeFunction", {
      functionName: `${this.stackName}-agent-invoke`,
      runtime: Runtime.NODEJS_22_X,
      handler: "index.handler",
      code: Code.fromAsset(path.join(backendDir, "agent_invoke")),
      timeout: Duration.minutes(5),
      environment: {
        AGENT_RUNTIME_ARN: props.agentRuntimeArn,
      },
    });

    agentInvokeFn.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: [
          "bedrock-agentcore:InvokeAgentRuntime",
          "bedrock-agentcore:InvokeAgentRuntimeWithResponseStream",
        ],
        resources: [
          props.agentRuntimeArn,
          `${props.agentRuntimeArn}/*`,
        ],
      })
    );

    // ── Lambda: status check (public, no auth) ────────────────────────────
    const statusFn = new Function(this, "StatusFunction", {
      functionName: `${this.stackName}-status`,
      runtime: Runtime.NODEJS_22_X,
      handler: "index.handler",
      code: Code.fromAsset(path.join(backendDir, "status")),
      timeout: Duration.seconds(10),
      environment: {
        USER_TABLE_NAME: props.userTable.tableName,
      },
    });

    props.userTable.grantReadData(statusFn);

    // ── Lambda: user data (read + write) ───────────────────────────────────
    const userDataFn = new Function(this, "UserDataFunction", {
      functionName: `${this.stackName}-user-data`,
      runtime: Runtime.NODEJS_22_X,
      handler: "index.handler",
      code: Code.fromAsset(path.join(backendDir, "user_data")),
      timeout: Duration.seconds(30),
      environment: {
        USER_TABLE_NAME: props.userTable.tableName,
      },
    });

    // Grant least-privilege access via the ITable helper — no hardcoded ARNs needed
    props.userTable.grantReadWriteData(userDataFn);

    // ── API Gateway ────────────────────────────────────────────────────────
    const api = new RestApi(this, "BackendApi", {
      restApiName: `${this.stackName}-api`,
      description: "AgentCore workshop backend API",
      defaultCorsPreflightOptions: {
        allowOrigins: Cors.ALL_ORIGINS,
        allowMethods: Cors.ALL_METHODS,
        allowHeaders: [
          "Content-Type",
          "Authorization",
          "X-Amz-Date",
          "X-Api-Key",
        ],
      },
    });

    // GET /status  — public health + config check (no Cognito auth)
    const statusResource = api.root.addResource("status");
    statusResource.addMethod("GET", new LambdaIntegration(statusFn));

    // POST /agent/invoke  — send a prompt to the AgentCore runtime
    const agentResource = api.root.addResource("agent");
    const agentInvokeResource = agentResource.addResource("invoke");
    agentInvokeResource.addMethod(
      "POST",
      new LambdaIntegration(agentInvokeFn),
      authOptions
    );

    // /users/{userId}
    const usersResource = api.root.addResource("users");
    const userResource = usersResource.addResource("{userId}");

    // GET  /users/{userId}  — read user data
    userResource.addMethod(
      "GET",
      new LambdaIntegration(userDataFn),
      authOptions
    );

    // PUT  /users/{userId}  — create or update user data
    userResource.addMethod(
      "PUT",
      new LambdaIntegration(userDataFn),
      authOptions
    );

    this.apiUrl = api.url;

    // ── Outputs ────────────────────────────────────────────────────────────
    new CfnOutput(this, "ApiUrl", {
      value: this.apiUrl,
      description: "Backend API Gateway URL",
      exportName: `${this.stackName}-api-url`,
    });
  }
}
