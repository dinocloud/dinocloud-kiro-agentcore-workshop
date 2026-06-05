/**
 * Cognito / Amplify configuration.
 *
 * These values are populated from environment variables at build time.
 * After deploying the CognitoAuthStack, run:
 *
 *   aws cloudformation describe-stacks --stack-name CognitoAuthStack \
 *     --query "Stacks[0].Outputs"
 *
 * Then set the corresponding REACT_APP_* variables in a .env.local file:
 *
 *   REACT_APP_COGNITO_REGION=us-east-1
 *   REACT_APP_USER_POOL_ID=us-east-1_XXXXXXXXX
 *   REACT_APP_USER_POOL_CLIENT_ID=xxxxxxxxxxxxxxxxxxxxxxxxxx
 *   REACT_APP_COGNITO_DOMAIN=https://<prefix>.auth.us-east-1.amazoncognito.com
 *   REACT_APP_REDIRECT_URL=http://localhost:3000   (or CloudFront URL in prod)
 */

const authConfig = {
  Auth: {
    Cognito: {
      region: process.env.REACT_APP_COGNITO_REGION || "us-east-1",
      userPoolId: process.env.REACT_APP_USER_POOL_ID || "",
      userPoolClientId: process.env.REACT_APP_USER_POOL_CLIENT_ID || "",
      loginWith: {
        oauth: {
          domain: (process.env.REACT_APP_COGNITO_DOMAIN || "").replace(
            "https://",
            ""
          ),
          scopes: ["openid", "email", "profile"],
          redirectSignIn: [
            process.env.REACT_APP_REDIRECT_URL || "http://localhost:3000",
          ],
          redirectSignOut: [
            process.env.REACT_APP_REDIRECT_URL || "http://localhost:3000",
          ],
          responseType: "code", // PKCE authorization code flow
        },
      },
    },
  },
};

export default authConfig;
