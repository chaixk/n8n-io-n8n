import { gunzipSync } from 'fflate';

import type { MigrationContext, IrreversibleMigration } from '../migration-types';

const tableName = 'instance_ai_workflow_snapshots';

export class AddStatusToWorkflowSnapshots1775000000000 implements IrreversibleMigration {
	async up({
		escape,
		runQuery,
		runInBatches,
		schemaBuilder: { addColumns, column, createIndex },
	}: MigrationContext) {
		// 1. Add nullable status column
		await addColumns(tableName, [column('status').varchar()]);

		// 2. Backfill status from compressed snapshot blobs
		const escapedTable = escape.tableName(tableName);
		await runInBatches<{
			runId: string;
			workflowName: string;
			snapshot: Buffer;
		}>(
			`SELECT "runId", "workflowName", "snapshot" FROM ${escapedTable}`,
			async (rows) => {
				for (const row of rows) {
					try {
						const decompressed = gunzipSync(new Uint8Array(row.snapshot));
						const parsed = JSON.parse(new TextDecoder().decode(decompressed)) as {
							status?: string;
						};
						if (parsed.status) {
							await runQuery(
								`UPDATE ${escapedTable} SET "status" = :status WHERE "runId" = :runId AND "workflowName" = :workflowName`,
								{
									status: parsed.status,
									runId: row.runId,
									workflowName: row.workflowName,
								},
							);
						}
					} catch {
						// Skip rows that can't be decompressed/parsed
					}
				}
			},
			10,
		);

		// 3. Add composite index for filtered queries
		await createIndex(tableName, ['workflowName', 'status']);
	}
}
