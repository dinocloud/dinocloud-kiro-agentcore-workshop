import { Stack, StackProps } from "aws-cdk-lib";
import { Construct } from "constructs";
import { IBucket } from "aws-cdk-lib/aws-s3";
import { BucketDeployment, Source } from "aws-cdk-lib/aws-s3-deployment";
import { IDistribution } from "aws-cdk-lib/aws-cloudfront";
import * as fs from "fs";
import * as path from "path";

export interface FrontendEnvConfig {
  /** Cognito region, e.g. "us-east-1" */
  cognitoRegion: string;
  /** Cognito User Pool ID — embedded in the React bundle at build time */
  userPoolId: string;
  /** Cognito App Client ID — embedded in the React bundle at build time */
  userPoolClientId: string;
  /** Cognito Hosted UI base URL — embedded in the React bundle at build time */
  cognitoDomain: string;
  /** OAuth redirect URL — CloudFront URL (FRONTEND_URL env var) */
  redirectUrl: string;
  /** Backend API Gateway URL — embedded in the React bundle at build time */
  apiUrl: string;
}

export interface FrontendStackProps extends StackProps {
  /**
   * Cognito + API values written to .env.production before the React build.
   * The build itself is run by the deploy:frontend npm script before cdk deploy.
   */
  cognitoConfig: FrontendEnvConfig;
  /** S3 bucket from InfraStack */
  siteBucket: IBucket;
  /** CloudFront distribution from InfraStack — used to invalidate cache */
  distribution: IDistribution;
  /**
   * Root directory of the React app.
   * Defaults to resources/frontend relative to the project root.
   */
  frontendPath?: string;
}

/**
 * FrontendStack
 *
 * Writes .env.production with runtime config and uploads the pre-built React
 * app to S3, then invalidates the CloudFront cache.
 *
 * The npm run build step is intentionally NOT done here — it is handled by
 * the deploy:frontend script so that env vars are resolved before synth.
 * Run: npm run deploy:frontend
 */
export class FrontendStack extends Stack {
  constructor(scope: Construct, id: string, props: FrontendStackProps) {
    super(scope, id, props);

    const frontendDir =
      props.frontendPath ??
      path.join(__dirname, "../resources/frontend");

    const buildDir = path.join(frontendDir, "build");

    // ── Write .env.production ──────────────────────────────────────────────
    // Done at synth time so the values are baked into the bundle.
    // The actual `npm run build` is run by the deploy:frontend script
    // before `cdk deploy` so this file is already in place when React builds.
    const { cognitoRegion, userPoolId, userPoolClientId, cognitoDomain, redirectUrl, apiUrl } =
      props.cognitoConfig;

    const envContent = [
      `REACT_APP_COGNITO_REGION=${cognitoRegion}`,
      `REACT_APP_USER_POOL_ID=${userPoolId}`,
      `REACT_APP_USER_POOL_CLIENT_ID=${userPoolClientId}`,
      `REACT_APP_COGNITO_DOMAIN=${cognitoDomain}`,
      `REACT_APP_REDIRECT_URL=${redirectUrl}`,
      `REACT_APP_API_URL=${apiUrl}`,
    ].join("\n");

    const envFile = path.join(frontendDir, ".env.production");
    fs.writeFileSync(envFile, envContent, "utf-8");
    console.log(`✅  Wrote ${envFile}`);

    // ── Upload build to S3 + invalidate CloudFront ─────────────────────────
    new BucketDeployment(this, "DeployFrontend", {
      sources: [Source.asset(buildDir)],
      destinationBucket: props.siteBucket,
      distribution: props.distribution,
      distributionPaths: ["/*"],
      memoryLimit: 512,
    });
  }
}
