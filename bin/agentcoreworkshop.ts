#!/usr/bin/env node
import * as cdk from "aws-cdk-lib/core";
import { AgentStack } from "../lib/agent-stack";
import { CognitoStack } from "../lib/cognito-stack";
import { InfraStack } from "../lib/infra-stack";
import { FrontendStack } from "../lib/frontend-stack";
import { DatabaseStack } from "../lib/database-stack";
import { BackendStack } from "../lib/backend-stack";

const app = new cdk.App();

// ── Project context (from cdk.json) ───────────────────────────────────────
// Edit teamName, environment and tags in cdk.json to change them globally.
const teamName:    string = app.node.tryGetContext("teamName")    ?? "team";
const appName:     string = app.node.tryGetContext("appName")     ?? "app";
const environment: string = app.node.tryGetContext("environment") ?? "dev";
const frontendUrl: string = app.node.tryGetContext("frontendUrl") ?? "http://localhost:3000";
const frontendUrls: string[] = frontendUrl.split(",").map((u) => u.trim());

if (frontendUrls.some((u) => !u.startsWith("http://") && !u.startsWith("https://"))) {
  throw new Error(
    `cdk.json: all "frontendUrl" entries must include a scheme (http:// or https://). Got: "${frontendUrl}"`
  );
}
const tags: Record<string, string> = app.node.tryGetContext("tags") ?? {};

// Prefix: <teamName>-<appName>-<environment>
// e.g. dinocloud-agentcore-workshop-dev-InfraStack
const prefix = `${teamName}-${appName}-${environment}`;

// Apply tags to every resource in the entire app
Object.entries(tags).forEach(([key, value]) => cdk.Tags.of(app).add(key, value));

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: "us-east-1",
};

const infraStack = new InfraStack(app, `${prefix}-InfraStack`, { env });

const databaseStack = new DatabaseStack(app, `${prefix}-DatabaseStack`, { env });

const agentStack = new AgentStack(app, `${prefix}-AgentcoreStack`, { env });

const cognitoStack = new CognitoStack(app, `${prefix}-CognitoAuthStack`, {
  env,
  domainPrefix: `${prefix}-${process.env.CDK_DEFAULT_ACCOUNT ?? "local"}`,
  callbackUrls: frontendUrls,
  logoutUrls: frontendUrls,
});


new BackendStack(app, `${prefix}-BackendStack`, {
  env,
  userTable:       databaseStack.userTable,
  agentRuntimeArn: agentStack.agentRuntimeArn,
  cognitoUserPool: cognitoStack.userPool,
});

new FrontendStack(app, `${prefix}-FrontendStack`, {
  env,
  siteBucket:   infraStack.siteBucket,
  distribution: infraStack.distribution,
});
