import { Stack, StackProps, CfnOutput, RemovalPolicy } from "aws-cdk-lib";
import { Construct } from "constructs";
import {
  Table,
  AttributeType,
  BillingMode,
  ProjectionType,
} from "aws-cdk-lib/aws-dynamodb";

/**
 * DatabaseStack
 *
 * Creates the DynamoDB table for user data.
 *
 * Schema:
 *   PK  — userId (String)  — partition key
 *
 * Access patterns supported:
 *   - Get user by ID          → GetItem(PK)
 *   - Put / update user       → PutItem(PK)
 *   - List all users (admin)  → Scan (avoid in production at scale)
 */
export class DatabaseStack extends Stack {
  public readonly userTable: Table;

  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    this.userTable = new Table(this, "UserTable", {
      tableName: `${this.stackName}-users`,
      partitionKey: {
        name: "userId",
        type: AttributeType.STRING,
      },
      billingMode: BillingMode.PAY_PER_REQUEST, // on-demand — no capacity planning needed
      removalPolicy: RemovalPolicy.DESTROY,     // change to RETAIN for production
    });

    // ── Outputs ────────────────────────────────────────────────────────────
    new CfnOutput(this, "UserTableName", {
      value: this.userTable.tableName,
      description: "DynamoDB users table name",
      exportName: `${this.stackName}-user-table-name`,
    });

    new CfnOutput(this, "UserTableArn", {
      value: this.userTable.tableArn,
      description: "DynamoDB users table ARN",
      exportName: `${this.stackName}-user-table-arn`,
    });
  }
}
