#!/usr/bin/env node
import * as cdk from "aws-cdk-lib/core";
import { AgentcoretestStack } from "../lib/agentcoretest-stack";

const app = new cdk.App();

new AgentcoretestStack(app, "AgentcoreStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: "us-east-1",
  },
});
