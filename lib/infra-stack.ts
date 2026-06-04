import {
  Stack,
  StackProps,
  CfnOutput,
  RemovalPolicy,
  Duration,
} from "aws-cdk-lib";
import { Construct } from "constructs";
import { Bucket, BucketAccessControl, BlockPublicAccess, IBucket } from "aws-cdk-lib/aws-s3";
import {
  Distribution,
  IDistribution,
  ViewerProtocolPolicy,
  CachePolicy,
  AllowedMethods,
  PriceClass,
  SecurityPolicyProtocol,
  HttpVersion,
  OriginAccessIdentity,
} from "aws-cdk-lib/aws-cloudfront";
import { S3Origin } from "aws-cdk-lib/aws-cloudfront-origins";

/**
 * InfraStack
 *
 * Creates the S3 bucket and CloudFront distribution for the React frontend.
 * Does NOT upload any content — that is handled by FrontendStack.
 *
 * Deploy this stack first to obtain the CloudFront URL, then:
 *   1. Set FRONTEND_URL=<distributionUrl> for CognitoAuthStack callbackUrls.
 *   2. Pass siteBucket and distribution directly to FrontendStack.
 */
export class InfraStack extends Stack {
  /** https://xxxx.cloudfront.net */
  public readonly distributionUrl: string;
  /** S3 bucket — passed directly to FrontendStack */
  public readonly siteBucket: IBucket;
  /** CloudFront distribution — passed directly to FrontendStack */
  public readonly distribution: IDistribution;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // ── S3 bucket ──────────────────────────────────────────────────────────
    const bucket = new Bucket(this, "SiteBucket", {
      bucketName: `${this.stackName.toLowerCase()}-site-${this.account}`,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      accessControl: BucketAccessControl.PRIVATE,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ── Origin Access Identity ─────────────────────────────────────────────
    const oai = new OriginAccessIdentity(this, "OAI", {
      comment: `OAI for ${this.stackName}`,
    });
    bucket.grantRead(oai);

    // ── CloudFront distribution ────────────────────────────────────────────
    const dist = new Distribution(this, "Distribution", {
      comment: `${this.stackName} frontend`,
      defaultRootObject: "index.html",
      priceClass: PriceClass.PRICE_CLASS_100,
      minimumProtocolVersion: SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: new S3Origin(bucket, { originAccessIdentity: oai }),
        viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        allowedMethods: AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
        cachePolicy: CachePolicy.CACHING_OPTIMIZED,
      },
      // SPA fallback: route unknown paths to index.html for React Router
      errorResponses: [
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: Duration.seconds(0),
        },
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
          ttl: Duration.seconds(0),
        },
      ],
    });

    this.siteBucket = bucket;
    this.distribution = dist;
    this.distributionUrl = `https://${dist.distributionDomainName}`;

    // ── Outputs ────────────────────────────────────────────────────────────
    new CfnOutput(this, "DistributionUrl", {
      value: this.distributionUrl,
      description: "CloudFront URL — set as FRONTEND_URL env var for subsequent deploys",
      exportName: `${this.stackName}-distribution-url`,
    });

    new CfnOutput(this, "DistributionId", {
      value: dist.distributionId,
      description: "CloudFront distribution ID",
      exportName: `${this.stackName}-distribution-id`,
    });

    new CfnOutput(this, "BucketName", {
      value: bucket.bucketName,
      description: "S3 bucket name for frontend artifacts",
      exportName: `${this.stackName}-bucket-name`,
    });
  }
}
