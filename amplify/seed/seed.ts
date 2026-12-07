import { PolicyStatement } from 'aws-cdk-lib/aws-iam';
import type { ITable } from 'aws-cdk-lib/aws-dynamodb';
import {
  AwsCustomResource,
  AwsCustomResourcePolicy,
  PhysicalResourceId,
} from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';
import {
  SEED_VERSION,
  buildAppConfigItem,
  buildLanguagePairItems,
  marshalItem,
  type SeedItem,
} from './items';

/**
 * Seeds launch configuration on deploy. Each row is written with
 * attribute_not_exists(id), so reruns never overwrite admin changes.
 * Placed in a stack that already depends on the data stack (no cycles).
 */
export function seedLaunchConfig(
  scope: Construct,
  tables: { LanguagePair: ITable; AppConfig: ITable },
): void {
  const put = (id: string, table: ITable, item: SeedItem) => {
    const call = {
      service: 'DynamoDB',
      action: 'putItem',
      parameters: {
        TableName: table.tableName,
        Item: marshalItem(item),
        ConditionExpression: 'attribute_not_exists(id)',
      },
      // Row already exists (possibly admin-edited): leave it alone.
      ignoreErrorCodesMatching: 'ConditionalCheckFailedException',
      physicalResourceId: PhysicalResourceId.of(`seed-v${SEED_VERSION}-${id}`),
    };
    new AwsCustomResource(scope, `Seed${id}`, {
      onCreate: call,
      onUpdate: call,
      installLatestAwsSdk: false,
      policy: AwsCustomResourcePolicy.fromStatements([
        new PolicyStatement({
          actions: ['dynamodb:PutItem'],
          resources: [table.tableArn],
        }),
      ]),
    });
  };

  for (const item of buildLanguagePairItems()) {
    put(`LanguagePair${String(item.id).replace(/[^A-Za-z0-9]/g, '')}`, tables.LanguagePair, item);
  }
  put('AppConfigGlobal', tables.AppConfig, buildAppConfigItem());
}
