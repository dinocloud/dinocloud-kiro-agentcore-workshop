import { Stack, StackProps, CfnOutput, RemovalPolicy } from "aws-cdk-lib";
import { Construct } from "constructs";
import {
  UserPool,
  UserPoolClient,
  UserPoolDomain,
  OAuthScope,
  UserPoolClientIdentityProvider,
  CfnManagedLoginBranding,
} from "aws-cdk-lib/aws-cognito";
import * as fs from "fs";
import * as path from "path";

export interface CognitoStackProps extends StackProps {
  /**
   * Allowed callback URLs for the Hosted UI (e.g. http://localhost:3000, CloudFront URL).
   * Defaults to localhost for local development.
   */
  callbackUrls?: string[];
  /**
   * Allowed logout URLs. Defaults to localhost for local development.
   */
  logoutUrls?: string[];
  /**
   * Prefix for the Cognito Hosted UI domain (must be globally unique).
   * Example: "my-workshop-auth"
   */
  domainPrefix: string;
}

export class CognitoStack extends Stack {
  /** Cognito User Pool */
  public readonly userPool: UserPool;
  /** App client used by the frontend */
  public readonly userPoolClient: UserPoolClient;
  /** Hosted UI domain */
  public readonly userPoolDomain: UserPoolDomain;

  constructor(scope: Construct, id: string, props: CognitoStackProps) {
    super(scope, id, props);

    const callbackUrls = props.callbackUrls ?? ["http://localhost:3000"];
    const logoutUrls = props.logoutUrls ?? ["http://localhost:3000"];

    // ── User Pool ──────────────────────────────────────────────────────────
    this.userPool = new UserPool(this, "UserPool", {
      userPoolName: `${this.stackName}-user-pool`,
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      removalPolicy: RemovalPolicy.DESTROY,
    });

    // ── Hosted UI Domain (Managed Login version) ───────────────────────────
    // managedLoginVersion: 2 enables the new Managed Login UI.
    // The domain must be set to managed login in the console or it defaults
    // to the classic hosted UI regardless of this setting.
    this.userPoolDomain = new UserPoolDomain(this, "UserPoolDomain", {
      userPool: this.userPool,
      cognitoDomain: {
        domainPrefix: props.domainPrefix,
      },
      managedLoginVersion: 2,
    });

    // ── App Client (PKCE / Authorization Code flow) ────────────────────────
    this.userPoolClient = new UserPoolClient(this, "UserPoolClient", {
      userPool: this.userPool,
      userPoolClientName: `${this.stackName}-web-client`,
      generateSecret: false, // public client (SPA)
      supportedIdentityProviders: [UserPoolClientIdentityProvider.COGNITO],
      oAuth: {
        flows: {
          authorizationCodeGrant: true,
        },
        scopes: [OAuthScope.OPENID, OAuthScope.EMAIL, OAuthScope.PROFILE],
        callbackUrls,
        logoutUrls,
      },
      preventUserExistenceErrors: true,
    });

    // ── Managed Login branding ─────────────────────────────────────────────
    // Reads resources/auth_style/branding.json at synth time.
    // The file was generated with:
    //   aws cognito-idp describe-managed-login-branding-by-client \
    //     --user-pool-id <ID> --client-id <ID> --return-merged-resources
    // and then edited to use green tones.
    // To update colors: edit branding.json and redeploy.
    const brandingPath = path.join(
      __dirname,
      "../resources/auth_style/branding.json"
    );
    const brandingFile = JSON.parse(fs.readFileSync(brandingPath, "utf-8"));
    const brandingSettings = brandingFile.ManagedLoginBranding?.Settings ?? brandingFile;

    // The CLI returns Assets with PascalCase keys (Category, ColorMode, Extension, Bytes).
    // CDK's AssetTypeProperty expects camelCase (category, colorMode, extension, bytes).
    // The exported JSON may also contain duplicate entries for the same category+colorMode
    // combination — Cognito rejects those with "Multiple instances of assets", so we
    // deduplicate keeping the last occurrence of each unique category+colorMode pair.
    const rawAssets: Array<{
      Category: string;
      ColorMode: string;
      Extension: string;
      Bytes: string;
    }> = brandingFile.ManagedLoginBranding?.Assets ?? [];

    const assetMap = new Map<
      string,
      { category: string; colorMode: string; extension: string; bytes: string }
    >();
    for (const a of rawAssets) {
      const key = `${a.ColorMode}-${a.Category}`;
      assetMap.set(key, {
        category: a.Category,
        colorMode: a.ColorMode,
        extension: a.Extension,
        bytes: a.Bytes,
      });
    }
    const brandingAssets = Array.from(assetMap.values());

    new CfnManagedLoginBranding(this, "ManagedLoginBranding", {
      userPoolId: this.userPool.userPoolId,
      clientId: this.userPoolClient.userPoolClientId,
      useCognitoProvidedValues: false,
      settings: brandingSettings,
      assets: brandingAssets,
    });

    // ── Outputs (used by the frontend and other stacks) ────────────────────
    new CfnOutput(this, "UserPoolId", {
      value: this.userPool.userPoolId,
      description: "Cognito User Pool ID",
      exportName: `${this.stackName}-user-pool-id`,
    });

    new CfnOutput(this, "UserPoolClientId", {
      value: this.userPoolClient.userPoolClientId,
      description: "Cognito App Client ID",
      exportName: `${this.stackName}-user-pool-client-id`,
    });

    new CfnOutput(this, "CognitoDomain", {
      value: `https://${this.userPoolDomain.domainName}.auth.${this.region}.amazoncognito.com`,
      description: "Cognito Hosted UI base URL",
      exportName: `${this.stackName}-cognito-domain`,
    });

    new CfnOutput(this, "CognitoRegion", {
      value: this.region,
      description: "AWS Region where Cognito is deployed",
      exportName: `${this.stackName}-region`,
    });
  }
}
