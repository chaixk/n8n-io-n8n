import { gzipSync } from 'fflate';

import type { MigrationContext, IrreversibleMigration } from '../migration-types';

const tableName = 'instance_ai_workflow_snapshots';

export class CompressWorkflowSnapshots1774000000000 implements IrreversibleMigration {
	async up({
		escape,
		runQuery,
		runInBatches,
		schemaBuilder: { createTable, column, dropTable },
		queryRunner,
	}: MigrationContext) {
		const escapedTable = escape.tableName(tableName);
		const tmpTable = 'tmp_instance_ai_workflow_snapshots';
		const escapedTmpTable = escape.tableName(tmpTable);

		// 1. Create temp table with binary snapshot column
		await createTable(tmpTable)
			.withColumns(
				column('runId').varchar().primary.notNull,
				column('workflowName').varchar().primary.notNull,
				column('resourceId').varchar(),
				column('snapshot').binary.notNull,
			)
			.withIndexOn('workflowName').withTimestamps;

		// 2. Batch-read existing rows, gzip compress, insert into temp table
		await runInBatches<{
			runId: string;
			workflowName: string;
			resourceId: string | null;
			snapshot: string;
			createdAt: string;
			updatedAt: string;
		}>(
			`SELECT * FROM ${escapedTable}`,
			async (rows) => {
				for (const row of rows) {
					const compressed = Buffer.from(
						gzipSync(new TextEncoder().encode(row.snapshot), { level: 6 }),
					);

					await runQuery(
						`INSERT INTO ${escapedTmpTable} ("runId", "workflowName", "resourceId", "snapshot", "createdAt", "updatedAt") VALUES (:runId, :workflowName, :resourceId, :snapshot, :createdAt, :updatedAt)`,
						{
							runId: row.runId,
							workflowName: row.workflowName,
							resourceId: row.resourceId,
							snapshot: compressed,
							createdAt: row.createdAt,
							updatedAt: row.updatedAt,
						},
					);
				}
			},
			10,
		);

		// 3. Drop old table and rename temp to original
		await dropTable(tableName);
		await queryRunner.query(`ALTER TABLE ${escapedTmpTable} RENAME TO ${escapedTable};`);
	}
}
