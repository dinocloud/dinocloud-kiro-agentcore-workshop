#!/usr/bin/env node
import * as cdk from "aws-cdk-lib/core";
import { AgentStack } from "../lib/agent-stack";
import { CognitoStack } from "../lib/cognito-stack";

const app = new cdk.App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: "us-east-1",
};

// Auth stack — deploys Cognito User Pool + Hosted UI
// Update callbackUrls / logoutUrls with your CloudFront URL after deploying the frontend.
// Update domainPrefix with a globally unique value (e.g. your account id + project name).
new CognitoStack(app, "CognitoAuthStack", {
  env,
  domainPrefix: `agentcore-workshop-${process.env.CDK_DEFAULT_ACCOUNT ?? "local"}`,
  callbackUrls: [
    "http://localhost:3000",           // local dev
    // "https://<your-cloudfront-domain>", // production — add after deploying frontend
  ],
  logoutUrls: [
    "http://localhost:3000",
    // "https://<your-cloudfront-domain>",
  ],
});

// Agent stack — deploys the Bedrock AgentCore runtime
new AgentStack(app, "AgentcoreStack", {
  env,
});
