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
const tags: Record<string, string> = app.node.tryGetContext("tags") ?? {};

// Prefix: <teamName>-<appName>-<environment>
// e.g. dinocloud-agentcore-workshop-dev-InfraStack
const prefix = `${teamName}-${appName}-${environment}`;

// Apply tags to every resource in the entire app
Object.entries(tags).forEach(([key, value]) => cdk.Tags.of(app).add(key, value));

// ─────────────────────────────────────────────────────────────────────────
const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: "us-east-1",
};

const frontendUrl = process.env.FRONTEND_URL ?? "http://localhost:3000";

// ── InfraStack ─────────────────────────────────────────────────────────────
const infraStack = new InfraStack(app, `${prefix}-InfraStack`, { env });

// ── DatabaseStack ──────────────────────────────────────────────────────────
const databaseStack = new DatabaseStack(app, `${prefix}-DatabaseStack`, { env });

// ── AgentStack ─────────────────────────────────────────────────────────────
const agentStack = new AgentStack(app, `${prefix}-AgentcoreStack`, { env });

// ── CognitoAuthStack ───────────────────────────────────────────────────────
const cognitoStack = new CognitoStack(app, `${prefix}-CognitoAuthStack`, {
  env,
  domainPrefix: `${prefix}-${process.env.CDK_DEFAULT_ACCOUNT ?? "local"}`,
  callbackUrls: ["http://localhost:3000", frontendUrl].filter(
    (v, i, arr) => arr.indexOf(v) === i
  ),
  logoutUrls: ["http://localhost:3000", frontendUrl].filter(
    (v, i, arr) => arr.indexOf(v) === i
  ),
});
cognitoStack.addDependency(infraStack);

// ── BackendStack ───────────────────────────────────────────────────────────
new BackendStack(app, `${prefix}-BackendStack`, {
  env,
  userTable:       databaseStack.userTable,
  agentRuntimeArn: agentStack.agentRuntimeArn,
  cognitoUserPool: cognitoStack.userPool,
});

// ── FrontendStack ──────────────────────────────────────────────────────────
new FrontendStack(app, `${prefix}-FrontendStack`, {
  env,
  siteBucket:   infraStack.siteBucket,
  distribution: infraStack.distribution,
  cognitoConfig: {
    cognitoRegion:    env.region,
    userPoolId:       process.env.COGNITO_USER_POOL_ID        ?? "",
    userPoolClientId: process.env.COGNITO_USER_POOL_CLIENT_ID ?? "",
    cognitoDomain:    process.env.COGNITO_DOMAIN              ?? "",
    redirectUrl:      frontendUrl,
    apiUrl:           process.env.BACKEND_API_URL             ?? "",
  },
});
