import { Stack, StackProps } from "aws-cdk-lib";
import { Construct } from "constructs";
import { IBucket } from "aws-cdk-lib/aws-s3";
import { BucketDeployment, Source } from "aws-cdk-lib/aws-s3-deployment";
import { IDistribution } from "aws-cdk-lib/aws-cloudfront";
import * as path from "path";

export interface FrontendStackProps extends StackProps {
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
 * Uploads the pre-built React app (resources/frontend/build) to S3 and
 * invalidates the CloudFront cache.
 *
 * Before running `cdk deploy`, build the frontend manually:
 *   1. Fill in resources/frontend/.env.production with the values from the
 *      other stack outputs (UserPoolId, ClientId, CognitoDomain, ApiUrl, etc.)
 *   2. Run: cd resources/frontend && npm run build
 *   3. Run: cdk deploy <prefix>-FrontendStack
 */
export class FrontendStack extends Stack {
  constructor(scope: Construct, id: string, props: FrontendStackProps) {
    super(scope, id, props);

    const frontendDir =
      props.frontendPath ??
      path.join(__dirname, "../resources/frontend");

    const buildDir = path.join(frontendDir, "build");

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
